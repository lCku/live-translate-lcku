# Live Translate V3

> **[Read in English (README.md)](README.md)**

Subtítulos en vivo oración por oración para streams, videos y OBS Studio — ahora con una app nativa de escritorio para Windows.

V3 captura el audio en tiempo real de forma nativa mediante **WASAPI Loopback** (sin necesidad de cable virtual por defecto), lo transcribe en streaming con **Gemini Live API** (`gemini-transcribe-live-1`), traduce cada frase a través de un módulo traductor desacoplado (`gemini` o cualquier endpoint `openai_compatible` con respaldo automático) y sirve un overlay transparente para OBS construido con **0 `innerHTML`** (únicamente `createElement` + `textContent`). Una app de escritorio en `.NET 8` / WPF envuelve todo con encendido/apagado, guardado seguro de la API Key, selector de dispositivo de audio y una ventana flotante click-through.

## Características principales

- **App nativa de escritorio Windows (`.NET 8` / WPF)** en `native/LiveTranslateApp`: encender/apagar el flujo, guardar la API Key de forma segura en `.env`, elegir el dispositivo de audio, seleccionar idiomas y glosario, y activar el switch `LIVE_DRAFT`, todo desde una sola ventana.
- **Ventana flotante de subtítulos**: una ventana transparente y siempre visible (`Topmost`) que es click-through mediante `WS_EX_TRANSPARENT`, con modo Mover / Bloquear para ubicarla sobre cualquier cosa.
- **Captura nativa WASAPI Loopback** (`native/WasapiCapture`, `.NET 8`, 0 NuGets): captura el dispositivo de salida de Windows y entrega `s16le` mono a 16 kHz al flujo — sin VB-Cable por defecto. Usa `AUDIO_MODE=wasapi` (por defecto) o `AUDIO_MODE=dshow`; deja `dshow` como opción para aislar el navegador si además hay una llamada de voz.
- **Streaming oración por oración**: combina detección de fin de habla ágil (VAD) con extracción incremental de oraciones desde la transcripción parcial (`interimInputTranscription`), evitando esperar a que termine un discurso largo.
- **Cola lectora en el overlay**: divide párrafos largos en bloques legibles (`splitIntoSubtitleChunks`) y regula el tiempo en pantalla para una lectura cómoda sin saturar el stream.
- **Traductor desacoplado**: soporta Gemini (`v1beta`) y proveedores `openai_compatible` con rotación de modelos y respaldo automático a Gemini en caso de límites `429`.
- **Defaults anti-`429`**: `BATCH_WINDOW_MS=1500`, `MIN_TRANSLATE_INTERVAL_MS=2200` y `LIVE_DRAFT=false` vienen como valores seguros para mantener baja la tasa de peticiones desde el inicio.
- **Glosarios bilingües**: `CUSTOM_VOCAB_PRESET=none | lostark | loaon` (ES / EN) para vocabulario específico de juego.
- **Overlay seguro (`0 innerHTML`)**: servido únicamente en `127.0.0.1` mediante Server-Sent Events (`/events`), con API local de configuración (`GET` / `POST /config`).
- **Suite de pruebas automatizada**: `npm test` ejecuta el test runner de Node (`6/6 PASS`).

## Requisitos

- **Node.js 20+**
- **.NET 8 SDK** (solo necesario para compilar los binarios nativos `LiveTranslateApp` y `WasapiCapture`; `Iniciar-App.bat` compila la app en el primer arranque)
- **Windows 10/11** (WASAPI Loopback y la app WPF son exclusivos de Windows)
- **API Key gratuita de Google AI Studio** (`GEMINI_API_KEY`)
- Opcional: **FFmpeg** disponible en el `PATH` y **VB-Audio Virtual Cable**, solo para `AUDIO_MODE=dshow`

## Lanzamiento rápido

1. Clona el repositorio:
   ```bash
   git clone https://github.com/lCku/live-translate-lcku.git
   cd live-translate-lcku
   ```
2. Ejecuta la verificación previa del entorno:
   ```cmd
   Setup-Check.bat
   ```
   Comprueba Node.js, .NET SDK, FFmpeg (opcional), `node_modules`, y si los binarios nativos `WasapiCapture.exe` y `LiveTranslateApp.exe` están compilados.
3. Instala las dependencias si faltan:
   ```bash
   npm install
   ```
4. Inicia la app nativa:
   ```cmd
   Iniciar-App.bat
   ```
   Compila `native/LiveTranslateApp` en el primer arranque y abre la ventana WPF, donde puedes pegar tu API Key, elegir el dispositivo de audio y encender.

> ¿Prefieres la terminal? Crea tu configuración con `copy .env.example .env`, agrega tu `GEMINI_API_KEY` y ejecuta `npm start`.

## Modos de audio

| Modo | Ajuste | Notas |
| --- | --- | --- |
| **WASAPI Loopback** (por defecto) | `AUDIO_MODE=wasapi` | Captura el dispositivo de salida de Windows directamente. No requiere cable virtual. Dispositivo opcional con `WASAPI_DEVICE_ID` (usa el predeterminado si está vacío). |
| **DirectShow** | `AUDIO_MODE=dshow` | Usa `FFmpeg` + `VB-Audio Virtual Cable` (`AUDIO_DEVICE`). Útil para aislar solo el audio del navegador cuando además hay una llamada de voz. |

## Cambiar idioma origen y destino

Elige los idiomas en la app de escritorio, o edita las variables de idioma en tu archivo `.env`.

**Ejemplo: Coreano a Español (por defecto)**
```env
SOURCE_LANG=ko-KR
SOURCE_LANG_NAME=Korean
TARGET_LANG_NAME=español
CUSTOM_VOCAB_PRESET=lostark
```

**Ejemplo: Coreano a Inglés (ideal para compartir en streams en inglés)**
```env
SOURCE_LANG=ko-KR
SOURCE_LANG_NAME=Korean
TARGET_LANG_NAME=English
CUSTOM_VOCAB_PRESET=lostark
```

> Si vas a traducir contenido general fuera de Lost Ark, cambia `CUSTOM_VOCAB_PRESET=none`.

## Ventana flotante de subtítulos

La app de escritorio abre una ventana de subtítulos transparente y siempre visible que renderiza el texto con `textContent`.

- **`Topmost`**: se mantiene por encima de otras ventanas durante el juego o el stream.
- **Click-through (`WS_EX_TRANSPARENT`)**: el mouse y el teclado pasan directamente a la ventana de abajo.
- **Mover / Bloquear**: alterna entre un modo para ubicar los subtítulos y un modo bloqueado donde la ventana ignora el cursor.

## Configuración en OBS Studio (Browser Source)

1. En OBS, agrega una fuente **Navegador (Browser Source)**.
2. Configura los siguientes valores:
   - **URL**: `http://127.0.0.1:3845`
   - **Ancho (Width)**: `1200`
   - **Alto (Height)**: `280`
3. Parámetros opcionales en la URL (se pueden combinar con `&`, por ejemplo `http://127.0.0.1:3845/?ko=1&size=24&box=1`):
   - `?ko=1` — Muestra también el texto original debajo de la traducción.
   - `?size=23` — Ajusta el tamaño de fuente de la traducción (rango permitido: `20` a `36`, por defecto `23`).
   - `?box=1` — Agrega un fondo semitransparente detrás del subtítulo.
   - `?lines=2` — Cantidad máxima de bloques visibles simultáneamente (`1` a `3`, por defecto `1`).
   - `?persist=1` — Desactiva el auto-desvanecimiento tras 10 segundos de silencio.
   - `?status=1` — Mantiene visible la etiqueta de estado de conexión.

## API local de configuración

El servidor del overlay expone `GET /config` y `POST /config` en `127.0.0.1` para la app de escritorio, con validación de entrada y renderizado `0 innerHTML`.

## Seguridad y privacidad

- El archivo `.env` está incluido en `.gitignore` para evitar subir claves o configuraciones locales; las salidas de compilación `bin/` y `obj/` también se ignoran.
- La app de escritorio guarda tu API Key localmente en `.env` dentro de la carpeta del proyecto.
- Nunca compartas tu archivo `.env` ni expongas tu `GEMINI_API_KEY` en capturas o commits.
- El servidor del overlay escucha exclusivamente en `127.0.0.1` y renderiza todo el texto con `textContent`.

## Notas de uso y estado actual (V3)

- **Pensado para comprensión en vivo:** En eventos hablados rápido (como transmisiones en coreano con jerga de juego) puede existir un ligero desfase de segundos o alguna frase imprecisa; el objetivo es seguir el hilo en tiempo real sin perder contexto.
- **Pruebas verificadas:** V3 fue probada en entorno local con captura nativa WASAPI Loopback, transcripción por streaming, la app de escritorio WPF y overlay en OBS, además de una suite automatizada (`npm test` → `6/6 PASS`).
- **Abierto a mejoras:** El proyecto sigue evolucionando; cualquier issue, sugerencia de latencia o ajuste de glosario es bienvenido.

---

**Autor:** Jose Marmol (`lCku`)
