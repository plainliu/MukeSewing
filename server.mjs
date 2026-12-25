import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 本地静态服务器：浏览器无法直接以 file:// 加载 ES 模块，
 * 所以用这个零依赖服务把 /web 与 /engine 一起serve。
 *
 *   node server.mjs        →  http://localhost:5173
 */
const ROOT = process.cwd();
const PORT = Number(process.env.PORT ?? 5173);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
};

http
  .createServer((req, res) => {
    let rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
    // 根路径重定向到 /web/，否则 index.html 里的相对路径 ./app.mjs 会解析成 /app.mjs
    if (rel === '/' || rel === '/web') {
      res.writeHead(302, { location: '/web/index.html' }).end();
      return;
    }
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found: ' + rel);
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(buf);
    });
  })
  .listen(PORT, () => {
    console.log(`MukeSewing 已启动 → http://localhost:${PORT}`);
  });
