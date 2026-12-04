#!/usr/bin/env node
// WP-04 R5: code-shape gate for prototype/src (R5-2, R5-3) and the formatting check of the git hooks (R5-4, R5-5).
//
// Rules (WP-04 R5-2, workplan G6):
//   - every code file (prototype/src/**/*.{js,jsx,mjs}) has at most 500 lines and no "long code line": a line
//     longer than 120 code points that is still longer than 120 after the contents of its string literals,
//     template literals and JSX text are removed (long UI text cannot be wrapped without changing it, WP-04 §3;
//     the same classification as WP-04 R1 long-lines.mjs, except that comments count as code);
//   - files that broke these rules when R5 landed are listed in tests/fixtures/code-shape-allowlist.json with a
//     reason and the batch that takes them over. The allowlist only shrinks (R5-3):
//       * an allowlisted file stays at or below its recorded lines and long code lines;
//       * the recorded numbers equal the file's current numbers (a file that got shorter lowers its entry in the
//         same change, so it cannot grow back later), and an entry whose file now meets the rules is removed;
//       * no entry is added and no recorded number is raised compared with the allowlist as first committed.
//
// Usage (from any directory):
//   node prototype/scripts/code-shape.mjs --staged        staged prototype/src code files (pre-commit, R5-4)
//   node prototype/scripts/code-shape.mjs --rev <commit>  every prototype/src code file of a commit (pre-push, R5-5)
//   node prototype/scripts/code-shape.mjs                 every prototype/src code file of the working tree
// Each mode checks Prettier formatting (same Prettier and .prettierrc as `npm run format:check`) and the shape rules.
// Exit code 1 when anything fails; the messages name the file, the rule and the command that fixes formatting.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseAst} from 'rollup/parseAst';

export const prototype = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const repository = path.resolve(prototype, '..');
export const allowlistFile = 'prototype/tests/fixtures/code-shape-allowlist.json';
export const MAX_LINES = 500;
export const MAX_WIDTH = 120;
export const CODE = /^prototype\/src\/.+\.(js|jsx|mjs)$/;

const width = line => [...line.replace(/\r$/, '')].length;
const git = (...args) =>
  execFileSync('git', args, {cwd: repository, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: 'pipe'});

function lineList(text) {
  const lines = text.split('\n');
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  return lines;
}

// Offset ranges (UTF-16, as the parser reports them) of string contents: inside string literals and template
// literals (quotes and backticks kept; Prettier does not break a template literal, interpolations included) and
// JSX text. Comments are code: Prettier does not wrap them either, but wrapping one never changes behaviour.
function stringRanges(text) {
  const ranges = [];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Literal' && typeof node.value === 'string') ranges.push([node.start + 1, node.end - 1]);
    else if (node.type === 'TemplateLiteral') ranges.push([node.start + 1, node.end - 1]);
    else if (node.type === 'JSXText') ranges.push([node.start, node.end]);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object' && typeof value.type === 'string') walk(value);
    }
  })(parseAst(text, {jsx: true}));
  return ranges;
}

// Shape of one file: its line count and every line over 120 code points, split into code lines and string lines.
export function shapeOf(text, file = 'prototype/src/x.mjs') {
  const lines = lineList(text);
  const wide = [];
  let offset = 0;
  lines.forEach((line, index) => {
    if (width(line) > MAX_WIDTH) wide.push({line: index + 1, start: offset, end: offset + line.length, text: line});
    offset += line.length + 1;
  });
  const longCodeLines = [];
  const longStringLines = [];
  const ranges = wide.length ? stringRanges(text) : [];
  for (const row of wide) {
    const inside = ranges.filter(([from, to]) => from < row.end && to > row.start);
    let kept = '';
    for (let at = row.start; at < row.end; at++) {
      if (!inside.some(([from, to]) => at >= from && at < to)) kept += text[at];
    }
    const entry = {line: row.line, width: width(row.text), withoutStrings: width(kept)};
    (entry.withoutStrings > MAX_WIDTH ? longCodeLines : longStringLines).push(entry);
  }
  return {file, lines: text.length ? lines.length : 0, longCodeLines, longStringLines};
}

export const readAllowlist = text => JSON.parse(text);

// Shape problems of one file: the plain limits, or for an allowlisted file its recorded numbers.
export function shapeErrors(shape, allowlist) {
  const allowed = allowlist.files?.[shape.file];
  const maxLines = allowed ? allowed.lines : MAX_LINES;
  const maxLong = allowed ? allowed.longCodeLines : 0;
  const long = shape.longCodeLines;
  const where = long.map(row => `${row.line} (${row.width})`).join(', ');
  const errors = [];
  if (shape.lines > maxLines) {
    errors.push(
      allowed
        ? `${shape.file}: ${shape.lines} lines, the allowlist records ${maxLines}; allowlisted files may not grow`
        : `${shape.file}: ${shape.lines} lines, more than ${MAX_LINES}; put new code in a new file`
    );
  }
  if (long.length > maxLong) {
    errors.push(
      allowed
        ? `${shape.file}: ${long.length} code lines over ${MAX_WIDTH} characters, the allowlist records ` +
            `${maxLong} (lines ${where}); allowlisted files may not grow`
        : `${shape.file}: code lines over ${MAX_WIDTH} characters at line ${where}; ` +
            'run npm --prefix prototype run format and wrap what Prettier leaves (comments)'
    );
  }
  return errors;
}

// The allowlist as first committed (the R5 commit); null when it is not in the history (not committed yet, or a
// shallow clone without that commit).
export function originalAllowlist() {
  try {
    const adds = git('log', '--diff-filter=A', '--format=%H', '--', allowlistFile).split('\n').filter(Boolean);
    if (!adds.length) return null;
    return readAllowlist(git('show', `${adds.at(-1)}:${allowlistFile}`));
  } catch {
    return null;
  }
}

// R5-3 "only shrinks": no entry added and no recorded number raised compared with the first committed allowlist.
export function allowlistGrowthErrors(allowlist, original) {
  if (!original) return [];
  const errors = [];
  for (const [file, entry] of Object.entries(allowlist.files || {})) {
    const first = original.files?.[file];
    if (!first) {
      errors.push(`${allowlistFile}: ${file} was not on the allowlist when it was introduced; new files may not join`);
      continue;
    }
    for (const key of ['lines', 'longCodeLines']) {
      if (!(entry[key] <= first[key])) {
        errors.push(`${allowlistFile}: ${file} ${key} ${entry[key]} is above the first recorded ${first[key]}`);
      }
    }
  }
  return errors;
}

// R5-3 ratchet over a whole tree: every entry names an existing file that still needs it, with its current numbers.
export function allowlistRatchetErrors(allowlist, shapes) {
  const byFile = new Map(shapes.map(shape => [shape.file, shape]));
  const errors = [];
  for (const [file, entry] of Object.entries(allowlist.files || {})) {
    const shape = byFile.get(file);
    if (!shape) {
      errors.push(`${allowlistFile}: ${file} no longer exists; remove its entry`);
      continue;
    }
    const long = shape.longCodeLines.length;
    if (shape.lines <= MAX_LINES && long === 0) {
      errors.push(`${allowlistFile}: ${file} now meets the rules (${shape.lines} lines); remove its entry`);
    } else if (shape.lines < entry.lines || long < entry.longCodeLines) {
      errors.push(
        `${allowlistFile}: ${file} shrank to ${shape.lines} lines / ${long} long code lines; ` +
          `lower its entry from ${entry.lines} / ${entry.longCodeLines} so it cannot grow back`
      );
    }
  }
  return errors;
}

let prettierModule;

// Whether the text is formatted the way `npm run format` would leave it (same Prettier, same .prettierrc).
export async function isFormatted(text, file) {
  prettierModule ||= await import('prettier');
  const filepath = path.join(repository, file);
  const options = (await prettierModule.resolveConfig(filepath)) || {};
  return prettierModule.check(text, {...options, filepath});
}

export function stagedFiles() {
  return git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z', '--', 'prototype/src')
    .split('\0')
    .filter(file => CODE.test(file));
}

export function revisionFiles(revision) {
  return git('ls-tree', '-r', '--name-only', '-z', revision, '--', 'prototype/src')
    .split('\0')
    .filter(file => CODE.test(file));
}

export function worktreeFiles() {
  const found = [];
  (function scan(directory) {
    for (const item of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) scan(file);
      else found.push(path.relative(repository, file).split(path.sep).join('/'));
    }
  })(path.join(prototype, 'src'));
  return found.filter(file => CODE.test(file)).sort();
}

// Formatting and shape of the given files. `read` returns a file's text; `whole` means the files are the whole
// prototype/src of one tree, so the allowlist ratchet is checked as well.
export async function checkFiles(files, read, allowlist, {whole = false, original = originalAllowlist()} = {}) {
  const unformatted = [];
  const shape = [];
  const shapes = [];
  for (const file of files) {
    const text = read(file);
    try {
      if (!(await isFormatted(text, file))) unformatted.push(file);
      const measured = shapeOf(text, file);
      shapes.push(measured);
      shape.push(...shapeErrors(measured, allowlist));
    } catch (error) {
      shape.push(`${file}: cannot be parsed (${error.message.split('\n')[0]})`);
    }
  }
  const allowlistErrors = [
    ...allowlistGrowthErrors(allowlist, original),
    ...(whole ? allowlistRatchetErrors(allowlist, shapes) : [])
  ];
  return {checked: files.length, unformatted, shape, allowlist: allowlistErrors};
}

function report(result, label) {
  if (result.unformatted.length) {
    console.error(`[code-shape] ${label}: not formatted with Prettier:`);
    for (const file of result.unformatted) console.error('  ' + file);
    console.error('  fix: npm --prefix prototype run format   (then stage the result)');
  }
  const rules = [...result.shape, ...result.allowlist];
  if (rules.length) {
    console.error(`[code-shape] ${label}: code shape (WP-04 R5, workplan G6):`);
    for (const message of rules) console.error('  ' + message);
  }
  const failed = result.unformatted.length + rules.length > 0;
  if (!failed) console.log(`[code-shape] ${label}: ${result.checked} file(s) formatted and within the shape rules`);
  return failed;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  let result;
  let label;
  if (args[0] === '--staged') {
    label = 'staged files';
    const allowlist = readAllowlist(git('show', ':' + allowlistFile));
    result = await checkFiles(stagedFiles(), file => git('show', ':' + file), allowlist);
  } else if (args[0] === '--rev') {
    const revision = args[1];
    if (!revision) {
      console.error('usage: code-shape.mjs --rev <commit>');
      process.exit(2);
    }
    label = `commit ${revision.slice(0, 12)}`;
    let allowlist;
    try {
      allowlist = readAllowlist(git('show', `${revision}:${allowlistFile}`));
    } catch {
      console.error(`[code-shape] ${label}: ${allowlistFile} is missing; the allowlist may not be deleted`);
      process.exit(1);
    }
    const files = revisionFiles(revision);
    result = await checkFiles(files, file => git('show', `${revision}:${file}`), allowlist, {whole: true});
  } else {
    label = 'working tree';
    const allowlist = readAllowlist(fs.readFileSync(path.join(repository, allowlistFile), 'utf8'));
    const read = file => fs.readFileSync(path.join(repository, file), 'utf8');
    result = await checkFiles(worktreeFiles(), read, allowlist, {whole: true});
  }
  process.exit(report(result, label) ? 1 : 0);
}
