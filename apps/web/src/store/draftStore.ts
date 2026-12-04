// Authoring draft store (React context + useReducer, no extra dependencies).
//
// Wrap the authoring screens in <DraftProvider> and read them with `useDraft()`:
//   const { state, questions, checkpoints, gate, setText, setCompiled, resolveQuestion, ... } = useDraft();
//
// State (`DraftState`): `text` (raw directions), `routeName`, `draft` (core RouteDraft or null),
//   `source` ('local' | 'server' | 'ai' | null) and `fallbackReason`. `questions` and `checkpoints` are views of
//   `draft.clarificationQuestions` and `draft.checkpoints`; `gate` is core `evaluatePublishGate(draft)`
//   (null while there is no draft).
//
// Actions (all synchronous; the ones that can fail return the core result so the UI can show `message`):
//   setText(text), setRouteName(name), setCompiled({ draft, source, fallbackReason? }), reset()
//   resolveQuestion(questionId, answer)  -> core ResolveQuestionResult. Only a valid answer (a proposed
//        answer, or free text of 3+ characters) resolves a question; a failed call leaves state untouched.
//   addCheckpoint(atIndex?, checkpoint?)  -> core EditorResult. Without `checkpoint`, a blank one is added
//        (no instruction, no cue), which keeps the publish gate closed until the author fills it in.
//   removeCheckpoint(index), moveCheckpointUp(index), moveCheckpointDown(index),
//   updateCheckpoint(index, patch)        -> core EditorResult. Removing below 2 checkpoints is refused.
//   newId()                               -> a fresh UUID for new checkpoints and cues (ids are made in the
//        web layer because core is deterministic and has no randomness).
//
// Persistence hook for offline authoring (task 32+): the store stays in memory, but
//   serializeDraftState(state)  -> plain JSON-safe object (version 1) to put in IndexedDB
//   hydrateDraftState(raw)      -> DraftState, or null when `raw` is not a valid version 1 record
//   useDraft().serialize() / useDraft().hydrate(raw) wrap the two. `<DraftProvider initialState>` accepts
//   a hydrated state. The draft inside is re-validated with core `RouteDraftSchema` on the way in.
//
// The pure functions (`draftReducer`, `applyResolveQuestion`, `applyCheckpointOp`) are exported for tests
// and for non-React callers.
import {
  RouteDraftSchema,
  RoutedPathSchema,
  hashAnchoredCheckpoints,
  isRoutedPathStale,
  addCheckpoint as coreAddCheckpoint,
  evaluatePublishGate,
  moveCheckpointDown as coreMoveCheckpointDown,
  moveCheckpointUp as coreMoveCheckpointUp,
  removeCheckpoint as coreRemoveCheckpoint,
  resolveQuestion as coreResolveQuestion,
  updateCheckpoint as coreUpdateCheckpoint,
  MAX_NAME_LENGTH,
  type Checkpoint,
  type CheckpointCandidate,
  type ClarificationQuestion,
  type EditorResult,
  type PublishGateResult,
  type ResolveQuestionResult,
  type RouteDraft,
  type RoutedPath,
} from '@ghostroute/core';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import {
  COMPILER_SOURCES,
  FALLBACK_REASONS,
  type CompileResult,
  type CompilerSource,
  type FallbackReason,
} from '../api/compileStrategy';

// ---------------------------------------------------------------------------
// State and pure transitions
// ---------------------------------------------------------------------------
export interface DraftState {
  text: string;
  routeName: string;
  draft: RouteDraft | null;
  source: CompilerSource | null;
  fallbackReason: FallbackReason | null;
  /** Count of AI items the server dropped from this draft. Absent for other sources. */
  aiDroppedItems?: number;
  /** Author-saved provider path. Valid only for the anchors in its computedFor hash; see isDraftRoutedPathStale. */
  routedPath?: RoutedPath;
}

export const initialDraftState: DraftState = {
  text: '',
  routeName: '',
  draft: null,
  source: null,
  fallbackReason: null,
};

/** True when the saved path no longer matches the current anchored checkpoints (coordinates or order). */
export function isDraftRoutedPathStale(state: DraftState): boolean {
  if (!state.routedPath) return false;
  return isRoutedPathStale(state.routedPath.computedFor, (state.draft?.checkpoints ?? []).map((c) => c.anchor));
}

/** The path to send on publish: only a present, non-stale one. A stale path is stripped (the server answers 422 STALE_ROUTED_PATH). */
export function publishableRoutedPath(state: DraftState): RoutedPath | undefined {
  return state.routedPath && !isDraftRoutedPathStale(state) ? state.routedPath : undefined;
}

/** Build a RoutedPath for the current anchors from a provider route (adds the staleness hash and author provenance). */
export function toSavedRoutedPath(
  route: Omit<RoutedPath, 'computedFor' | 'savedBy'> & { legs?: unknown },
  state: DraftState,
): RoutedPath {
  // Only the saved fields: the provider's turn-by-turn legs are not part of a RoutedPath.
  return {
    mode: route.mode,
    distanceM: route.distanceM,
    durationS: route.durationS,
    geometry: route.geometry,
    provider: route.provider,
    attribution: route.attribution,
    computedAt: route.computedAt,
    computedFor: hashAnchoredCheckpoints((state.draft?.checkpoints ?? []).map((c) => c.anchor)),
    savedBy: 'author',
  };
}

function withoutAiDropped(state: DraftState): DraftState {
  const { aiDroppedItems: _unused, ...rest } = state;
  void _unused;
  return rest;
}

function withoutRoutedPath(state: DraftState): DraftState {
  const { routedPath: _unused, ...rest } = state;
  void _unused;
  return rest;
}

export type CheckpointOp =
  | { type: 'ADD'; checkpoint: Checkpoint; atIndex?: number }
  | { type: 'REMOVE'; index: number }
  | { type: 'MOVE_UP'; index: number }
  | { type: 'MOVE_DOWN'; index: number }
  | { type: 'UPDATE'; index: number; patch: Partial<Omit<Checkpoint, 'id'>> };

export type DraftAction =
  | { type: 'SET_TEXT'; text: string }
  | { type: 'SET_ROUTE_NAME'; name: string }
  | { type: 'SET_COMPILED'; result: CompileResult }
  | { type: 'SET_ROUTED_PATH'; routedPath: RoutedPath | null }
  | { type: 'RESOLVE_QUESTION'; questionId: string; answer: string }
  | { type: 'CHECKPOINT_OP'; op: CheckpointOp }
  | { type: 'REPLACE'; state: DraftState }
  | { type: 'RESET' };

const NO_DRAFT_EDIT: EditorResult = {
  ok: false,
  error: 'INDEX_OUT_OF_RANGE',
  message: 'There is no draft to edit yet.',
  checkpoints: [],
};

/** Resolve one question. A failed result leaves the returned state identical to the input state. */
export function applyResolveQuestion(
  state: DraftState,
  questionId: string,
  answer: string,
): { state: DraftState; result: ResolveQuestionResult } {
  if (!state.draft) {
    return {
      state,
      result: { ok: false, reason: 'QUESTION_NOT_FOUND', message: 'That question is not part of this route.' },
    };
  }
  const result = coreResolveQuestion(state.draft, questionId, answer);
  return { state: result.ok ? { ...state, draft: result.draft } : state, result };
}

/** Apply a checkpoint list edit through core. A failed result leaves state identical. */
export function applyCheckpointOp(
  state: DraftState,
  op: CheckpointOp,
): { state: DraftState; result: EditorResult } {
  if (!state.draft) return { state, result: NO_DRAFT_EDIT };
  // CheckpointCandidate and Checkpoint have the same TypeScript shape. They differ only in the runtime
  // rules (a candidate may be blank), which the publish gate enforces before anything is published.
  const list: Checkpoint[] = state.draft.checkpoints;
  let result: EditorResult;
  switch (op.type) {
    case 'ADD':
      result = coreAddCheckpoint(list, op.checkpoint, op.atIndex);
      break;
    case 'REMOVE':
      result = coreRemoveCheckpoint(list, op.index);
      break;
    case 'MOVE_UP':
      result = coreMoveCheckpointUp(list, op.index);
      break;
    case 'MOVE_DOWN':
      result = coreMoveCheckpointDown(list, op.index);
      break;
    case 'UPDATE':
      result = coreUpdateCheckpoint(list, op.index, op.patch);
      break;
  }
  if (!result.ok) return { state, result };
  const checkpoints: CheckpointCandidate[] = result.checkpoints;
  return { state: { ...state, draft: { ...state.draft, checkpoints } }, result };
}

export function draftReducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case 'SET_TEXT':
      return action.text === state.text ? state : { ...state, text: action.text };
    case 'SET_ROUTE_NAME':
      return { ...state, routeName: action.name.slice(0, MAX_NAME_LENGTH) };
    case 'SET_ROUTED_PATH': {
      const next = withoutRoutedPath(state);
      return action.routedPath ? { ...next, routedPath: action.routedPath } : next;
    }
    case 'SET_COMPILED':
      return {
        ...withoutRoutedPath(withoutAiDropped(state)),
        draft: action.result.draft,
        source: action.result.source,
        fallbackReason: action.result.fallbackReason ?? null,
        ...(action.result.aiDroppedItems ? { aiDroppedItems: action.result.aiDroppedItems } : {}),
      };
    case 'RESOLVE_QUESTION':
      return applyResolveQuestion(state, action.questionId, action.answer).state;
    case 'CHECKPOINT_OP':
      return applyCheckpointOp(state, action.op).state;
    case 'REPLACE':
      return action.state;
    case 'RESET':
      return initialDraftState;
  }
}

// ---------------------------------------------------------------------------
// Serialize / hydrate (for IndexedDB persistence later)
// ---------------------------------------------------------------------------
export interface SerializedDraft {
  version: 1;
  text: string;
  routeName: string;
  draft: RouteDraft | null;
  source: CompilerSource | null;
  fallbackReason: FallbackReason | null;
  aiDroppedItems?: number;
  routedPath?: RoutedPath;
}

export function serializeDraftState(state: DraftState): SerializedDraft {
  return { version: 1, ...structuredCloneJson(state) };
}

const SOURCES: readonly string[] = COMPILER_SOURCES;
const REASONS: readonly string[] = FALLBACK_REASONS;

/** Returns null for anything that is not a valid version 1 record. Never throws. */
export function hydrateDraftState(raw: unknown): DraftState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r['version'] !== 1) return null;
  if (typeof r['text'] !== 'string' || typeof r['routeName'] !== 'string') return null;
  const source = r['source'];
  if (source !== null && !(typeof source === 'string' && SOURCES.includes(source))) return null;
  const reason = r['fallbackReason'];
  if (reason !== null && !(typeof reason === 'string' && REASONS.includes(reason))) return null;
  let draft: RouteDraft | null = null;
  if (r['draft'] !== null) {
    const parsed = RouteDraftSchema.safeParse(r['draft']);
    if (!parsed.success) return null;
    draft = parsed.data;
  }
  // A corrupted routedPath is dropped (maps then show the not-roads connectors). The draft still loads.
  const rp = RoutedPathSchema.safeParse(r['routedPath']);
  return {
    text: r['text'],
    routeName: r['routeName'].slice(0, MAX_NAME_LENGTH),
    draft,
    source: source as CompilerSource | null,
    fallbackReason: reason as FallbackReason | null,
    ...(typeof r['aiDroppedItems'] === 'number' && r['aiDroppedItems'] > 0 ? { aiDroppedItems: r['aiDroppedItems'] } : {}),
    ...(rp.success ? { routedPath: rp.data } : {}),
  };
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// React context
// ---------------------------------------------------------------------------
export interface DraftContextValue {
  state: DraftState;
  questions: ClarificationQuestion[];
  checkpoints: CheckpointCandidate[];
  /** Null while there is no draft. */
  gate: PublishGateResult | null;
  setText(text: string): void;
  setRouteName(name: string): void;
  setCompiled(result: CompileResult): void;
  /** Save (or with null clear) the author's provider path. */
  setRoutedPath(routedPath: RoutedPath | null): void;
  /** True when the saved path no longer matches the anchored checkpoints. */
  routedPathStale: boolean;
  resolveQuestion(questionId: string, answer: string): ResolveQuestionResult;
  addCheckpoint(atIndex?: number, checkpoint?: Checkpoint): EditorResult;
  removeCheckpoint(index: number): EditorResult;
  moveCheckpointUp(index: number): EditorResult;
  moveCheckpointDown(index: number): EditorResult;
  updateCheckpoint(index: number, patch: Partial<Omit<Checkpoint, 'id'>>): EditorResult;
  reset(): void;
  serialize(): SerializedDraft;
  /** Replace the whole state from a persisted record. Returns false (state untouched) if it is invalid. */
  hydrate(raw: unknown): boolean;
  newId(): string;
}

const DraftContext = createContext<DraftContextValue | null>(null);

export interface DraftProviderProps {
  children?: ReactNode;
  initialState?: DraftState;
  /** Id source for new checkpoints. Defaults to `crypto.randomUUID`. Override in tests for stable ids. */
  newId?: () => string;
}

const defaultNewId = (): string => globalThis.crypto.randomUUID();
const EMPTY_QUESTIONS: ClarificationQuestion[] = [];
const EMPTY_CHECKPOINTS: CheckpointCandidate[] = [];

export function DraftProvider({ children, initialState = initialDraftState, newId = defaultNewId }: DraftProviderProps) {
  const [state, rawDispatch] = useReducer(draftReducer, initialState);
  // Always the latest state, updated synchronously, so two calls in one event handler both see the first one.
  const latest = useRef(state);

  const dispatch = useCallback((action: DraftAction) => {
    latest.current = draftReducer(latest.current, action);
    rawDispatch(action);
  }, []);

  const value = useMemo<DraftContextValue>(() => {
    const edit = (op: CheckpointOp): EditorResult => {
      const { result } = applyCheckpointOp(latest.current, op);
      if (result.ok) dispatch({ type: 'CHECKPOINT_OP', op });
      return result;
    };
    const draft = state.draft;
    return {
      state,
      questions: draft?.clarificationQuestions ?? EMPTY_QUESTIONS,
      checkpoints: draft?.checkpoints ?? EMPTY_CHECKPOINTS,
      gate: draft ? evaluatePublishGate(draft) : null,
      setText: (text) => dispatch({ type: 'SET_TEXT', text }),
      setRouteName: (name) => dispatch({ type: 'SET_ROUTE_NAME', name }),
      setCompiled: (result) => dispatch({ type: 'SET_COMPILED', result }),
      setRoutedPath: (routedPath) => dispatch({ type: 'SET_ROUTED_PATH', routedPath }),
      routedPathStale: isDraftRoutedPathStale(state),
      resolveQuestion: (questionId, answer) => {
        const { result } = applyResolveQuestion(latest.current, questionId, answer);
        if (result.ok) dispatch({ type: 'RESOLVE_QUESTION', questionId, answer });
        return result;
      },
      addCheckpoint: (atIndex, checkpoint) =>
        edit({
          type: 'ADD',
          checkpoint: checkpoint ?? { id: newId(), instruction: '', landmarkCues: [] },
          ...(atIndex !== undefined ? { atIndex } : {}),
        }),
      removeCheckpoint: (index) => edit({ type: 'REMOVE', index }),
      moveCheckpointUp: (index) => edit({ type: 'MOVE_UP', index }),
      moveCheckpointDown: (index) => edit({ type: 'MOVE_DOWN', index }),
      updateCheckpoint: (index, patch) => edit({ type: 'UPDATE', index, patch }),
      reset: () => dispatch({ type: 'RESET' }),
      serialize: () => serializeDraftState(latest.current),
      hydrate: (raw) => {
        const next = hydrateDraftState(raw);
        if (!next) return false;
        dispatch({ type: 'REPLACE', state: next });
        return true;
      },
      newId,
    };
  }, [state, dispatch, newId]);

  return createElement(DraftContext.Provider, { value }, children);
}

export function useDraft(): DraftContextValue {
  const ctx = useContext(DraftContext);
  if (!ctx) throw new Error('useDraft must be used inside <DraftProvider>.');
  return ctx;
}
