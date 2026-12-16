import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { createElement, StrictMode, useLayoutEffect } from 'react';
import type { ReactNode } from 'react';
import { test } from 'vitest';

import { useProjectActivityOrder } from '@/modules/sidebar/hooks/useProjectActivityOrder';
import { useProjectPresentationOrder } from '@/modules/sidebar/hooks/useProjectPresentationOrder';
import type { Project, ProjectSortOrder } from '@/shared/types';

function project(projectId: string, minute: number): Project {
  return { projectId, displayName: projectId, fullPath: `/code/${projectId}`,
    sessions: [{ id: `${projectId}-session`, summary: `updated at ${minute}`, lastActivity: new Date(minute * 60_000).toISOString() }] };
}

const ids = (projects: Project[]) => projects.map(value => value.projectId);

test('snapshot updates commit the retained order and current data together in StrictMode', () => {
  const committed: Project[][] = [];
  const initial = [project('a', 10), project('b', 9)];
  const view = renderHook(({ projects }) => {
    const ordered = useProjectActivityOrder(projects, 'date');
    useLayoutEffect(() => { committed.push(ordered); }, [ordered]);
    return ordered;
  }, {
    initialProps: { projects: initial },
    wrapper: ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children),
  });
  committed.length = 0;
  const refreshed = [project('b', 11), project('a', 10)];
  view.rerender({ projects: refreshed });
  assert.ok(committed.length > 0);
  for (const snapshot of committed) {
    assert.deepEqual(ids(snapshot), ['a', 'b'], 'no intermediate chronological order should commit');
    assert.equal(snapshot[0], refreshed[1]);
    assert.equal(snapshot[1], refreshed[0]);
  }
  assert.equal(view.result.current[1].sessions?.[0].summary, 'updated at 11');
});

test('a project promotes after a three-minute lead and subsequent close updates keep its new position', () => {
  const view = renderHook(({ projects }) => useProjectActivityOrder(projects, 'date'), {
    initialProps: { projects: [project('a', 10), project('b', 9)] },
  });
  view.rerender({ projects: [project('a', 10), project('b', 13)] });
  assert.deepEqual(ids(view.result.current), ['b', 'a']);
  view.rerender({ projects: [project('a', 14), project('b', 13)] });
  assert.deepEqual(ids(view.result.current), ['b', 'a']);
});

test('explicit sorting mode changes discard activity hysteresis', () => {
  const initialProps: { projects: Project[]; sortOrder: ProjectSortOrder } = {
    projects: [project('a', 10), project('b', 9)], sortOrder: 'date',
  };
  const view = renderHook(({ projects, sortOrder }) => useProjectActivityOrder(projects, sortOrder), { initialProps });
  const projects = [project('a', 10), project('b', 11)];
  view.rerender({ projects, sortOrder: 'date' });
  assert.deepEqual(ids(view.result.current), ['a', 'b']);
  view.rerender({ projects, sortOrder: 'name' });
  assert.deepEqual(ids(view.result.current), ['a', 'b']);
  view.rerender({ projects, sortOrder: 'date' });
  assert.deepEqual(ids(view.result.current), ['b', 'a']);
});

test('an initially empty list starts with chronological order when its first snapshot arrives', () => {
  const view = renderHook(({ projects }) => useProjectActivityOrder(projects, 'date'), {
    initialProps: { projects: [] as Project[] },
  });
  view.rerender({ projects: [project('a', 10), project('b', 11)] });
  assert.deepEqual(ids(view.result.current), ['b', 'a']);
});

test('an unrelated render retains the cached array without another ordering update', () => {
  const projects = [project('a', 10), project('b', 9)];
  const view = renderHook(() => useProjectActivityOrder(projects, 'date'));
  const ordered = view.result.current;
  view.rerender();
  assert.equal(view.result.current, ordered);
});

test('explicit project creation remains above stabilized activity ordering', () => {
  const view = renderHook(({ projects }) => {
    const activityOrder = useProjectActivityOrder(projects, 'date');
    const presentation = useProjectPresentationOrder();
    return { projects: presentation.applyPresentationOrder(activityOrder), record: presentation.recordProjectPresentation };
  }, { initialProps: { projects: [project('a', 10), project('b', 9)] } });
  act(() => view.result.current.record('new'));
  view.rerender({ projects: [project('a', 10), project('b', 11), project('new', 0)] });
  assert.deepEqual(ids(view.result.current.projects), ['new', 'a', 'b']);
});
