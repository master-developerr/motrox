// Supabase's API layer (PostgREST) runs every request with the pg_safeupdate rule: a DELETE or UPDATE with no WHERE is
// refused with "DELETE requires a WHERE clause" (error 21000). That rule applies inside functions called through the
// API too. The database tests connect as the table owner, where the rule is off, so they cannot see it: this broke
// "Restore release" for real (Nov 30) while every database test passed. This test reads the migrations instead.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

/** SQL without comments and without the text of string literals, so words inside them are not mistaken for commands. */
function code(sql) {
  return sql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/'(?:[^']|'')*'/g, "''");
}

export function unsafeStatements(sql) {
  const found = [];
  for (const stmt of code(sql).split(';')) {
    const m = /(?<!do\s+)\b(delete\s+from\s+[\w."]+|update\s+[\w."]+\s+set)\b/i.exec(stmt);
    if (!m) continue;
    if (!/\bwhere\b/i.test(stmt.slice(m.index))) found.push(stmt.trim().replace(/\s+/g, ' ').slice(0, 100));
  }
  return found;
}

describe('the safe-update rule (every DELETE and UPDATE needs a WHERE)', () => {
  it('knows what it is looking for', () => {
    expect(unsafeStatements('delete from public.a;')).toHaveLength(1);
    expect(unsafeStatements('begin delete from public.a; end')).toHaveLength(1);
    expect(unsafeStatements('update public.a set x = 1;')).toHaveLength(1);
    expect(unsafeStatements('delete from public.a where true;')).toHaveLength(0);
    expect(unsafeStatements("update public.a set x = 1 where id = 1; -- delete from b;")).toHaveLength(0);
    expect(unsafeStatements('insert into a values (1) on conflict (id) do update set x = 2;')).toHaveLength(0);
    expect(unsafeStatements("select 'delete from a'; create policy p on t for delete to authenticated using (true);")).toHaveLength(0);
  });

  for (const f of files) {
    it(`${f} has none without a WHERE`, () => {
      expect(unsafeStatements(fs.readFileSync(path.join(dir, f), 'utf8')), f).toEqual([]);
    });
  }
});
