/**
 * Shared by the browser and the standalone recovery document. Keep this
 * pure and self-contained so it works without the application bundle.
 * @param {unknown} saved
 * @param {readonly string[]} browserLanguages
 * @param {string[]} supported
 */
export function selectLanguage(saved, browserLanguages, supported) {
  if (typeof saved === 'string' && supported.includes(saved)) return saved;
  for (const requested of browserLanguages) {
    const tag = requested.replaceAll('_', '-').toLowerCase();
    const base = tag.split('-')[0];
    if (base === 'zh') {
      if (tag.includes('-hans')) return 'zh-CN';
      return /-(hant|tw|hk|mo)(-|$)/.test(tag) ? 'zh-TW' : 'zh-CN';
    }
    const match = supported.find(value => value.toLowerCase().split('-')[0] === base);
    if (match) return match;
  }
  return 'en';
}
