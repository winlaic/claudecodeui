import assert from 'node:assert/strict';

import { test } from 'vitest';

import { filterProjects } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import type { Project } from '@/shared/types';

const projects: Project[] = [
  { projectId: 'cloudcli', displayName: 'Cloud CLI', fullPath: '/Users/lxye/Code/cloudcli' },
  { projectId: 'touch-board', displayName: 'Touch Board', fullPath: '/Users/lxye/Code/esp32s3-touchb' },
];

test('project search tolerates typos and matches project paths', () => {
  assert.deepEqual(filterProjects(projects, 'clod cli').map(project => project.projectId), ['cloudcli']);
  assert.deepEqual(filterProjects(projects, 'touchb').map(project => project.projectId), ['touch-board']);
});

test('empty project search preserves the current project order', () => {
  assert.equal(filterProjects(projects, ''), projects);
});
