// シンプルなHTTPサーバー + CSV API（ヘッダーなし, UTF-8 BOM, CRLF）
// - 静的配信: このディレクトリのファイル（index.html, recorder.html など）
// - API:
//   GET  /api/ping                -> { ok: true }
//   GET  /api/record?date=YYYY-MM-DD -> { date, start, end, location, code } or 404
//   PUT  /api/record              -> upsert { date, start, end, location, code }

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
const CSV_PATH = process.env.CSV_PATH || path.join(process.cwd(), 'time.csv');

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendText(res, code, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(text);
}

function stripBom(text) {
  if (!text) return text;
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

function csvRead(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf8');
    const text = stripBom(raw);
    const lines = text.split(/\r?\n/).filter(l => l.length > 0);
    return lines.map(l => l.split(','));
  } catch (e) {
    return [];
  }
}

function csvWrite(filePath, rows) {
  const esc = (s) => {
    if (s == null) return '';
    const needs = /[",\n]/.test(String(s));
    const body = String(s).replace(/"/g, '""');
    return needs ? `"${body}"` : body;
  };
  const body = rows.map(r => r.map(esc).join(',')).join('\r\n') + '\r\n';
  const out = '\uFEFF' + body; // UTF-8 BOM
  fs.writeFileSync(filePath, out, 'utf8');
}

function upsertRowByDate(rows, date, start, end, location, code) {
  const updated = [date, start || '', end || '', location || '', code || ''];
  // 4列仕様だった場合の互換（code列が無いCSVにも書けるよう最長列に合わせる）
  const targetCols = Math.max(...rows.map(r => r.length), updated.length);
  const norm = (arr) => {
    const a = Array.from(arr);
    while (a.length < targetCols) a.push('');
    return a.slice(0, targetCols);
  };
  const newRows = [];
  let replaced = false;
  for (const cols of rows) {
    const col0 = (cols[0] || '').replace(/^\uFEFF/, '').trim();
    if (col0 === date) {
      if (!replaced) { newRows.push(norm(updated)); replaced = true; }
    } else {
      newRows.push(norm(cols));
    }
  }
  if (!replaced) newRows.push(norm(updated));
  return newRows;
}

function serveStatic(req, res) {
  const parsed = url.parse(req.url);
  let pathname = decodeURIComponent(parsed.pathname || '/');
  if (pathname === '/') pathname = '/index.html';
  const safePath = path.normalize(path.join(process.cwd(), pathname));
  if (!safePath.startsWith(process.cwd())) {
    return sendText(res, 403, 'Forbidden');
  }
  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    return sendText(res, 404, 'Not Found');
  }
  const ext = path.extname(safePath).toLowerCase();
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  }[ext] || 'application/octet-stream';
  const data = fs.readFileSync(safePath);
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' });
  res.end(data);
}

function handleApi(req, res) {
  const parsed = url.parse(req.url, true);
  if (parsed.pathname === '/api/ping') return sendJson(res, 200, { ok: true });
  if (parsed.pathname === '/api/record' && req.method === 'GET') {
    const date = String(parsed.query.date || '').trim();
    if (!date) return sendJson(res, 400, { error: 'date required' });
    const rows = csvRead(CSV_PATH);
    const hit = rows.find(r => (r[0] || '').replace(/^\uFEFF/, '').trim() === date);
    if (!hit) return sendJson(res, 404, { error: 'not found' });
    const [_, start = '', end = '', location = '', code = ''] = hit;
    return sendJson(res, 200, { date, start, end, location, code });
  }
  if (parsed.pathname === '/api/record' && req.method === 'PUT') {
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      try {
        const json = JSON.parse(body || '{}');
        const date = String(json.date || '').trim();
        if (!/\d{4}-\d{2}-\d{2}/.test(date)) return sendJson(res, 400, { error: 'invalid date' });
        const rows = csvRead(CSV_PATH);
        const newRows = upsertRowByDate(rows, date, json.start, json.end, json.location, json.code);
        csvWrite(CSV_PATH, newRows);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 400, { error: 'bad request' });
      }
    });
    return;
  }
  return false; // not handled
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    if (handleApi(req, res) === false) return sendText(res, 404, 'Not Found');
  } else {
    serveStatic(req, res);
  }
});

server.listen(PORT, () => {
  console.log(`[time-recorder] http://localhost:${PORT}  CSV: ${CSV_PATH}`);
});

