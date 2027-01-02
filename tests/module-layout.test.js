import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);

async function checkDirectory(directory) {
  const entries = await readdir(new URL(directory, root), { withFileTypes: true });
  for (const entry of entries) {
    const path = directory + entry.name;
    if (entry.isDirectory()) await checkDirectory(path + '/');
    if (/\.[cm]?js$/i.test(entry.name)) {
      assert.match(entry.name, /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.test)?\.js$/, path);
    }
  }
}

test('scripts, plugins and tests share one ES module convention', async () => {
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  assert.equal(pkg.type, 'module');
  for (const dir of ['scripts/', 'plugins/', 'tests/']) await checkDirectory(dir);
});
