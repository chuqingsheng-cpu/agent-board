// GitHub 部署流程用：从 tcb 网关命令的输出里找公告板的访问域名。
// 用法：(tcb gateway route add/update/list 的输出) | node scripts/ci-find-url.mjs
// 有自定义域名（不是 tcloudbase / tcloudbaseapp 的默认域名）就用它，否则用默认域名。找不到时输出空行。
const raw = await new Promise((r) => {
  let s = '';
  process.stdin.on('data', (d) => (s += d)).on('end', () => r(s));
});
// 去掉终端颜色和光标控制符，不然域名会被截成两半
// CLI 按终端宽度折行，默认域名常被折成 “…tcloudbase.co” + 下一行 “m”，先接回去
const text = raw
  // eslint-disable-next-line no-control-regex
  .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  .replace(/(tcloudbase(?:app)?\.co)[ \t]*\r?\n[ \t]*(m)\b/gi, '$1$2');
const hosts = [...new Set(text.match(/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}/gi) ?? [])].filter(
  (h) =>
    !/\.(json|js|html|md)$/i.test(h) &&
    !/^(docs|cloudbase)\.net$|cloudbase\.net$/i.test(h) &&
    h.includes('.') &&
    !/^\d+(\.\d+)+$/.test(h),
);
const isDefault = (h) => /tcloudbase(app)?\.com$/i.test(h);
const isTcb = (h) => /tcloudbase(app)?\.com?$/i.test(h);
const custom = hosts.find((h) => !isTcb(h) && !/(qcloud|tencent|myqcloud)\./i.test(h));
const pick = custom ?? hosts.find(isDefault);
console.log(pick ? `https://${pick}` : '');
