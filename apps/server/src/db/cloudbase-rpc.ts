import type { Db, Queryable } from './db';

/*
 * CloudBase 共享版 PostgreSQL 没有 TCP 直连入口，只能经 HTTPS 网关调用数据库函数。
 * 这里调用我们自己的 public.ab_rpc_query（建法见 apps/server/scripts/cloudbase-rpc.sql，
 * 只授权给 service_role，也就是服务端的 CLOUDBASE_API_KEY）。
 * 参数在本地安全地转成 SQL 字面量后整句发过去。写法照搬序拍匠（workflow 仓库）已在线上跑通的实现。
 *
 * 事务：每次调用在数据库里是一个事务，但多次调用之间不是。所以：
 * - batch() 把多条语句拼成一次调用，真正原子（迁移用它）；
 * - tx() 只在本进程内串行执行，不保证原子。任务的状态变化靠“带版本号的条件更新”防并发，不依赖事务。
 */

export interface CloudbaseRpcOptions {
  envId: string;
  apiKey: string;
  gatewayBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

function escapeSqlString(value: string): string {
  if (value.includes('\0')) {
    throw new Error('SQL 字符串参数不能包含 NUL 字节');
  }
  if (/[\n\r\t]/.test(value)) {
    const escaped = value
      .replaceAll('\\', '\\\\')
      .replaceAll("'", "''")
      .replaceAll('\n', '\\n')
      .replaceAll('\r', '\\r')
      .replaceAll('\t', '\\t');
    return `E'${escaped}'`;
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** 把 JS 参数安全转成 PostgreSQL 字面量（对应 pg 驱动常见类型）。 */
export function formatPgLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`无效的数字参数：${value}`);
    return String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) {
    return `${escapeSqlString(value.toISOString())}::timestamptz`;
  }
  if (typeof value === 'string') return escapeSqlString(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "'{}'";
    const items = value
      .map((item) => {
        if (item === null || item === undefined) return 'NULL';
        const raw = item instanceof Date ? item.toISOString() : String(item);
        return `"${raw.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
      })
      .join(',');
    return escapeSqlString(`{${items}}`);
  }
  return `${escapeSqlString(JSON.stringify(value))}::jsonb`;
}

/** 把 $1, $2, ... 占位符安全替换成字面量，跳过字符串字面量、美元引用与注释。 */
export function interpolatePgParams(sql: string, params: unknown[] = []): string {
  if (params.length === 0) return sql;
  let out = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];

    // 单行注释 --
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i + 2);
      if (end === -1) {
        out += sql.slice(i);
        break;
      }
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }

    // 块注释 /* ... */
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) {
        out += sql.slice(i);
        break;
      }
      out += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // 单引号字符串 '...'（支持 '' 转义）
    if (ch === "'") {
      let j = i + 1;
      while (j < len) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }

    // 美元引用 $tag$...$tag$
    if (ch === '$' && !/[0-9]/.test(next ?? '')) {
      const tagMatch = sql.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
      if (tagMatch) {
        const tag = tagMatch[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end !== -1) {
          out += sql.slice(i, end + tag.length);
          i = end + tag.length;
          continue;
        }
      }
    }

    // 位置参数 $1, $2, ...
    if (ch === '$' && /[1-9]/.test(next ?? '')) {
      let j = i + 1;
      while (j < len && /[0-9]/.test(sql[j])) j += 1;
      const idx = Number(sql.slice(i + 1, j)) - 1;
      if (idx < 0 || idx >= params.length) {
        throw new Error(`SQL 参数 $${idx + 1} 缺少对应的值（共提供 ${params.length} 个）`);
      }
      out += formatPgLiteral(params[idx]);
      i = j;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/** 剥离字符串字面量和注释后再判断语句是否返回结果集。 */
function stripLiteralsAndComments(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''");
}

export function hasResultRows(sql: string): boolean {
  const cleaned = stripLiteralsAndComments(sql).trim();
  if (/^(select|with|values|table)\b/i.test(cleaned)) return true;
  if (/\breturning\b/i.test(cleaned)) return true;
  return false;
}

const PG_ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function reviveRowDates<T>(row: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    if (typeof v === 'string' && PG_ISO_TIMESTAMP_RE.test(v)) {
      const d = new Date(v);
      out[k] = Number.isNaN(d.getTime()) ? v : d;
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

export class CloudbaseRpcError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export class CloudbaseRpcDb implements Db {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly o: CloudbaseRpcOptions) {
    const base = (
      o.gatewayBaseUrl?.trim() || `https://${o.envId}.api.tcloudbasegateway.com`
    ).replace(/\/+$/, '');
    this.url = `${base}/v1/rdb/rest/rpc/ab_rpc_query`;
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  private async call(sql: string, hasRows: boolean): Promise<unknown[]> {
    const res = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_sql: sql, p_has_rows: hasRows }),
    });
    const text = await res.text();
    if (!res.ok) {
      let message = text || `CloudBase 数据库请求失败（HTTP ${res.status}）`;
      let code: string | undefined;
      try {
        const j = JSON.parse(text) as { message?: string; code?: string };
        if (j.message) message = j.message;
        if (j.code) code = j.code.replace(/^DATABASE_/, '');
      } catch {
        /* 不是 JSON 就用原文 */
      }
      throw new CloudbaseRpcError(message, res.status, code);
    }
    const parsed = JSON.parse(text) as { rows?: unknown[] };
    return Array.isArray(parsed.rows) ? parsed.rows.map(reviveRowDates) : [];
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const s = interpolatePgParams(sql, params);
    return (await this.call(s, hasResultRows(s))) as T[];
  }

  /** 多条语句一次发过去，在数据库里是一个事务。不返回结果。 */
  async batch(statements: { sql: string; params?: unknown[] }[]): Promise<void> {
    const joined = statements
      .map((x) => rtrimSemicolon(interpolatePgParams(x.sql, x.params ?? [])))
      .join(';\n');
    if (joined.trim()) await this.call(joined, false);
  }

  /** 本进程内串行执行，不是真事务（见文件开头说明）。 */
  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((r) => (release = r));
    await prev;
    try {
      return await fn({ query: (sql, params) => this.query(sql, params) });
    } finally {
      release();
    }
  }

  async close() {}
}

const rtrimSemicolon = (s: string) => s.trim().replace(/;+$/, '');
