import { execFile } from 'node:child_process';

/** 读当前目录的 git remote（先 origin，没有就取第一个）。不是 git 仓库时返回 null。 */
export function detectRepoUrl(cwd = process.cwd()): Promise<string | null> {
  const run = (args: string[]) =>
    new Promise<string | null>((resolve) => {
      execFile('git', args, { cwd, timeout: 3000 }, (err, out) =>
        resolve(err ? null : out.trim() || null),
      );
    });
  return run(['remote', 'get-url', 'origin']).then(async (url) => {
    if (url) return url;
    const first = (await run(['remote']))?.split('\n')[0];
    return first ? run(['remote', 'get-url', first]) : null;
  });
}
