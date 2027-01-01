const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const APPSTATE_PATH = path.join(__dirname, 'appstate.json');
const BACKUP_PATH = path.join(__dirname, 'appstate.json.bak');

const DEV_CODE = process.env.DEV_REF_CODE || '/Asay@si2027';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(24).toString('hex');

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function getSession(req) {
  const cookies = parseCookies(req);
  return verifyToken(cookies.oriana_session);
}

function readAppState() {
  if (!fs.existsSync(APPSTATE_PATH)) return [];
  const parsed = JSON.parse(fs.readFileSync(APPSTATE_PATH, 'utf8'));
  return Array.isArray(parsed) ? parsed : [];
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let raw = '';
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function formatUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return `${d}ي ${h}س ${m}د ${s}ث`;
}

let botProc = null;
let botStatus = 'stopped';
let botLogs = [];

function pushLog(line) {
  botLogs.push(`[${new Date().toISOString().slice(11, 19)}] ${String(line).trim()}`);
  if (botLogs.length > 120) botLogs.shift();
}

function startBot() {
  if (!fs.existsSync(path.join(__dirname, 'index.js'))) {
    botStatus = 'missing_index';
    pushLog('index.js غير موجود');
    return { ok: false, status: botStatus };
  }
  if (botProc && !botProc.killed) {
    return { ok: true, status: 'running', pid: botProc.pid };
  }
  botStatus = 'starting';
  pushLog('تشغيل index.js...');
  botProc = spawn('node', ['index.js'], { cwd: __dirname, env: process.env });
  botStatus = 'running';
  botProc.stdout.on('data', (d) => pushLog(d.toString()));
  botProc.stderr.on('data', (d) => pushLog('ERR: ' + d.toString()));
  botProc.on('exit', (codeExit) => {
    botStatus = 'stopped';
    botProc = null;
    pushLog(`توقف index.js (code ${codeExit})`);
  });
  return { ok: true, status: 'running', pid: botProc.pid };
}

function stopBot() {
  if (botProc && !botProc.killed) {
    botProc.kill('SIGTERM');
    botStatus = 'stopping';
    pushLog('إيقاف index.js...');
    return { ok: true, status: 'stopping' };
  }
  botStatus = 'stopped';
  return { ok: true, status: 'stopped' };
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const session = getSession(req);

  if (req.method === 'GET' && urlPath === '/api/session') {
    return sendJson(res, 200, {
      authenticated: Boolean(session),
      role: session?.role || null,
      provider: session?.provider || null,
      label: session?.label || null
    });
  }

  if (req.method === 'POST' && urlPath === '/api/auth/login') {
    try {
      const body = JSON.parse((await readBody(req, 16 * 1024)) || '{}');
      const devCode = typeof body.devCode === 'string' ? body.devCode.trim() : '';
      const provider = ['google', 'facebook', 'discord', 'dev'].includes(body.provider)
        ? body.provider
        : 'dev';

      let role = 'guest';
      let label = 'مستخدم';

      if (devCode) {
        if (devCode !== DEV_CODE) {
          return sendJson(res, 401, { error: 'كود المطور / الإحالة غير صحيح.' });
        }
        role = 'developer';
        label = 'Developer Mode';
      } else if (provider === 'google') {
        label = 'Google Account';
      } else if (provider === 'facebook') {
        label = 'Facebook Account';
      } else if (provider === 'discord') {
        label = 'Discord Account';
      } else {
        return sendJson(res, 400, { error: 'أدخل كود المطور أو اختر مزود تسجيل دخول.' });
      }

      const token = signToken({
        role,
        provider,
        label,
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000
      });

      const secureFlag = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return sendJson(res, 200, { ok: true, role, provider, label }, {
        'Set-Cookie': `oriana_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${secureFlag}`
      });
    } catch {
      return sendJson(res, 400, { error: 'طلب تسجيل الدخول غير صالح.' });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/auth/logout') {
    return sendJson(res, 200, { ok: true }, {
      'Set-Cookie': 'oriana_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'
    });
  }

  if (req.method === 'GET' && urlPath === '/api/bot/status') {
    if (!session) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
    return sendJson(res, 200, { status: botStatus, pid: botProc ? botProc.pid : null, logs: botLogs.slice(-40) });
  }

  if (req.method === 'POST' && urlPath === '/api/bot/start') {
    if (!session) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
    return sendJson(res, 200, startBot());
  }

  if (req.method === 'POST' && urlPath === '/api/bot/stop') {
    if (!session) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
    return sendJson(res, 200, stopBot());
  }

  if (req.method === 'GET' && urlPath === '/api/overview') {
    const up = process.uptime();
    const mem = process.memoryUsage();
    let appstateList = [];
    try { appstateList = readAppState(); } catch {}
    const cUser = appstateList.find((item) => item && item.key === 'c_user');
    const stat = fs.existsSync(APPSTATE_PATH) ? fs.statSync(APPSTATE_PATH) : null;
    const hasIndexJs = fs.existsSync(path.join(__dirname, 'index.js'));
    const hasPkg = fs.existsSync(path.join(__dirname, 'package.json'));

    return sendJson(res, 200, {
      uptimeSec: Math.floor(up),
      uptimeFormatted: formatUptime(up),
      platform: process.platform,
      nodeVersion: process.version,
      pid: process.pid,
      port: Number(PORT),
      hosting: process.env.RENDER ? 'Render Cloud' : 'Termux / Local',
      rssMb: Math.round(mem.rss / 1024 / 1024),
      heapMb: Math.round(mem.heapUsed / 1024 / 1024),
      bot: {
        hasIndexJs,
        hasPkg,
        appstateConfigured: appstateList.length > 0,
        cookieCount: appstateList.length,
        uid: session ? (cUser && cUser.value ? String(cUser.value) : null) : null,
        updatedAt: stat ? stat.mtime.toISOString().replace('T', ' ').slice(0, 19) : null
      },
      developer: {
        name: 'محمد',
        age: 17,
        country: 'السودان',
        role: 'مهندس AI',
        refCode: session?.role === 'developer' ? DEV_CODE : 'مقفل (أدخل كود المطور)',
        facebook: 'https://www.facebook.com/profile.php?id=61582197102454'
      }
    });
  }

  if (req.method === 'GET' && urlPath === '/api/cookie-status') {
    if (!session) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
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
    if (!session) return sendJson(res, 401, { error: 'يرجى تسجيل الدخول أولاً.' });
    try {
      const payload = JSON.parse((await readBody(req)) || '{}');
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
      const botRun = startBot();
      return sendJson(res, 200, { ok: true, count: parsed.length, bot: botRun });
    } catch (err) {
      if (err && err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'حجم البيانات كبير جداً.' });
      }
      return sendJson(res, 400, { error: 'صيغة JSON غير صحيحة.' });
    }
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
