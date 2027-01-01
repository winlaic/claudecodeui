import { readFileSync, readdirSync } from 'node:fs';
import { selectLanguage } from '../shared/language.js';

// This page must work when neither React nor the application server is available.
// The same self-contained markup can be served by a reverse proxy, the service
// worker, or the original document when the entry bundle cannot be downloaded.
export function recoveryPage() {
  const locales = new URL('../src/modules/i18n/locales/', import.meta.url);
  const translations = {};
  for (const dir of readdirSync(locales, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const { failure, buttons } = JSON.parse(readFileSync(new URL(dir.name + '/common.json', locales), 'utf8'));
    translations[dir.name] = {
      offline: failure.offline, onlineHint: failure.onlineHint, unreachable: failure.unreachable,
      service: failure.service, assets: failure.assets, refreshHint: failure.refreshHint, retry: buttons.retry,
    };
  }
  const fragment = readFileSync(new URL('./recovery-page.html', import.meta.url), 'utf8')
    .replace('/* languages */', () => JSON.stringify(translations).replaceAll('<', '\\u003c'))
    .replace('/* selectLanguage */', () => selectLanguage.toString());
  const page = '<!doctype html><html><head><meta charset="utf-8"><title>CloudCLI</title>' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' + fragment + '</body></html>';
  return {
    name: 'cloudcli-recovery-page',
    transformIndexHtml(html) {
      return html.replace('<div id="root"></div>', () =>
        '<div id="root">' + fragment.replace('data-recovery="gateway"', 'data-recovery="startup"') + '</div>');
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'recovery.html', source: page });
    },
    configureServer(server) {
      server.middlewares.use('/recovery.html', (_req, response) => {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(page);
      });
    },
  };
}
