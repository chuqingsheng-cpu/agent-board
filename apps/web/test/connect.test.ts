import { describe, expect, it } from 'vitest';
import { installPrompt, PLUGIN_TABS, pluginSnippet, pluginZipUrl, snippet } from '../src/connect';

describe('插件安装命令', () => {
  it('下载地址指向公告板自己', () => {
    expect(pluginZipUrl('https://b.example.com')).toBe(
      'https://b.example.com/api/plugin/agent-board.zip',
    );
  });

  it('每个工具都有命令，且不带令牌', () => {
    for (const t of PLUGIN_TABS) {
      const s = pluginSnippet(t);
      expect(s).toContain('~/agent-board-plugin');
      expect(s).not.toContain('Bearer');
    }
    expect(pluginSnippet('Claude Code')).toContain('claude plugin install agent-board@agent-board');
    expect(pluginSnippet('Codex')).toContain('codex plugin add agent-board@agent-board');
    expect(pluginSnippet('Antigravity')).toContain('agy plugin install');
  });
});

describe('对话安装', () => {
  it('一句话带地址和令牌，地址加引号', () => {
    const s = installPrompt('workbuddy', 'https://b.example.com', 'ab_live_X');
    expect(s).toContain('curl -s "https://b.example.com/api/install?tool=workbuddy"');
    expect(s).toContain('令牌是 ab_live_X');
  });

  it('其他类型给安装目录，没给令牌时用占位', () => {
    expect(installPrompt('custom', 'https://b.example.com')).toContain(
      '"https://b.example.com/api/install"',
    );
    expect(installPrompt('codex', 'https://b.example.com')).toContain('令牌是 <令牌>');
  });

  it('WorkBuddy 手动配置', () => {
    expect(snippet('WorkBuddy', 'https://b.example.com', 'T')).toContain('"Bearer T"');
  });
});
