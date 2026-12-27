import type { AttachmentDto } from '@ab/shared';
import type { Request, Response } from 'express';

/** 能在浏览器里直接打开的类型；别的一律当下载，防止同源页面里跑附件里的脚本。 */
const INLINE = /^image\/(png|jpeg|gif|webp)$/;

export function sendAttachment(res: Response, a: AttachmentDto, data: Buffer, download: boolean) {
  const inline = !download && INLINE.test(a.mime);
  res.setHeader('Content-Type', a.text ? 'text/plain; charset=utf-8' : a.mime);
  res.setHeader(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.name)}`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('Content-Length', String(data.length));
  res.end(data);
}

/** 上传的原始内容（由 setupHttp 的 raw 解析器读进来）。 */
export function uploaded(req: Request): { name: string; mime: string | null; data: Buffer } {
  const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  return { name, mime: req.headers['content-type'] ?? null, data };
}
