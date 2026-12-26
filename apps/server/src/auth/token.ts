import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** agent 令牌：ab_live_ + 32 位随机字符。库里只存 sha256。 */
export function newAgentToken(): string {
  const bytes = randomBytes(32);
  let s = '';
  for (const b of bytes) s += B62[b % 62];
  return `ab_live_${s}`;
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** 令牌在网页上只显示首尾：ab_live_…e81a */
export const maskToken = (tail: string) => `ab_live_…${tail}`;

// ---------- 管理员会话 cookie：<base64url(json)>.<hmac> ----------

export interface Session {
  u: string;
  exp: number; // 秒
}

export function signSession(s: Session, secret: string): string {
  const body = Buffer.from(JSON.stringify(s)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySession(
  value: string | undefined,
  secret: string,
  now = Date.now(),
): Session | null {
  if (!value) return null;
  const [body, sig] = value.split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Session;
    return s.exp * 1000 > now ? s : null;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
