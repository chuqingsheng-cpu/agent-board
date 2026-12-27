import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ATTACHMENT_MAX_BYTES } from '@ab/shared';
import express from 'express';

/**
 * 请求体解析：JSON 放宽到 6 MB（远程 MCP 传附件时是 base64）；
 * 上传附件的两个地址按原始字节读，最大 4 MB。要在 app.init() 之前调。
 */
export function setupHttp(app: INestApplication) {
  const raw = express.raw({ type: () => true, limit: ATTACHMENT_MAX_BYTES + 1024 });
  const ex = app.getHttpAdapter().getInstance() as express.Express;
  ex.post(
    ['/api/admin/tasks/:id/attachments', '/api/agent/tasks/:id/attachments'],
    (req, res, next) =>
      raw(req, res, (err?: { type?: string }) => {
        if (!err) return next();
        const big = err.type === 'entity.too.large';
        res.status(big ? 413 : 400).json({
          error: big ? 'too_large' : 'invalid',
          message: big ? '附件最大 4 MB' : '读不了上传的内容',
        });
      }),
  );
  (app as NestExpressApplication).useBodyParser('json', { limit: '6mb' });
}
