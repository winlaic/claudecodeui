import { expect, test } from 'vitest';

import { selectLanguage } from '@/protocol/language';
import { i18n } from '@/modules/i18n';
import { getLanguageValues } from '@/modules/i18n/languages';

const locales = getLanguageValues();

test('the saved preference wins over browser regions and fallback languages', () => {
  expect(selectLanguage('it', ['zh-CN'], locales)).toBe('it');
  expect(selectLanguage(null, ['zh-HK'], locales)).toBe('zh-TW');
  expect(selectLanguage(null, ['zh-Hans-SG'], locales)).toBe('zh-CN');
  expect(selectLanguage('unsupported', ['xx', 'de-AT'], locales)).toBe('de');
  expect(selectLanguage(null, ['pt'], locales)).toBe('pt-BR');
  expect(selectLanguage(null, ['xx'], locales)).toBe('en');
});

function resourceKeys(namespace: string, path: string): string[] {
  const reference = i18n.getResource('en', namespace, path);
  if (typeof reference === 'string') return [namespace + ':' + path];
  return Object.keys(reference).flatMap(key => resourceKeys(namespace, path + '.' + key));
}

const placeholders = (message: string) => (message.match(/{{[^}]+}}/g) ?? []).sort();

test.each(locales)('%s has its own recovery messages and all required placeholders', locale => {
  const keys = [
    ...resourceKeys('common', 'failure'),
    ...resourceKeys('auth', 'errors'),
    ...resourceKeys('chat', 'failure'),
    ...resourceKeys('chat', 'toolStatus'),
    ...resourceKeys('codeEditor', 'recovery'),
    ...resourceKeys('settings', 'notifications.sessionCards'),
    'git:errorState.statusFailed', 'git:errorState.retry', 'git:errorState.operationFailed', 'git:errorState.initFailed',
    'sidebar:projects.loadFailed', 'sidebar:archived.loadFailed', 'sidebar:messages.showingPrevious',
    'sidebar:messages.renameProjectFailed', 'sidebar:messages.archiveSessionsPartialFailure',
    'common:buttons.retry', 'common:buttons.close', 'common:buttons.refresh',
    'common:status.chatConnectionLost', 'common:mainContent.selectProjectDescription',
    'auth:login.errors.invalidCredentials', 'auth:login.errors.requiredFields', 'auth:register.errors.usernameTaken',
  ];
  for (const key of keys) {
    const [namespace, path] = key.split(':');
    const value = i18n.getResource(locale, namespace, path);
    expect(value, locale + ' / ' + key).toBeTypeOf('string');
    expect(value.trim()).not.toBe('');
    expect(placeholders(value), locale + ' / ' + key).toEqual(placeholders(i18n.getResource('en', namespace, path)));
  }
});
