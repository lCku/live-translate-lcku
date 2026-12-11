# Live Translate

> **[Read in English (README.md)](README.md)**

Subtítulos en vivo oración por oración para streams, videos y OBS Studio.

Captura el audio en tiempo real mediante DirectShow (`FFmpeg` + `VB-Audio Virtual Cable`), lo transcribe en streaming con **Gemini Live API** (`gemini-transcribe-live-1`), traduce cada frase a través de un módulo traductor desacoplado (`gemini` o cualquier endpoint `openai_compatible` con respaldo automático) y sirve un overlay transparente para OBS construido con **0 `innerHTML`** (únicamente `createElement` + `textContent`).

## Características principales

- **Streaming oración por oración**: combina detección de fin de habla ágil (VAD) con extracción incremental de oraciones desde la transcripción parcial (`interimInputTranscription`), evitando esperar a que termine un discurso largo.
- **Cola lectora en el overlay**: divide párrafos largos en bloques legibles (`splitIntoSubtitleChunks`) y regula el tiempo en pantalla para una lectura cómoda sin saturar el stream.
- **Traductor desacoplado**: soporta Gemini (`v1beta`) y proveedores `openai_compatible` con rotación de modelos y respaldo automático a Gemini en caso de límites `429`.
- **Overlay seguro (`0 innerHTML`)**: servido únicamente en `127.0.0.1` mediante Server-Sent Events (`/events`), sin inyección HTML.
- **Multilenguaje y glosario opcional**: configurable por variables de entorno para cualquier par de idiomas, con preset opcional de vocabulario para Lost Ark (`CUSTOM_VOCAB_PRESET=lostark` o `none`).

## Requisitos

- **Node.js 20+**
- **FFmpeg** disponible en el `PATH` del sistema
- **VB-Audio Virtual Cable** (dispositivo `CABLE Output (VB-Audio Virtual Cable)` en Windows)
- **API Key gratuita de Google AI Studio** (`GEMINI_API_KEY`)

## Instalación en 4 pasos

1. Clona el repositorio:
   ```bash
   git clone https://github.com/lCku/live-translate-lcku.git
   cd live-translate-lcku
   ```
2. Instala las dependencias:
   ```bash
   npm install
   ```
3. Crea tu archivo de configuración local a partir de la plantilla:
   ```cmd
   copy .env.example .env
   ```
   Abre `.env` y coloca tu `GEMINI_API_KEY` (y ajusta `AUDIO_DEVICE` si usas otro dispositivo de captura).
4. Inicia la aplicación:
   ```bash
   npm start
   ```
   En Windows también puedes hacer doble clic en `Iniciar-Live-Translate.bat`.

## Cambiar idioma origen y destino

Edita las variables de idioma en tu archivo `.env`.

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

## Seguridad y privacidad

- El archivo `.env` está incluido en `.gitignore` para evitar subir claves o configuraciones locales al repositorio.
- Nunca compartas tu archivo `.env` ni expongas tu `GEMINI_API_KEY` en capturas o commits.
- El servidor del overlay escucha exclusivamente en `127.0.0.1` y renderiza todo el texto con `textContent`.

## Notas de uso y estado actual (V2)

- **Pensado para comprensión en vivo:** En eventos hablados rápido (como transmisiones en coreano con jerga de juego) puede existir un ligero desfase de segundos o alguna frase imprecisa; el objetivo es seguir el hilo en tiempo real sin perder contexto.
- **Pruebas verificadas:** Esta versión (V2) fue probada en entorno local sobre transmisiones reales con captura vía VB-Audio Virtual Cable, transcripción por streaming y overlay en OBS, además de tests automatizados del flujo.
- **Abierto a mejoras:** El proyecto sigue evolucionando; cualquier issue, sugerencia de latencia o ajuste de glosario es bienvenido.

---

**Autor:** Jose Marmol (`lCku`)
