// Package Scriptable's JavaScriptCore script with the same pinned AES-GCM
// implementation as Noter. No remote imports, secrets or user data in this file.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { webpack } = require('next/dist/compiled/webpack/webpack');
const path = resolve('out');
const filename = 'noter-widget.js';
await new Promise((ok, fail) => webpack({
  mode: 'production', devtool: false, entry: './widget/scratch.js',
  target: ['web','es2020'],
  output: { filename, path, library: { name: 'NoterWidget', type: 'var' } },
  optimization: { minimize: false },
}, (err, stats) => {
  if (err || stats.hasErrors()) fail(err || Error(stats.toString('errors-only')));
  else ok();
}));
const license = await readFile('node_modules/@noble/ciphers/LICENSE', 'utf8');
const { minify } = require('next/dist/compiled/terser');
const { code } = await minify(await readFile(resolve(path, filename), 'utf8'), {
  compress: { passes: 2 }, format: { comments: false, max_line_len: 120 },
});
await writeFile(resolve(path, filename), '// Noter Scratch for Scriptable\n/* @noble/ciphers\n' +
  license + '*/\n' + code + '\nawait NoterWidget.main();\n');
