import { describe, expect, it } from 'vitest';
import { TASK_STATUSES } from './index.js';
import {
  TRANSITIONS,
  TransitionError,
  resolveTransition,
  type ActorType,
  type TaskAction,
} from './transitions.js';

// 方案 v2 第 1 节的流转，逐条写出来。改这张表要同时改方案。
const EXPECTED = new Set([
  'human:submit:draft->review',
  'human:publish:draft->ready',
  'human:approve:review->ready',
  'human:reject:review->draft',
  'human:unpublish:ready->draft',
  'human:take_back:in_progress->ready',
  'human:resume:blocked->ready',
  'human:reopen:done->ready',
  'human:finish:in_progress->done',
  'human:finish:blocked->done',
  'human:cancel:draft->cancelled',
  'human:cancel:review->cancelled',
  'human:cancel:ready->cancelled',
  'human:cancel:in_progress->cancelled',
  'human:cancel:blocked->cancelled',
  'agent:claim:ready->in_progress',
  'agent:complete:in_progress->done',
  'agent:block:in_progress->blocked',
  'agent:release:in_progress->ready',
  'system:lease_expired:in_progress->ready',
]);

const ACTORS: ActorType[] = ['human', 'agent', 'system'];
const ACTIONS = [...new Set(TRANSITIONS.map((t) => t.action))] as TaskAction[];

describe('resolveTransition', () => {
  it('合法的流转正好是方案里那些', () => {
    const allowed = new Set<string>();
    for (const actor of ACTORS)
      for (const action of ACTIONS)
        for (const from of TASK_STATUSES) {
          try {
            const to = resolveTransition(actor, action, from);
            allowed.add(`${actor}:${action}:${from}->${to}`);
          } catch (e) {
            expect(e).toBeInstanceOf(TransitionError);
          }
        }
    expect(allowed).toEqual(EXPECTED);
  });

  it('agent 不能审核，也不能自己发布', () => {
    expect(() => resolveTransition('agent', 'approve', 'review')).toThrow(TransitionError);
    expect(() => resolveTransition('agent', 'publish', 'draft')).toThrow(TransitionError);
  });

  it('已取消是终态', () => {
    for (const actor of ACTORS)
      for (const action of ACTIONS)
        expect(() => resolveTransition(actor, action, 'cancelled')).toThrow(TransitionError);
  });

  it('你不能替 agent 标完成', () => {
    expect(() => resolveTransition('human', 'complete', 'in_progress')).toThrow(/human/);
  });
});
