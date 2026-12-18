// Prosty serwer statyczny bez zależności: node serve.mjs [port]
import {createServer} from 'node:http';
import {createReadStream, existsSync, statSync} from 'node:fs';
import {extname, join, normalize, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {networkInterfaces} from 'node:os';
const root = dirname(fileURLToPath(import.meta.url));
const lan = process.argv.includes('--lan');
const port = +(process.argv.slice(2).find(a => /^\d+$/.test(a)) || process.env.PORT || 8080);
const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8'};
createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const file = normalize(join(root, p));
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, {'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache'});
  createReadStream(file).pipe(res);
}).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`RIDE GAME: otwórz http://localhost:${port}/  (Ctrl+C kończy)`);
  if (lan) {
    const ips = Object.values(networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
    console.log('Na telefonie (ta sama sieć Wi-Fi) wpisz w przeglądarce:');
    for (const ip of ips) console.log(`   http://${ip}:${port}/`);
  }
});
