import { describe, expect, it } from 'vitest';
import { renderMd } from '../src/markdown';

describe('Markdown 显示', () => {
  it('常用格式', () => {
    const h = renderMd('### 标题\n- a\n- [x] 做完\n- [ ] 没做\n\n| a | b |\n| - | - |\n| 1 | 2 |');
    expect(h).toContain('<h3>标题</h3>');
    expect(h).toContain('<input type="checkbox" disabled checked> 做完');
    expect(h).toContain('<input type="checkbox" disabled> 没做');
    expect(h).toContain('<table>');
  });

  it('不执行 HTML，不认 javascript 链接', () => {
    expect(renderMd('<img src=x onerror=alert(1)>')).not.toContain('<img');
    expect(renderMd('[点我](javascript:alert(1))')).not.toContain('href="javascript');
  });

  it('自动识别网址，新标签页打开', () => {
    const h = renderMd('见 https://example.com/a');
    expect(h).toContain('href="https://example.com/a"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain('rel="noopener noreferrer"');
  });

  it('空内容', () => {
    expect(renderMd(null)).toBe('');
  });
});

describe('卡片纯文字', () => {
  it('去掉记号', async () => {
    const { mdPlain } = await import('../src/markdown');
    expect(mdPlain('### 完成\n- 加了**水印**，见 [PR](https://x.com/1) 和 `a.ts`')).toBe(
      '完成 加了水印，见 PR 和 a.ts',
    );
  });

  it('文件名不会被当成网址', () => {
    expect(renderMd('产出：report.md 和 www.example.com')).not.toContain('<a');
    expect(renderMd('见 https://example.com')).toContain('href="https://example.com"');
  });
});
