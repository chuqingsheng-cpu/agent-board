import { BoardError } from './api.js';

export interface Scope {
  project?: string;
  repoUrl?: string;
}

export interface ScopeDefaults {
  /** 本地版启动时从当前目录 git remote 读到的仓库地址 */
  defaultRepoUrl?: string | null;
  /** BOARD_PROJECT：仓库地址对不上时用的项目（名称或 id） */
  defaultProject?: string | null;
}

/**
 * 认项目：参数里给了就用参数（项目优先于仓库地址）；都没给时先用当前目录的仓库地址，
 * 仓库地址对不上（或不是 git 仓库）再用 BOARD_PROJECT。
 */
export async function withScope<T>(
  defaults: ScopeDefaults,
  given: Scope,
  fn: (w: Scope) => Promise<T>,
): Promise<T> {
  if (given.project || given.repoUrl) {
    return fn({ project: given.project, repoUrl: given.project ? undefined : given.repoUrl });
  }
  if (defaults.defaultRepoUrl) {
    try {
      return await fn({ repoUrl: defaults.defaultRepoUrl });
    } catch (e) {
      const fallback =
        defaults.defaultProject && e instanceof BoardError && e.status === 404 && e.projects;
      if (!fallback) throw e;
    }
  }
  return fn({ project: defaults.defaultProject ?? undefined });
}
