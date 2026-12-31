import assert from 'node:assert/strict';

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { describe, it, vi } from 'vitest';

import { api } from '@/shared/api';
import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const shownCount = (used: number) => {
  const { getByRole, unmount } = render(<TokenUsageSummary usage={{ used }} />);
  const text = getByRole('button').querySelector('.composer-token-content > span:last-child')?.textContent;
  unmount();
  return text;
};

describe('TokenUsageSummary count', () => {
  it.each([
    ['remaining', 'contextRemaining', '100%'],
    ['used', 'contextUsed', '0%'],
  ])('keeps %s selected until a weekly balance arrives', async (mode, label, expected) => {
    localStorage.setItem('chat.usageDisplay', mode);
    let respond!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { respond = resolve; });
    const fetchUsage = vi.spyOn(api.providers, 'codexUsageWindows').mockReturnValue(pending);
    try {
      const view = render(<TokenUsageSummary codex usage={{ used: 100, total: 200 }} />);
      const button = view.getByRole('button');
      const content = button.querySelector('.composer-token-content')!;
      assert.equal(content.textContent, `chat:misc.${label}–%`);
      assert.equal(button.style.getPropertyValue('--context-progress'), '0');
      assert.ok(!button.title.includes('contextUsageButton'));
      respond(Response.json({ data: [{ usedPercent: 0, windowDurationMins: 10080 }] }));
      await waitFor(() => assert.equal(content.textContent, `chat:misc.${label}${expected}`));
    } finally {
      fetchUsage.mockRestore();
      localStorage.removeItem('chat.usageDisplay');
    }
  });

  it('keeps the selected quota on missing data and request failure, then recovers on refresh', async () => {
    const fetchUsage = vi.spyOn(api.providers, 'codexUsageWindows')
      .mockResolvedValueOnce(Response.json({ data: [] }))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(Response.json({ data: [{ usedPercent: null, windowDurationMins: 300 }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ usedPercent: 15, windowDurationMins: 300 }] }));
    try {
      const view = render(<TokenUsageSummary codex usage={{ used: 20, total: 50 }} />);
      const content = view.getByRole('button').querySelector('.composer-token-content')!;
      for (const expected of ['–%', '–%', '–%', '85%']) {
        await act(async () => {});
        assert.equal(content.textContent, `chat:misc.contextRemaining${expected}`);
        if (expected === '–%') document.dispatchEvent(new Event('visibilitychange'));
      }
    } finally {
      fetchUsage.mockRestore();
    }
  });

  it('prefers one five-hour capsule, shows both remaining balances in details and remembers the mode', async () => {
    const fetchUsage = vi.spyOn(api.providers, 'codexUsageWindows').mockImplementation(async () => new Response(JSON.stringify({
      success: true, data: [{ usedPercent: 21, windowDurationMins: 10080 }, { usedPercent: 12, windowDurationMins: 300 }],
    })));
    try {
      const view = render(<TokenUsageSummary codex usage={{ used: 46000, total: 200000 }} />);
      const button = view.getByRole('button');
      await waitFor(() => assert.ok(button.textContent?.includes('88%')));
      assert.equal(view.getAllByRole('button').length, 1);
      fireEvent.click(button);
      const short = await view.findByRole('progressbar', { name: 'chat:misc.quotaHours' });
      const weekly = view.getByRole('progressbar', { name: 'chat:misc.quotaWeekly' });
      assert.equal(short.getAttribute('aria-valuenow'), '88');
      assert.equal(weekly.getAttribute('aria-valuenow'), '79');
      fireEvent.click(view.getByRole('radio', { name: 'chat:misc.accountUsed' }));
      assert.ok(button.textContent?.includes('12%'));
      assert.equal(short.getAttribute('aria-valuenow'), '88');
      view.unmount();
      const next = render(<TokenUsageSummary codex usage={{ used: 100, total: 200 }} />);
      await waitFor(() => assert.ok(next.getByRole('button').textContent?.includes('12%')));
      next.rerender(<TokenUsageSummary usage={{ used: 100, total: 200 }} />);
      assert.ok(next.getByRole('button').textContent?.includes('100 / 200'));
    } finally {
      fetchUsage.mockRestore();
      localStorage.removeItem('chat.usageDisplay');
    }
  });

  it('shows a depleted five-hour quota even when weekly quota remains', async () => {
    const fetchUsage = vi.spyOn(api.providers, 'codexUsageWindows').mockImplementation(async () => new Response(JSON.stringify({
      success: true, data: [{ usedPercent: 12, windowDurationMins: 10080 }, { usedPercent: 100, windowDurationMins: 300 }],
    })));
    try {
      const view = render(<TokenUsageSummary codex usage={null} />);
      await waitFor(() => assert.equal(view.getByRole('button').querySelector('.composer-token-content > span:last-child')?.textContent, '0%'));
    } finally {
      fetchUsage.mockRestore();
    }
  });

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
    assert.equal(button.querySelector('.composer-token-content > span:last-child')?.textContent, '693k / 1M');
    assert.equal(button.style.getPropertyValue('--context-progress'), '0.693');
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
      const { getByRole, unmount } = render(<TokenUsageSummary usage={{ used: 10, total: 100 }} />);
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

  it('keeps a 329k / 475k context visibly past the halfway point', () => {
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: function (this: HTMLElement) { return this.classList.contains('composer-token-summary') ? 385 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: function (this: HTMLElement) { return this.classList.contains('composer-token-summary') ? 40 : 0; } });
    try {
      const { getByRole, unmount } = render(<TokenUsageSummary usage={{ used: 329_000, total: 475_000 }} />);
      const width = Number.parseFloat(getByRole('button').style.getPropertyValue('--liquid-width'));
      assert.ok(width > 50, `${width}% liquid width should be past halfway`);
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

  it('opens a Glisse details panel with context percentage and token breakdown', async () => {
    const { getByRole, getByText } = render(<TokenUsageSummary usage={{ used: 200_000, total: 475_000, cumulativeTokens: 1_046_000_000, inputTokens: 170_000, outputTokens: 30_000 }} />);
    assert.equal(getByRole('button').querySelector('.composer-token-content > span:last-child')?.textContent, '200k / 475k');
    fireEvent.click(getByRole('button'));
    await waitFor(() => assert.ok(getByRole('dialog').querySelector('.composer-context-overview')));
    assert.equal(getByRole('progressbar').getAttribute('aria-valuenow'), '42');
    assert.ok(getByText('chat:misc.contextInput'));
    assert.ok(getByText('chat:misc.contextOutput'));
    assert.ok(getByText('chat:misc.contextCumulative'));
  });
});
