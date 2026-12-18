import assert from 'node:assert/strict';
import test from 'node:test';

// Load the runtime first in this test process. Importing the WebSocket barrel
// before the runtime can conceal an eager registry initialization cycle.
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';

test('the Codex runtime can initialize before the gateway and provider registry', () => {
  assert.equal(providerRegistry.resolveProvider('codex').runtime, codexRuntime);
});
