// **Validates: Requirements 3.4, 5.1, 5.2, 5.3** (panel lists every blocking category)
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { evaluatePublishGate, type PublishGateIssue } from '@ghostroute/core';
import { DraftProvider } from '../../store/draftStore';
import { AmbiguityReviewScreen } from './AmbiguityReviewScreen';
import { excerptsForQuestion, highlightSegments } from './excerpts';
import { BLOCKED_DRAFT, DIRECTIONS, VALID_DRAFT, stateFor } from './gateFixtures';
import { ValidationGatePanel } from './ValidationGatePanel';

afterEach(cleanup);

describe('ValidationGatePanel', () => {
  it('lists every blocking category for a blocked draft and links each issue', () => {
    const gate = evaluatePublishGate(BLOCKED_DRAFT);
    const picked: PublishGateIssue[] = [];
    render(<ValidationGatePanel gate={gate} onSelectIssue={(i) => picked.push(i)} />);

    expect(gate.blockingCategories).toEqual(['UNRESOLVED_QUESTIONS', 'MISSING_INSTRUCTIONS', 'MISSING_LANDMARK_CUES']);
    const panel = screen.getByTestId('validation-gate');
    expect(panel.getAttribute('role')).toBe('status');
    for (const category of gate.blockingCategories) {
      expect(panel.querySelector(`[data-category="${category}"]`)).toBeTruthy();
    }
    expect(screen.getByText(/Unanswered questions/)).toBeTruthy();
    expect(screen.getByText(/Checkpoints without an instruction/)).toBeTruthy();
    expect(screen.getByText(/Checkpoints without a landmark cue/)).toBeTruthy();

    const missing = panel.querySelector('[data-category="MISSING_INSTRUCTIONS"]') as HTMLElement;
    fireEvent.click(within(missing).getByRole('button'));
    expect(picked).toHaveLength(1);
    expect(picked[0]?.category).toBe('MISSING_INSTRUCTIONS');
    expect(picked[0]?.checkpointIndex).toBe(1);
  });

  it('shows a success state for a valid draft', () => {
    render(<ValidationGatePanel gate={evaluatePublishGate(VALID_DRAFT)} />);
    const panel = screen.getByTestId('validation-gate');
    expect(panel.getAttribute('data-can-publish')).toBe('true');
    expect(screen.getByText(/Ready to publish/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('excerpt helpers', () => {
  it('extracts quoted excerpts and highlights them in the original text', () => {
    expect(excerptsForQuestion({ text: 'Is "big tree…" fine? "big tree"' })).toEqual(['big tree']);
    const segs = highlightSegments(DIRECTIONS, ['big   tree']);
    expect(segs.map((s) => s.text).join('')).toBe(DIRECTIONS);
    expect(segs.filter((s) => s.highlighted).map((s) => s.text)).toEqual(['big tree']);
  });
});

describe('AmbiguityReviewScreen', () => {
  function renderScreen(state?: ReturnType<typeof stateFor>) {
    return render(
      <MemoryRouter initialEntries={['/create/review']}>
        <DraftProvider {...(state ? { initialState: state } : {})}>
          <Routes>
            <Route path="/create/review" element={<AmbiguityReviewScreen />} />
            <Route path="/create" element={<p>text input page</p>} />
            <Route path="/create/edit" element={<p>editor page</p>} />
          </Routes>
        </DraftProvider>
      </MemoryRouter>,
    );
  }

  it('redirects to /create when there is no draft', () => {
    renderScreen();
    expect(screen.getByText('text input page')).toBeTruthy();
  });

  it('highlights the excerpt, tracks progress and still allows continuing with open questions', () => {
    renderScreen(stateFor(BLOCKED_DRAFT));
    expect(screen.getByTestId('progress').textContent).toBe('0 of 1 resolved');
    expect(screen.getByTestId('original-text').querySelector('mark')?.textContent).toBe('big tree');
    expect(screen.getByTestId('validation-gate').getAttribute('data-can-publish')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'big tree' }));
    expect(screen.getByTestId('progress').textContent).toBe('1 of 1 resolved');

    fireEvent.click(screen.getByRole('button', { name: 'Continue to checkpoints' }));
    expect(screen.getByText('editor page')).toBeTruthy();
  });
});
