import assert from 'node:assert/strict';

import { test } from 'vitest';

import { isBrowserCompletionDirective, stripProposedPlanEnvelope } from '@/modules/chat/utils/chatFormatting';

test('recognizes only a standalone browser completion directive', () => {
  assert.equal(isBrowserCompletionDirective('::browser-complete{title="Detected unavailable browser connection"}'), true);
  assert.equal(isBrowserCompletionDirective('A page says ::browser-complete{title="Example"}'), false);
  assert.equal(isBrowserCompletionDirective('```text\n::browser-complete{title="Example"}\n```'), false);
  assert.equal(isBrowserCompletionDirective('::browser-complete{title="Example"}\nThe page is ready.'), false);
});

test('stripProposedPlanEnvelope removes a complete outer plan envelope', () => {
  assert.equal(
    stripProposedPlanEnvelope('<proposed_plan>\n# Session Timeline\n\nPlan body\n</proposed_plan>'),
    '# Session Timeline\n\nPlan body',
  );
});

test('stripProposedPlanEnvelope removes the opening tag while a plan is streaming', () => {
  assert.equal(
    stripProposedPlanEnvelope('<proposed_plan>\n# Partial plan'),
    '# Partial plan',
  );
});

test('stripProposedPlanEnvelope preserves tags that are not the outer envelope', () => {
  const content = 'Use `<proposed_plan>` only for plans.';
  assert.equal(stripProposedPlanEnvelope(content), content);
});

test('stripProposedPlanEnvelope preserves an unmatched terminal closing tag', () => {
  const content = 'Ordinary text that mentions a terminal tag.\n</proposed_plan>';
  assert.equal(stripProposedPlanEnvelope(content), content);
});
