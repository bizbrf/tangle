import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The page starts without the file readers: SheetJS, mdb-reader and the parsers
// load in the parse worker, or with a dynamic import() when no worker runs.

const SRC = join(__dirname, '../../src');

/** Every module the page loads before any import(), from src/main.tsx. */
function staticGraph(): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!file.startsWith(SRC)) return;
    const text = readFileSync(file, 'utf8');
    // Runtime imports only: `import type` and import() don't load anything up front
    for (const m of text.matchAll(/^(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm)) {
      const from = m[1] ?? m[2];
      if (!from.startsWith('.')) { seen.add(from); continue; }
      const base = resolve(dirname(file), from);
      const target = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((ext) => base + ext).find((p) => existsSync(p) && !p.endsWith('/'));
      if (target && /\.(ts|tsx)$/.test(target)) visit(target);
    }
  };
  visit(join(SRC, 'main.tsx'));
  return seen;
}

describe('first load', () => {
  it('reaches the app through its imports', () => {
    const graph = staticGraph();
    expect([...graph].some((f) => f.endsWith('GraphView.tsx'))).toBe(true);
    expect(graph.has('react')).toBe(true);
  });

  it('leaves SheetJS, mdb-reader and the parsers out of the page', () => {
    const graph = [...staticGraph()];
    const readers = graph.filter((f) => ['xlsx', 'mdb-reader'].includes(f) || /lib\/(parser|accessParser|workbookParts|importFile)\.ts$/.test(f));
    expect(readers).toEqual([]);
  });
});
