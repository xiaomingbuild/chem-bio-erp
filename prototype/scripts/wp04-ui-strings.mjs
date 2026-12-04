#!/usr/bin/env node
// WP-04 §4.4: the set of user-visible Chinese strings in prototype/src, compared before and after a split.
//
// Usage (run from prototype/):
//   node scripts/wp04-ui-strings.mjs [--rev <commit>] [--out <strings.json>]
//   node scripts/wp04-ui-strings.mjs [--rev <commit>] --compare <baseline strings.json> [--out <diff.json>]
//   node scripts/wp04-ui-strings.mjs --self-test
//
// Collected from every *.js / *.jsx / *.mjs file under prototype/src (working tree, or --rev through git):
// string literals (including JSX attribute values such as title, placeholder, message), template literal text
// and JSX text (after the JSX whitespace rule), whenever the text contains a Chinese character or full-width
// punctuation. The output keeps every string with its occurrence count (`counts`). Strings are compared as a set
// (hard gate: both differences empty) and as occurrence counts across the whole tree; the number of strings
// per file is recorded but is expected to change when code moves.
// Exit code 1 in --compare mode when the sets or the counts differ.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'rollup/parseAst';
import {cleanJsxText} from './wp04-ast-equal.mjs';

const prototype = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repository = path.resolve(prototype, '..');
const CODE = /\.(js|jsx|mjs)$/;
const CHINESE = /[　-〿㐀-䶿一-鿿＀-￯]/;

export function extractStrings(text) {
  const found = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.type === 'Literal' && typeof node.value === 'string') found.push(node.value);
    if (node.type === 'TemplateElement') found.push(node.value.cooked ?? node.value.raw);
    if (node.type === 'JSXText') found.push(cleanJsxText(node.value));
    for (const value of Object.values(node)) if (value && typeof value === 'object') walk(value);
  })(parseAst(text, {jsx: true}));
  return found.filter((value) => CHINESE.test(value));
}

function listFiles(revision) {
  if (revision) {
    const output = execFileSync('git', ['ls-tree', '-r', '--name-only', revision, 'prototype/src'], {
      cwd: repository,
      encoding: 'utf8',
    });
    return output.split('\n').filter((file) => CODE.test(file));
  }
  const found = [];
  (function scan(directory) {
    for (const item of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) scan(file);
      else if (CODE.test(file)) found.push(path.relative(repository, file).split(path.sep).join('/'));
    }
  })(path.join(prototype, 'src'));
  return found;
}

function readFile(revision, file) {
  if (!revision) return fs.readFileSync(path.join(repository, file), 'utf8');
  return execFileSync('git', ['show', `${revision}:${file}`], {cwd: repository, encoding: 'utf8', maxBuffer: 1 << 28});
}

export function collect(revision = null) {
  const counts = {};
  const files = {};
  for (const file of listFiles(revision).sort()) {
    const strings = extractStrings(readFile(revision, file));
    if (strings.length) files[file] = strings.length;
    for (const value of strings) counts[value] = (counts[value] || 0) + 1;
  }
  const unique = Object.keys(counts).length;
  const commit = execFileSync('git', ['rev-parse', revision || 'HEAD'], {cwd: repository, encoding: 'utf8'}).trim();
  return {
    tool: 'prototype/scripts/wp04-ui-strings.mjs',
    source: revision ? {revision, commit} : {revision: 'WORKTREE', headCommit: commit},
    unique,
    occurrences: Object.values(counts).reduce((total, count) => total + count, 0),
    files,
    counts,
  };
}

export function compare(baseline, current) {
  const baseStrings = Object.keys(baseline.counts).sort();
  const before = new Set(baseStrings);
  const after = new Set(Object.keys(current.counts));
  const removed = baseStrings.filter((value) => !after.has(value));
  const added = Object.keys(current.counts)
    .sort()
    .filter((value) => !before.has(value));
  const countChanges = baseStrings
    .filter((value) => after.has(value) && baseline.counts[value] !== current.counts[value])
    .map((value) => ({value, before: baseline.counts[value], after: current.counts[value]}));
  return {
    tool: 'prototype/scripts/wp04-ui-strings.mjs --compare',
    baseline: {source: baseline.source, unique: baseline.unique, occurrences: baseline.occurrences},
    current: {source: current.source, unique: current.unique, occurrences: current.occurrences},
    passed: !removed.length && !added.length && !countChanges.length,
    removed,
    added,
    countChanges,
  };
}

function selfTest() {
  const source = [
    "const a = '保存', b = 'save', c = `共${n}条`;",
    'const v = <Button title="提交审核" placeholder="请输入">',
    '  确认',
    '  {x ? "已批准" : \'draft\'}',
    '</Button>;',
    '// 注释里的中文不算',
  ].join('\n');
  const strings = extractStrings(source).sort();
  const expected = ['保存', '共', '条', '提交审核', '请输入', '确认', '已批准'].sort();
  const failures = [];
  if (JSON.stringify(strings) !== JSON.stringify(expected)) failures.push({expected, actual: strings});
  const base = {strings: ['甲', '乙'], counts: {甲: 1, 乙: 2}, unique: 2, occurrences: 3};
  if (!compare(base, structuredClone(base)).passed) failures.push('identical sets must pass');
  const renamed = compare(base, {strings: ['甲', '丙'], counts: {甲: 1, 丙: 2}, unique: 2, occurrences: 3});
  if (renamed.passed || renamed.removed[0] !== '乙' || renamed.added[0] !== '丙') failures.push('changed text');
  const duplicated = compare(base, {strings: ['甲', '乙'], counts: {甲: 2, 乙: 2}, unique: 2, occurrences: 4});
  if (duplicated.passed || duplicated.countChanges[0]?.value !== '甲') failures.push('changed count');
  return {passed: !failures.length, failures};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.resolve(file)), {recursive: true});
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  };
  if (args.includes('--self-test')) {
    const result = selfTest();
    console.log(JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
  } else {
    const current = collect(option('--rev'));
    if (option('--compare')) {
      const result = compare(JSON.parse(fs.readFileSync(option('--compare'), 'utf8')), current);
      if (option('--out')) write(option('--out'), result);
      const {removed, added, countChanges, ...summary} = result;
      const sizes = {removed: removed.length, added: added.length, counts: countChanges.length};
      console.log(JSON.stringify({...summary, ...sizes}));
      if (!result.passed) process.exitCode = 1;
    } else {
      if (option('--out')) write(option('--out'), current);
      console.log(JSON.stringify({source: current.source, unique: current.unique, occurrences: current.occurrences}));
    }
  }
}
