const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const APPSTATE_PATH = path.join(__dirname, 'appstate.json');
const BACKUP_PATH = path.join(__dirname, 'appstate.json.bak');

function readAppState() {
  if (!fs.existsSync(APPSTATE_PATH)) return [];
  const parsed = JSON.parse(fs.readFileSync(APPSTATE_PATH, 'utf8'));
  return Array.isArray(parsed) ? parsed : [];
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/cookie-status') {
    try {
      const list = readAppState();
      const cUser = list.find((item) => item && item.key === 'c_user');
      const stat = fs.existsSync(APPSTATE_PATH) ? fs.statSync(APPSTATE_PATH) : null;
      return sendJson(res, 200, {
        configured: list.length > 0,
        count: list.length,
        uid: cUser && cUser.value ? String(cUser.value) : null,
        uptimeSec: Math.floor(process.uptime()),
        updatedAt: stat ? stat.mtime.toISOString().slice(11, 19) : null
      });
    } catch {
      return sendJson(res, 500, { error: 'تعذر قراءة appstate.json' });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/cookies') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const raw = typeof payload.raw === 'string' ? payload.raw.trim() : '';
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          return sendJson(res, 400, { error: 'يجب لصق مصفوفة JSON صالحة للكوكيز.' });
        }
        const keys = new Set(parsed.map((x) => x && x.key));
        if (!keys.has('c_user') || !keys.has('xs')) {
          return sendJson(res, 400, { error: 'الكوكيز ناقصة (مطلوب c_user و xs).' });
        }
        if (fs.existsSync(APPSTATE_PATH)) fs.copyFileSync(APPSTATE_PATH, BACKUP_PATH);
        fs.writeFileSync(APPSTATE_PATH, JSON.stringify(parsed, null, 2), 'utf8');
        return sendJson(res, 200, { ok: true, count: parsed.length });
      } catch {
        return sendJson(res, 400, { error: 'صيغة JSON غير صحيحة.' });
      }
    });
    return;
  }

  const filePath = path.join(PUBLIC_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const ext = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8'
  };
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Rose Oriana Panel running on http://0.0.0.0:${PORT}`);
});
