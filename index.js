import 'dotenv/config';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EndSensitivity, GoogleGenAI, Modality } from '@google/genai';
import { createTranslator } from './translator.js';
import { startOverlayServer } from './overlay.js';
import { getVocabularyForPreset, normalizeVocabPreset } from './glossary.js';

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const AUDIO_MODE = (process.env.AUDIO_MODE || 'wasapi').trim().toLowerCase() === 'dshow' ? 'dshow' : 'wasapi';
const WASAPI_DEVICE_ID = (process.env.WASAPI_DEVICE_ID || '').trim();
const AUDIO_DEVICE = (process.env.AUDIO_DEVICE || 'CABLE Output (VB-Audio Virtual Cable)').trim();
const TRANSCRIBE_MODEL = (process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-transcribe-live-1').trim();
const TUNNEL_SSH_HOST = (process.env.TUNNEL_SSH_HOST || '').trim();

const BATCH_WINDOW_MS = Math.max(100, Number(process.env.BATCH_WINDOW_MS) || 1500);
const MIN_TRANSLATE_INTERVAL_MS = Math.max(1500, Number(process.env.MIN_TRANSLATE_INTERVAL_MS) || 2200);
const DRAFT_INTERVAL_MS = Math.max(600, Number(process.env.DRAFT_INTERVAL_MS) || 1000);
const DEBUG_LATENCY = String(process.env.DEBUG_LATENCY || 'false').trim().toLowerCase() === 'true';

const FLUSH_CHAR_THRESHOLD = 70;
const OVERLAY_PORT = Number(process.env.OVERLAY_PORT) || 3845;
const PCM_CHUNK_BYTES = 3200; // 100 ms de audio PCM 16kHz mono 16-bit
const DRAFT_PAUSE_ON_429_MS = 15_000;

const SSH_HOST_REGEX = /^[a-zA-Z0-9._@-]{1,64}$/;

const runtimeConfig = {
  sourceLang: (process.env.SOURCE_LANG || 'ko-KR').trim() || 'ko-KR',
  sourceLangName: (process.env.SOURCE_LANG_NAME || 'Korean').trim() || 'Korean',
  targetLangName: (process.env.TARGET_LANG_NAME || 'español').trim() || 'español',
  customVocabPreset: normalizeVocabPreset(process.env.CUSTOM_VOCAB_PRESET ?? 'none'),
  liveDraft: String(process.env.LIVE_DRAFT || 'false').trim().toLowerCase() === 'true',
  translateContext: (process.env.TRANSLATE_CONTEXT || 'livestream o contenido multimedia').trim()
};

let ai = null;
let translator = null;

let overlay = null;
let ffmpegProc = null;
let sshTunnelProc = null;
let liveSession = null;
let latestResumptionHandle = null;
let shuttingDown = false;
let reconnecting = false;
let reloadingSession = false;

const SENTENCE_END_AT_END_MIN_CHARS = 18;
const FORCE_SPLIT_MIN_CHARS = 65;

const LATENCY_LOG_PATH = path.resolve(process.cwd(), 'latency-log.txt');
let lastInterimLogAt = 0;

function logLatency(tag, detail = '') {
  if (!DEBUG_LATENCY) return;
  const line = `${new Date().toISOString()} [${tag}]${detail ? ` ${detail}` : ''}\n`;
  fs.appendFile(LATENCY_LOG_PATH, line, () => {});
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function extractReadyInterimSentences(interimText, committedInterimText = '') {
  const normalizedInterim = normalizeText(interimText);
  const committed = normalizeText(committedInterimText);
  if (!normalizedInterim) {
    return { readyPart: '', committedInterimText: committed };
  }

  let tail = '';
  if (!committed) {
    tail = normalizedInterim;
  } else if (normalizedInterim.startsWith(committed)) {
    tail = normalizedInterim.slice(committed.length).trimStart();
  } else {
    return { readyPart: '', committedInterimText: committed };
  }

  if (!tail) {
    return { readyPart: '', committedInterimText: committed };
  }

  let cutIndex = -1;

  const sentenceBoundaryRe = /[.!?…。？！](?=\s+)/g;
  let match;
  while ((match = sentenceBoundaryRe.exec(tail)) !== null) {
    cutIndex = match.index + 1;
  }

  if (cutIndex === -1 && tail.length >= SENTENCE_END_AT_END_MIN_CHARS && /[.!?…。？！]$/.test(tail)) {
    cutIndex = tail.length;
  }

  if (cutIndex === -1 && tail.length >= FORCE_SPLIT_MIN_CHARS) {
    const minCut = Math.floor(tail.length * 0.4);
    for (let i = tail.length - 1; i >= minCut; i -= 1) {
      const ch = tail[i];
      if ((ch === ',' || ch === ';' || ch === ':' || ch === '，' || ch === '、') && (i + 1 >= tail.length || tail[i + 1] === ' ')) {
        cutIndex = i + 1;
        break;
      }
    }
    if (cutIndex === -1) {
      const lastSpace = tail.lastIndexOf(' ');
      if (lastSpace > 0) {
        cutIndex = lastSpace;
      } else {
        cutIndex = tail.length;
      }
    }
  }

  if (cutIndex <= 0) {
    return { readyPart: '', committedInterimText: committed };
  }

  const readyPart = tail.slice(0, cutIndex).trim();
  if (!readyPart) {
    return { readyPart: '', committedInterimText: committed };
  }

  const nextCommitted = committed ? `${committed} ${readyPart}` : readyPart;
  return { readyPart, committedInterimText: nextCommitted };
}

export function consumeRemainingFinal(finalText, committedInterimText = '') {
  const normalizedFinal = normalizeText(finalText);
  const committed = normalizeText(committedInterimText);
  if (!normalizedFinal) return '';
  if (!committed) return normalizedFinal;

  if (normalizedFinal.startsWith(committed)) {
    return normalizedFinal.slice(committed.length).trim();
  }

  const exactIdx = normalizedFinal.indexOf(committed);
  if (exactIdx >= 0) {
    return normalizedFinal.slice(exactIdx + committed.length).trim();
  }

  const maxOverlap = Math.min(committed.length, normalizedFinal.length);
  for (let len = maxOverlap; len >= 6; len -= 1) {
    if (normalizedFinal.startsWith(committed.slice(-len))) {
      return normalizedFinal.slice(len).trim();
    }
  }

  const anchorLen = Math.min(24, committed.length);
  if (anchorLen >= 8) {
    const anchor = committed.slice(-anchorLen);
    const anchorIdx = normalizedFinal.indexOf(anchor);
    if (anchorIdx >= 0) {
      return normalizedFinal.slice(anchorIdx + anchorLen).trim();
    }
  }

  return normalizedFinal;
}

export function createInterimTracker() {
  let committedInterimText = '';

  return {
    pushInterim(interimText) {
      const res = extractReadyInterimSentences(interimText, committedInterimText);
      committedInterimText = res.committedInterimText;
      return res.readyPart;
    },
    getUncommittedTail(interimText) {
      const normalized = normalizeText(interimText);
      if (!normalized) return '';
      if (!committedInterimText) return normalized;
      if (normalized.startsWith(committedInterimText)) {
        return normalized.slice(committedInterimText.length).trim();
      }
      return normalized;
    },
    consumeFinal(finalText) {
      const remaining = consumeRemainingFinal(finalText, committedInterimText);
      committedInterimText = '';
      return remaining;
    },
    reset() {
      committedInterimText = '';
    },
    getCommitted() {
      return committedInterimText;
    }
  };
}

const interimTracker = createInterimTracker();

/** @type {string[]} */
const pendingFragments = [];
let flushTimer = null;
let translationChain = Promise.resolve();
let lastTranslateAt = 0;
let cooldownUntil = 0;

// Estado aislado para LIVE_DRAFT (no frena subtítulos finales)
let draftGeneration = 0;
let draftPausedUntil = 0;
let draftInFlight = false;
let lastDraftAt = 0;
let lastDraftBroadcastAt = 0;
let lastDraftSourceSent = '';
let lastDraftTranslated = '';

function resetDraftState(clearOverlay = false) {
  draftGeneration += 1;
  lastDraftSourceSent = '';
  lastDraftTranslated = '';
  if (clearOverlay) {
    overlay?.broadcastDraft({ ko: '', es: '' });
  }
}

function handleLiveDraftInterim(interimText) {
  if (!runtimeConfig.liveDraft) return;
  const tail = interimTracker.getUncommittedTail(interimText);
  if (!tail || tail.length < 4) return;

  const now = Date.now();
  if (now - lastDraftBroadcastAt >= 200) {
    lastDraftBroadcastAt = now;
    overlay?.broadcastDraft({ ko: tail, es: lastDraftTranslated });
  }

  if (draftInFlight || now < draftPausedUntil) return;
  if (now - lastDraftAt < DRAFT_INTERVAL_MS) return;
  if (tail.length < 8 || tail === lastDraftSourceSent) return;

  const currentGen = draftGeneration;
  draftInFlight = true;
  lastDraftAt = now;
  lastDraftSourceSent = tail;
  const t0 = Date.now();

  translator
    .translateDraft(tail)
    .then((draftEs) => {
      if (currentGen !== draftGeneration || !runtimeConfig.liveDraft) return;
      if (!draftEs) return;
      lastDraftTranslated = draftEs;
      logLatency('DRAFT', `took=${Date.now() - t0}ms chars=${tail.length}`);
      overlay?.broadcastDraft({ ko: tail, es: draftEs });
    })
    .catch((err) => {
      const msg = err?.message || String(err);
      if (/429|rate.?limit/i.test(msg)) {
        draftPausedUntil = Date.now() + DRAFT_PAUSE_ON_429_MS;
        logLatency('DRAFT_RATE_LIMITED', `pause=${DRAFT_PAUSE_ON_429_MS}ms`);
        console.warn('[DRAFT] Rate limit 429: pausando borradores 15s (subtítulos finales activos).');
      }
    })
    .finally(() => {
      draftInFlight = false;
    });
}

function isLocalPortOpen(port, timeoutMs = 350) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function ensureSshTunnel() {
  if (!TUNNEL_SSH_HOST) return;

  if (!SSH_HOST_REGEX.test(TUNNEL_SSH_HOST)) {
    throw new Error(
      'TUNNEL_SSH_HOST es inválido. Debe tener 1-64 caracteres permitidos (a-z, A-Z, 0-9, ., _, @, -).'
    );
  }

  if (translator.provider !== 'openai_compatible') return;

  const rawBaseUrl = (process.env.TRANSLATOR_BASE_URL || '').trim();
  if (!rawBaseUrl) return;

  let parsedUrl;
  try {
    parsedUrl = new URL(rawBaseUrl);
  } catch {
    return;
  }

  const host = parsedUrl.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') return;

  const port = Number(parsedUrl.port) || 3001;
  if (await isLocalPortOpen(port, 350)) {
    console.log(`[TUNNEL] Puerto local 127.0.0.1:${port} ya disponible.`);
    return;
  }

  console.log(`[TUNNEL] Abriendo túnel SSH hacia ${TUNNEL_SSH_HOST} (puerto local ${port})...`);
  overlay?.broadcastStatus('Abriendo túnel SSH...');

  let stderrBuf = '';
  let exited = false;
  let spawnErr = null;

  sshTunnelProc = spawn(
    'ssh',
    [
      '-N',
      '-o',
      'ExitOnForwardFailure=yes',
      '-o',
      'ServerAliveInterval=30',
      '-L',
      `${port}:127.0.0.1:${port}`,
      TUNNEL_SSH_HOST
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], shell: false }
  );

  sshTunnelProc.stderr.on('data', (data) => {
    const line = data.toString('utf8').trim();
    if (line) {
      stderrBuf = line;
      console.error(`[TUNNEL] ${line}`);
    }
  });

  sshTunnelProc.once('error', (err) => {
    spawnErr = err;
  });

  sshTunnelProc.once('exit', (code) => {
    exited = true;
    if (!shuttingDown) {
      console.warn(`[TUNNEL] Proceso SSH finalizado (código ${code}).`);
    }
  });

  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (spawnErr) {
      throw new Error(`No se pudo iniciar ssh: ${spawnErr.message}`);
    }
    if (exited) {
      throw new Error(`El túnel SSH se cerró antes de abrir el puerto ${port}${stderrBuf ? `: ${stderrBuf}` : '.'}`);
    }
    if (await isLocalPortOpen(port, 350)) {
      console.log(`[TUNNEL] Túnel SSH listo en 127.0.0.1:${port}.`);
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  if (sshTunnelProc && !sshTunnelProc.killed) {
    sshTunnelProc.kill('SIGTERM');
  }
  throw new Error(`Tiempo de espera agotado (6s) esperando túnel SSH en 127.0.0.1:${port}.`);
}

function trimPendingFragments(maxChars = 1200) {
  let total = pendingFragments.reduce((sum, part) => sum + part.length, 0);
  while (total > maxChars && pendingFragments.length > 1) {
    const dropped = pendingFragments.shift();
    total -= dropped.length;
  }
  if (total > maxChars && pendingFragments.length === 1) {
    pendingFragments[0] = pendingFragments[0].slice(-maxChars).trim();
  }
}

function scheduleFlush() {
  if (flushTimer) return;
  const now = Date.now();
  const minAllowedAt = Math.max(
    cooldownUntil,
    lastTranslateAt > 0 ? lastTranslateAt + MIN_TRANSLATE_INTERVAL_MS : 0
  );
  const delayMs = Math.max(BATCH_WINDOW_MS, minAllowedAt - now);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushPending();
  }, delayMs);
}

function flushPending() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingFragments.length === 0) return;

  const combinedKo = pendingFragments.splice(0, pendingFragments.length).join(' ').replace(/\s+/g, ' ').trim();
  if (!combinedKo) return;

  translationChain = translationChain
    .then(async () => {
      const now = Date.now();
      if (now < cooldownUntil || now - lastTranslateAt < MIN_TRANSLATE_INTERVAL_MS) {
        pendingFragments.unshift(combinedKo);
        scheduleFlush();
        return;
      }

      lastTranslateAt = Date.now();
      const t0 = Date.now();
      logLatency('TRANSLATE_START', `chars=${combinedKo.length}`);
      const es = await translator.translate(combinedKo);
      logLatency('TRANSLATE_DONE', `took=${Date.now() - t0}ms`);
      if (!es) return;

      resetDraftState(false);
      process.stdout.write('\r\x1b[K');
      console.log(`[KO] ${combinedKo}`);
      console.log(`[ES] ${es}\n`);
      overlay?.broadcastSubtitle({ ko: combinedKo, es });
      logLatency('SENT_TO_OVERLAY', `chars=${es.length}`);
    })
    .catch((err) => {
      const msg = err?.message || String(err);
      if (/429|rate.?limit/i.test(msg)) {
        pendingFragments.unshift(combinedKo);
        trimPendingFragments(1200);
        cooldownUntil = Date.now() + 4500;
        console.warn('[WARN] Rate limit 429: pausando 4.5s y reagrupando lote...');
      } else {
        console.error(`[WARN] Error traduciendo lote: ${msg}`);
      }
    })
    .finally(() => {
      if (pendingFragments.length > 0) {
        scheduleFlush();
      }
    });
}

function handleFinalTranscript(text) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return;

  resetDraftState(false);
  pendingFragments.push(cleaned);
  const totalLen = pendingFragments.reduce((sum, part) => sum + part.length, 0);

  if (totalLen >= FLUSH_CHAR_THRESHOLD) {
    flushPending();
  } else {
    scheduleFlush();
  }
}

async function connectLiveTranscription() {
  if (shuttingDown) return;
  interimTracker.reset();

  const vocab = getVocabularyForPreset(runtimeConfig.customVocabPreset);
  console.log(`[LIVE] Conectando a ${TRANSCRIBE_MODEL} (${runtimeConfig.sourceLang}, vocab=${runtimeConfig.customVocabPreset}:${vocab.length})...`);
  overlay?.broadcastStatus('Conectando transcripción en vivo...');

  const inputAudioTranscription = {
    languageCodes: [runtimeConfig.sourceLang],
    ...(vocab.length > 0 ? { customVocabulary: vocab } : {}),
  };

  liveSession = await ai.live.connect({
    model: TRANSCRIBE_MODEL,
    config: {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription,
      realtimeInputConfig: {
        automaticActivityDetection: {
          silenceDurationMs: 350,
          endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
        },
      },
      sessionResumption: latestResumptionHandle ? { handle: latestResumptionHandle } : {},
    },
    callbacks: {
      onopen: () => {
        console.log('[LIVE] Sesión de transcripción conectada.');
        overlay?.broadcastStatus('Escuchando audio...');
      },
      onmessage: (msg) => {
        if (msg?.sessionResumptionUpdate?.newHandle) {
          latestResumptionHandle = msg.sessionResumptionUpdate.newHandle;
        }
        if (msg?.goAway) {
          console.log('[LIVE] Aviso goAway recibido, renovando sesión antes de 10 min...');
          if (liveSession && typeof liveSession.close === 'function') {
            try {
              liveSession.close();
            } catch (_) {}
          }
        }
        const interim = msg?.serverContent?.interimInputTranscription?.text;
        if (interim) {
          const now = Date.now();
          if (now - lastInterimLogAt >= 1000) {
            lastInterimLogAt = now;
            logLatency('INTERIM', `chars=${interim.length}`);
          }
          process.stdout.write('\r\x1b[K[KO-LIVE] ' + interim.slice(-60));
          const readyPart = interimTracker.pushInterim(interim);
          if (readyPart) {
            process.stdout.write('\r\x1b[K');
            console.log('[KO-STREAM]', readyPart);
            logLatency('READY_STREAM', `chars=${readyPart.length}`);
            handleFinalTranscript(readyPart);
          } else {
            handleLiveDraftInterim(interim);
          }
        }
        const finalText = msg?.serverContent?.inputTranscription?.text;
        if (finalText) {
          const remaining = interimTracker.consumeFinal(finalText);
          resetDraftState(false);
          if (remaining) {
            process.stdout.write('\r\x1b[K');
            console.log('[KO-FINAL]', remaining);
            logLatency('READY_FINAL', `chars=${remaining.length}`);
            handleFinalTranscript(remaining);
          }
        }
      },
      onerror: (err) => {
        console.error(`[LIVE] Error de sesión: ${err?.message || err}`);
      },
      onclose: () => {
        liveSession = null;
        interimTracker.reset();
        if (shuttingDown || reconnecting || reloadingSession) return;
        reconnecting = true;
        console.warn('[LIVE] Sesión cerrada. Reconectando en 2s...');
        overlay?.broadcastStatus('Reconectando transcripción...');
        setTimeout(() => {
          reconnecting = false;
          connectLiveTranscription().catch((err) => {
            console.error(`[LIVE] Fallo al reconectar: ${err.message}`);
          });
        }, 2000);
      }
    }
  });
}

function getSafeRuntimeConfig() {
  return {
    audioMode: AUDIO_MODE,
    sourceLang: runtimeConfig.sourceLang,
    sourceLangName: runtimeConfig.sourceLangName,
    targetLangName: runtimeConfig.targetLangName,
    customVocabPreset: runtimeConfig.customVocabPreset,
    liveDraft: runtimeConfig.liveDraft
  };
}

async function applyRuntimeConfig(patch) {
  const prevSourceLang = runtimeConfig.sourceLang;
  const prevPreset = runtimeConfig.customVocabPreset;
  const prevDraft = runtimeConfig.liveDraft;

  Object.assign(runtimeConfig, patch);

  translator.reconfigure({
    sourceLangName: runtimeConfig.sourceLangName,
    targetLangName: runtimeConfig.targetLangName,
    customVocabPreset: runtimeConfig.customVocabPreset,
    translateContext: runtimeConfig.translateContext
  });

  if (prevDraft && !runtimeConfig.liveDraft) {
    resetDraftState(true);
  }

  const needsLiveReconnect =
    prevSourceLang !== runtimeConfig.sourceLang ||
    prevPreset !== runtimeConfig.customVocabPreset;

  if (needsLiveReconnect && ai && !shuttingDown) {
    reloadingSession = true;
    latestResumptionHandle = null;
    if (liveSession && typeof liveSession.close === 'function') {
      try {
        liveSession.close();
      } catch (_) {}
      liveSession = null;
    }
    try {
      await connectLiveTranscription();
    } finally {
      reloadingSession = false;
    }
  }

  console.log(
    `[CFG] Actualizado -> ${runtimeConfig.sourceLang} (${runtimeConfig.sourceLangName}) -> ${runtimeConfig.targetLangName} | VOCAB=${runtimeConfig.customVocabPreset} | LIVE_DRAFT=${runtimeConfig.liveDraft}`
  );
  return getSafeRuntimeConfig();
}

export function resolveAudioCaptureCommand({
  audioMode = AUDIO_MODE,
  wasapiDeviceId = WASAPI_DEVICE_ID,
  audioDevice = AUDIO_DEVICE,
  baseDir = process.cwd(),
  exeExists
} = {}) {
  const mode = String(audioMode || 'wasapi').trim().toLowerCase() === 'dshow' ? 'dshow' : 'wasapi';

  if (mode === 'dshow') {
    return {
      command: 'ffmpeg',
      args: [
        '-hide_banner',
        '-loglevel',
        'warning',
        '-f',
        'dshow',
        '-i',
        `audio=${audioDevice}`,
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        's16le',
        'pipe:1'
      ],
      label: `DirectShow ("${audioDevice}")`,
      logPrefix: '[FFMPEG]'
    };
  }

  const exePath = path.join(baseDir, 'native', 'WasapiCapture', 'bin', 'Release', 'net8.0-windows', 'WasapiCapture.exe');
  const hasExe = typeof exeExists === 'boolean' ? exeExists : fs.existsSync(exePath);
  const cleanDeviceId = String(wasapiDeviceId || '').trim();

  if (hasExe) {
    return {
      command: exePath,
      args: cleanDeviceId ? ['--device', cleanDeviceId] : [],
      label: 'WASAPI Loopback (Windows)',
      logPrefix: '[WASAPI]'
    };
  }

  return {
    command: 'dotnet',
    args: [
      'run',
      '--project',
      path.join(baseDir, 'native', 'WasapiCapture'),
      '-c',
      'Release',
      ...(cleanDeviceId ? ['--', '--device', cleanDeviceId] : [])
    ],
    label: 'WASAPI Loopback (dotnet run)',
    logPrefix: '[WASAPI]'
  };
}

function startAudioCapture() {
  const capture = resolveAudioCaptureCommand({
    audioMode: AUDIO_MODE,
    wasapiDeviceId: WASAPI_DEVICE_ID,
    audioDevice: AUDIO_DEVICE,
    baseDir: process.cwd()
  });

  console.log(`[AUDIO] Capturando: ${capture.label}`);
  ffmpegProc = spawn(capture.command, capture.args, { stdio: ['ignore', 'pipe', 'pipe'] });

  let pcmBuffer = Buffer.alloc(0);

  ffmpegProc.stdout.on('data', (chunk) => {
    pcmBuffer = Buffer.concat([pcmBuffer, chunk]);
    while (pcmBuffer.length >= PCM_CHUNK_BYTES) {
      const frame = pcmBuffer.subarray(0, PCM_CHUNK_BYTES);
      pcmBuffer = pcmBuffer.subarray(PCM_CHUNK_BYTES);

      if (liveSession) {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: frame.toString('base64'),
              mimeType: 'audio/pcm;rate=16000'
            }
          });
        } catch (err) {
          console.error(`[AUDIO] Error enviando PCM: ${err.message}`);
        }
      }
    }
  });

  ffmpegProc.stderr.on('data', (data) => {
    const line = data.toString('utf8').trim();
    if (line) console.error(`${capture.logPrefix} ${line}`);
  });

  ffmpegProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`${capture.logPrefix} Proceso finalizado inesperadamente (código ${code}).`);
      shutdown(1);
    }
  });
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n[SYS] Cerrando Live Translate...');

  flushPending();
  await translationChain.catch(() => {});

  if (ffmpegProc && !ffmpegProc.killed) {
    ffmpegProc.kill('SIGTERM');
  }
  if (liveSession && typeof liveSession.close === 'function') {
    try {
      liveSession.close();
    } catch (_) {}
  }
  if (sshTunnelProc && !sshTunnelProc.killed) {
    sshTunnelProc.kill('SIGTERM');
  }
  if (overlay) {
    await overlay.close().catch(() => {});
  }
  process.exit(exitCode);
}

async function main() {
  if (!GEMINI_API_KEY) {
    console.error('[ERROR] Falta GEMINI_API_KEY en .env (copia .env.example a .env y coloca tu clave).');
    process.exit(1);
  }

  ai = new GoogleGenAI({
    apiKey: GEMINI_API_KEY,
    httpOptions: { apiVersion: 'v1beta' },
  });
  translator = createTranslator({
    sourceLangName: runtimeConfig.sourceLangName,
    targetLangName: runtimeConfig.targetLangName,
    customVocabPreset: runtimeConfig.customVocabPreset,
    translateContext: runtimeConfig.translateContext
  });

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  console.log('[SYS] Iniciando Live Translate V3...');
  overlay = await startOverlayServer({
    port: OVERLAY_PORT,
    getConfig: getSafeRuntimeConfig,
    onConfigUpdate: applyRuntimeConfig
  });
  console.log(`[OBS] Overlay listo en ${overlay.url} (127.0.0.1)`);
  console.log(
    `[CFG] Traductor=${translator.provider} (${translator.model}) | SOURCE_LANG=${runtimeConfig.sourceLang} | VOCAB=${runtimeConfig.customVocabPreset} | BATCH_WINDOW_MS=${BATCH_WINDOW_MS} | MIN_INTERVAL=${MIN_TRANSLATE_INTERVAL_MS} | LIVE_DRAFT=${runtimeConfig.liveDraft} | DEBUG_LATENCY=${DEBUG_LATENCY}`
  );
  logLatency(
    'STARTUP',
    `batch=${BATCH_WINDOW_MS} minInterval=${MIN_TRANSLATE_INTERVAL_MS} liveDraft=${runtimeConfig.liveDraft} preset=${runtimeConfig.customVocabPreset}`
  );

  await ensureSshTunnel();
  await connectLiveTranscription();
  startAudioCapture();
}

const isMainModule = Boolean(
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
);

if (isMainModule) {
  main().catch((err) => {
    console.error(`[FATAL] ${err.message}`);
    shutdown(1);
  });
}
