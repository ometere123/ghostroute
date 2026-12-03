import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppShell } from './AppShell';
import { MobileNav } from './MobileNav';

afterEach(cleanup);

describe('AppShell', () => {
  it('has a skip link, one main landmark, header and status slot', () => {
    render(
      <MemoryRouter>
        <AppShell statusSlot={<span>Online</span>}>
          <p>Content</p>
        </AppShell>
      </MemoryRouter>,
    );
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip.getAttribute('href')).toBe('#main-content');
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(mains[0]?.id).toBe('main-content');
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByText('Online')).toBeTruthy();
    expect(screen.getByText('Content')).toBeTruthy();
  });

  it('offers Home, Create and Saved in both navs', () => {
    render(
      <MemoryRouter>
        <AppShell>x</AppShell>
      </MemoryRouter>,
    );
    for (const name of ['Primary', 'Primary (mobile)']) {
      const nav = screen.getByRole('navigation', { name });
      const labels = Array.from(nav.querySelectorAll('a')).map((a) => a.textContent);
      expect(labels).toEqual(['Home', 'Create', 'Saved']);
    }
  });
});

describe('MobileNav', () => {
  it('marks only the current page with aria-current and keeps 44px targets', () => {
    render(
      <MemoryRouter initialEntries={['/saved']}>
        <MobileNav />
      </MemoryRouter>,
    );
    const links = screen.getAllByRole('link');
    const current = links.filter((l) => l.getAttribute('aria-current') === 'page');
    expect(current.map((l) => l.textContent)).toEqual(['Saved']);
    for (const l of links) {
      expect(l.className).toMatch(/min-h-\[(4[4-9]|[5-9]\d)px\]/);
      expect(l.className).toContain('min-w-[44px]');
    }
  });
});
