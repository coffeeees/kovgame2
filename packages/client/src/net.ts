import { TICK_MS, type ClientMsg, type ServerMsg } from '@deepmine/shared';

export interface Link {
  send(m: ClientMsg): void;
  onMessage: (m: ServerMsg) => void;
  onClose: () => void;
  /** 받은 바이트 누계 */
  bytes: number;
}

/** 개발용: ?lag=120 이면 왕복 120ms를 더한다. 순서는 유지된다. */
const lag = Math.max(0, Math.min(2000, Number(new URLSearchParams(location.search).get('lag')) || 0)) / 2;
const later = (f: () => void) => (lag ? setTimeout(f, lag) : f());

export function connectServer(): Promise<Link> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    const link: Link = {
      send: (m) => later(() => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); }),
      onMessage: () => {}, onClose: () => {}, bytes: 0,
    };
    ws.onopen = () => resolve(link);
    ws.onerror = () => reject(new Error('connect'));
    ws.onmessage = (e) => {
      const text = String(e.data);
      link.bytes += text.length;
      later(() => link.onMessage(JSON.parse(text) as ServerMsg));
    };
    ws.onclose = () => link.onClose();
  });
}

/** 체험판: 서버와 같은 Room을 브라우저 안에서 돌린다. 메시지도 똑같이 JSON을 거친다. */
export async function connectLocal(): Promise<Link> {
  const { Room } = await import('@deepmine/server/room');
  const room = new Room(Math.floor(Math.random() * 2 ** 31));
  let id: number | null = null;
  const link: Link = {
    send: (m) => {
      const msg: unknown = JSON.parse(JSON.stringify(m));
      later(() => {
        if (id !== null) return room.handle(id, msg);
        id = room.join(msg, (out) => {
          const text = JSON.stringify(out);
          link.bytes += text.length;
          setTimeout(() => link.onMessage(JSON.parse(text) as ServerMsg), lag);
        });
      });
    },
    onMessage: () => {}, onClose: () => {}, bytes: 0,
  };
  let next = performance.now() + TICK_MS;
  setInterval(() => {
    const now = performance.now();
    if (now - next > 500) next = now;
    while (now >= next) { room.tick(); next += TICK_MS; }
  }, 8);
  return link;
}
