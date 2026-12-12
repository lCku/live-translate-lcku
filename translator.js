import { GoogleGenAI } from '@google/genai';
import { formatGlossaryForPrompt, normalizeVocabPreset } from './glossary.js';

const MAX_CONTEXT_ITEMS = 6;
const REQUEST_TIMEOUT_MS = 15000;
const MODELS_DISCOVERY_TIMEOUT_MS = 3000;
const MAX_CANDIDATES_PER_REQUEST = 3;
const MAX_DISCOVERED_MODELS = 4;
const MIN_COOLDOWN_MS = 15_000;
const MAX_COOLDOWN_MS = 120_000;
const DEFAULT_COOLDOWN_MS = 60_000;
const GEMINI_FALLBACK_LOG_INTERVAL_MS = 30_000;
const UNSUITABLE_MODEL_RE = /embed|whisper|transcribe|tts|image|dall|sora|audio|realtime|moderation/i;

function parseFallbackModels(raw) {
  if (Array.isArray(raw)) {
    return raw.map((m) => String(m || '').trim()).filter(Boolean);
  }
  return String(raw || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
}

function parseRetryAfterMs(headerValue) {
  if (headerValue == null) return DEFAULT_COOLDOWN_MS;
  const trimmed = String(headerValue).trim();
  if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) return DEFAULT_COOLDOWN_MS;
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_COOLDOWN_MS;
  return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, Math.round(seconds * 1000)));
}

function sanitizeErrorDetail(rawText, secretKey) {
  let text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (secretKey && secretKey.length >= 6) {
    text = text.split(secretKey).join('[REDACTED]');
  }
  text = text
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-|AIza)[A-Za-z0-9_\-]{8,}\b/g, '[REDACTED]');
  return text.slice(0, 180);
}

function scoreModelPriority(modelId) {
  const lower = modelId.toLowerCase();
  let score = 0;
  if (lower.includes('free/')) score += 20;
  if (lower.includes('flash')) score += 10;
  if (lower.includes('lite')) score += 8;
  if (lower.includes('mini')) score += 6;
  if (lower.includes('gpt')) score += 4;
  if (lower.includes('llama')) score += 3;
  if (lower.includes('qwen')) score += 2;
  return score;
}

function isRetryableOpenAiError(err) {
  if (!err) return false;
  if (err.status === 429) return true;
  if (typeof err.status === 'number' && err.status >= 500 && err.status < 600) return true;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  if (/timeout|timed out|aborted|fetch failed|econnreset|econnrefused/i.test(String(err.message || ''))) {
    return true;
  }
  return false;
}

function buildSystemPrompt({ sourceLangName, targetLangName, translateContext, customVocabPreset }) {
  const preset = normalizeVocabPreset(customVocabPreset);
  const isLostArk = preset === 'lostark' || preset === 'loaon';
  const lines = [
    `Eres un traductor simultáneo experto (${sourceLangName} -> ${targetLangName} natural y conciso) para subtítulos en vivo de ${translateContext}.`,
    'Reglas estrictas:',
    `1. Devuelve ÚNICAMENTE la traducción a ${targetLangName}, sin explicaciones, sin comillas innecesarias ni prefijos.`,
    '2. Mantén frases claras, naturales y breves; si el fragmento incluye varias ideas, sepáralas en oraciones cortas con puntuación limpia para lectura rápida en pantalla.'
  ];

  if (isLostArk) {
    lines.push(
      '3. Conserva términos estándar de videojuegos y respeta siempre el glosario oficial/comunitario de Lost Ark:',
      formatGlossaryForPrompt(preset, targetLangName)
    );
  } else {
    lines.push(
      '3. Conserva nombres propios, marcas y términos técnicos ampliamente reconocidos cuando suenen más naturales así.'
    );
  }

  if (preset === 'loaon') {
    const isEnglish = /english|ingl[eé]s/i.test(String(targetLangName || ''));
    lines.push(
      '4. Contexto de evento LOA ON / Showcase oficial: el orador principal presenta hoja de ruta, actualizaciones y responde preguntas (Q&A). Mantén cifras, fechas, niveles de objeto y recompensas exactos, y anuncia novedades de forma directa.'
    );
    lines.push(
      isEnglish
        ? '5. Translate 모험가님들 naturally as "Adventurers".'
        : '5. Traduce 모험가님들 naturalmente como "Aventureros".'
    );
  }

  return lines.join('\n');
}

function validateHttpUrl(rawUrl, label = 'TRANSLATOR_BASE_URL') {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error(`${label} no está configurado.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${label} no es una URL válida.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label} solo permite protocolos http: o https:.`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function createTranslator(config = {}) {
  const provider = String(config.provider || process.env.TRANSLATOR_PROVIDER || 'gemini')
    .trim()
    .toLowerCase();

  if (provider !== 'gemini' && provider !== 'openai_compatible') {
    throw new Error(`TRANSLATOR_PROVIDER inválido: "${provider}". Usa "gemini" o "openai_compatible".`);
  }

  let targetLangName = String(config.targetLangName || process.env.TARGET_LANG_NAME || 'español').trim() || 'español';
  let sourceLangName =
    String(config.sourceLangName || process.env.SOURCE_LANG_NAME || 'idioma original').trim() || 'idioma original';
  let translateContext =
    String(config.translateContext || process.env.TRANSLATE_CONTEXT || 'livestream o contenido multimedia').trim() ||
    'livestream o contenido multimedia';
  let customVocabPreset = normalizeVocabPreset(
    config.customVocabPreset ?? process.env.CUSTOM_VOCAB_PRESET ?? 'none'
  );

  let systemPrompt = buildSystemPrompt({
    sourceLangName,
    targetLangName,
    translateContext,
    customVocabPreset
  });

  const fetchFn = config.fetchImpl || globalThis.fetch;
  const geminiTranslateFn = typeof config.geminiTranslateFn === 'function' ? config.geminiTranslateFn : null;
  const fallbackGeminiEnabled =
    String(config.fallbackGemini ?? process.env.TRANSLATOR_FALLBACK_GEMINI ?? 'true').toLowerCase() !== 'false';
  const configuredFallbackModels = parseFallbackModels(
    config.fallbackModels ?? process.env.TRANSLATOR_FALLBACK_MODELS ?? ''
  );

  let geminiClient = null;
  let geminiModel = null;
  let openaiBaseUrl = null;
  let openaiApiKey = null;
  let openaiModel = null;

  const rawGeminiApiKey = String(config.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();

  if (provider === 'gemini') {
    if (!rawGeminiApiKey && !geminiTranslateFn) {
      throw new Error('GEMINI_API_KEY es obligatoria cuando TRANSLATOR_PROVIDER=gemini.');
    }
    if (rawGeminiApiKey) {
      geminiClient = new GoogleGenAI({
        apiKey: rawGeminiApiKey,
        httpOptions: { apiVersion: 'v1beta' },
      });
    }
    geminiModel = (config.geminiModel || process.env.GEMINI_TRANSLATE_MODEL || 'gemini-3.5-flash-lite').trim();
  } else {
    openaiBaseUrl = validateHttpUrl(config.baseUrl || process.env.TRANSLATOR_BASE_URL);
    openaiApiKey = (config.apiKey || process.env.TRANSLATOR_API_KEY || '').trim();
    openaiModel = (config.model || process.env.TRANSLATOR_MODEL || '').trim();
    if (!openaiApiKey) {
      throw new Error('TRANSLATOR_API_KEY es obligatoria cuando TRANSLATOR_PROVIDER=openai_compatible.');
    }
    if (!openaiModel) {
      throw new Error('TRANSLATOR_MODEL es obligatorio cuando TRANSLATOR_PROVIDER=openai_compatible.');
    }

    if (fallbackGeminiEnabled && (rawGeminiApiKey || geminiTranslateFn)) {
      if (rawGeminiApiKey) {
        geminiClient = new GoogleGenAI({
          apiKey: rawGeminiApiKey,
          httpOptions: { apiVersion: 'v1beta' },
        });
      }
      geminiModel = (config.geminiModel || process.env.GEMINI_TRANSLATE_MODEL || 'gemini-3.5-flash-lite').trim();
    }
  }

  /** @type {Array<{ src: string, dst: string }>} */
  const contextHistory = [];
  /** @type {Map<string, number>} */
  const modelCooldowns = new Map();
  let modelsDiscovered = false;
  /** @type {string[]} */
  let discoveredModels = [];
  let lastGeminiFallbackLogAt = 0;

  function buildUserPrompt(sourceText, includeHistory = true) {
    if (!includeHistory || contextHistory.length === 0) {
      return `Traduce a ${targetLangName} el siguiente fragmento hablado (${sourceLangName}):\n${sourceText}`;
    }
    const recent = contextHistory
      .map((item, idx) => `${idx + 1}. [ORIG] ${item.src}\n   [TRAD] ${item.dst}`)
      .join('\n');
    return [
      'Contexto reciente (solo para coherencia, NO lo vuelvas a traducir):',
      recent,
      '',
      `Traduce a ${targetLangName} únicamente el siguiente fragmento nuevo:`,
      sourceText
    ].join('\n');
  }

  async function translateWithGemini(userPrompt) {
    if (geminiTranslateFn) {
      return String((await geminiTranslateFn(userPrompt)) || '').trim();
    }
    const interaction = await geminiClient.interactions.create({
      model: geminiModel,
      system_instruction: systemPrompt,
      input: userPrompt,
      generation_config: {
        temperature: 0.2,
        max_output_tokens: 400
      },
      store: false
    });
    return String(interaction.output_text || '').trim();
  }

  async function discoverOpenAiModels() {
    modelsDiscovered = true;
    try {
      const res = await fetchFn(`${openaiBaseUrl}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${openaiApiKey}`
        },
        signal: AbortSignal.timeout(MODELS_DISCOVERY_TIMEOUT_MS)
      });
      if (!res.ok) return;
      const payload = await res.json().catch(() => null);
      const items = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
      const existing = new Set([openaiModel, ...configuredFallbackModels]);
      const candidates = [];
      for (const item of items) {
        const id = String(typeof item === 'string' ? item : item?.id || '').trim();
        if (!id || existing.has(id) || UNSUITABLE_MODEL_RE.test(id)) continue;
        existing.add(id);
        candidates.push(id);
      }
      candidates.sort((a, b) => scoreModelPriority(b) - scoreModelPriority(a));
      discoveredModels = candidates.slice(0, MAX_DISCOVERED_MODELS);
    } catch {
      // Si /models falla o expira, continuar sin modelos extra descubiertos.
    }
  }

  async function translateWithOpenAiCompatible(userPrompt, modelName = openaiModel) {
    const endpoint = `${openaiBaseUrl}/chat/completions`;
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiApiKey}`
      },
      body: JSON.stringify({
        model: modelName,
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (!res.ok) {
      const rawErr = await res.text().catch(() => '');
      const detail = sanitizeErrorDetail(rawErr, openaiApiKey);
      const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
      const err = new Error(`Error HTTP ${res.status} (${modelName})${detail ? `: ${detail}` : ''}`);
      err.status = res.status;
      err.retryAfterMs = retryAfterMs;
      throw err;
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return String(content || '').trim();
  }

  async function translateWithOpenAiFallback(userPrompt) {
    const attempted = new Set();
    let attempts = 0;
    let lastError = null;

    const getOrderedCandidates = () => {
      const seen = new Set();
      const list = [];
      for (const m of [openaiModel, ...configuredFallbackModels, ...discoveredModels]) {
        if (m && !seen.has(m)) {
          seen.add(m);
          list.push(m);
        }
      }
      return list;
    };

    while (attempts < MAX_CANDIDATES_PER_REQUEST) {
      const now = Date.now();
      const nextModel = getOrderedCandidates().find(
        (m) => !attempted.has(m) && (modelCooldowns.get(m) || 0) <= now
      );
      if (!nextModel) break;

      attempted.add(nextModel);
      attempts += 1;

      try {
        return await translateWithOpenAiCompatible(userPrompt, nextModel);
      } catch (err) {
        lastError = err;
        if (isRetryableOpenAiError(err)) {
          const cdMs = Number.isFinite(err.retryAfterMs) ? err.retryAfterMs : DEFAULT_COOLDOWN_MS;
          modelCooldowns.set(nextModel, Date.now() + cdMs);
          console.warn(`[FALLBACK] ${nextModel} -> ${err.message} (pausa ${Math.round(cdMs / 1000)}s)`);

          if (nextModel === openaiModel && !modelsDiscovered) {
            await discoverOpenAiModels();
          }
        } else {
          break;
        }
      }
    }

    if (fallbackGeminiEnabled && (geminiClient || geminiTranslateFn)) {
      const now = Date.now();
      if (now - lastGeminiFallbackLogAt >= GEMINI_FALLBACK_LOG_INTERVAL_MS) {
        lastGeminiFallbackLogAt = now;
        console.warn(`[FALLBACK] freellm en pausa -> traduciendo con Gemini (${geminiModel}).`);
      }
      return await translateWithGemini(userPrompt);
    }

    throw lastError || new Error('Todos los modelos de openai_compatible están en pausa temporalmente.');
  }

  async function translate(sourceText) {
    const cleaned = String(sourceText || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';

    const userPrompt = buildUserPrompt(cleaned, true);
    const translated =
      provider === 'gemini'
        ? await translateWithGemini(userPrompt)
        : await translateWithOpenAiFallback(userPrompt);

    if (translated) {
      contextHistory.push({ src: cleaned, dst: translated });
      if (contextHistory.length > MAX_CONTEXT_ITEMS) {
        contextHistory.shift();
      }
    }
    return translated;
  }

  // Borrador en vivo: NO ensucia contextHistory y NO gasta fallbacks ni Gemini fallback si recibe 429.
  async function translateDraft(sourceText) {
    const cleaned = String(sourceText || '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';

    const userPrompt = buildUserPrompt(cleaned, true);
    if (provider === 'gemini') {
      return await translateWithGemini(userPrompt);
    }
    return await translateWithOpenAiCompatible(userPrompt, openaiModel);
  }

  function reconfigure(next = {}) {
    if (typeof next.targetLangName === 'string' && next.targetLangName.trim()) {
      targetLangName = next.targetLangName.trim();
    }
    if (typeof next.sourceLangName === 'string' && next.sourceLangName.trim()) {
      sourceLangName = next.sourceLangName.trim();
    }
    if (typeof next.translateContext === 'string' && next.translateContext.trim()) {
      translateContext = next.translateContext.trim();
    }
    if (next.customVocabPreset !== undefined) {
      customVocabPreset = normalizeVocabPreset(next.customVocabPreset);
    }
    systemPrompt = buildSystemPrompt({
      sourceLangName,
      targetLangName,
      translateContext,
      customVocabPreset
    });
    contextHistory.length = 0;
  }

  return {
    provider,
    model: provider === 'gemini' ? geminiModel : openaiModel,
    translate,
    translateDraft,
    reconfigure,
    getContextSize: () => contextHistory.length
  };
}
