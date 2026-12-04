#!/usr/bin/env node
// WP-04 R0-2: syntax-tree equality of the same files at two revisions (the R1 hard gate).
//
// Usage (run from prototype/):
//   node scripts/wp04-ast-equal.mjs --base <rev> [--head <rev>|WORKTREE] [--path prototype/src] [--out <file.json>]
//   node scripts/wp04-ast-equal.mjs --self-test
//
// Every *.js / *.jsx / *.mjs file under --path (default prototype/src) present at either side is parsed with the
// same parser the U3 tools use (rollup parseAst, JSX enabled) and compared after removing information that does
// not reach the program:
//   - positions (start/end), comments, parentheses (the parser keeps no parenthesis nodes), whitespace;
//   - the `raw` spelling of non-template literals (quote style, numeric spelling); `value`, `regex`, `bigint` stay;
//   - JSX text is compared after the JSX whitespace rule the compiler applies (lines trimmed, blank lines removed,
//     joined by one space); a child `{" "}` holding only whitespace is merged with neighbouring text, as formatters
//     write it when they break a line; `{/* comment */}` children are dropped;
//   - EmptyStatement items in statement lists (`;;`, `function f(){};`) are dropped. An empty statement used as
//     the body of if/for/while is kept;
//   - a chain of one logical operator is flattened: `a || (b || c)` and `(a || b) || c` evaluate the same operands
//     in the same order with the same short-circuit, and formatters drop those parentheses. Arithmetic and
//     comparison operators are never re-associated, and mixed logical operators keep their grouping;
//   - rollup's `_rollupAnnotations` (from `/* @__PURE__ */` comments, a bundler hint with no runtime effect).
// Each normalisation is counted per file and side in the report so a reviewer can see where it applied.
// Anything else - an identifier, operator, string value, object key spelling ('a' vs a), order of properties,
// imports or arguments - is a difference. The first differing node is reported with its path and line:column.
// Exit code 1 when any file differs, is missing on one side or does not parse.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'rollup/parseAst';

const prototype = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repository = path.resolve(prototype, '..');
const CODE = /\.(js|jsx|mjs)$/;
const POSITION = Symbol('position');
const DROPPED_KEYS = new Set(['start', 'end', 'loc', 'range', 'comments', 'leadingComments', 'trailingComments']);
const ANNOTATIONS = '_rollupAnnotations';
const STATEMENT_LISTS = new Set(['Program.body', 'BlockStatement.body', 'StaticBlock.body', 'SwitchCase.consequent']);

export function cleanJsxText(value) {
  const lines = value.split(/\r\n|\n|\r/);
  let lastNonEmpty = 0;
  lines.forEach((line, index) => {
    if (/[^ \t]/.test(line)) lastNonEmpty = index;
  });
  let text = '';
  lines.forEach((line, index) => {
    let trimmed = line.replace(/\t/g, ' ');
    if (index !== 0) trimmed = trimmed.replace(/^[ ]+/, '');
    if (index !== lines.length - 1) trimmed = trimmed.replace(/[ ]+$/, '');
    if (!trimmed) return;
    if (index !== lastNonEmpty) trimmed += ' ';
    text += trimmed;
  });
  return text;
}

function isWhitespaceContainer(node) {
  const expression = node.type === 'JSXExpressionContainer' && node.expression;
  return expression?.type === 'Literal' && typeof expression.value === 'string' && /^\s+$/.test(expression.value);
}

function normalizeChildren(children, counts, normalizeNode) {
  const result = [];
  for (const child of children) {
    if (child.type === 'JSXExpressionContainer' && child.expression.type === 'JSXEmptyExpression') {
      counts.jsxEmptyExpressions++;
      continue;
    }
    let text = null;
    if (child.type === 'JSXText') {
      text = cleanJsxText(child.value);
      if (text !== child.value) counts.jsxTextWhitespace++;
    } else if (isWhitespaceContainer(child)) {
      text = child.expression.value;
      counts.jsxWhitespaceContainers++;
    }
    if (text === null) {
      result.push(normalizeNode(child));
      continue;
    }
    if (!text) continue;
    const previous = result.at(-1);
    if (previous?.type === 'JSXText') previous.value += text;
    else {
      const node = {type: 'JSXText', value: text};
      node[POSITION] = child.start;
      result.push(node);
    }
  }
  return result;
}

export function normalize(ast) {
  const counts = {
    jsxTextWhitespace: 0,
    jsxWhitespaceContainers: 0,
    jsxEmptyExpressions: 0,
    emptyStatements: 0,
    logicalChains: 0,
    pureAnnotations: 0,
  };
  function logicalOperands(node, operator) {
    if (node.type !== 'LogicalExpression' || node.operator !== operator) return [normalizeNode(node)];
    return [...logicalOperands(node.left, operator), ...logicalOperands(node.right, operator)];
  }
  function normalizeNode(node) {
    if (Array.isArray(node)) return node.map(normalizeNode);
    if (!node || typeof node !== 'object') return node;
    const result = {};
    if (typeof node.start === 'number') result[POSITION] = node.start;
    if (node.type === 'LogicalExpression') {
      const right = node.right;
      if (right.type === 'LogicalExpression' && right.operator === node.operator) counts.logicalChains++;
      result.type = 'LogicalChain';
      result.operator = node.operator;
      result.operands = logicalOperands(node, node.operator);
      return result;
    }
    for (const [key, value] of Object.entries(node)) {
      if (DROPPED_KEYS.has(key)) continue;
      if (key === ANNOTATIONS) {
        counts.pureAnnotations++;
        continue;
      }
      if (key === 'raw' && node.type === 'Literal') continue;
      if (key === 'value' && node.type === 'Literal' && node.regex) continue;
      if (key === 'children' && Array.isArray(value)) {
        result.children = normalizeChildren(value, counts, normalizeNode);
        continue;
      }
      if (Array.isArray(value) && STATEMENT_LISTS.has(node.type + '.' + key)) {
        const kept = value.filter((item) => item?.type !== 'EmptyStatement');
        counts.emptyStatements += value.length - kept.length;
        result[key] = kept.map(normalizeNode);
        continue;
      }
      result[key] = normalizeNode(value);
    }
    return result;
  }
  return {tree: normalizeNode(ast), counts};
}

function describe(value) {
  if (!value || typeof value !== 'object') return value;
  return Array.isArray(value) ? `array(${value.length})` : value.type || 'object';
}

export function firstDifference(a, b, at = '$', anchor = {a: null, b: null}) {
  const here = {
    a: a && typeof a === 'object' && a[POSITION] !== undefined ? a[POSITION] : anchor.a,
    b: b && typeof b === 'object' && b[POSITION] !== undefined ? b[POSITION] : anchor.b,
  };
  if (Object.is(a, b)) return null;
  const objects = a && b && typeof a === 'object' && typeof b === 'object';
  if (!objects || Array.isArray(a) !== Array.isArray(b)) {
    return {path: at, expected: describe(a), actual: describe(b), offsets: here};
  }
  if (Array.isArray(a)) {
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
      const difference = firstDifference(a[index], b[index], `${at}[${index}]`, here);
      if (difference) return difference;
    }
    if (a.length !== b.length) {
      return {path: at, expected: `length ${a.length}`, actual: `length ${b.length}`, offsets: here};
    }
    return null;
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const key of keys) {
    if (!(key in a) || !(key in b)) {
      const presence = (side) => (key in side ? 'present' : 'absent');
      return {path: `${at}.${key}`, expected: presence(a), actual: presence(b), offsets: here};
    }
    const label = a.type ? `${at}{${a.type}}.${key}` : `${at}.${key}`;
    const difference = firstDifference(a[key], b[key], label, here);
    if (difference) return difference;
  }
  return null;
}

function position(text, offset) {
  if (offset === null || offset === undefined) return null;
  const before = text.slice(0, offset).split('\n');
  return {line: before.length, column: before.at(-1).length + 1};
}

export function compareSources(baseText, headText) {
  let base;
  let head;
  try {
    base = normalize(parseAst(baseText, {jsx: true}));
  } catch (error) {
    return {status: 'parse-error', side: 'base', message: error.message};
  }
  try {
    head = normalize(parseAst(headText, {jsx: true}));
  } catch (error) {
    return {status: 'parse-error', side: 'head', message: error.message};
  }
  const difference = firstDifference(base.tree, head.tree);
  const normalizations = {base: base.counts, head: head.counts};
  if (!difference) return {status: 'equal', normalizations};
  const {offsets, ...rest} = difference;
  return {
    status: 'different',
    firstDifference: {...rest, base: position(baseText, offsets.a), head: position(headText, offsets.b)},
    normalizations,
  };
}

function git(args, options = {}) {
  return execFileSync('git', args, {cwd: repository, maxBuffer: 256 * 1024 * 1024, ...options});
}

function listFiles(revision, prefix) {
  if (revision !== 'WORKTREE') {
    return git(['ls-tree', '-r', '--name-only', revision, prefix], {encoding: 'utf8'}).split('\n').filter(Boolean);
  }
  const found = [];
  (function scan(directory) {
    if (!fs.existsSync(directory)) return;
    for (const item of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) scan(file);
      else found.push(path.relative(repository, file).split(path.sep).join('/'));
    }
  })(path.join(repository, prefix));
  return found;
}

function readFile(revision, file) {
  if (revision === 'WORKTREE') return fs.readFileSync(path.join(repository, file), 'utf8');
  return git(['show', `${revision}:${file}`], {encoding: 'utf8'});
}

export function compareRevisions({base, head = 'WORKTREE', prefix = 'prototype/src'}) {
  const baseFiles = new Set(listFiles(base, prefix).filter((file) => CODE.test(file)));
  const headFiles = new Set(listFiles(head, prefix).filter((file) => CODE.test(file)));
  const files = [...new Set([...baseFiles, ...headFiles])].sort();
  const results = files.map((file) => {
    if (!baseFiles.has(file)) return {file, status: 'missing-base'};
    if (!headFiles.has(file)) return {file, status: 'missing-head'};
    return {file, ...compareSources(readFile(base, file), readFile(head, file))};
  });
  const count = (status) => results.filter((row) => row.status === status).length;
  const resolve = (revision) =>
    revision === 'WORKTREE' ? 'WORKTREE' : git(['rev-parse', revision], {encoding: 'utf8'}).trim();
  return {
    tool: 'prototype/scripts/wp04-ast-equal.mjs',
    base: {revision: base, commit: resolve(base)},
    head: {revision: head, commit: resolve(head)},
    prefix,
    passed: results.length > 0 && results.every((row) => row.status === 'equal'),
    counts: {
      files: results.length,
      equal: count('equal'),
      different: count('different'),
      missing: count('missing-base') + count('missing-head'),
      parseErrors: count('parse-error'),
    },
    results,
  };
}

export function selfTest() {
  const equalPairs = [
    ['quote style', `const a = 'x'; import b from './b.mjs';`, `const a = "x";\nimport b from "./b.mjs";`],
    ['whitespace and line breaks', 'f(a,b,{c:1,d:[2,3]})', 'f(\n  a,\n  b,\n  {\n    c: 1,\n    d: [2, 3],\n  },\n);'],
    ['redundant parentheses', 'x = (a + b) * c; y = (z);', 'x = (a + b) * c;\ny = z;'],
    ['comments', '/* head */ const a = 1; // tail', 'const a = 1;'],
    ['numeric spelling', 'const n = .5, m = 1E3, h = 0XFF;', 'const n = 0.5,\n  m = 1e3,\n  h = 0xff;'],
    ['arrow parentheses', 'const f = x => x;', 'const f = (x) => x;'],
    ['trailing commas', 'f(a, b,);', 'f(a, b);'],
    ['empty statements in lists', 'function f() {};\nf();;', 'function f() {}\nf();'],
    ['JSX line breaks', 'const v = <div className="a"><b>x</b> <i>y</i></div>;',
      'const v = (\n  <div className="a">\n    <b>x</b> <i>y</i>\n  </div>\n);'],
    ['JSX whitespace container', 'const v = <p>text <b>bold</b></p>;',
      'const v = (\n  <p>\n    text{" "}\n    <b>bold</b>\n  </p>\n);'],
    ['JSX comment child', 'const v = <p>{/* note */}a</p>;', 'const v = <p>a</p>;'],
    ['JSX attribute quotes', "const v = <p title='t'/>;", 'const v = <p title="t" />;'],
    ['same logical operator regrouped', 'x = a || (b || c); y = (a && b) && c;', 'x = a || b || c;\ny = a && b && c;'],
    ['pure annotation moved', 'x = (/* @__PURE__ */ new Date()).toISOString();', 'x = new Date().toISOString();'],
  ];
  const differentPairs = [
    ['string value', `const a = 'x';`, `const a = 'y';`],
    ['identifier', 'const a = b;', 'const a = c;'],
    ['operator', 'x = a + b;', 'x = a - b;'],
    ['precedence', 'x = (a + b) * c;', 'x = a + b * c;'],
    ['argument order', 'f(a, b);', 'f(b, a);'],
    ['object key spelling', `const o = {'k': 1};`, 'const o = {k: 1};'],
    ['property order', 'const o = {a: 1, b: 2};', 'const o = {b: 2, a: 1};'],
    ['import order', `import a from './a.mjs';\nimport b from './b.mjs';`,
      `import b from './b.mjs';\nimport a from './a.mjs';`],
    ['JSX text', 'const v = <p>保存</p>;', 'const v = <p>提交</p>;'],
    ['JSX space removed', 'const v = <p>a <b>b</b></p>;', 'const v = <p>a<b>b</b></p>;'],
    ['template text', 'const t = `a ${b}`;', 'const t = `a  ${b}`;'],
    ['regex flags', 'const r = /a/g;', 'const r = /a/i;'],
    ['empty statement as loop body', 'while (x) ;', 'while (x) {}'],
    ['optional call', 'a?.b();', 'a.b();'],
    ['arithmetic regrouped', 'x = a - (b - c);', 'x = a - b - c;'],
    ['string concatenation regrouped', "x = a + (b + 'c');", "x = a + b + 'c';"],
    ['mixed logical grouping', 'x = (a || b) && c;', 'x = a || (b && c);'],
    ['nullish against or', 'x = a ?? (b || c);', 'x = a ?? b ?? c;'],
    ['logical operand order', 'x = a || b || c;', 'x = a || c || b;'],
  ];
  const failures = [];
  for (const [label, base, head] of equalPairs) {
    const result = compareSources(base, head);
    if (result.status !== 'equal') failures.push({expect: 'equal', label, result});
  }
  for (const [label, base, head] of differentPairs) {
    const result = compareSources(base, head);
    const located = result.status === 'different' && result.firstDifference?.base;
    if (!located) failures.push({expect: 'different', label, result});
  }
  const located = compareSources('const a = 1;\nconst b = 2;\n', 'const a = 1;\nconst b = 3;\n');
  if (located.firstDifference?.base?.line !== 2) failures.push({expect: 'difference on line 2', result: located});
  if (compareSources('const a = ;', 'const a = 1;').status !== 'parse-error') failures.push({expect: 'parse-error'});
  return {passed: !failures.length, equalCases: equalPairs.length, differentCases: differentPairs.length, failures};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  if (args.includes('--self-test')) {
    const result = selfTest();
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
  } else {
    if (!option('--base')) {
      console.error(
        '用法：node scripts/wp04-ast-equal.mjs --base <rev> [--head <rev>|WORKTREE] [--path <dir>] [--out <file>]',
      );
      process.exit(2);
    }
    const report = compareRevisions({
      base: option('--base'),
      head: option('--head') || 'WORKTREE',
      prefix: option('--path') || 'prototype/src',
    });
    const out = option('--out');
    if (out) {
      fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
      fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
    }
    const problems = report.results.filter((row) => row.status !== 'equal').slice(0, 10);
    const summary = {passed: report.passed, base: report.base, head: report.head, counts: report.counts, problems};
    console.log(JSON.stringify(summary, null, 2));
    if (!report.passed) process.exitCode = 1;
  }
}
