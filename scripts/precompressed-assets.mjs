import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

// Compress once at build time; serving a page must not spend CPU recompressing its bundles.
export function precompressedAssets() {
  return {
    name: 'precompressed-assets',
    async writeBundle(options, bundle) {
      await Promise.all(Object.keys(bundle).filter(file => /\.(js|css)$/.test(file)).map(async file => {
        const target = path.join(options.dir, file);
        const source = await readFile(target);
        if (source.length < 1024) return;
        const [br, compressed] = await Promise.all([
          brotli(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }),
          gz(source, { level: 9 }),
        ]);
        await Promise.all([writeFile(`${target}.br`, br), writeFile(`${target}.gz`, compressed)]);
      }));
    },
  };
}
