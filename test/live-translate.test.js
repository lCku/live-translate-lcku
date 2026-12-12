import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  extractReadyInterimSentences,
  consumeRemainingFinal,
  createInterimTracker,
  resolveAudioCaptureCommand
} from '../index.js';
import {
  getVocabularyForPreset,
  formatGlossaryForPrompt,
  normalizeVocabPreset
} from '../glossary.js';
import { createTranslator } from '../translator.js';
import { startOverlayServer, validateConfigPatch } from '../overlay.js';

test('extractReadyInterimSentences divide por puntuación y por longitud equilibrada (~65 chars)', () => {
  const r1 = extractReadyInterimSentences('안녕하세요 반갑습니다. 오늘 레이드 가실 분', '');
  assert.equal(r1.readyPart, '안녕하세요 반갑습니다.');
  assert.equal(r1.committedInterimText, '안녕하세요 반갑습니다.');

  const longPhrase =
    '오늘은 카제로스 레이드 준비하면서 보석이랑 각인이랑 엘릭서랑 초월 세팅까지 전부 꼼꼼하게 점검해보려고 하는데 다들 시간 괜찮으신가요';
  const r2 = extractReadyInterimSentences(longPhrase, '');
  assert.ok(r2.readyPart.length > 0 && r2.readyPart.length <= longPhrase.length);
  assert.ok(!r2.readyPart.endsWith(' '));
});

test('consumeRemainingFinal y createInterimTracker evitan duplicados y exponen tail en vivo', () => {
  const tracker = createInterimTracker();
  const ready = tracker.pushInterim('안녕하세요 반갑습니다. 지금 바로 출발할게요');
  assert.equal(ready, '안녕하세요 반갑습니다.');

  const tail = tracker.getUncommittedTail('안녕하세요 반갑습니다. 지금 바로 출발할게요 여러분');
  assert.equal(tail, '지금 바로 출발할게요 여러분');

  const remaining = tracker.consumeFinal('안녕하세요 반갑습니다. 지금 바로 출발할게요 여러분!');
  assert.equal(remaining, '지금 바로 출발할게요 여러분!');
  assert.equal(tracker.getCommitted(), '');

  const overlap = consumeRemainingFinal('지금 출발할게요 여러분! 감사합니다', '안녕하세요 지금 출발할게요');
  assert.equal(overlap, '여러분! 감사합니다');
});

test('glossary soporta none, lostark y loaon según idioma destino', () => {
  assert.equal(normalizeVocabPreset('LOAON'), 'loaon');
  assert.equal(normalizeVocabPreset('desconocido'), 'none');

  assert.equal(getVocabularyForPreset('none').length, 0);
  assert.equal(getVocabularyForPreset('lostark').length, 43);
  assert.ok(getVocabularyForPreset('loaon').length >= 75);

  const esGlossary = formatGlossaryForPrompt('loaon', 'español');
  assert.match(esGlossary, /모험가님들 => Aventureros/);

  const enGlossary = formatGlossaryForPrompt('loaon', 'English');
  assert.match(enGlossary, /모험가님들 => Adventurers/);
  assert.equal(formatGlossaryForPrompt('none', 'English'), '');
});

test('translateDraft no ensucia contextHistory ni gasta fallbacks ante 429', async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  let geminiFallbackCalls = 0;

  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.model === 'primary-model') {
      primaryCalls += 1;
      return new Response('rate limit', { status: 429, headers: { 'retry-after': '20' } });
    }
    fallbackCalls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'fallback ok' } }] }), { status: 200 });
  };

  const tr = createTranslator({
    provider: 'openai_compatible',
    baseUrl: 'https://example.invalid/v1',
    apiKey: 'sk-test-123456',
    model: 'primary-model',
    fallbackModels: ['backup-model'],
    fallbackGemini: true,
    geminiApiKey: 'AIza-test-key',
    geminiTranslateFn: async () => {
      geminiFallbackCalls += 1;
      return 'gemini ok';
    },
    fetchImpl: mockFetch
  });

  await assert.rejects(() => tr.translateDraft('테스트 문장입니다'), /429/);
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 0);
  assert.equal(geminiFallbackCalls, 0);
  assert.equal(tr.getContextSize(), 0);

  // Subtítulo final sí conserva su ruta normal de fallback
  const finalResult = await tr.translate('테스트 문장입니다');
  assert.equal(finalResult, 'fallback ok');
  assert.equal(tr.getContextSize(), 1);

  tr.reconfigure({ targetLangName: 'English', customVocabPreset: 'loaon' });
  assert.equal(tr.getContextSize(), 0);
});

test('validateConfigPatch y endpoints GET/POST /config funcionan en 127.0.0.1 sin innerHTML', async () => {
  assert.equal(validateConfigPatch({ sourceLang: 'invalid lang!' }).ok, false);
  assert.equal(validateConfigPatch({ customVocabPreset: 'bad' }).ok, false);
  assert.equal(validateConfigPatch({ liveDraft: 'yes' }).ok, false);

  const valid = validateConfigPatch({
    sourceLang: 'ja-JP',
    sourceLangName: 'Japanese',
    targetLangName: 'español',
    customVocabPreset: 'none',
    liveDraft: true
  });
  assert.equal(valid.ok, true);

  let state = {
    sourceLang: 'ko-KR',
    sourceLangName: 'Korean',
    targetLangName: 'English',
    customVocabPreset: 'lostark',
    liveDraft: false
  };

  const srv = await startOverlayServer({
    port: 0,
    getConfig: () => state,
    onConfigUpdate: async (patch) => {
      state = { ...state, ...patch };
      return state;
    }
  });

  try {
    const htmlRes = await fetch(`${srv.url}/`);
    const html = await htmlRes.text();
    assert.equal(htmlRes.status, 200);
    assert.equal(/innerHTML|insertAdjacentHTML|eval\(/i.test(html), false);

    const getRes = await fetch(`${srv.url}/config`);
    const getJson = await getRes.json();
    assert.equal(getRes.status, 200);
    assert.equal(getJson.config.sourceLang, 'ko-KR');

    const postRes = await fetch(`${srv.url}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceLang: 'ja-JP', liveDraft: true })
    });
    const postJson = await postRes.json();
    assert.equal(postRes.status, 200);
    assert.equal(postJson.config.sourceLang, 'ja-JP');
    assert.equal(postJson.config.liveDraft, true);

    const badRes = await fetch(`${srv.url}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customVocabPreset: 'hacked' })
    });
    assert.equal(badRes.status, 400);
  } finally {
    await srv.close();
  }
});

test('resolveAudioCaptureCommand selecciona WasapiCapture.exe en modo wasapi y ffmpeg en modo dshow', () => {
  const baseDir = path.resolve('repo-root');

  const wasapiDefault = resolveAudioCaptureCommand({
    audioMode: 'wasapi',
    wasapiDeviceId: '',
    baseDir,
    exeExists: true
  });
  assert.equal(
    wasapiDefault.command,
    path.join(baseDir, 'native', 'WasapiCapture', 'bin', 'Release', 'net8.0-windows', 'WasapiCapture.exe')
  );
  assert.deepEqual(wasapiDefault.args, []);
  assert.equal(wasapiDefault.logPrefix, '[WASAPI]');

  const wasapiWithDevice = resolveAudioCaptureCommand({
    audioMode: 'wasapi',
    wasapiDeviceId: 'dev-123',
    baseDir,
    exeExists: true
  });
  assert.equal(
    wasapiWithDevice.command,
    path.join(baseDir, 'native', 'WasapiCapture', 'bin', 'Release', 'net8.0-windows', 'WasapiCapture.exe')
  );
  assert.deepEqual(wasapiWithDevice.args, ['--device', 'dev-123']);

  const wasapiDotnet = resolveAudioCaptureCommand({
    audioMode: 'wasapi',
    wasapiDeviceId: 'dev-123',
    baseDir,
    exeExists: false
  });
  assert.equal(wasapiDotnet.command, 'dotnet');
  assert.deepEqual(wasapiDotnet.args, [
    'run',
    '--project',
    path.join(baseDir, 'native', 'WasapiCapture'),
    '-c',
    'Release',
    '--',
    '--device',
    'dev-123'
  ]);

  const dshow = resolveAudioCaptureCommand({
    audioMode: 'dshow',
    audioDevice: 'CABLE Output (VB-Audio Virtual Cable)',
    baseDir,
    exeExists: true
  });
  assert.equal(dshow.command, 'ffmpeg');
  assert.ok(dshow.args.includes('-f'));
  assert.ok(dshow.args.includes('dshow'));
  assert.ok(dshow.args.includes('-i'));
  assert.ok(dshow.args.includes('audio=CABLE Output (VB-Audio Virtual Cable)'));
  assert.equal(dshow.logPrefix, '[FFMPEG]');
});
