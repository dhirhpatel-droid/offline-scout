// There's no build step to notice a function that's used but never imported:
// the screen only crashes when somebody opens it (the Group page did, for
// Leads). So this looks for every name our own files share, wherever it's
// used, and checks that file imports it or makes its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const js = new URL('../js/', import.meta.url);
const files = readdirSync(js, { recursive: true }).filter((f) => f.endsWith('.js'));
const read = (f) => readFileSync(new URL(f, js), 'utf8');
// Comments and plain quoted text aren't code.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");

test('every shared name a file uses is imported there', () => {
  const shared = new Set(files.flatMap((f) => [...read(f).matchAll(/^export (?:async )?(?:function\*?|const|let|class) (\w+)/gm)].map((m) => m[1])));
  assert.ok(shared.size > 100);
  const missing = [];
  for (const f of files) {
    const text = code(read(f));
    for (const name of shared) {
      const used = new RegExp(`(?<![\\w.$])${name}(?=\\s*\\()`).test(text) || new RegExp(`(?<![\\w.$'])${name}(?=[.\\[,)])`).test(text);
      const known = new RegExp(`import[^;]*\\b${name}\\b[^;]*from|(?:function\\*?|const|let|class)\\s+${name}\\b|[{,(\\[]\\s*(?:\\w+:\\s*)?${name}\\s*(?:=[^,)]*)?[,)}\\]][^;\\n]*(?:=>|=|\\{)`).test(text);
      if (used && !known) missing.push(`${f}: ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});
