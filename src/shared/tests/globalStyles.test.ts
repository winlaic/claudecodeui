// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import autoprefixer from 'autoprefixer';
import { transform } from 'esbuild';
import postcss from 'postcss';
import type { Root } from 'postcss';
import tailwindcss from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig';
import { beforeAll, describe, expect, it } from 'vitest';

let css: string;
let root: Root;

beforeAll(async () => {
  const config = loadConfig(path.resolve('tailwind.config.js'));
  const result = await postcss([tailwindcss({
    ...config,
    content: [{ extension: 'tsx', raw: `
      if (!user || !error || !assistant) return null;
      <div className="chat-message user assistant error mobile-touch-target ios-bottom-safe min-h-0" />
    ` }],
  }), autoprefixer()]).process(readFileSync('src/index.css', 'utf8'), { from: 'src/index.css' });
  css = result.css;
  root = result.root;
}, 30000);

describe('global mobile and touch styles', () => {
  it('produces valid CSS when logical negations resemble important class candidates', async () => {
    const output = await transform(css, { loader: 'css', minify: true, logLevel: 'silent' });
    expect(output.warnings).toEqual([]);
    root.walkRules(rule => { expect(rule.selector.trim()).not.toBe(''); });
  });

  it('retains device checkbox visibility and terminal text selection', () => {
    const declarations: string[] = [];
    root.walkAtRules('media', media => {
      if (media.params !== '(hover: none) and (pointer: coarse)') return;
      media.walkRules(rule => {
        if (!rule.selectors.includes('input[type="checkbox"]')) return;
        rule.walkDecls(declaration => { declarations.push(`${declaration.prop}: ${declaration.value}`); });
      });
    });
    expect(declarations).toContain('-webkit-tap-highlight-color: rgba(0, 0, 0, 0.1)');
    expect(declarations).toContain('opacity: 1');
    const terminalSelections: string[] = [];
    root.walkRules(rule => {
      if (!rule.selectors.includes('.xterm .xterm-viewport')) return;
      rule.walkDecls('user-select', declaration => { terminalSelections.push(declaration.value); });
    });
    expect(terminalSelections).toContain('text');
  });

  it('lets explicit sizing utilities override the mobile touch target default', () => {
    const selectors: string[] = [];
    root.walkRules(rule => { selectors.push(rule.selector); });
    const defaultPosition = selectors.indexOf('.mobile-touch-target');
    expect(defaultPosition).toBeGreaterThanOrEqual(0);
    expect(selectors.indexOf('.min-h-0')).toBeGreaterThan(defaultPosition);
  });
});
