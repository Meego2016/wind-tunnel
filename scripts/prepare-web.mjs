import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// 根目录保持为可直接打开/托管的 web 核心，www/ 仅作为 Electron 与 Capacitor 的同步产物。
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'styles.css', 'app.js', 'solver.js', 'manifest.webmanifest', 'sw.js']) {
  cpSync(join(root, file), join(out, file));
}
cpSync(join(root, 'assets'), join(out, 'assets'), { recursive: true });
console.log('Prepared www/ from root web assets.');
