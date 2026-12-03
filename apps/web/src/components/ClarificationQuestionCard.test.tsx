// **Validates: Requirements 3.2, 3.3** (only the author's chip or 3+ character text resolves a question)
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DraftProvider, useDraft } from '../store/draftStore';
import { BLOCKED_DRAFT, Q1, stateFor } from '../flows/create/gateFixtures';
import { ClarificationQuestionCard } from './ClarificationQuestionCard';

// Real store and real core resolveQuestion, no mocks.
function Harness() {
  const { questions, resolveQuestion } = useDraft();
  const q = questions.find((x) => x.id === Q1)!;
  return (
    <>
      <ClarificationQuestionCard question={q} excerpts={['big tree']} onResolve={resolveQuestion} />
      <output data-testid="status">{q.status}</output>
    </>
  );
}

function renderCard() {
  return render(
    <DraftProvider initialState={stateFor(BLOCKED_DRAFT)}>
      <Harness />
    </DraftProvider>,
  );
}

const input = () => screen.getByLabelText('Your own answer') as HTMLInputElement;
const status = () => screen.getByTestId('status').textContent;

afterEach(cleanup);

describe('ClarificationQuestionCard resolution', () => {
  it('does not resolve with a free-text answer under 3 trimmed characters and shows an inline message', () => {
    renderCard();
    fireEvent.change(input(), { target: { value: ' ab ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect(status()).toBe('UNRESOLVED');
    expect(screen.getByRole('alert').textContent).toContain('at least 3 characters');
  });

  it('does not resolve an empty answer', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect(status()).toBe('UNRESOLVED');
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('resolves with a free-text answer of exactly 3 characters and shows it with Edit answer', () => {
    renderCard();
    fireEvent.change(input(), { target: { value: 'oak' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect(status()).toBe('RESOLVED');
    expect(screen.getByText('oak', { exact: false, selector: 'p:not([role])' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit answer/ })).toBeTruthy();
    expect(screen.getAllByRole('status').some((el) => el.textContent === 'Answer saved: oak')).toBe(true);
  });

  it('resolves immediately when a proposed-answer chip is clicked', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'big tree' }));
    expect(status()).toBe('RESOLVED');
  });

  it('lets the author edit a resolved answer', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'big tree' }));
    fireEvent.click(screen.getByRole('button', { name: /Edit answer/ }));
    expect(input().value).toBe('big tree');
    fireEvent.change(input(), { target: { value: 'tall mango tree' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    expect(status()).toBe('RESOLVED');
    expect(screen.getByText('tall mango tree', { exact: false, selector: 'p:not([role])' })).toBeTruthy();
  });
});
