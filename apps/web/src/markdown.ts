import MarkdownIt from 'markdown-it';

/**
 * agent 写的报告、说明、留言按 Markdown 显示（设计稿 detail-dialog-design 第 1 节）。
 * 不执行 HTML（html: false，原样当文字显示）；链接只认 http(s) / mailto，一律新标签页打开。
 */
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

// 只把写了 http(s):// 的当链接；report.md 这种文件名不会被当成网址（.md 是个国家域名）
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });

md.validateLink = (url) => /^(https?:|mailto:|#)/i.test(url.trim());

const defaultLink =
  md.renderer.rules.link_open ??
  ((tokens, idx, opts, _env, self) => self.renderToken(tokens, idx, opts));
md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
  tokens[idx].attrSet('target', '_blank');
  tokens[idx].attrSet('rel', 'noopener noreferrer');
  return defaultLink(tokens, idx, opts, env, self);
};

/** 任务清单：列表项开头的 [ ] / [x] 显示成勾选框。 */
const taskBox = (html: string) =>
  html.replace(/<li>(<p>)?\[([ xX])\]\s/g, (_m, p: string | undefined, c: string) => {
    const box = `<input type="checkbox" disabled${c === ' ' ? '' : ' checked'}> `;
    return `<li class="task">${p ?? ''}${box}`;
  });

export function renderMd(text: string | null | undefined): string {
  if (!text) return '';
  return taskBox(md.render(text));
}

/** 卡片上只放一行纯文字：去掉常见的 Markdown 记号。 */
export function mdPlain(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s?|\d+\.\s+)/gm, '')
    .replace(/(\*\*|__|`|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
