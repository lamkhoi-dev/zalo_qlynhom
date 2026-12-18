import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { Auth, MIN_PASSWORD } from './auth.ts';
import { backedUpToday, backupNow } from './backup.ts';
import { Db } from './db.ts';
import { Engine } from './engine.ts';
import { ZaloConnector } from './zalo/connector.ts';
import { Sender } from './zalo/sender.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 4310);
const hostname = process.env.HOST ?? '127.0.0.1';
/** Chạy sau Caddy trên máy chủ: tin địa chỉ máy người dùng trong X-Forwarded-For. */
const behindProxy = process.env.BEHIND_PROXY === '1';

const dataDir = process.env.DATA_DIR ?? join(root, 'data');
const dbFile = process.env.DB_FILE ?? join(dataDir, 'so-diem.db');
const backupDir = join(dirname(dbFile), 'backup');
const db = new Db(dbFile);
const auth = new Auth(db, process.env.APP_PASSWORD);
const local = hostname === '127.0.0.1' || hostname === 'localhost';

// Mở ra ngoài máy này (hoặc qua Caddy) thì bắt buộc có mật khẩu.
if ((!local || behindProxy) && !auth.hasPassword) {
  console.error(`Muốn mở cho máy khác truy cập thì đặt APP_PASSWORD (ít nhất ${MIN_PASSWORD} ký tự) cho lần chạy đầu. Ví dụ:\n  HOST=0.0.0.0 APP_PASSWORD=... npm start`);
  process.exit(1);
}

const engine = new Engine(db);
const zalo = new ZaloConnector(engine, join(dirname(dbFile), 'zalo-session.json'));
const sender = new Sender(engine, { api: () => zalo.liveApi() });

const app = createApp({ engine, zalo, auth, behindProxy, dist: join(root, 'web', 'dist'), tempDir: join(dirname(dbFile), 'tai-ve') });

const tick = () => {
  try {
    const n = engine.closeDue(Date.now(), (id) => zalo.isReady(id));
    if (n > 0) console.log(`Đã tự chốt điểm ${n} nhóm/ngày`);
  } catch (e) {
    console.error('Tự chốt điểm lỗi:', e);
  }
  // Sao lưu mỗi ngày một lần, sau 3 giờ sáng.
  const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hour12: false }));
  if (hour >= 3 && !backedUpToday(backupDir)) {
    try {
      console.log('Đã sao lưu:', backupNow(db, backupDir));
    } catch (e) {
      console.error('Sao lưu lỗi:', e);
    }
  }
};
tick();
const timer = setInterval(tick, 20_000);

void zalo.resume();
if (process.env.ZALO_TRACE === '1') zalo.startTrace();
sender.start();

const server = serve({ fetch: app.fetch, port, hostname }, () => console.log(`Sổ điểm đang chạy: http://${hostname}:${port}`));
const stop = () => {
  clearInterval(timer);
  sender.stop();
  zalo.stop();
  server.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
