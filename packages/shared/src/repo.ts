/**
 * 把各种写法的仓库地址统一成 host/owner/repo（小写、去掉 .git），用来自动认项目。
 * 支持：https://github.com/a/b.git、git@github.com:a/b.git、ssh://git@github.com/a/b、github.com/a/b
 */
export function normalizeRepoUrl(input: string): string {
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z+]+:\/\//, ''); // 协议
  s = s.replace(/^[^@/]+@/, ''); // git@
  s = s.replace(/^([^/:]+):(?!\d)/, '$1/'); // scp 写法 host:owner/repo
  s = s.replace(/^([^/:]+):\d+\//, '$1/'); // 端口
  s = s.replace(/\.git$/, '').replace(/\/+$/, '');
  return s;
}
