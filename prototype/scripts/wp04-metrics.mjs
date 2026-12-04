#!/usr/bin/env node
// WP-04 R0-1: code-shape metrics for prototype/src (workplan G1: these numbers have one generated source).
//
// Usage (run from prototype/):
//   node scripts/wp04-metrics.mjs [--rev <commit>] [--stage <name>] [--out <file.json>]
//   node scripts/wp04-metrics.mjs --self-test
//   node scripts/wp04-metrics.mjs [--rev <commit>] --compare <baseline.json> [--out <compare.json>]
//
// --compare (WP-04 R5-6, workplan G6) measures the working tree (or --rev) and reports the change against an earlier
// metrics JSON (for example review-evidence/wp04/metrics-R0.json or the previous batch's): totals, every added,
// removed or changed file (lines, >120 / >500 lines, longest function) and the code-shape allowlist headroom
// (scripts/code-shape.mjs). --out then writes that comparison, not the plain metrics.
//
// Without --rev the working tree is measured; with --rev the files are read from that commit through git,
// so the numbers of an older commit (for example WP-04 §1.2, cfa706d) can be reproduced without a checkout.
//
// Definitions (fixed so that every stage is measured the same way):
//   lines      lines as an editor shows them: text split on "\n", a final empty piece after a trailing newline
//              is not counted (equals `wc -l` for files ending in a newline)
//   chars      Unicode code points of the whole file, newlines included
//   over120 / over500   lines whose length (code points, without the newline) is greater than 120 / 500
//   longestLine         length and 1-based number of the longest line
//   bytes, bytesOver120, bytesOver500, longestLineBytes
//                       the same measures in UTF-8 bytes. WP-04 §1.2 (written 2026-10-22 against cfa706d) counted
//                       bytes and called them "字符"; these fields reproduce it exactly (see R0 evidence README)
//   longestFunction     the function (declaration, expression, arrow or method) spanning the most lines;
//                       nested functions are measured separately; name is taken from the declaration,
//                       variable, property, method or assignment target, otherwise "<anonymous>"
// Code files are *.js, *.jsx and *.mjs under prototype/src. Other files (css, json) are listed under
// otherFiles with lines/chars/long-line counts only, and are not part of the code totals.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'rollup/parseAst';

const prototype = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repository = path.resolve(prototype, '..');
const CODE = /\.(js|jsx|mjs)$/;

export function lineList(text) {
  const lines = text.split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

const width = (line) => [...line.replace(/\r$/, '')].length;
const byteWidth = (line) => Buffer.byteLength(line.replace(/\r$/, ''), 'utf8');

function lineStarts(text) {
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text[index] === '\n') starts.push(index + 1);
  return starts;
}

function lineOf(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

function keyName(key) {
  if (!key) return null;
  if (key.type === 'Identifier' || key.type === 'PrivateIdentifier') return key.name;
  if (key.type === 'Literal') return String(key.value);
  return null;
}

function targetName(node) {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && !node.computed) {
    const object = targetName(node.object);
    const property = keyName(node.property);
    return object && property ? `${object}.${property}` : property;
  }
  return null;
}

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function functionName(node, parent) {
  if (node.id?.name) return node.id.name;
  if (!parent) return '<anonymous>';
  if (parent.type === 'VariableDeclarator') return targetName(parent.id) || '<anonymous>';
  if (parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') {
    return keyName(parent.key) || '<anonymous>';
  }
  if (parent.type === 'AssignmentExpression') return targetName(parent.left) || '<anonymous>';
  if (parent.type === 'AssignmentPattern') return targetName(parent.left) || '<anonymous>';
  return '<anonymous>';
}

export function functionSpans(text) {
  const ast = parseAst(text, {jsx: true});
  const starts = lineStarts(text);
  const spans = [];
  (function walk(node, parent) {
    if (!node || typeof node !== 'object') return;
    if (FUNCTION_TYPES.has(node.type)) {
      const startLine = lineOf(starts, node.start);
      const endLine = lineOf(starts, Math.max(node.start, node.end - 1));
      spans.push({name: functionName(node, parent), startLine, endLine, lines: endLine - startLine + 1});
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => walk(child, node));
      else if (value && typeof value === 'object' && typeof value.type === 'string') walk(value, node);
    }
  })(ast, null);
  return spans;
}

export function measureText(text, file) {
  const lines = lineList(text);
  let over120 = 0;
  let over500 = 0;
  let bytesOver120 = 0;
  let bytesOver500 = 0;
  let longestLine = {length: 0, line: 0};
  let longestLineBytes = {length: 0, line: 0};
  lines.forEach((line, index) => {
    const length = width(line);
    const bytes = byteWidth(line);
    if (length > 120) over120++;
    if (length > 500) over500++;
    if (bytes > 120) bytesOver120++;
    if (bytes > 500) bytesOver500++;
    if (length > longestLine.length) longestLine = {length, line: index + 1};
    if (bytes > longestLineBytes.length) longestLineBytes = {length: bytes, line: index + 1};
  });
  const row = {
    file,
    lines: text.length ? lines.length : 0,
    chars: [...text].length,
    over120,
    over500,
    longestLine,
    bytes: Buffer.byteLength(text, 'utf8'),
    bytesOver120,
    bytesOver500,
    longestLineBytes,
  };
  if (!CODE.test(file)) return row;
  const spans = functionSpans(text);
  const longest = spans.reduce((best, span) => (!best || span.lines > best.lines ? span : best), null);
  return {...row, functions: spans.length, longestFunction: longest};
}

function listFiles(revision) {
  if (revision) {
    const output = execFileSync('git', ['ls-tree', '-r', '--name-only', revision, 'prototype/src'], {
      cwd: repository,
      encoding: 'utf8',
    });
    return output.split('\n').filter(Boolean).sort();
  }
  const found = [];
  (function scan(directory) {
    for (const item of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) scan(file);
      else found.push(path.relative(repository, file).split(path.sep).join('/'));
    }
  })(path.join(prototype, 'src'));
  return found.sort();
}

function readFile(revision, file) {
  if (!revision) return fs.readFileSync(path.join(repository, file), 'utf8');
  return execFileSync('git', ['show', `${revision}:${file}`], {
    cwd: repository,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
}

export function measure({revision = null, stage = null} = {}) {
  const rows = listFiles(revision).map((file) => measureText(readFile(revision, file), file));
  const code = rows.filter((row) => CODE.test(row.file));
  const otherFiles = rows.filter((row) => !CODE.test(row.file));
  const longestFunction = code
    .filter((row) => row.longestFunction)
    .map((row) => ({file: row.file, ...row.longestFunction}))
    .reduce((best, span) => (!best || span.lines > best.lines ? span : best), null);
  const longestLine = code.reduce(
    (best, row) => (!best || row.longestLine.length > best.length ? {file: row.file, ...row.longestLine} : best),
    null,
  );
  const sum = (key) => code.reduce((total, row) => total + row[key], 0);
  const commit = execFileSync('git', ['rev-parse', revision || 'HEAD'], {cwd: repository, encoding: 'utf8'}).trim();
  return {
    tool: 'prototype/scripts/wp04-metrics.mjs',
    stage,
    source: revision ? {revision, commit} : {revision: 'WORKTREE', headCommit: commit},
    definitions:
      'lines = editor lines; chars = code points; over120/over500 = lines longer than 120/500 code points; ' +
      'code files = prototype/src/**/*.{js,jsx,mjs}',
    totals: {
      codeFiles: code.length,
      lines: sum('lines'),
      chars: sum('chars'),
      linesOver120: sum('over120'),
      linesOver500: sum('over500'),
      filesWithLinesOver120: code.filter((row) => row.over120).length,
      filesWithLinesOver500: code.filter((row) => row.over500).length,
      filesOver500Lines: code.filter((row) => row.lines > 500).length,
      bytes: sum('bytes'),
      linesOver500Bytes: sum('bytesOver500'),
      filesWithLinesOver500Bytes: code.filter((row) => row.bytesOver500).length,
      longestLineBytes: code.reduce(
        (best, row) =>
          !best || row.longestLineBytes.length > best.length ? {file: row.file, ...row.longestLineBytes} : best,
        null,
      ),
      longestLine,
      longestFunction,
      otherFiles: otherFiles.length,
      allFilesChars: rows.reduce((total, row) => total + row.chars, 0),
    },
    files: code,
    otherFiles,
  };
}

const TOTAL_KEYS = [
  'codeFiles',
  'lines',
  'chars',
  'linesOver120',
  'linesOver500',
  'filesWithLinesOver120',
  'filesWithLinesOver500',
  'filesOver500Lines',
];
const FILE_KEYS = ['lines', 'over120', 'over500'];
const functionLines = (row) => row?.longestFunction?.lines ?? 0;

// WP-04 R5-6: change of a metrics report against an earlier one. Pure: both arguments are measure() outputs.
export function compare(baseline, current, {baselineFile = null, allowlist = null} = {}) {
  const totals = {};
  for (const key of TOTAL_KEYS) {
    const before = baseline.totals[key];
    const after = current.totals[key];
    totals[key] = {before, after, change: after - before};
  }
  const fn = (value) => (value ? {file: value.file, name: value.name, lines: value.lines} : null);
  totals.longestFunction = {before: fn(baseline.totals.longestFunction), after: fn(current.totals.longestFunction)};
  totals.longestFunction.change =
    (current.totals.longestFunction?.lines ?? 0) - (baseline.totals.longestFunction?.lines ?? 0);
  totals.longestLine = {
    before: baseline.totals.longestLine,
    after: current.totals.longestLine,
    change: (current.totals.longestLine?.length ?? 0) - (baseline.totals.longestLine?.length ?? 0),
  };
  const before = new Map(baseline.files.map((row) => [row.file, row]));
  const after = new Map(current.files.map((row) => [row.file, row]));
  const files = [];
  for (const file of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const a = before.get(file);
    const b = after.get(file);
    const row = {file, status: !a ? 'added' : !b ? 'removed' : 'changed'};
    for (const key of FILE_KEYS) {
      row[key] = {before: a?.[key] ?? 0, after: b?.[key] ?? 0, change: (b?.[key] ?? 0) - (a?.[key] ?? 0)};
    }
    row.longestFunction = {
      before: a?.longestFunction ? {name: a.longestFunction.name, lines: a.longestFunction.lines} : null,
      after: b?.longestFunction ? {name: b.longestFunction.name, lines: b.longestFunction.lines} : null,
      change: functionLines(b) - functionLines(a),
    };
    const changed = row.status !== 'changed' || FILE_KEYS.some((key) => row[key].change) || row.longestFunction.change;
    if (changed) files.push(row);
  }
  const worse = files.filter((row) => row.lines.change > 0 || row.over120.change > 0 || row.over500.change > 0);
  return {
    tool: 'prototype/scripts/wp04-metrics.mjs --compare',
    baseline: {file: baselineFile, stage: baseline.stage ?? null, source: baseline.source},
    current: {stage: current.stage ?? null, source: current.source},
    totals,
    files,
    filesWorse: worse.map((row) => row.file),
    allowlist,
  };
}

// Allowlist headroom (R5-3): recorded numbers against the measured tree, from scripts/code-shape.mjs.
export async function allowlistHeadroom({revision = null, report = null} = {}) {
  const shape = await import('./code-shape.mjs');
  let text;
  try {
    text = revision
      ? execFileSync('git', ['show', `${revision}:${shape.allowlistFile}`], {
          cwd: repository,
          encoding: 'utf8',
          stdio: 'pipe',
        })
      : fs.readFileSync(path.join(repository, shape.allowlistFile), 'utf8');
  } catch {
    return {present: false};
  }
  const allowlist = shape.readAllowlist(text);
  const files = (report?.files ?? []).map((row) => row.file);
  const entries = [];
  let overRules = 0;
  for (const file of files) {
    const measured = shape.shapeOf(readFile(revision, file), file);
    const entry = allowlist.files[file];
    const broken = measured.lines > shape.MAX_LINES || measured.longCodeLines.length > 0;
    if (broken) overRules++;
    if (!entry) continue;
    entries.push({
      file,
      lines: {recorded: entry.lines, current: measured.lines, headroom: entry.lines - measured.lines},
      longCodeLines: {
        recorded: entry.longCodeLines,
        current: measured.longCodeLines.length,
        headroom: entry.longCodeLines - measured.longCodeLines.length,
      },
    });
  }
  return {
    present: true,
    entries: entries.length,
    filesBreakingRules: overRules,
    recordedLines: entries.reduce((total, row) => total + row.lines.recorded, 0),
    recordedLongCodeLines: entries.reduce((total, row) => total + row.longCodeLines.recorded, 0),
    negativeHeadroom: entries.filter((row) => row.lines.headroom < 0 || row.longCodeLines.headroom < 0),
    positiveHeadroom: entries.filter((row) => row.lines.headroom > 0 || row.longCodeLines.headroom > 0),
  };
}

export function compareTable(result) {
  const lines = [
    `metrics compare: ${result.baseline.stage ?? result.baseline.file} -> ${result.current.stage ?? 'current'}`,
    '| measure | before | after | change |',
    '|---|---|---|---|',
  ];
  const signed = (value) => (value > 0 ? '+' + value : String(value));
  for (const key of TOTAL_KEYS) {
    const row = result.totals[key];
    lines.push(`| ${key} | ${row.before} | ${row.after} | ${signed(row.change)} |`);
  }
  const fn = result.totals.longestFunction;
  const name = (value) => (value ? `${value.file.replace('prototype/src/', '')} ${value.name} ${value.lines}` : '-');
  lines.push(`| longestFunction | ${name(fn.before)} | ${name(fn.after)} | ${signed(fn.change)} |`);
  const ll = result.totals.longestLine;
  lines.push(`| longestLine | ${ll.before?.length ?? 0} | ${ll.after?.length ?? 0} | ${signed(ll.change)} |`);
  const count = (status) => result.files.filter((row) => row.status === status).length;
  lines.push(
    `files: ${count('added')} added, ${count('removed')} removed, ${count('changed')} changed; ` +
      `${result.filesWorse.length} with more lines or more long lines`,
  );
  const allow = result.allowlist;
  if (allow?.present) {
    lines.push(
      `allowlist: ${allow.entries} entries (${allow.recordedLines} lines, ` +
        `${allow.recordedLongCodeLines} long code lines recorded); ${allow.filesBreakingRules} files break the rules; ` +
        `headroom below zero ${allow.negativeHeadroom.length}, above zero ${allow.positiveHeadroom.length}`,
    );
  } else {
    lines.push('allowlist: not present');
  }
  return lines.join('\n');
}

function selfTest() {
  const assert = (condition, message) => {
    if (!condition) throw new Error('wp04-metrics self-test failed: ' + message);
  };
  const sample = [
    'const short = 1;',
    'export function outer(a) {',
    '  const inner = () => {',
    '    return a;',
    '  };',
    '  return inner();',
    '}',
    `const long = '${'x'.repeat(130)}';`,
    `const longer = '${'中'.repeat(510)}';`,
    'const object = {method() { return 1; }, arrow: () => 2};',
    'export default function () {}',
    '',
  ].join('\n');
  const row = measureText(sample, 'prototype/src/sample.mjs');
  assert(row.lines === 11, 'trailing newline is not a line: ' + row.lines);
  assert(row.over120 === 2 && row.over500 === 1, 'long line counts ' + row.over120 + '/' + row.over500);
  const longest = JSON.stringify(row.longestLine);
  assert(row.longestLine.line === 9 && row.longestLine.length === 528, 'longest line ' + longest);
  assert(row.chars === [...sample].length, 'chars are code points');
  assert(row.bytes === Buffer.byteLength(sample) && row.longestLineBytes.length === 16 + 510 * 3 + 2, 'bytes');
  assert(row.bytesOver500 === 1 && row.bytesOver120 === 2, 'byte long-line counts');
  assert(row.longestFunction.name === 'outer' && row.longestFunction.lines === 6, JSON.stringify(row.longestFunction));
  const names = functionSpans(sample).map((span) => span.name).sort();
  assert(JSON.stringify(names) === JSON.stringify(['<anonymous>', 'arrow', 'inner', 'method', 'outer']), names.join());
  const view = 'export function View() {\n  return <div title="标题">{1}</div>;\n}\n';
  const jsx = measureText(view, 'prototype/src/v.jsx');
  assert(jsx.longestFunction.name === 'View' && jsx.longestFunction.lines === 3, 'jsx function');
  const css = measureText('a{}\nb{}\n', 'prototype/src/x.css');
  assert(css.lines === 2 && css.longestFunction === undefined, 'non-code files have no function metrics');
  assert(measureText('', 'prototype/src/empty.mjs').lines === 0, 'empty file has no lines');
  return {passed: true, checks: 11};
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  if (args.includes('--self-test')) {
    console.log(JSON.stringify(selfTest()));
  } else if (args.includes('--compare')) {
    const baselineFile = option('--compare');
    const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
    const current = measure({revision: option('--rev'), stage: option('--stage')});
    const result = compare(baseline, current, {
      baselineFile,
      allowlist: await allowlistHeadroom({revision: option('--rev'), report: current}),
    });
    const out = option('--out');
    if (out) {
      fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
      fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
    }
    console.log(compareTable(result));
  } else {
    const report = measure({revision: option('--rev'), stage: option('--stage')});
    const out = option('--out');
    if (out) {
      fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
      fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
    }
    const top = [...report.files].sort((a, b) => b.chars - a.chars).slice(0, 3);
    console.log(
      JSON.stringify(
        {
          source: report.source,
          totals: report.totals,
          largest: top.map((row) => ({
            file: row.file,
            lines: row.lines,
            chars: row.chars,
            over500: row.over500,
            longestLine: row.longestLine.length,
            bytes: row.bytes,
            bytesOver500: row.bytesOver500,
            longestLineBytes: row.longestLineBytes.length,
            longestFunction: row.longestFunction,
          })),
        },
        null,
        2,
      ),
    );
  }
}
