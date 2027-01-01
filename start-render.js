const fs = require('fs');
const path = require('path');
const http = require('http');

const cookieEnv = process.env.BOT_COOKIES || process.env.APPSTATE_JSON || process.env.APPSTATE || '';
const appstatePath = path.join(__dirname, 'appstate.json');

if (cookieEnv.trim()) {
  try {
    const parsed = JSON.parse(cookieEnv);
    fs.writeFileSync(appstatePath, JSON.stringify(parsed, null, 2), 'utf8');
    console.log('Loaded cookies from ENV into appstate.json (' + (Array.isArray(parsed) ? parsed.length : 1) + ')');
  } catch (e) {
    fs.writeFileSync(appstatePath, cookieEnv, 'utf8');
    console.log('Wrote raw cookies from ENV into appstate.json');
  }
}

const port = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot alive');
}).listen(port, '0.0.0.0', () => {
  console.log('Keep-alive server on ' + port);
});

require('./index.js');
