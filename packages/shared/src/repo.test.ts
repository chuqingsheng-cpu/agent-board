import { describe, expect, it } from 'vitest';
import { normalizeRepoUrl } from './repo.js';

describe('normalizeRepoUrl', () => {
  it.each([
    'https://github.com/Chuqingsheng-cpu/workflow.git',
    'https://github.com/chuqingsheng-cpu/workflow',
    'git@github.com:chuqingsheng-cpu/workflow.git',
    'ssh://git@github.com/chuqingsheng-cpu/workflow.git',
    'ssh://git@github.com:22/chuqingsheng-cpu/workflow',
    'github.com/chuqingsheng-cpu/workflow/',
  ])('%s', (u) => expect(normalizeRepoUrl(u)).toBe('github.com/chuqingsheng-cpu/workflow'));
});
