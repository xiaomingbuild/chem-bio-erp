// WP-04 R0: self-tests of the metrics, syntax-tree and UI-string tools used as evidence by every WP-04 package.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {measure, measureText} from '../scripts/wp04-metrics.mjs';
import {compareSources, selfTest as astSelfTest} from '../scripts/wp04-ast-equal.mjs';
import {extractStrings, compare as compareStrings} from '../scripts/wp04-ui-strings.mjs';

const prototype = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = (name) => path.join(prototype, 'scripts', name);
const run = (name, ...args) =>
  execFileSync(process.execPath, [script(name), ...args], {cwd: prototype, encoding: 'utf8'});

test('WP-04 R0-1: wp04-metrics self-test passes', () => {
  assert.deepEqual(JSON.parse(run('wp04-metrics.mjs', '--self-test')), {passed: true, checks: 11});
});

test('WP-04 R0-1: metrics count lines, long lines and the longest function', () => {
  const row = measureText('function a() {\n  return 1;\n}\nconst b = () => 2;\n', 'prototype/src/x.mjs');
  assert.equal(row.lines, 4);
  assert.equal(row.functions, 2);
  assert.deepEqual(row.longestFunction, {name: 'a', startLine: 1, endLine: 3, lines: 3});
  assert.equal(measureText('x'.repeat(121) + '\n', 'prototype/src/y.mjs').over120, 1);
});

test('WP-04 R0-1: metrics reproduce the WP-04 §1.2 numbers at cfa706d (UTF-8 bytes)', (t) => {
  try {
    execFileSync('git', ['cat-file', '-e', 'cfa706d^{commit}'], {cwd: prototype, stdio: 'ignore'});
  } catch {
    t.skip('cfa706d is not in this clone');
    return;
  }
  const report = measure({revision: 'cfa706d'});
  const row = (file) => report.files.find((item) => item.file === 'prototype/src/' + file);
  assert.equal(report.totals.filesWithLinesOver500Bytes, 58);
  assert.equal(report.totals.linesOver500Bytes, 320);
  assert.deepEqual(
    ['main.jsx', 'erp-store.mjs', 'DomainPanels.jsx'].map((file) => {
      const {lines, bytes, bytesOver500, longestLineBytes} = row(file);
      return [lines, bytes, bytesOver500, longestLineBytes.length];
    }),
    [
      [956, 185865, 55, 17479],
      [1531, 133520, 9, 1940],
      [482, 114418, 60, 2317],
    ],
  );
  assert.deepEqual(row('erp-store.mjs').longestFunction, {name: 'execute', startLine: 744, endLine: 1323, lines: 580});
});

test('WP-04 R0-2: wp04-ast-equal self-test accepts formatting and rejects every logic change', () => {
  const result = astSelfTest();
  assert.deepEqual(result.failures, []);
  assert.equal(result.passed, true);
  assert.ok(result.equalCases >= 12 && result.differentCases >= 14);
});

test('WP-04 R0-2: wp04-ast-equal reports the first differing node with its line', () => {
  const result = compareSources('const a = 1;\nf(a, "x");\n', 'const a = 1;\nf(a, "y");\n');
  assert.equal(result.status, 'different');
  assert.equal(result.firstDifference.base.line, 2);
  assert.equal(result.firstDifference.expected, 'x');
  assert.equal(result.firstDifference.actual, 'y');
});

test('WP-04 §4.4: wp04-ui-strings self-test and extraction of JSX text, attributes and templates', () => {
  assert.deepEqual(JSON.parse(run('wp04-ui-strings.mjs', '--self-test')), {passed: true, failures: []});
  assert.deepEqual(extractStrings('const v = <p title="标题">\n  内容\n</p>;').sort(), ['内容', '标题']);
  const base = {counts: {甲: 1}, unique: 1, occurrences: 1};
  assert.equal(compareStrings(base, {counts: {}, unique: 0, occurrences: 0}).passed, false);
  assert.equal(compareStrings(base, structuredClone(base)).passed, true);
});
