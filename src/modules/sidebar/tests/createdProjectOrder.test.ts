import { act, renderHook } from '@testing-library/react';
import { expect, test } from 'vitest';

import { useCreatedProjectOrder } from '@/modules/sidebar/hooks/useCreatedProjectOrder';
import type { Project } from '@/shared/types';

const project = (projectId: string): Project => ({ projectId, displayName: projectId, fullPath: `/workspace/${projectId}` });
test('successive project creations lead the list and retain normal ordering across refreshed snapshots', () => {
  const view = renderHook(useCreatedProjectOrder);
  const original = [project('A'), project('B'), project('Z')];
  expect(view.result.current.applyCreationOrder(original)).toBe(original);
  act(() => view.result.current.recordProjectCreation('Z'));
  expect(view.result.current.applyCreationOrder(original).map(project => project.projectId)).toEqual(['Z', 'A', 'B']);
  act(() => view.result.current.recordProjectCreation('Y'));
  expect(view.result.current.applyCreationOrder([project('B'), project('Z'), project('Y'), project('A')]).map(project => project.projectId)).toEqual(['Y', 'Z', 'B', 'A']);
  expect(view.result.current.applyCreationOrder([project('B'), project('A')]).map(project => project.projectId)).toEqual(['B', 'A']);
});
