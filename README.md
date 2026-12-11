# Live Translate

> **[Leer en Español (README.es.md)](README.es.md)**

Sentence-by-sentence live subtitles for streams, videos, and OBS Studio.

Captures real-time audio via DirectShow (`FFmpeg` + `VB-Audio Virtual Cable`), streams transcription using the **Gemini Live API** (`gemini-transcribe-live-1`), translates each sentence through a decoupled translator module (`gemini` or any `openai_compatible` endpoint with automatic fallback), and serves a transparent OBS overlay built with **0 `innerHTML`** (`createElement` + `textContent` only).

## Key Features

- **Sentence-by-sentence streaming**: combines agile end-of-speech detection (VAD) with incremental sentence extraction from interim transcription (`interimInputTranscription`), so you do not have to wait for a long speech to finish.
- **Overlay reading queue**: splits long paragraphs into readable blocks (`splitIntoSubtitleChunks`) and paces screen time for comfortable reading without cluttering the stream.
- **Decoupled translator**: supports Gemini (`v1beta`) and `openai_compatible` providers with model rotation and automatic fallback to Gemini on `429` rate limits.
- **Safe overlay (`0 innerHTML`)**: served exclusively on `127.0.0.1` over Server-Sent Events (`/events`), with no HTML injection.
- **Multi-language & optional glossary**: configurable via environment variables for any language pair, with an optional vocabulary preset for Lost Ark (`CUSTOM_VOCAB_PRESET=lostark` or `none`).

## Requirements

- **Node.js 20+**
- **FFmpeg** available in your system `PATH`
- **VB-Audio Virtual Cable** (`CABLE Output (VB-Audio Virtual Cable)` device on Windows)
- **Free Google AI Studio API key** (`GEMINI_API_KEY`)

## Quick Setup (4 Steps)

1. Clone the repository:
   ```bash
   git clone https://github.com/lCku/live-translate-lcku.git
   cd live-translate-lcku
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create your local config file from the template:
   ```cmd
   copy .env.example .env
   ```
   Open `.env` and add your `GEMINI_API_KEY` (and adjust `AUDIO_DEVICE` if you use another capture device).
4. Start the app:
   ```bash
   npm start
   ```
   On Windows you can also double-click `Iniciar-Live-Translate.bat`.

## Changing Source and Target Languages

Edit the language variables in your `.env` file.

**Example: Korean to Spanish (default)**
```env
SOURCE_LANG=ko-KR
SOURCE_LANG_NAME=Korean
TARGET_LANG_NAME=español
CUSTOM_VOCAB_PRESET=lostark
```

**Example: Korean to English (ideal for English streams)**
```env
SOURCE_LANG=ko-KR
SOURCE_LANG_NAME=Korean
TARGET_LANG_NAME=English
CUSTOM_VOCAB_PRESET=lostark
```

> If you want to translate general content outside Lost Ark, set `CUSTOM_VOCAB_PRESET=none`.

## OBS Studio Setup (Browser Source)

1. In OBS, add a **Browser Source**.
2. Set the following values:
   - **URL**: `http://127.0.0.1:3845`
   - **Width**: `1200`
   - **Height**: `280`
3. Optional URL parameters (combine with `&`, e.g. `http://127.0.0.1:3845/?ko=1&size=24&box=1`):
   - `?ko=1` — Also shows the original source text below the translation.
   - `?size=23` — Sets translation font size (allowed range: `20` to `36`, default `23`).
   - `?box=1` — Adds a subtle semi-transparent background behind subtitles.
   - `?lines=2` — Maximum visible subtitle blocks at once (`1` to `3`, default `1`).
   - `?persist=1` — Disables auto fade-out after 10 seconds of silence.
   - `?status=1` — Keeps the connection status badge visible.

## Security & Privacy

- `.env` is listed in `.gitignore` so local keys and configuration are never committed.
- Never share your `.env` file or expose your `GEMINI_API_KEY` in screenshots or commits.
- The overlay server binds exclusively to `127.0.0.1` and renders all text using `textContent`.

## Usage Notes & Current Status (V2)

- **Built for live comprehension:** During fast-paced broadcasts (such as Korean streams with gaming jargon), a few seconds of latency or an occasional rough phrase can happen; the goal is to follow the live event smoothly without losing context.
- **Verified testing:** V2 was tested locally against real live broadcasts using VB-Audio Virtual Cable capture, streaming transcription, and OBS overlay rendering, alongside automated smoke checks.
- **Open to improvements:** Issues, latency suggestions, and glossary tweaks are welcome.

---

**Author:** Jose Marmol (`lCku`)
