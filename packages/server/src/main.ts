import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TICK_MS } from '@deepmine/shared';
import { Room } from './room.ts';

const PORT = Number(process.env.PORT ?? 8080);
// 기본은 내 컴퓨터에서만 접속할 수 있다. --lan이면 같은 공유기의 기기도 들어올 수 있다.
const LAN = process.argv.includes('--lan');
const HOST = process.env.HOST ?? (LAN ? '0.0.0.0' : '127.0.0.1');
const DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

const http = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = normalize(join(DIST, path === '/' ? 'index.html' : path));
    if (!file.startsWith(DIST + sep)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});

const seed = Number(process.env.SEED ?? Math.floor(Math.random() * 2 ** 31));
const room = new Room(seed); // 1A는 테스트용 방 하나. 방 코드는 1B에서.

const wss = new WebSocketServer({
  server: http, path: '/ws', maxPayload: 1024,
  // 다른 사이트가 사용자의 브라우저를 통해 접속하지 못하게 한다
  verifyClient: ({ origin, req }: { origin?: string; req: { headers: { host?: string } } }) => {
    try { return !origin || new URL(origin).host === req.headers.host; } catch { return false; }
  },
});

wss.on('connection', (ws) => {
  let id: number | null = null;
  let count = 0;
  const limiter = setInterval(() => { count = 0; }, 1000);
  ws.on('message', (raw) => {
    if (++count > 120) return ws.close(1008, 'too many messages');
    let msg: unknown;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (id !== null) return room.handle(id, msg);
    id = room.join(msg, (m) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); });
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => { clearInterval(limiter); if (id !== null) room.leave(id); });
});

// setInterval의 밀림이 쌓이지 않게 실제 시간에 맞춘다
let next = performance.now() + TICK_MS;
setInterval(() => {
  const now = performance.now();
  if (now - next > 500) next = now; // 컴퓨터가 잠들었다 깨어난 경우
  while (now >= next) { room.tick(); next += TICK_MS; }
}, 5);

http.listen(PORT, HOST, () => {
  console.log(`DEEP MINE  http://localhost:${PORT}  (seed ${seed})`);
  if (!LAN) return;
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? [])
    if (a.family === 'IPv4' && !a.internal) console.log(`같은 공유기의 친구:  http://${a.address}:${PORT}`);
});
