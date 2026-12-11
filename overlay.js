import http from 'node:http';

const OVERLAY_HTML = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Live Translate — Subtítulos en Vivo</title>
  <style>
    :root {
      --es-size: 23px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      background: transparent;
      overflow: hidden;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      color: #ffffff;
    }
    #stage {
      position: fixed;
      inset: 0;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      align-items: center;
      padding: 18px 28px;
      pointer-events: none;
    }
    #status {
      align-self: flex-end;
      font-size: 12px;
      letter-spacing: 0.04em;
      color: rgba(241, 245, 249, 0.82);
      background: rgba(15, 23, 42, 0.58);
      border: 1px solid rgba(148, 163, 184, 0.22);
      border-radius: 999px;
      padding: 4px 10px;
      margin-bottom: 10px;
      opacity: 1;
      transition: opacity 400ms ease;
    }
    #status.hidden {
      opacity: 0;
    }
    #captions {
      width: min(1080px, 94vw);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      opacity: 1;
      transition: opacity 600ms ease;
    }
    #captions.faded {
      opacity: 0;
    }
    .line {
      max-width: 100%;
      background: transparent;
      padding: 2px 10px;
      text-align: center;
      animation: fadeIn 180ms ease-out;
    }
    body.has-box .line {
      background: rgba(8, 12, 22, 0.58);
      border-radius: 10px;
      padding: 8px 18px;
    }
    .line-es {
      font-size: var(--es-size, 23px);
      font-weight: 800;
      line-height: 1.28;
      color: #ffffff;
      text-align: center;
      text-shadow:
        -2px -2px 0 #000000,
         0px -2px 0 #000000,
         2px -2px 0 #000000,
        -2px  0px 0 #000000,
         2px  0px 0 #000000,
        -2px  2px 0 #000000,
         0px  2px 0 #000000,
         2px  2px 0 #000000,
         0px  4px 10px rgba(0, 0, 0, 0.92);
    }
    .line-ko {
      margin-top: 3px;
      font-size: 16px;
      font-weight: 600;
      color: rgba(226, 232, 240, 0.92);
      text-align: center;
      text-shadow:
        -1px -1px 0 #000000,
         0px -1px 0 #000000,
         1px -1px 0 #000000,
        -1px  0px 0 #000000,
         1px  0px 0 #000000,
        -1px  1px 0 #000000,
         0px  1px 0 #000000,
         1px  1px 0 #000000,
         0px  2px 6px rgba(0, 0, 0, 0.85);
    }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
  </style>
</head>
<body>
  <div id="stage">
    <div id="status">Conectando...</div>
    <div id="captions"></div>
  </div>
  <script>
    (function () {
      const params = new URLSearchParams(window.location.search);
      const showBox = params.get('box') === '1';
      const showSource = params.get('ko') === '1';
      const alwaysShowStatus = params.get('status') === '1';
      const persistCaptions = params.get('persist') === '1';
      const rawLines = params.get('lines');
      const parsedLines = rawLines !== null && rawLines.trim() !== '' ? Number(rawLines) : NaN;
      const MAX_LINES = Number.isInteger(parsedLines)
        ? Math.min(3, Math.max(1, parsedLines))
        : 1;
      const rawSize = params.get('size');
      const parsedSize = rawSize !== null && rawSize.trim() !== '' ? Number(rawSize) : NaN;
      if (Number.isFinite(parsedSize)) {
        const clampedSize = Math.min(36, Math.max(20, Math.round(parsedSize)));
        document.documentElement.style.setProperty('--es-size', clampedSize + 'px');
      }
      const SILENCE_FADE_MS = 10000;
      const STATUS_HIDE_MS = 2500;

      if (showBox) {
        document.body.classList.add('has-box');
      }

      const statusEl = document.getElementById('status');
      const captionsEl = document.getElementById('captions');

      let statusHideTimer = null;
      let silenceTimer = null;
      let queueTimer = null;
      const captionQueue = [];

      function splitLongSegment(segment, maxChars) {
        const parts = [];
        let remaining = segment.trim();
        while (remaining.length > maxChars) {
          const slice = remaining.slice(0, maxChars + 1);
          let cut = -1;
          const minPreferred = Math.floor(maxChars * 0.4);
          for (let i = slice.length - 1; i >= minPreferred; i -= 1) {
            if (
              (slice[i] === ',' || slice[i] === ';' || slice[i] === ':') &&
              (i + 1 >= slice.length || slice[i + 1] === ' ')
            ) {
              cut = i + 1;
              break;
            }
          }
          if (cut === -1) {
            cut = slice.lastIndexOf(' ');
          }
          if (cut <= 0) {
            cut = maxChars;
          }
          parts.push(remaining.slice(0, cut).trim());
          remaining = remaining.slice(cut).trim();
        }
        if (remaining) {
          parts.push(remaining);
        }
        return parts;
      }

      function splitIntoSubtitleChunks(text, maxChars = 145) {
        const cleaned = String(text || '').replace(/\\s+/g, ' ').trim();
        if (!cleaned) return [];
        if (cleaned.length <= maxChars) return [cleaned];

        const sentences = cleaned.split(/(?<=[.!?…])\\s+/).filter(Boolean);
        const atomic = [];
        for (let i = 0; i < sentences.length; i += 1) {
          const s = sentences[i].trim();
          if (!s) continue;
          if (s.length <= maxChars) {
            atomic.push(s);
          } else {
            const subParts = splitLongSegment(s, maxChars);
            for (let j = 0; j < subParts.length; j += 1) {
              atomic.push(subParts[j]);
            }
          }
        }

        const chunks = [];
        let current = '';
        for (let i = 0; i < atomic.length; i += 1) {
          const piece = atomic[i];
          if (!current) {
            current = piece;
          } else if (current.length + 1 + piece.length <= maxChars) {
            current = current + ' ' + piece;
          } else {
            chunks.push(current);
            current = piece;
          }
        }
        if (current) {
          chunks.push(current);
        }
        return chunks;
      }

      function isConnectedStatus(text) {
        const lower = String(text || '').toLowerCase();
        if (lower.includes('reconect') || lower.includes('conectando')) {
          return false;
        }
        return lower.includes('escuchando') || lower.includes('conectado');
      }

      function setStatus(text) {
        statusEl.textContent = text;
        if (statusHideTimer) {
          clearTimeout(statusHideTimer);
          statusHideTimer = null;
        }
        statusEl.classList.remove('hidden');

        if (!alwaysShowStatus && isConnectedStatus(text)) {
          statusHideTimer = setTimeout(function () {
            statusEl.classList.add('hidden');
            statusHideTimer = null;
          }, STATUS_HIDE_MS);
        }
      }

      function clearSilenceTimer() {
        if (silenceTimer) {
          clearTimeout(silenceTimer);
          silenceTimer = null;
        }
        captionsEl.classList.remove('faded');
      }

      function resetSilenceTimer() {
        clearSilenceTimer();
        if (!persistCaptions) {
          silenceTimer = setTimeout(function () {
            captionsEl.classList.add('faded');
            silenceTimer = null;
          }, SILENCE_FADE_MS);
        }
      }

      function renderSubtitle(chunk) {
        const card = document.createElement('div');
        card.className = 'line';

        const esEl = document.createElement('div');
        esEl.className = 'line-es';
        esEl.textContent = chunk.es || '';
        card.appendChild(esEl);

        if (showSource && chunk.ko) {
          const koEl = document.createElement('div');
          koEl.className = 'line-ko';
          koEl.textContent = chunk.ko;
          card.appendChild(koEl);
        }

        captionsEl.appendChild(card);
        while (captionsEl.children.length > MAX_LINES) {
          captionsEl.removeChild(captionsEl.firstChild);
        }
      }

      function processQueue() {
        if (queueTimer) return;
        if (captionQueue.length === 0) {
          resetSilenceTimer();
          return;
        }

        const chunk = captionQueue.shift();
        clearSilenceTimer();
        renderSubtitle(chunk);

        const displayMs = captionQueue.length >= 4
          ? Math.min(2200, Math.max(1500, chunk.es.length * 20))
          : Math.min(4600, Math.max(2400, chunk.es.length * 32));

        queueTimer = setTimeout(function () {
          queueTimer = null;
          if (captionQueue.length > 0) {
            processQueue();
          } else {
            resetSilenceTimer();
          }
        }, displayMs);
      }

      function enqueueSubtitle(payload) {
        const chunks = splitIntoSubtitleChunks(payload && payload.es);
        if (chunks.length === 0) return;

        for (let i = 0; i < chunks.length; i += 1) {
          captionQueue.push({
            es: chunks[i],
            ko: i === 0 ? String((payload && payload.ko) || '') : ''
          });
        }

        if (captionQueue.length > 8) {
          captionQueue.splice(0, captionQueue.length - 5);
        }

        processQueue();
      }

      const source = new EventSource('/events');
      source.onopen = function () {
        setStatus('Live Translate · Escuchando');
      };
      source.onerror = function () {
        setStatus('Reconectando overlay...');
      };
      source.addEventListener('subtitle', function (event) {
        try {
          const data = JSON.parse(event.data);
          enqueueSubtitle(data);
        } catch (_) {}
      });
      source.addEventListener('status', function (event) {
        try {
          const data = JSON.parse(event.data);
          if (data && typeof data.text === 'string') {
            setStatus(data.text);
          }
        } catch (_) {}
      });
    })();
  </script>
</body>
</html>`;

export function startOverlayServer({ host = '127.0.0.1', port = 3845 } = {}) {
  const safeHost = '127.0.0.1';
  const parsedPort = Number(port);
  const safePort = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 3845;
  const clients = new Set();
  let seq = 0;

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];

    if (reqPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, clients: clients.size }));
      return;
    }

    if (reqPath === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write('retry: 2000\n\n');
      clients.add(res);
      req.on('close', () => {
        clients.delete(res);
      });
      return;
    }

    if (reqPath === '/' || reqPath === '/index.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(OVERLAY_HTML);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  const keepAliveTimer = setInterval(() => {
    for (const client of clients) {
      client.write(': ping\n\n');
    }
  }, 20000);
  keepAliveTimer.unref();

  function sendEvent(eventName, payload) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of clients) {
      client.write(frame);
    }
  }

  function broadcastSubtitle({ ko, es }) {
    seq += 1;
    sendEvent('subtitle', {
      id: seq,
      ko: String(ko || ''),
      es: String(es || ''),
      ts: Date.now()
    });
  }

  function broadcastStatus(text) {
    sendEvent('status', { text: String(text || '') });
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(safePort, safeHost, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : safePort;
      const url = `http://${safeHost}:${boundPort}`;
      resolve({
        url,
        broadcastSubtitle,
        broadcastStatus,
        close: () =>
          new Promise((done) => {
            clearInterval(keepAliveTimer);
            for (const client of clients) {
              client.end();
            }
            clients.clear();
            server.close(() => done());
          })
      });
    });
  });
}
