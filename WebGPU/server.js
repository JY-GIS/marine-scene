import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.PORT || 5177);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

const cesiumBuild = new URL('./node_modules/cesium/Build/Cesium/', import.meta.url);

const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const file = pathname === '/' ? '/index.html' : pathname;
  const cesiumAsset = /^\/cesium\/(Cesium\.js|(?:Assets|ThirdParty|Widgets|Workers)\/[\w./-]+)$/.exec(file)?.[1];
  const appAsset = /^\/(index\.html|style\.css|src\/[a-z-]+\.js)$/.test(file);
  if (!cesiumAsset && !appAsset) {
    response.writeHead(404).end();
    return;
  }

  const url = cesiumAsset ? new URL(cesiumAsset, cesiumBuild) : new URL(`.${file}`, import.meta.url);
  const info = await stat(url).catch(() => null);
  if (!info?.isFile()) {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, {
    'Content-Type': contentTypes[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream',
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
  console.log(`Cesium 海湾 · http://localhost:${server.address().port}`);
});
