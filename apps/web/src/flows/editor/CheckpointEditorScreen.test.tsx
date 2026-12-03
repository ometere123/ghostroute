// **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3, 5.4** (checkpoint editor constraints)
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { RouteDraft } from '@ghostroute/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { DraftProvider, initialDraftState, type DraftState } from '../../store/draftStore';
import { CheckpointEditorScreen, PUBLISH_BLOCKED_PREFIX } from './CheckpointEditorScreen';
import { REMOVE_DISABLED_REASON } from './CheckpointItem';

afterEach(cleanup);

const ID_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ID_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ID_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const cue = (id: string, description: string) => ({ id, description });

const cpA = { id: ID_A, instruction: 'Start at the gate', landmarkCues: [cue(ID_A, 'Blue gate')] };
const cpB = { id: ID_B, instruction: 'Go to the tree', landmarkCues: [cue(ID_B, 'Mango tree')] };
const cpC = { id: ID_C, instruction: 'Stop at the kiosk', landmarkCues: [cue(ID_C, 'Yellow kiosk')] };

const stateWith = (draft: RouteDraft): DraftState => ({ ...initialDraftState, draft, source: 'local' });
const draftOf = (checkpoints: RouteDraft['checkpoints'], clarificationQuestions: RouteDraft['clarificationQuestions'] = []): RouteDraft => ({
  checkpoints,
  landmarks: [],
  clarificationQuestions,
});

let counter = 0;
const newId = () => `dddddddd-dddd-4ddd-8ddd-${String(++counter).padStart(12, '0')}`;

function renderEditor(state: DraftState) {
  return render(
    <MemoryRouter initialEntries={['/create/edit']}>
      <DraftProvider initialState={state} newId={newId}>
        <Routes>
          <Route path="/create/edit" element={<CheckpointEditorScreen />} />
          <Route path="/create/preview" element={<p>PREVIEW PAGE</p>} />
          <Route path="/create" element={<p>CREATE PAGE</p>} />
        </Routes>
      </DraftProvider>
    </MemoryRouter>,
  );
}

const publishButton = () => screen.getByRole('button', { name: /Preview & publish/ }) as HTMLButtonElement;
const instructionOrder = () =>
  screen.getAllByLabelText('What should the traveler do here?').map((el) => (el as HTMLTextAreaElement).value);

describe('Checkpoint editor: remove', () => {
  it('disables every remove button with an explanation when exactly 2 checkpoints remain', () => {
    renderEditor(stateWith(draftOf([cpA, cpB])));
    for (const n of [1, 2]) {
      expect((screen.getByRole('button', { name: `Remove checkpoint ${n}` }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getAllByText(REMOVE_DISABLED_REASON)).toHaveLength(2);
  });

  it('enables remove with 3 checkpoints and removes one, which disables remove again', () => {
    renderEditor(stateWith(draftOf([cpA, cpB, cpC])));
    fireEvent.click(screen.getByRole('button', { name: 'Remove checkpoint 2' }));
    expect(instructionOrder()).toEqual(['Start at the gate', 'Stop at the kiosk']);
    expect((screen.getByRole('button', { name: 'Remove checkpoint 1' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('warns before removing a checkpoint that an open question points at, and keeps it on cancel', () => {
    const question = {
      id: ID_C,
      text: 'Which gate?',
      targetType: 'CHECKPOINT' as const,
      targetId: ID_B,
      status: 'UNRESOLVED' as const,
    };
    renderEditor(stateWith(draftOf([cpA, cpB, cpC], [question])));
    fireEvent.click(screen.getByRole('button', { name: 'Remove checkpoint 2' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/1 clarification question is about this checkpoint/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(instructionOrder()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Remove checkpoint 2' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove anyway' }));
    expect(instructionOrder()).toEqual(['Start at the gate', 'Stop at the kiosk']);
  });
});

describe('Checkpoint editor: publish gate', () => {
  it('enables publish when every checkpoint is complete and questions are resolved', () => {
    renderEditor(stateWith(draftOf([cpA, cpB])));
    expect(publishButton().disabled).toBe(false);
    expect(screen.queryByText(new RegExp(PUBLISH_BLOCKED_PREFIX))).toBeNull();
    fireEvent.click(publishButton());
    expect(screen.getByText('PREVIEW PAGE')).toBeTruthy();
  });

  it('disables publish with a visible reason and an inline error when a checkpoint has no instruction', () => {
    renderEditor(stateWith(draftOf([cpA, { ...cpB, instruction: '' }])));
    expect(publishButton().disabled).toBe(true);
    expect(screen.getByText(new RegExp(PUBLISH_BLOCKED_PREFIX))).toBeTruthy();
    const field = screen.getAllByLabelText('What should the traveler do here?')[1] as HTMLTextAreaElement;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain('-error');
  });

  it('disables publish when a checkpoint has no landmark cue, and enables it after one is added and filled', () => {
    renderEditor(stateWith(draftOf([cpA, { ...cpB, landmarkCues: [] }])));
    expect(publishButton().disabled).toBe(true);
    const second = within(screen.getByTestId('checkpoint-item-1'));
    fireEvent.click(second.getByRole('button', { name: 'Add a landmark cue' }));
    // A blank cue still blocks publishing.
    expect(publishButton().disabled).toBe(true);
    fireEvent.change(within(screen.getByTestId('checkpoint-item-1')).getByLabelText('Landmark cue 1'), {
      target: { value: 'Mango tree' },
    });
    expect(publishButton().disabled).toBe(false);
  });

  it('disables publish while a clarification question is unresolved', () => {
    const question = {
      id: ID_C,
      text: 'Which gate?',
      targetType: 'CHECKPOINT' as const,
      targetId: ID_A,
      status: 'UNRESOLVED' as const,
    };
    renderEditor(stateWith(draftOf([cpA, cpB], [question])));
    expect(publishButton().disabled).toBe(true);
  });
});

describe('Checkpoint editor: ordering and adding', () => {
  it('moves a checkpoint down then up and restores the original order', () => {
    renderEditor(stateWith(draftOf([cpA, cpB, cpC])));
    fireEvent.click(screen.getByRole('button', { name: 'Move checkpoint 1 down' }));
    expect(instructionOrder()).toEqual(['Go to the tree', 'Start at the gate', 'Stop at the kiosk']);
    fireEvent.click(screen.getByRole('button', { name: 'Move checkpoint 2 up' }));
    expect(instructionOrder()).toEqual(['Start at the gate', 'Go to the tree', 'Stop at the kiosk']);
  });

  it('disables move up on the first and move down on the last checkpoint', () => {
    renderEditor(stateWith(draftOf([cpA, cpB])));
    expect((screen.getByRole('button', { name: 'Move checkpoint 1 up' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Move checkpoint 2 down' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('inserts a blank checkpoint after the chosen one and blocks publishing until it is filled', () => {
    renderEditor(stateWith(draftOf([cpA, cpB])));
    fireEvent.click(screen.getByRole('button', { name: 'Insert a checkpoint after checkpoint 1' }));
    expect(instructionOrder()).toEqual(['Start at the gate', '', 'Go to the tree']);
    expect(publishButton().disabled).toBe(true);
  });

  it('adds a checkpoint at the end', () => {
    renderEditor(stateWith(draftOf([cpA, cpB])));
    fireEvent.click(screen.getByRole('button', { name: 'Add checkpoint at the end' }));
    expect(instructionOrder()).toEqual(['Start at the gate', 'Go to the tree', '']);
  });
});

describe('Checkpoint editor: misc', () => {
  it('redirects to /create when there is no draft', () => {
    renderEditor(initialDraftState);
    expect(screen.getByText('CREATE PAGE')).toBeTruthy();
  });

  it('labels recovery instructions as optional and never-guess', () => {
    renderEditor(stateWith(draftOf([cpA, cpB])));
    expect(screen.getAllByText(/Never guess/).length).toBe(2);
  });

  it('shows the author sentence a compiled checkpoint came from', () => {
    renderEditor({ ...stateWith(draftOf([cpA, cpB])), text: 'Begin. Start at the Blue gate near home. Then go on.' });
    expect(screen.getByText(/Start at the Blue gate near home\./)).toBeTruthy();
  });
});
