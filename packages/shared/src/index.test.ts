import { describe, expect, it } from 'vitest';
import { STATUS_LABELS, TASK_STATUSES } from './index.js';

describe('shared', () => {
  it('每个状态都有中文名', () => {
    for (const s of TASK_STATUSES) expect(STATUS_LABELS[s]).toBeTruthy();
  });
});
