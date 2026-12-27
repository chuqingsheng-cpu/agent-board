import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { pluginFiles } from '../src/plugin/plugin.files';
import { crc32 } from '../src/plugin/zip';

describe('插件下载', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    await app.init();
  });
  afterAll(() => app.close());

  it('crc32 和标准值一致', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('不用登录就能下载，解压后三家的清单都填好地址', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/plugin/agent-board.zip')
      .set('Host', 'board.example.com')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c)).on('end', () =>
          cb(null, Buffer.concat(chunks)),
        );
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('application/zip');
    const dir = mkdtempSync(join(tmpdir(), 'abp-'));
    writeFileSync(join(dir, 'p.zip'), res.body as Buffer);
    execFileSync('unzip', ['-q', 'p.zip', '-d', 'out'], { cwd: dir });
    const read = (p: string) => readFileSync(join(dir, 'out', p), 'utf8');
    const claude = JSON.parse(read('claude/plugins/agent-board/.claude-plugin/plugin.json'));
    expect(claude.mcpServers['agent-board'].url).toBe('https://board.example.com/mcp');
    expect(claude.mcpServers['agent-board'].headers.Authorization).toBe(
      'Bearer ${user_config.token}',
    );
    expect(claude.userConfig.token.sensitive).toBe(true);
    expect(read('codex/plugins/agent-board/skills/next-task/SKILL.md')).toContain(
      'name: next-task',
    );
    const agy = JSON.parse(read('antigravity/agent-board/mcp_config.json'));
    expect(agy.mcpServers['agent-board'].headers.Authorization).toBe('Bearer ${BOARD_TOKEN}');
    expect(read('skills/agent-board/SKILL.md')).toContain('name: agent-board');
    expect(read('README.md')).toContain('https://board.example.com');
  });

  it('本机地址保留 http', async () => {
    const files = pluginFiles('http://localhost:3990');
    expect(files['README.md']).toContain('http://localhost:3990');
  });

  it('包里没有令牌', () => {
    const all = Object.values(pluginFiles('https://x.example.com')).join('\n');
    expect(all).not.toMatch(/ab_[a-z0-9]{8,}/i);
  });
});
