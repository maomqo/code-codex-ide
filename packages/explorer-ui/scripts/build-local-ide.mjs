import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkCatalogs } from '../../../scripts/check-i18n.mjs';
import { validateLock } from './plugin-distribution.mjs';

const root = resolve(import.meta.dirname, '..');
const repository = resolve(root, '../..');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
checkCatalogs();

// Use the upstream published plugin catalog. This builds only the IDE shell,
// so optional native tools and their unpublished build receipts aren't needed.
const lock = validateLock(await json(resolve(repository, 'resources/plugin-distribution.lock.json')));
const catalog = lock.packages.map(item => item.descriptor);
const manifest = await json(resolve(root, 'package.json'));
const examples = await json(resolve(repository, 'resources/startup-examples/catalog.json'));
const styles = await readFile(resolve(root, 'src/startup-transition.css'), 'utf8');
const placeholder = '00cc1de00000';
const options = {
  absWorkingDir: root,
  target: ['chrome120'],
  format: 'iife',
  bundle: true,
  minify: true,
  legalComments: 'none',
  define: {
    __CODE_CODEX_LOCAL_IDE_RELEASE__: 'true',
    __CODE_CODEX_VERSION__: JSON.stringify(manifest.version),
    __CODE_CODEX_BUILD_ID__: JSON.stringify(placeholder),
    __CODE_CODEX_PLUGIN_CATALOG__: JSON.stringify(catalog),
    __CODE_CODEX_STARTUP_EXAMPLES__: JSON.stringify(examples),
    __CODE_CODEX_STARTUP_TRANSITION_CSS__: JSON.stringify(styles),
  },
};
const result = await build({ ...options, entryPoints: ['src/index.ts'], write: false });

const draft = result.outputFiles[0].text;
if (!draft.includes(placeholder)) throw new Error('The IDE renderer does not contain its expected build marker.');
const buildId = createHash('sha256').update(draft).digest('hex').slice(0, 12);
const dist = resolve(root, 'dist');
const plugins = resolve(dist, 'plugins');
await mkdir(plugins, { recursive: true });
await writeFile(resolve(dist, 'explorer.js'), draft.replaceAll(placeholder, buildId));
await writeFile(resolve(dist, 'ui-build.json'), JSON.stringify({ version: manifest.version, buildId }) + '\n');
await writeFile(resolve(plugins, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');

const startupImage = await readFile(resolve(root, 'src/pixel-sculpt-startup-default.webp'));
const startup = await build({
  ...options,
  entryPoints: ['src/startup-transition-early.ts'],
  write: false,
  define: {
    ...options.define,
    __CODE_CODEX_BUILD_ID__: JSON.stringify(buildId),
    __CODE_CODEX_PIXEL_SCULPT_IMAGE__: JSON.stringify('data:image/webp;base64,' + startupImage.toString('base64')),
  },
});
const startupBytes = startup.outputFiles[0].contents;
if (startupBytes.byteLength >= 512 * 1024) throw new Error('The early startup renderer exceeds its 512 KiB limit.');
await writeFile(resolve(dist, 'startup-early.js'), startupBytes);
console.log('Built Code-Codex IDE renderer ' + buildId);
