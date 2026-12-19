import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, notificationPreferencesDb, userDb } from '@/modules/database/index.js';

test('notification card duration round-trips, preserves persistent zero, and migrates older preferences', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'notification-preferences-'));
  const previousDatabase = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'app.db');
  try {
    await initializeDatabase();
    const user = userDb.createUser('notification-duration', 'test-hash');
    const userId = Number(user.id);
    assert.equal(notificationPreferencesDb.getPreferences(userId).inAppDurationSeconds, 10);
    for (const inAppDurationSeconds of [0, 5, 10, 30]) {
      notificationPreferencesDb.updatePreferences(userId, { channels: { inApp: true }, inAppDurationSeconds });
      const preferences = notificationPreferencesDb.getPreferences(userId);
      assert.equal(preferences.inAppDurationSeconds, inAppDurationSeconds);
      assert.equal(preferences.channels.inApp, true);
      assert.equal('inAppDurationSeconds' in preferences.channels, false);
    }
    for (const inAppDurationSeconds of [undefined, -1, 1, '30', null]) {
      assert.equal(notificationPreferencesDb.updatePreferences(userId, { inAppDurationSeconds }).inAppDurationSeconds, 10);
    }
  } finally {
    closeConnection();
    if (previousDatabase === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousDatabase;
    await rm(root, { recursive: true, force: true });
  }
});
