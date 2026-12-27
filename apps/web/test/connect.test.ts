import { describe, expect, it } from 'vitest';
import { PLUGIN_TABS, pluginSnippet, pluginZipUrl } from '../src/connect';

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
