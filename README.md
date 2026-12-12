# Live Translate V3

> **[Leer en Español (README.es.md)](README.es.md)**

Sentence-by-sentence live subtitles for streams, videos, and OBS Studio — now with a native Windows desktop app.

V3 captures real-time audio natively through **WASAPI Loopback** (no virtual cable required by default), streams transcription using the **Gemini Live API** (`gemini-transcribe-live-1`), translates each sentence through a decoupled translator module (`gemini` or any `openai_compatible` endpoint with automatic fallback), and serves a transparent OBS overlay built with **0 `innerHTML`** (`createElement` + `textContent` only). A `.NET 8` / WPF desktop app wraps everything with power on/off, secure API Key storage, an audio device picker, and a floating click-through subtitle window.

## Key Features

- **Native Windows desktop app (`.NET 8` / WPF)** in `native/LiveTranslateApp`: start/stop the pipeline, save your API Key securely to `.env`, pick the audio capture device, choose languages and glossary, and toggle the `LIVE_DRAFT` switch — all from one window.
- **Floating subtitle window**: a transparent, always-on-top (`Topmost`) window that is click-through via `WS_EX_TRANSPARENT`, with a Mover / Bloquear (move / lock) mode to reposition it over anything.
- **Native WASAPI Loopback capture** (`native/WasapiCapture`, `.NET 8`, 0 NuGets): captures the Windows output device directly and streams 16 kHz mono `s16le` to the pipeline — no VB-Cable needed by default. Set `AUDIO_MODE=wasapi` (default) or `AUDIO_MODE=dshow`; keep `dshow` optional to isolate the browser when a voice call is also playing.
- **Sentence-by-sentence streaming**: combines agile end-of-speech detection (VAD) with incremental sentence extraction from interim transcription (`interimInputTranscription`), so you do not have to wait for a long speech to finish.
- **Overlay reading queue**: splits long paragraphs into readable blocks (`splitIntoSubtitleChunks`) and paces screen time for comfortable reading without cluttering the stream.
- **Decoupled translator**: supports Gemini (`v1beta`) and `openai_compatible` providers with model rotation and automatic fallback to Gemini on `429` rate limits.
- **Anti-`429` defaults**: `BATCH_WINDOW_MS=1500`, `MIN_TRANSLATE_INTERVAL_MS=2200`, and `LIVE_DRAFT=false` ship as safe defaults to keep request rates low out of the box.
- **Bilingual glossaries**: `CUSTOM_VOCAB_PRESET=none | lostark | loaon` (ES / EN) for game-specific vocabulary.
- **Safe overlay (`0 innerHTML`)**: served exclusively on `127.0.0.1` over Server-Sent Events (`/events`), with a local config API (`GET` / `POST /config`).
- **Automated test suite**: `npm test` runs the Node test runner (`6/6 PASS`).

## Requirements

- **Node.js 20+**
- **.NET 8 SDK** (only needed to build the native `LiveTranslateApp` and `WasapiCapture` binaries; `Iniciar-App.bat` builds the app on first launch)
- **Windows 10/11** (WASAPI Loopback and the WPF app are Windows-only)
- **Free Google AI Studio API key** (`GEMINI_API_KEY`)
- Optional: **FFmpeg** available in your system `PATH` and **VB-Audio Virtual Cable** — only for `AUDIO_MODE=dshow`

## Quick Launch

1. Clone the repository:
   ```bash
   git clone https://github.com/lCku/live-translate-lcku.git
   cd live-translate-lcku
   ```
2. Run the environment check:
   ```cmd
   Setup-Check.bat
   ```
   It verifies Node.js, .NET SDK, FFmpeg (optional), `node_modules`, and whether the native `WasapiCapture.exe` and `LiveTranslateApp.exe` are built.
3. Install dependencies if missing:
   ```bash
   npm install
   ```
4. Launch the native app:
   ```cmd
   Iniciar-App.bat
   ```
   It builds `native/LiveTranslateApp` on first run and starts the WPF window, where you can paste your API Key, pick the audio device, and press power on.

> Prefer the terminal? Create your config with `copy .env.example .env`, add your `GEMINI_API_KEY`, and run `npm start`.

## Audio Modes

| Mode | Setting | Notes |
| --- | --- | --- |
| **WASAPI Loopback** (default) | `AUDIO_MODE=wasapi` | Captures the Windows output device directly. No virtual cable needed. Optional device via `WASAPI_DEVICE_ID` (default playback device when empty). |
| **DirectShow** | `AUDIO_MODE=dshow` | Uses `FFmpeg` + `VB-Audio Virtual Cable` (`AUDIO_DEVICE`). Handy to isolate only the browser audio when a voice call is also playing. |

## Changing Source and Target Languages

Pick languages in the desktop app, or edit the language variables in your `.env` file.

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

## Floating Subtitle Window

The desktop app spawns a transparent, always-on-top subtitle window that renders text with `textContent`.

- **`Topmost`**: stays above other windows during gameplay or streams.
- **Click-through (`WS_EX_TRANSPARENT`)**: mouse and keyboard input pass straight through to the window below.
- **Mover / Bloquear**: toggle between a move mode to place the subtitles and a locked mode where the window ignores the cursor.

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

## Local Config API

The overlay server exposes `GET /config` and `POST /config` on `127.0.0.1` for the desktop app, with input validation and `0 innerHTML` rendering.

## Security & Privacy

- `.env` is listed in `.gitignore` so local keys and configuration are never committed; `bin/` and `obj/` build outputs are ignored too.
- The desktop app stores your API Key locally in `.env` inside the project folder.
- Never share your `.env` file or expose your `GEMINI_API_KEY` in screenshots or commits.
- The overlay server binds exclusively to `127.0.0.1` and renders all text using `textContent`.

## Usage Notes & Current Status (V3)

- **Built for live comprehension:** During fast-paced broadcasts (such as Korean streams with gaming jargon), a few seconds of latency or an occasional rough phrase can happen; the goal is to follow the live event smoothly without losing context.
- **Verified testing:** V3 was tested locally with native WASAPI Loopback capture, streaming transcription, the WPF desktop app, and OBS overlay rendering, alongside an automated suite (`npm test` → `6/6 PASS`).
- **Open to improvements:** Issues, latency suggestions, and glossary tweaks are welcome.

---

**Author:** Jose Marmol (`lCku`)
