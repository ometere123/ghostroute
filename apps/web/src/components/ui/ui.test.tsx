import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Badge, Button, Dialog, Textarea, type BadgeStatus } from './index';

afterEach(cleanup);

describe('Button', () => {
  it('does not fire onClick when disabled', () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('is busy, blocked and shows a spinner while loading, keeping its label', () => {
    const onClick = vi.fn();
    const { container } = render(<Button loading onClick={onClick}>Publish</Button>);
    const button = screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.disabled).toBe(true);
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('defaults to type="button" and fires onClick when enabled', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    const button = screen.getByRole('button', { name: 'Go' });
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('Dialog', () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          title="Confirm"
          footer={
            <>
              <button>First</button>
              <button>Last</button>
            </>
          }
        />
      </>
    );
  }

  it('is a labelled modal, focuses inside, and returns focus on Escape', () => {
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect((document.activeElement as HTMLElement).textContent).toBe('First');

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('wraps Tab and Shift+Tab inside the dialog', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog');
    const last = screen.getByRole('button', { name: 'Last' });
    const first = screen.getByRole('button', { name: 'First' });

    last.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe('Textarea', () => {
  it('shows a live character counter and links it, the description and the error via aria-describedby', () => {
    render(
      <Textarea label="Directions" description="Write it as you would say it" error="Too short" showCounter maxLength={10} />,
    );
    const field = screen.getByLabelText('Directions') as HTMLTextAreaElement;
    expect(screen.getByText('0 / 10')).toBeTruthy();

    fireEvent.change(field, { target: { value: 'abcd' } });
    const counter = screen.getByText('4 / 10');
    expect(counter.getAttribute('aria-live')).toBe('polite');

    const ids = (field.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toHaveLength(3);
    expect(ids).toContain(counter.id);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Too short');
  });

  it('counts a controlled value', () => {
    render(<Textarea label="Note" showCounter maxLength={20} value="hello" onChange={() => undefined} />);
    expect(screen.getByText('5 / 20')).toBeTruthy();
  });
});

describe('Badge', () => {
  const statuses: BadgeStatus[] = ['confirmed', 'current', 'uncertain', 'blocked', 'stale', 'info'];
  it.each(statuses)('%s badge has an icon and a text label', (status) => {
    const { container } = render(<Badge status={status} />);
    expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect((container.textContent ?? '').trim().length).toBeGreaterThan(0);
  });
});
