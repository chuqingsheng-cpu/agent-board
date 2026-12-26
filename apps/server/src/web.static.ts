import type { INestApplication } from '@nestjs/common';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 线上由服务端顺带提供网页（WEB_DIR 指向 apps/web 的构建结果）：网关只要一条路由 / → 云函数，
 * 不用再配静态托管和单页应用的 404 回退。带哈希的资源文件缓存一年，index.html 不缓存。
 * 本机开发不设 WEB_DIR，网页由 Vite 提供。
 */
export function serveWeb(app: INestApplication, dir = process.env.WEB_DIR) {
  if (!dir || !existsSync(join(dir, 'index.html'))) return false;
  const server = app.getHttpAdapter().getInstance() as express.Express;
  server.use(
    '/assets',
    express.static(join(dir, 'assets'), { immutable: true, maxAge: '365d', fallthrough: false }),
  );
  server.use(express.static(dir, { index: false, maxAge: 0 }));
  server.get(
    /^(?!\/(api|mcp|healthz)(\/|$)).*/,
    (req: Request, res: Response, next: NextFunction) => {
      if (!req.accepts('html')) return next();
      res.set('Cache-Control', 'no-cache').sendFile(join(dir, 'index.html'));
    },
  );
  return true;
}
