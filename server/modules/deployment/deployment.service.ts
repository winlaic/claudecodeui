/**
 * CLI and server startup canonicalize an optional public URL prefix with this.
 * Empty and root paths preserve root deployments. Reject query/fragment,
 * traversal, encoded separators and control characters. The URL parser encodes
 * Unicode and spaces consistently with browser requests.
 */
export function normalizeApplicationPrefix(value?: string | null): string {
  if (value == null || value === '' || value === '/') return '';
  const invalid = () => new Error('CLOUDCLI_PREFIX / --prefix must be an absolute URL path without query, fragment or traversal.');
  if (!value.startsWith('/') || value.startsWith('//') || /[?#\\\u0000-\u001f\u007f]/.test(value)) throw invalid();
  for (const segment of value.split('/')) {
    let decoded: string;
    try { decoded = decodeURIComponent(segment); } catch { throw invalid(); }
    if (decoded === '.' || decoded === '..' || /[/\\\u0000-\u001f\u007f]/.test(decoded)) throw invalid();
  }
  const normalized = new URL(value, 'http://localhost').pathname.replace(/\/+$/, '');
  if (normalized.includes('//')) throw invalid();
  return normalized;
}

/**
 * HTTP and WebSocket gateways remove one complete configured path prefix,
 * preserving query strings. Original-URI metadata distinguishes a stripped
 * gateway request even when the prefix overlaps a logical route namespace.
 * Similarly named paths and external URLs are not rewritten.
 * Callers pass the canonical prefix returned by normalizeApplicationPrefix.
 */
export function stripApplicationPrefix(url: string, prefix: string, originalUri?: string): string {
  const pathname = url.split(/[?#]/, 1)[0];
  if (!prefix || (pathname !== prefix && !pathname.startsWith(`${prefix}/`))) return url;
  if (originalUri) {
    try {
      const originalPath = new URL(originalUri, 'http://localhost').pathname;
      if (originalPath !== pathname && stripApplicationPrefix(originalPath, prefix) === pathname) return url;
    } catch {
      // Invalid forwarding metadata cannot supply or replace a logical request path.
    }
  }
  const rest = url.slice(prefix.length);
  return !rest || rest.startsWith('?') || rest.startsWith('#') ? `/${rest}` : rest;
}

/**
 * Web hosting builds public URLs from logical application paths at one boundary.
 * Preserve the logical namespace even when it matches the deployment prefix;
 * an already public URL is represented as an absolute/protocol-relative URL.
 * Relative static paths are resolved by their owning service.
 */
export function withApplicationPrefix(url: string, prefix: string): string {
  if (!prefix || !url.startsWith('/') || url.startsWith('//')) return url;
  return `${prefix}${url}`;
}

