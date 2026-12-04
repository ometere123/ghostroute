import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MALFORMED_LINK_MESSAGE,
  NO_RECENT_MESSAGE,
  SharedRoutePanel,
  UNAVAILABLE_LINK_MESSAGE,
} from './SharedRoutePanel';

afterEach(() => cleanup());

const ID = '123e4567-e89b-42d3-a456-426614174000';
const TOKEN = 'A'.repeat(43);
const submit = (value: string) => {
  fireEvent.change(screen.getByLabelText('Share link'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
};

describe('SharedRoutePanel', () => {
  it('opens a valid link with the parsed id and token', async () => {
    const onOpenLink = vi.fn().mockResolvedValue('opened');
    render(<SharedRoutePanel recent={[]} onOpenLink={onOpenLink} onOpenRecent={vi.fn()} />);
    submit(`https://example.test/route/${ID}?token=${TOKEN}`);
    await waitFor(() => expect(onOpenLink).toHaveBeenCalledWith({ routeId: ID, token: TOKEN }));
  });

  it('shows a malformed message that does not echo the pasted text', () => {
    const onOpenLink = vi.fn();
    render(<SharedRoutePanel recent={[]} onOpenLink={onOpenLink} onOpenRecent={vi.fn()} />);
    submit(`https://example.test/route/${ID}?token=short-secret`);
    const alert = screen.getByText(MALFORMED_LINK_MESSAGE);
    expect(alert.textContent).not.toContain('short-secret');
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('shows one non-revealing message for an unavailable link', async () => {
    render(<SharedRoutePanel recent={[]} onOpenLink={() => 'unavailable'} onOpenRecent={vi.fn()} />);
    submit(`/route/${ID}?token=${TOKEN}`);
    expect(await screen.findByText(UNAVAILABLE_LINK_MESSAGE)).toBeTruthy();
    expect(UNAVAILABLE_LINK_MESSAGE).not.toMatch(/revoked|expired\.|unknown/i);
  });

  it('lists recent routes, or states why the list is empty', () => {
    const onOpenRecent = vi.fn();
    const { unmount } = render(
      <SharedRoutePanel recent={[{ routeId: ID, name: 'Synthetic Market Walk', version: 2, updated: true }]} onOpenLink={vi.fn()} onOpenRecent={onOpenRecent} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Synthetic Market Walk/ }));
    expect(onOpenRecent).toHaveBeenCalledWith(ID);
    expect(screen.getByText('Route Updated')).toBeTruthy();
    unmount();
    render(<SharedRoutePanel recent={[]} onOpenLink={vi.fn()} onOpenRecent={vi.fn()} />);
    expect(screen.getByTestId('no-recent').textContent).toBe(NO_RECENT_MESSAGE);
  });
});
