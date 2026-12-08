import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// This test seam does not modify source or the host environment. It evaluates
// the integrated source with synthetic dependencies and an isolated process.
export function loadIntegratedSource(relativeFile, globals = {}, env = {}) {
  assert.equal(process.env.DATABASE_URL, '', 'Host DATABASE_URL must remain empty');
  const source = readFileSync(new URL(relativeFile, import.meta.url), 'utf8');
  const names = [...source.matchAll(/^export (?:async )?(?:function|const|class) (\w+)/gm)].map(match => match[1]);
  const javascript = stripTypeScriptTypes(source.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export /gm, ''), { mode: 'transform' });
  return vm.runInNewContext(`${javascript}\n({${names.join(',')}})`, {
    console, Date, Error, Map, Set, Promise, structuredClone, Buffer,
    AbortController, URL, URLSearchParams, createHash, randomUUID,
    process: { env, cwd: () => process.cwd() },
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args),
    fetch() { throw new Error('UNMOCKED_NETWORK_FORBIDDEN'); },
    ...globals,
  }, { filename: new URL(relativeFile, import.meta.url).pathname });
}

export function makeExtendedDb(externalState) {
  // Reuse the reviewed fake without editing it; bind its operations to the same
  // original test state and add only actual query-predicate semantics.
  let source = readFileSync(new URL('./db-beta-mock.ts', import.meta.url), 'utf8');
  const start = source.indexOf('export const state = {');
  const end = source.indexOf('export function reset()', start);
  assert.ok(start >= 0 && end > start, 'Shared test-state injection boundary changed');
  source = source.slice(0, start) + 'const state = externalState;\n' + source.slice(end);
  source = source.replace('case "gte":', `case 'inArray': return b.includes(value(a, context));
    case 'notInArray': return !b.includes(value(a, context));
    case 'like': return sqlLike(String(value(a, context) ?? ''), String(b));
    case "gte":`);
  const javascript = stripTypeScriptTypes(source.replace(/^export /gm, ''), { mode: 'transform' });
  const sqlLike = (value, pattern) => {
    let regex = '^';
    for (const char of pattern) regex += char === '%' ? '.*' : char === '_' ? '.' : /[.*+?^${}()|[\]\\]/.test(char) ? '\\' + char : char;
    return new RegExp(regex + '$', 'i').test(value);
  };
  const makeDb = vm.runInNewContext(`${javascript}\nmakeDb`, { externalState, sqlLike, structuredClone, Date, Error, Promise });
  return makeDb();
}
