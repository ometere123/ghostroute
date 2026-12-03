import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { compile, type RouteDraft } from '@ghostroute/core';
import type { ReactNode } from 'react';
import {
  DraftProvider,
  applyCheckpointOp,
  hydrateDraftState,
  initialDraftState,
  serializeDraftState,
  useDraft,
  type DraftState,
} from './draftStore';

afterEach(cleanup);

const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const cue = (id: string, description: string) => ({ id, description });
const twoCheckpointDraft: RouteDraft = {
  checkpoints: [
    { id: ID_A, instruction: 'Start at the gate', landmarkCues: [cue(ID_A, 'Blue gate')] },
    { id: ID_B, instruction: 'Go to the tree', landmarkCues: [cue(ID_B, 'Mango tree')] },
  ],
  landmarks: [],
  clarificationQuestions: [],
};
const stateWith = (draft: RouteDraft): DraftState => ({
  ...initialDraftState,
  draft,
  source: 'local',
});

describe('draft store: checkpoint edits', () => {
  it('refuses to remove a checkpoint when only 2 remain, and leaves state unchanged', () => {
    const s = stateWith(twoCheckpointDraft);
    const out = applyCheckpointOp(s, { type: 'REMOVE', index: 0 });
    expect(out.result.ok).toBe(false);
    expect(out.state).toBe(s);
  });

  it('moves down then up back to the original order', () => {
    const s = stateWith(twoCheckpointDraft);
    const down = applyCheckpointOp(s, { type: 'MOVE_DOWN', index: 0 });
    const up = applyCheckpointOp(down.state, { type: 'MOVE_UP', index: 1 });
    expect(up.state.draft?.checkpoints.map((c) => c.id)).toEqual([ID_A, ID_B]);
  });
});

describe('draft store: provider', () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DraftProvider newId={(() => { let n = 0; return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`; })()}>
      {children}
    </DraftProvider>
  );

  it('keeps two edits made in the same handler (add, add) instead of losing the first', () => {
    const { result } = renderHook(() => useDraft(), { wrapper });
    act(() => {
      result.current.setCompiled({ draft: twoCheckpointDraft, source: 'server' });
    });
    act(() => {
      result.current.addCheckpoint();
      result.current.addCheckpoint();
    });
    expect(result.current.checkpoints).toHaveLength(4);
    expect(result.current.gate?.canPublish).toBe(false);
  });

  it('resolves a question only with a valid answer', () => {
    const draft = compile({ text: 'abcdefghij' }).draft;
    const question = draft.clarificationQuestions[0]!;
    const { result } = renderHook(() => useDraft(), { wrapper });
    act(() => {
      result.current.setCompiled({ draft, source: 'local' });
    });
    let short: ReturnType<typeof result.current.resolveQuestion> | undefined;
    act(() => {
      short = result.current.resolveQuestion(question.id, 'ab');
    });
    expect(short?.ok).toBe(false);
    expect(result.current.questions[0]?.status).toBe('UNRESOLVED');
    act(() => {
      result.current.resolveQuestion(question.id, 'abc');
    });
    expect(result.current.questions[0]?.status).toBe('RESOLVED');
  });
});

describe('draft store: serialize and hydrate', () => {
  it('round-trips a state through JSON', () => {
    const s: DraftState = { ...stateWith(twoCheckpointDraft), text: 'some directions', routeName: 'Demo' };
    const back = hydrateDraftState(JSON.parse(JSON.stringify(serializeDraftState(s))));
    expect(back).toEqual(s);
  });

  it('returns null for records that are not valid version 1 drafts', () => {
    expect(hydrateDraftState(null)).toBeNull();
    expect(hydrateDraftState({ version: 2 })).toBeNull();
    expect(hydrateDraftState({ ...serializeDraftState(initialDraftState), draft: { checkpoints: 'x' } })).toBeNull();
    expect(hydrateDraftState({ ...serializeDraftState(initialDraftState), source: 'cloud' })).toBeNull();
  });
});
