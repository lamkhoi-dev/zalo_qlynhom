// Ghép web: đăng nhập, API, tải bản sao lưu, trang giao diện.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { createApi } from './api.ts';
import { authApi, guard } from './auth.ts';
import type { Auth } from './auth.ts';
import { backupNow } from './backup.ts';
import type { Engine } from './engine.ts';
import type { ZaloConnector } from './zalo/connector.ts';

export function createApp(o: { engine: Engine; zalo: ZaloConnector; auth: Auth; behindProxy: boolean; dist: string | null; tempDir: string }): Hono {
  const app = new Hono();
  // Trang web khác đang mở trong cùng trình duyệt không được đọc hay ra lệnh cho tool này.
  app.use('/api/*', csrf());
  app.route('/api/auth', authApi(o.auth, o.behindProxy));
  app.use('/api/*', guard(o.auth));
  app.get('/api/backup', (c) => {
    const file = backupNow(o.engine.db, o.tempDir);
    const data = readFileSync(file);
    rmSync(file, { force: true });
    const name = `so-diem-${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })}.db`;
    return c.body(data, 200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` });
  });
  app.route('/api', createApi(o.engine, o.zalo));
  if (o.dist && existsSync(o.dist)) {
    app.use('*', serveStatic({ root: o.dist }));
    app.get('*', serveStatic({ root: o.dist, path: 'index.html' }));
  }
  return app;
}
