const BINARY_EXTENSIONS = new Set([
  'apk', 'aab', 'apks', 'xapk', 'ipa', 'deb', 'rpm', 'pkg',
  'zip', 'tar', 'gz', 'tgz', 'rar', '7z', 'bz2', 'xz', 'zst',
  'exe', 'dll', 'so', 'dylib', 'app', 'dmg', 'msi', 'wasm',
  'mp3', 'mp4', 'wav', 'avi', 'mov', 'mkv', 'flv', 'wmv', 'm4a', 'ogg',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp',
  'ttf', 'otf', 'woff', 'woff2', 'eot', 'db', 'sqlite', 'sqlite3',
  'bin', 'dat', 'iso', 'img', 'class', 'jar', 'war', 'pyc', 'pyo',
]);

/** Shared by workspace inspection and the editor's immediate binary guard. */
export function isKnownBinaryFile(filename: string): boolean {
  const extension = filename.replace(/\\/g, '/').split('/').pop()?.split('.').pop()?.toLowerCase();
  return BINARY_EXTENSIONS.has(extension ?? '');
}

/** Checks a bounded prefix, tolerating an incomplete UTF-8 character at its end. */
export function isBinaryContent(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return true;
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b && (
    (bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6) || (bytes[2] === 7 && bytes[3] === 8));
  if (zip || (bytes[0] === 0x4d && bytes[1] === 0x5a)
    || (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46)) return true;
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }); }
  catch { return true; }
  let controls = 0;
  for (const byte of bytes) if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13 && byte !== 12) controls++;
  return controls > bytes.length * 0.01;
}
