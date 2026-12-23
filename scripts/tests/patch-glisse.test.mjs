import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { test } from 'node:test';

test('the install patch is idempotent and both Glisse builds keep native defaults and honor zero', () => {
  const paths = ['index.js', 'index.cjs'].map(file => new URL(`../../node_modules/glisse/dist/${file}`, import.meta.url));
  const before = paths.map(path => readFileSync(path, 'utf8'));
  execFileSync(process.execPath, ['scripts/patch-glisse.mjs']);
  assert.deepEqual(paths.map(path => readFileSync(path, 'utf8')), before);
  for (const source of before) {
    const tuning = source.match(/function tuning\(style, shape, options\) \{[\s\S]*?\n\}/)[0];
    const options = source.match(/const SEGMENT_LENS = \{[\s\S]*?\n\};/)[0];
    const context = vm.createContext({});
    vm.runInContext(`${tuning}\n${options}\nglobalThis.read = value => tuning({getPropertyValue: name => name === '--lg-glass-dispersion' ? value : ''}, {width: 80, height: 40}, SEGMENT_LENS).dispersion;`, context);
    assert.equal(context.read(''), .1);
    assert.equal(context.read('0'), 0);
    assert.ok(Math.abs(context.read('.6') - .1) < 1e-12);
    assert.ok(Math.abs(context.read('1.2') - .2) < 1e-12);
  }
});
