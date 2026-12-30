import assert from 'node:assert/strict';

import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, it, vi } from 'vitest';

import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { summary?: string }) => options?.summary ?? key }),
}));

const shownCount = (used: number) => {
  const { getByRole, unmount } = render(<TokenUsageSummary usage={{ used }} />);
  const text = getByRole('button').title.split(' · ').at(-1);
  unmount();
  return text;
};

describe('TokenUsageSummary count', () => {
  beforeEach(() => localStorage.removeItem('chat.contextDisplay'));

  it('carries a count that rounds up into the next unit', () => {
    assert.equal(shownCount(9_949), '9.9k / —');
    assert.equal(shownCount(9_960), '10k / —');
    assert.equal(shownCount(376_000), '376k / —');
    assert.equal(shownCount(999_499), '999k / —');
    assert.equal(shownCount(999_600), '1M / —');
    assert.equal(shownCount(9_960_000), '10M / —');
    assert.equal(shownCount(1_100_000_000), '1.1B / —');
    assert.equal(shownCount(1_500_000_000), '1.5B / —');
    assert.equal(shownCount(1_200_000_000_000), '1.2T / —');
  });

  it('shows a compact context ratio and progress without a duplicate icon', () => {
    const { getByRole } = render(<TokenUsageSummary usage={{ used: 693_000, total: 1_000_000 }} />);
    const button = getByRole('button');
    assert.equal(button.querySelector('svg'), null);
    assert.equal(button.querySelector('.composer-token-content > span:last-child')?.textContent, '31%');
    assert.equal(Number(button.style.getPropertyValue('--context-progress')).toFixed(3), '0.307');
    assert.ok(button.querySelector('.composer-token-progress'), 'the color layer sits inside the glass button under its text');
    assert.equal(button.querySelector('.composer-token-meniscus'), null, 'the liquid surface stays sharp');
    assert.ok(button.querySelector('.composer-token-liquid-halo'), 'the liquid tint gets its own clipped text halo');
    assert.equal(button.style.getPropertyValue('--context-halo-color'), 'hsl(120 52% 40%)');
  });

  it('maps usage to a flat left-gravity liquid surface by capsule area, not width', () => {
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: function (this: HTMLElement) { return this.classList.contains('composer-token-summary') ? 120 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: function (this: HTMLElement) { return this.classList.contains('composer-token-summary') ? 40 : 0; } });
    try {
      const { getByRole, unmount } = render(<TokenUsageSummary usage={{ used: 90, total: 100 }} />);
      const width = Number.parseFloat(getByRole('button').style.getPropertyValue('--liquid-width'));
      assert.ok(width > 10, 'the left rounded end needs more than 10% of the capsule width to hold 10% of its area');
      unmount();
    } finally {
      if (clientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidth);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (clientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeight);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });

  it('fills less than half the capsule when most of the context has been used', () => {
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: function (this: HTMLElement) { return this.classList.contains('composer-token-summary') ? 385 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: function (this: HTMLElement) { return this.classList.contains('composer-token-summary') ? 40 : 0; } });
    try {
      const { getByRole, unmount } = render(<TokenUsageSummary usage={{ used: 329_000, total: 475_000 }} />);
      const width = Number.parseFloat(getByRole('button').style.getPropertyValue('--liquid-width'));
      assert.ok(width < 50 && width > 25, `${width}% liquid width should show remaining space`);
      unmount();
    } finally {
      if (clientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidth);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (clientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeight);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });

  it('keeps at least 100k remaining green across providers and scales smaller windows to their own capacity', () => {
    const { getByRole, rerender } = render(<TokenUsageSummary usage={{ used: 900_000, total: 1_000_000 }} />);
    assert.equal(getByRole('button').style.getPropertyValue('--context-hue'), '120');
    rerender(<TokenUsageSummary usage={{ used: 925_000, total: 1_000_000 }} />);
    assert.equal(getByRole('button').style.getPropertyValue('--context-hue'), '90');
    rerender(<TokenUsageSummary usage={{ used: 0, total: 32_000 }} />);
    assert.equal(getByRole('button').style.getPropertyValue('--context-hue'), '120');
    rerender(<TokenUsageSummary usage={{ used: 16_000, total: 32_000 }} />);
    assert.equal(getByRole('button').style.getPropertyValue('--context-hue'), '60');
  });

  it('displays unknown, empty and exhausted budgets and remembers the selected mode', async () => {
    const { getByRole, rerender, unmount } = render(<TokenUsageSummary usage={null} />);
    const displayed = () => getByRole('button').querySelector('.composer-token-content > span:last-child')?.textContent;
    assert.equal(displayed(), '—');
    rerender(<TokenUsageSummary usage={{ contextKnown: false, total: 100 }} />);
    assert.equal(displayed(), '—');
    rerender(<TokenUsageSummary usage={{ used: 0, total: 100 }} />);
    assert.equal(displayed(), '100%');
    rerender(<TokenUsageSummary usage={{ used: 120, total: 100 }} />);
    assert.equal(displayed(), '0%');
    fireEvent.click(getByRole('button'));
    await waitFor(() => assert.ok(getByRole('dialog')));
    fireEvent.click(getByRole('radio', { name: 'chat:misc.contextUsed' }));
    unmount();
    const next = render(<TokenUsageSummary usage={{ used: 10, total: 100 }} />);
    assert.equal(next.getByRole('button').querySelector('.composer-token-content > span:last-child')?.textContent, '10%');
  });

  it('opens a Glisse details panel with context percentage and token breakdown', async () => {
    const { getByRole, getByText } = render(<TokenUsageSummary usage={{ used: 200_000, total: 475_000, cumulativeTokens: 1_046_000_000, inputTokens: 170_000, outputTokens: 30_000 }} />);
    assert.equal(getByRole('button').querySelector('.composer-token-content > span:last-child')?.textContent, '58%');
    fireEvent.click(getByRole('button'));
    await waitFor(() => assert.ok(getByRole('dialog').querySelector('.composer-context-overview')));
    assert.equal(getByRole('progressbar').getAttribute('aria-valuenow'), '42');
    assert.ok(getByText('chat:misc.contextInput'));
    assert.ok(getByText('chat:misc.contextOutput'));
    assert.ok(getByText('chat:misc.contextCumulative'));
  });
});
