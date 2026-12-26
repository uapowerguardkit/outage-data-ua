import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { plugins } from '../scripts/lib/regions.js';

for (const kind of ['region', 'renderer']) {
  test(`every ${kind} plugin has its own README and maintenance agent`, async () => {
    const dirs = await readdir(new URL(`../plugins/${kind}s/`, import.meta.url), { withFileTypes: true });
    const ids = dirs.filter(d => d.isDirectory() && d.name !== 'shared').map(d => d.name);
    if (kind === 'region') assert.deepEqual(ids.sort(), plugins.map(p => p.id).sort());
    for (const id of ids) {
      const readme = await readFile(new URL(`../plugins/${kind}s/${id}/README.md`, import.meta.url), 'utf8');
      assert.match(readme, /^# .+/);
      const name = kind + '_' + id.replaceAll('-', '_');
      const profile = await readFile(new URL(`../.codex/agents/${name}.toml`, import.meta.url), 'utf8');
      assert.ok(profile.includes(`name = "${name}"`), name);
      assert.ok(profile.includes(`plugins/${kind}s/${id}/`), name);
      assert.match(profile, /developer_instructions\s*=/);
    }
  });
}
