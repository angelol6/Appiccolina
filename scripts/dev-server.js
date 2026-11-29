const http = require('http');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || process.argv[2] || 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

function readLocalEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath, 'utf8'));
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const env = readLocalEnv();
  const previewDate = (env.ADVENT_PREVIEW_DATE || '').trim();

  if (urlPath === '/__local/advent-days.json') {
    if (!previewDate) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const jsonPath = path.join(ROOT, 'advent-days.json');
    fs.readFile(jsonPath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(data);
    });
    return;
  }

  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(ROOT, relPath);

  if (!fullPath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500);
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    let body = data;

    if (ext === '.html' && path.basename(fullPath) === 'index.html' && previewDate) {
      const injected = `<script>window.__APPICCOLINA_ENV__ = ${JSON.stringify({ ADVENT_PREVIEW_DATE: previewDate })};</script>\n</head>`;
      body = Buffer.from(data.toString('utf8').replace('</head>', injected), 'utf8');
    }

    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  const env = readLocalEnv();
  const preview = (env.ADVENT_PREVIEW_DATE || '').trim();
  console.log(`Appiccolina dev server: http://localhost:${PORT}/`);
  if (preview) {
    console.log(`[Modalità Test attiva] ADVENT_PREVIEW_DATE=${preview}`);
  }
});
