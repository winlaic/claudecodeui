import assert from 'node:assert/strict';

import { test } from 'vitest';

import { sortProjects } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import type { Project } from '@/shared/types';

function project(projectId: string, activity: number, isStarred = false): Project {
  return {
    projectId, displayName: projectId, fullPath: `/code/${projectId}`, isStarred,
    sessions: [{ id: `${projectId}-session`, lastActivity: new Date(activity).toISOString() }],
  };
}

const ids = (projects: Project[]) => projects.map(value => value.projectId);
const MINUTE = 60_000;

test('initial activity ordering remains newest first', () => {
  assert.deepEqual(ids(sortProjects([project('a', 0), project('b', MINUTE)], 'date')), ['b', 'a']);
});

test('alternating updates within three minutes retain the previous project order', () => {
  let projects = [project('a', 10 * MINUTE), project('b', 9 * MINUTE)];
  let ordered = sortProjects(projects, 'date');
  for (let update = 0; update < 50; update += 1) {
    const activeId = update % 2 === 0 ? 'b' : 'a';
    projects = projects.map(value => value.projectId === activeId ? project(activeId, 11 * MINUTE + update * 1000) : value);
    ordered = sortProjects(projects, 'date', ordered);
    assert.deepEqual(ids(ordered), ['a', 'b'], `alternating update ${update} must not reorder project groups`);
  }
});

test('promotion starts at exactly three minutes of activity lead', () => {
  const previous = [project('a', 0), project('b', 0)];
  assert.deepEqual(ids(sortProjects([project('a', 0), project('b', 3 * MINUTE - 1)], 'date', previous)), ['a', 'b']);
  assert.deepEqual(ids(sortProjects([project('a', 0), project('b', 3 * MINUTE)], 'date', previous)), ['b', 'a']);
});

test('a sufficiently newer project can move past several older projects', () => {
  const previous = [project('a', 2 * MINUTE), project('b', MINUTE), project('c', 0)];
  assert.deepEqual(ids(sortProjects([project('a', 2 * MINUTE), project('b', MINUTE), project('c', 5 * MINUTE)], 'date', previous)), ['c', 'a', 'b']);
});

test('a chain of close timestamps preserves its order without an inconsistent comparator', () => {
  const previous = [project('a', 0), project('b', 2 * MINUTE), project('c', 4 * MINUTE)];
  const input = [previous[2], previous[0], previous[1]];
  const result = sortProjects(input, 'date', previous);
  assert.deepEqual(ids(result), ['a', 'b', 'c']);
  assert.deepEqual(ids(sortProjects(input, 'date', result)), ['a', 'b', 'c']);
});

test('star priority takes effect immediately and each star group keeps its own activity order', () => {
  const previous = [project('a', 0), project('b', 0), project('c', 0)];
  const input = [project('a', 10 * MINUTE), project('b', 0, true), project('c', MINUTE, true)];
  assert.deepEqual(ids(sortProjects(input, 'date', previous)), ['b', 'c', 'a']);
});

test('name sorting ignores activity history while preserving star priority', () => {
  const input = [project('b', 10 * MINUTE), project('a', 0), project('c', 0, true)];
  assert.deepEqual(ids(sortProjects(input, 'name', input)), ['c', 'a', 'b']);
});

test('snapshot replacement retains order, drops removed projects and uses current row objects', () => {
  const previous = [project('a', 0), project('b', 0), project('removed', 0)];
  const input = [project('b', MINUTE), project('new', 5 * MINUTE), project('a', 0)];
  const originalIds = ids(input);
  const result = sortProjects(input, 'date', previous);
  assert.deepEqual(ids(result), ['new', 'a', 'b']);
  assert.deepEqual(ids(input), originalIds, 'sorting must not mutate the snapshot');
  for (const value of result) assert.equal(value, input.find(candidate => candidate.projectId === value.projectId));
});
