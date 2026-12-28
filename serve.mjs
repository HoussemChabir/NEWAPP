// Local server. localhost counts as secure, so the camera opens on this computer.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

export const server = createServer(async (request, response) => {
  try {
    const path = normalize(join(ROOT, decodeURIComponent(new URL(request.url, 'http://localhost').pathname)));
    if (!path.startsWith(ROOT)) throw new Error('outside');
    const file = path.endsWith(sep) ? join(path, 'index.html') : path;
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { response.writeHead(404).end('Not found'); }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 5190;
  server.listen(port, '127.0.0.1', () => console.log(`Cue: http://localhost:${port}`));
}
