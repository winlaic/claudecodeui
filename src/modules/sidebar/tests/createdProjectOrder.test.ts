import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';

import { useProjectPresentationOrder } from '@/modules/sidebar/hooks/useProjectPresentationOrder';
import type { Project } from '@/shared/types';

const project = (projectId: string): Project => ({ projectId, displayName: projectId, fullPath: `/workspace/${projectId}` });
test('successive project creations lead the list and retain normal ordering across refreshed snapshots', () => {
  const view = renderHook(useProjectPresentationOrder);
  const original = [project('A'), project('B'), project('Z')];
  expect(view.result.current.applyPresentationOrder(original)).toBe(original);
  act(() => view.result.current.recordProjectPresentation('Z'));
  expect(view.result.current.applyPresentationOrder(original).map(project => project.projectId)).toEqual(['Z', 'A', 'B']);
  act(() => view.result.current.recordProjectPresentation('Y'));
  expect(view.result.current.applyPresentationOrder([project('B'), project('Z'), project('Y'), project('A')]).map(project => project.projectId)).toEqual(['Y', 'Z', 'B', 'A']);
  expect(view.result.current.applyPresentationOrder([project('B'), project('A')]).map(project => project.projectId)).toEqual(['B', 'A']);
});

test('presenting the same existing project again advances the reveal event without duplicating its rank', () => {
  const view = renderHook(useProjectPresentationOrder);
  act(() => view.result.current.recordProjectPresentation('A'));
  const revision = view.result.current.presentationRevision;
  act(() => view.result.current.recordProjectPresentation('A'));
  expect(view.result.current.presentationRevision).toBe(revision + 1);
  expect(view.result.current.applyPresentationOrder([project('B'), project('A')]).map(project => project.projectId)).toEqual(['A', 'B']);
});
