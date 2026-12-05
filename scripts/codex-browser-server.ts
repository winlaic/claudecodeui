// The browser test launcher composes an isolated provider fixture with the real server entry.
import '../server/modules/providers/tests/fixtures/codex-browser-fixture.js';

await import('../server/index.js');
