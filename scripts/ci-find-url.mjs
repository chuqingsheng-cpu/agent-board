// GitHub 部署流程用：从 `tcb gateway route list --json` 的输出里找公告板的访问域名。
// 用法：tcb gateway route list -e <环境> --json | node scripts/ci-find-url.mjs
// 有自定义域名（不是 tcloudbase / tcloudbaseapp 的默认域名）就用它，否则用默认域名。找不到时输出空行。
const text = await new Promise((r) => {
  let s = '';
  process.stdin.on('data', (d) => (s += d)).on('end', () => r(s));
});
const hosts = [...new Set(text.match(/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}/gi) ?? [])].filter(
  (h) => !/\.(json|js|html|md)$/i.test(h) && h.includes('.') && !/^\d+(\.\d+)+$/.test(h),
);
const isDefault = (h) => /tcloudbase(app)?\.com$/i.test(h);
const custom = hosts.find((h) => !isDefault(h) && !/(qcloud|tencent|myqcloud)\./i.test(h));
const pick = custom ?? hosts.find(isDefault);
console.log(pick ? `https://${pick}` : '');
