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

  it('安装说明按工具给，地址填好，不带令牌', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/install?tool=codex')
      .set('Host', 'board.example.com')
      .expect(200);
    expect(res.headers['content-type']).toContain('text/markdown');
    expect(res.text).toContain('~/.codex/config.toml');
    expect(res.text).toContain('url = "https://board.example.com/mcp"');
    expect(res.text).toContain('Bearer <令牌>');
    expect(res.text).not.toContain('~/.workbuddy');
    const wb = await request(app.getHttpServer()).get('/api/install?tool=workbuddy').expect(200);
    expect(wb.text).toContain('~/.workbuddy/mcp.json');
    expect(wb.text).toContain('/api/plugin/skills/agent-board/SKILL.md');
  });

  it('不认识的工具给出目录', async () => {
    const res = await request(app.getHttpServer()).get('/api/install').expect(200);
    for (const t of ['claude-code', 'codex', 'antigravity', 'cursor', 'workbuddy']) {
      expect(res.text).toContain(`tool=${t}`);
    }
  });

  it('单个 skill 能下载，没有的给 404', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/plugin/skills/next-task/SKILL.md')
      .expect(200);
    expect(res.text).toContain('name: next-task');
    await request(app.getHttpServer()).get('/api/plugin/skills/nope/SKILL.md').expect(404);
  });
});
