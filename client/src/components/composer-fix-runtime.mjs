import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

// Test-only JSX lowering. TypeScript is compiled by Node, not copied/reimplemented.
// The renderer preserves actual expressions, handlers, props and nested JSX.
export function lowerJSX(code) {
  let pos = 0;
  const quoted = () => {
    const start = pos, quote = code[pos++];
    while (pos < code.length) {
      if (code[pos] === '\\') { pos += 2; continue; }
      if (code[pos++] === quote) break;
    }
    return code.slice(start, pos);
  };
  const expression = (closing) => {
    let out = '';
    while (pos < code.length) {
      const ch = code[pos];
      if (closing && ch === closing) { pos++; return out; }
      if (ch === '"' || ch === "'" || ch === '`') { out += quoted(); continue; }
      if (ch === '/' && code[pos + 1] === '/') {
        const end = code.indexOf('\n', pos); const stop = end < 0 ? code.length : end;
        out += code.slice(pos, stop); pos = stop; continue;
      }
      if (ch === '/' && code[pos + 1] === '*') {
        const stop = code.indexOf('*/', pos) + 2;
        out += code.slice(pos, stop); pos = stop; continue;
      }
      if (ch === '<' && /[A-Za-z>]/.test(code[pos + 1])) { out += element(); continue; }
      const pairs = { '{': '}', '[': ']', '(': ')' };
      if (pairs[ch]) { pos++; out += ch + expression(pairs[ch]) + pairs[ch]; continue; }
      out += code[pos++];
    }
    if (closing) throw new Error(`Unclosed JSX expression ${closing}`);
    return out;
  };
  const whitespace = () => { while (/\s/.test(code[pos] || '') && pos < code.length) pos++; };
  const element = () => {
    if (code[pos++] !== '<') throw new Error('Expected JSX');
    const fragment = code[pos] === '>';
    const tag = fragment ? '' : /^[A-Za-z][\w.-]*/.exec(code.slice(pos))?.[0];
    if (!fragment && !tag) throw new Error(`Bad JSX tag at ${pos}`);
    if (!fragment) pos += tag.length;
    const attributes = [];
    while (true) {
      whitespace();
      if (code.startsWith('/>', pos)) { pos += 2; return emit(tag, attributes, []); }
      if (code[pos] === '>') { pos++; break; }
      const name = /^[\w:-]+/.exec(code.slice(pos))?.[0];
      if (!name) throw new Error(`Bad JSX attribute at ${pos}: ${code.slice(pos, pos + 30)}`);
      pos += name.length; whitespace(); let value = 'true';
      if (code[pos] === '=') {
        pos++; whitespace();
        if (code[pos] === '"' || code[pos] === "'") value = quoted();
        else if (code[pos] === '{') { pos++; value = expression('}'); }
        else throw new Error(`Bad JSX value ${name}`);
      }
      attributes.push(`${JSON.stringify(name)}:(${value})`);
    }
    const children = [];
    while (true) {
      if (code.startsWith('</', pos)) {
        pos += 2; const close = fragment ? '' : /^[\w.-]+/.exec(code.slice(pos))?.[0];
        if (close !== tag) throw new Error(`Mismatched JSX ${close}/${tag}`);
        pos += close.length; whitespace();
        if (code[pos++] !== '>') throw new Error('Bad closing JSX');
        return emit(tag, attributes, children);
      }
      if (pos >= code.length) throw new Error(`Unclosed JSX ${tag}`);
      if (code[pos] === '<') { children.push(element()); continue; }
      if (code[pos] === '{') { pos++; const value = expression('}'); if (value.trim()) children.push(`(${value})`); continue; }
      const start = pos;
      while (pos < code.length && code[pos] !== '<' && code[pos] !== '{') pos++;
      const content = code.slice(start, pos).replace(/\s+/g, ' ');
      if (content.trim()) children.push(JSON.stringify(content));
    }
  };
  const emit = (tag, attributes, children) => `__jsx(${tag ? (/^[a-z]/.test(tag) ? JSON.stringify(tag) : tag) : '"fragment"'},{${attributes.join(',')}},[${children.join(',')}])`;
  return expression();
}

export function compile(code, file, imports = {}, globals = {}) {
  // Only the actual JSX return subtree is lowered, avoiding TS generic syntax.
  if (file.endsWith('.tsx')) {
    const start = code.indexOf('  return (\n    <>');
    if (start < 0) throw new Error('Expected Composer JSX return');
    code = code.slice(0, start) + lowerJSX(code.slice(start));
  }
  let js = stripTypeScriptTypes(code, { mode: 'transform', sourceUrl: file });
  js = js.replace(/import\s+\{([^}]+)\}\s+from\s+(["'][^"']+["']);?/g, (_, names, name) => `const {${names}}=require(${name});`);
  const exported = [...js.matchAll(/export (?:async )?(?:class|function|const) (\w+)/g)].map(match => match[1]);
  js = js.replace(/export default function (\w+)/g, 'function $1').replace(/export ((?:async )?(?:class|function|const)) /g, '$1 ');
  if (file.endsWith('.tsx')) js += '\nexports.default=ComposerWorkspace;';
  for (const name of exported) js += `\nexports.${name}=${name};`;
  const exports = {};
  const context = {
    exports, console, Date, JSON, Error, Promise, Map, Set, Object, Boolean, Number, Array,
    crypto: webcrypto, Blob, structuredClone,
    __jsx: (type, props, children) => ({ type, props: { ...props, children } }),
    fetch: () => { throw new Error('Network prohibited'); },
    localStorage: new Proxy({}, { get() { throw new Error('Sensitive drafts must not use localStorage'); } }),
    require(name) { if (name in imports) return imports[name]; throw new Error(`Unexpected import prohibited: ${name}`); },
    ...globals,
  };
  vm.runInNewContext(js, context, { filename: file });
  return { exports, context };
}
