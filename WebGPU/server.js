import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.PORT || 5174);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const file = pathname === '/' ? '/index.html' : pathname;
  if (!/^\/(index\.html|style\.css|src\/[a-z-]+\.js)$/.test(file)) {
    response.writeHead(404).end();
    return;
  }

  const url = new URL(`.${file}`, import.meta.url);
  const info = await stat(url).catch(() => null);
  if (!info?.isFile()) {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, {
    'Content-Type': contentTypes[file.slice(file.lastIndexOf('.'))],
    'Content-Length': info.size,
    'Cache-Control': 'no-cache',
  });
  if (request.method === 'HEAD') {
    response.end();
  } else {
    createReadStream(url).pipe(response);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`WebGPU 海湾 · http://localhost:${server.address().port}`);
});
