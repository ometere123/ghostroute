// <TextInputScreen /> at /create. Must be rendered inside <DraftProvider> and a Router.
// The author types or pastes directions (max 10,000 characters), optionally fills the box from a
// synthetic example, and compiles. When a draft exists the screen goes to /create/review.
import { MAX_DIRECTION_TEXT_LENGTH } from '@ghostroute/core';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { CompileResult } from '../../api/compileStrategy';
import { Textarea } from '../../components/ui';
import { getUseAi, setUseAi } from '../../store/aiPreference';
import { useDraft } from '../../store/draftStore';
import { SavedDrafts } from './SavedDrafts';
import { CompileButton } from './CompileButton';
import { CompilerSourceBadge } from './CompilerSourceBadge';
import { EXAMPLE_DIRECTIONS } from './examples';

export function TextInputScreen() {
  const navigate = useNavigate();
  const { state, setText, setCompiled } = useDraft();
  const [params] = useSearchParams();
  const [useAi, setUseAiState] = useState(getUseAi);

  function handleCompiled(result: CompileResult) {
    setCompiled(result);
    navigate('/create/review');
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-2 text-3xl font-extrabold text-inkCharcoal">Create a route</h1>
      <p className="mb-6 text-lg text-inkCharcoal">
        Write the directions the way you would say them out loud. GhostRoute will split them into checkpoints and ask
        you about anything unclear. Nothing is guessed for you.
      </p>

      <Textarea
        label="Your directions"
        description="Name the landmarks you would point at: gates, trees, kiosks, buildings."
        placeholder="Start at the blue gate, then turn left at the big mango tree…"
        value={state.text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_DIRECTION_TEXT_LENGTH}
        showCounter
        rows={9}
        autoComplete="off"
        spellCheck
      />

      <section aria-labelledby="examples-heading" className="mt-4">
        <h2 id="examples-heading" className="mb-2 text-base font-bold text-inkCharcoal">
          Try an example
        </h2>
        <p className="mb-2 text-sm text-inkCharcoal">These are made-up directions. They do not describe a real place.</p>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {EXAMPLE_DIRECTIONS.map((ex) => (
            <li key={ex.id}>
              <button
                type="button"
                onClick={() => setText(ex.text)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center rounded-full border-2 border-inkCharcoal bg-warmCream px-4 text-base font-semibold text-inkCharcoal hover:bg-sunshine focus-visible:outline-none focus-visible:shadow-focus"
              >
                {ex.label}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <label className="mt-6 flex min-h-[44px] cursor-pointer items-start gap-3 text-inkCharcoal">
        <input
          type="checkbox"
          checked={useAi}
          onChange={(e) => {
            setUseAiState(e.target.checked);
            setUseAi(e.target.checked);
          }}
          className="mt-1 h-6 w-6 shrink-0 accent-inkCharcoal focus-visible:outline-none focus-visible:shadow-focus"
        />
        <span>
          <span className="block font-bold">Use AI assistance when available</span>
          <span className="block text-sm">
            AI can help read Nigerian English and Pidgin. It only uses your words, and you still answer every question.
            Turn it off to use the standard rules. When you are offline, compiling always happens on this device.
          </span>
        </span>
      </label>

      <CompileButton text={state.text} onCompiled={handleCompiled} preferLocal={!useAi} className="mt-4" />

      <SavedDrafts resumeId={params.get('resume')} />

      {state.draft && state.source ? (
        <section aria-label="Current draft" className="mt-8 rounded-lg border-2 border-inkCharcoal bg-oceanBlue-tint p-4">
          <p className="mb-2 font-bold text-inkCharcoal">You already have a draft in progress.</p>
          <CompilerSourceBadge source={state.source} fallbackReason={state.fallbackReason} className="mb-3" />
          <Link
            to="/create/review"
            className="inline-flex min-h-[44px] min-w-[44px] items-center rounded-md border-2 border-inkCharcoal bg-paper px-4 font-display font-semibold text-inkCharcoal underline underline-offset-4"
          >
            Continue to review
          </Link>
        </section>
      ) : null}
    </div>
  );
}
