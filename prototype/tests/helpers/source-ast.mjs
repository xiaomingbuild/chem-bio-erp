// WP-04 R1-pre (test owner): formatting-independent source checks.
//
// Some tests pin a code fact of a page or module (a call, a condition, an argument, a JSX element and its props).
// They used to match the source text, so any reformatting (quotes, spaces, line breaks, parentheses) broke them.
// These helpers ask the same question of the syntax tree instead. The tree is parsed with rollup parseAst (JSX on)
// and normalised by the R1 hard gate's own normalisation (scripts/wp04-ast-equal.mjs `normalize`): positions,
// comments, quote style, parentheses and JSX layout whitespace are gone; every identifier, operator, literal value,
// argument, property and JSX attribute stays. Whenever the R1 gate reports two sources equal, every check below
// therefore gives the same answer on both.
//
// A pattern is ordinary code. Inside a pattern:
//   $_            matches any one node (an expression, statement, JSX child or attribute value);
//   $$            in a list (arguments, array elements, statements, JSX children) matches any run of items, also
//                 written ...$$ (array, arguments, object properties), {...$$} (JSX attributes) or {$$} (JSX children).
// A pattern whose root is a chain of one logical operator (a && b && c) also matches the same operands appearing
// consecutively inside a longer chain of that operator, as the text `a&&b&&c` would be found inside `x&&a&&b&&c`.
// A pattern of several statements matches them consecutively inside any statement list; jsxAttributes() builds a
// pattern of consecutive JSX attributes.
import fs from 'node:fs';
import {parseAst} from 'rollup/parseAst';
import {normalize} from '../../scripts/wp04-ast-equal.mjs';

const ANY = '$_';
const REST = '$$';
const REST_NODE = {type: 'Identifier', name: REST};
const trees = new Map();

const parse = text => normalize(parseAst(text, {jsx: true})).tree;

/** The normalised tree of a source text (cached by text). */
export function sourceTree(text) {
  if (typeof text !== 'string') return text;
  if (!trees.has(text)) trees.set(text, parse(text));
  return trees.get(text);
}

/** The normalised tree of a src file, relative to prototype/src. */
export function srcTree(relative) {
  return sourceTree(fs.readFileSync(new URL('../../src/' + relative, import.meta.url), 'utf8'));
}

// WP-04 R2 (test owner): main.jsx was split. Its code moved verbatim into files under src/shell, src/dialogs and
// src/views (a function of UI() became `renderName(ctx, ...)` there, reading UI()'s names from `ctx`). A check
// that pinned a code fact of the page in main.jsx asks the same question of the page files together: main.jsx
// first, then the files of those folders in path order. Before the split only main.jsx exists, so every answer is
// the one main.jsx gave; after it, a fact is found where its code moved, and a negative check covers every page
// file (stricter than main.jsx alone).
export const PAGE_DIRS = ['shell', 'dialogs', 'views'];

/** The page files, relative to prototype/src: main.jsx, then every code file under PAGE_DIRS (sorted). */
export function pageFiles() {
  const found = [];
  const scan = relative => {
    const directory = new URL('../../src/' + relative + '/', import.meta.url);
    if (!fs.existsSync(directory)) return;
    for (const item of fs.readdirSync(directory, {withFileTypes: true})) {
      const next = relative + '/' + item.name;
      if (item.isDirectory()) scan(next);
      else if (/\.(js|jsx|mjs)$/.test(item.name)) found.push(next);
    }
  };
  PAGE_DIRS.forEach(scan);
  return ['main.jsx', ...found.sort()];
}

/** The page source: the texts of pageFiles() joined by a newline (for checks that read text). */
export function pageSource() {
  return pageFiles()
    .map(file => fs.readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8'))
    .join('\n');
}

/** The page tree: one program whose body is the bodies of every page file's normalised tree, in pageFiles() order. */
export function pageTree() {
  const trees = pageFiles().map(srcTree);
  return {...trees[0], body: trees.flatMap(tree => tree.body)};
}

// WP-04 R3 (test owner): DomainPanels.jsx is split the same way. Its top-level declarations move verbatim into
// files under src/domain-panels/, and DomainPanels.jsx stays as a re-export of DomainWorkspace. A check that pinned
// a code fact of DomainPanels.jsx asks the same question of the domain panel files together: DomainPanels.jsx first,
// then the files of src/domain-panels in path order. Before the split only DomainPanels.jsx exists, so every answer
// is the one it gave; after it, a fact is found where its code moved, and a negative check covers every file.
export const DOMAIN_PANEL_DIR = 'domain-panels';

/** The domain panel files, relative to prototype/src: DomainPanels.jsx, then every code file under DOMAIN_PANEL_DIR. */
export function domainPanelFiles() {
  const found = [];
  const scan = relative => {
    const directory = new URL('../../src/' + relative + '/', import.meta.url);
    if (!fs.existsSync(directory)) return;
    for (const item of fs.readdirSync(directory, {withFileTypes: true})) {
      const next = relative + '/' + item.name;
      if (item.isDirectory()) scan(next);
      else if (/\.(js|jsx|mjs)$/.test(item.name)) found.push(next);
    }
  };
  scan(DOMAIN_PANEL_DIR);
  return ['DomainPanels.jsx', ...found.sort()];
}

/** The domain panel source: the texts of domainPanelFiles() joined by a newline (for checks that read text). */
export function domainPanelsSource() {
  return domainPanelFiles()
    .map(file => fs.readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8'))
    .join('\n');
}

/** The domain panel tree: one program whose body is the bodies of every domain panel file's tree, in order. */
export function domainPanelsTree() {
  const trees = domainPanelFiles().map(srcTree);
  return {...trees[0], body: trees.flatMap(tree => tree.body)};
}

/**
 * A function of the page as written before the split: the declaration named `name` in main.jsx. When the split
 * left a wrapper there (`function name(P) { return renderName(ctx, p...); }`) and the page files export
 * `function renderName(ctx, p...) { const {...} = ctx; BODY }`, the result is `function name(P) { BODY }`: the
 * wrapper's name and parameters with the body the page runs, without the ctx line. Undefined when there is none.
 */
export function pageFunction(name) {
  const main = srcTree('main.jsx');
  const own = functionNamed(main, name);
  if (!own || own.type !== 'FunctionDeclaration') return own;
  const [only] = own.body.body;
  const call = own.body.body.length === 1 && only.type === 'ReturnStatement' ? only.argument : null;
  if (call?.type !== 'CallExpression' || !named(call.arguments[0], 'ctx') || call.callee.type !== 'Identifier')
    return own;
  const render = pageTree().body.find(
    node => node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'FunctionDeclaration' &&
      named(node.declaration.id, call.callee.name)
  )?.declaration;
  if (!render) return own;
  const [first, ...rest] = render.body.body;
  const fromCtx = first?.type === 'VariableDeclaration' && first.declarations.length === 1 &&
    named(first.declarations[0].init, 'ctx');
  return {...own, body: {...render.body, body: fromCtx ? rest : render.body.body}};
}

const isNode = value => value && typeof value === 'object' && !Array.isArray(value);
const named = (node, name) => node?.type === 'Identifier' && node.name === name;
const isAny = node =>
  named(node, ANY) ||
  (node?.type === 'JSXIdentifier' && node.name === ANY) ||
  (node?.type === 'ExpressionStatement' && named(node.expression, ANY)) ||
  (node?.type === 'JSXExpressionContainer' && named(node.expression, ANY));
const isRest = node =>
  named(node, REST) ||
  (node?.type === 'ExpressionStatement' && named(node.expression, REST)) ||
  (node?.type === 'SpreadElement' && named(node.argument, REST)) ||
  (node?.type === 'RestElement' && named(node.argument, REST)) ||
  (node?.type === 'JSXSpreadAttribute' && named(node.argument, REST)) ||
  (node?.type === 'JSXExpressionContainer' && named(node.expression, REST));

/** Compiles code into a pattern (see the header for $_ and $$). */
export function pattern(code) {
  const body = parse(code).body;
  if (body.length !== 1) return {list: body};
  const [only] = body;
  return {node: only.type === 'ExpressionStatement' && !only.directive ? only.expression : only};
}

/**
 * A pattern of consecutive JSX attributes, written as they appear on an element: jsxAttributes('a={x} b="y"')
 * matches an element whose attribute list holds exactly these attributes next to each other, in this order.
 */
export function jsxAttributes(code) {
  return {list: parse(`<x ${code} />`).body[0].expression.openingElement.attributes};
}

/** A pattern of consecutive list items (call arguments, array elements): listOf('a, "b"'). */
export function listOf(code) {
  return {list: parse(`[${code}]`).body[0].expression.elements};
}

/** A pattern of one variable declarator, `name = init` inside const/let/var: declarator('x = f(...$$)'). */
export function declarator(code) {
  return {node: parse(`let ${code};`).body[0].declarations[0]};
}

/**
 * A pattern of a JSX opening tag, written self-closing: jsxOpening('<Button a={x} {...$$} />') matches the tag of
 * an element with these attributes whether or not the element has children.
 */
export function jsxOpening(code) {
  const opening = parse(code).body[0].expression.openingElement;
  return {node: {...opening, selfClosing: {type: 'Identifier', name: ANY}}};
}

/**
 * A pattern of consecutive statements, written inside an async function body so that `return` and `await` may be
 * used: inFunction('a(); return b;').
 */
export function inFunction(code) {
  return {list: parse(`async function pattern() {${code}}`).body[0].body.body};
}

/** A pattern of a whole block: block('$$; return x;') matches a `{ ... }` body ending in `return x`. */
export function block(code) {
  return {node: parse(`async function pattern() {${code}}`).body[0].body};
}

/** A pattern of consecutive JSX children: jsxChildren('<A/>{b}') matches an element followed by the child {b}. */
export function jsxChildren(code) {
  return {list: parse(`<x>${code}</x>`).body[0].expression.children};
}

function matchList(patterns, nodes, p = 0, n = 0) {
  if (p === patterns.length) return n === nodes.length;
  if (isRest(patterns[p])) {
    for (let k = n; k <= nodes.length; k++) if (matchList(patterns, nodes, p + 1, k)) return true;
    return false;
  }
  return n < nodes.length && matches(patterns[p], nodes[n]) && matchList(patterns, nodes, p + 1, n + 1);
}

/** Whether a node equals a pattern node exactly (wildcards aside). */
export function matches(want, node) {
  if (isAny(want)) return node !== undefined;
  if (Array.isArray(want)) return Array.isArray(node) && matchList(want, node);
  if (!want || typeof want !== 'object') return Object.is(want, node);
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const keys = new Set([...Object.keys(want), ...Object.keys(node)]);
  for (const key of keys) if (!(key in want) || !(key in node) || !matches(want[key], node[key])) return false;
  return true;
}

function* walk(node, parents = []) {
  if (Array.isArray(node)) {
    for (const item of node) yield* walk(item, parents);
    return;
  }
  if (!isNode(node)) return;
  yield {node, parents};
  const inner = [...parents, node];
  for (const value of Object.values(node)) if (value && typeof value === 'object') yield* walk(value, inner);
}

function* lists(node) {
  if (Array.isArray(node)) {
    yield node;
    for (const item of node) yield* lists(item);
    return;
  }
  if (!isNode(node)) return;
  for (const value of Object.values(node)) if (value && typeof value === 'object') yield* lists(value);
}

/**
 * Every place in `source` (text or a tree/node from these helpers) that matches `code`. Each hit is
 * {node, parents} (for a run of statements or attributes: {nodes, list}).
 * Options: topLevel — only statements of the program body (a declaration written unindented at the file's top level).
 */
export function findCode(source, code, {topLevel = false} = {}) {
  const tree = sourceTree(source);
  const want = typeof code === 'string' ? pattern(code) : code;
  const hits = [];
  if (want.list) {
    const runs = topLevel ? [tree.body] : lists(tree);
    for (const list of runs)
      for (let at = 0; at + want.list.length <= list.length; at++) {
        const window = list.slice(at, at + want.list.length);
        if (matchList(want.list, window)) hits.push({nodes: window, list});
      }
    return hits;
  }
  const chain = want.node.type === 'LogicalChain' ? [REST_NODE, ...want.node.operands, REST_NODE] : null;
  const candidates = topLevel ? tree.body.map(node => ({node, parents: [tree]})) : walk(tree);
  for (const hit of candidates) {
    if (matches(want.node, hit.node)) hits.push(hit);
    else if (chain && hit.node.type === 'LogicalChain' && hit.node.operator === want.node.operator) {
      if (matchList(chain, hit.node.operands)) hits.push(hit);
    }
  }
  return hits;
}
/** Whether `source` contains code matching `code` (see findCode). */
export const hasCode = (source, code, options) => findCode(source, code, options).length > 0;

/** How many places in `source` match `code`. */
export const countCode = (source, code, options) => findCode(source, code, options).length;

/** The single node matching `code`; throws when there is none or more than one. */
export function onlyCode(source, code, options) {
  const hits = findCode(source, code, options);
  if (hits.length !== 1) throw new Error(`expected exactly one match of ${code}, found ${hits.length}`);
  return hits[0].node || hits[0].nodes;
}

/**
 * A function by name: a function declaration, or a variable initialised with an arrow or function expression
 * (`const name = (...) => ...`). Returns the declaration node, or undefined.
 */
export function functionNamed(source, name) {
  for (const {node} of walk(sourceTree(source))) {
    if (node.type === 'FunctionDeclaration' && node.id?.name === name) return node;
    if (
      node.type === 'VariableDeclarator' &&
      named(node.id, name) &&
      ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.init?.type)
    )
      return node;
  }
}

/** All nodes of a tree with their ancestors (outermost first). */
export const nodesOf = source => walk(sourceTree(source));

/** The name a call is made by: f(...) → 'f', a.b.f(...) → 'f', a['f'](...) → 'f'. */
export function calleeName(call) {
  const callee = call.callee?.type === 'ChainExpression' ? call.callee.expression : call.callee;
  if (callee?.type === 'Identifier') return callee.name;
  if (callee?.type === 'MemberExpression') {
    if (!callee.computed) return callee.property.name;
    if (typeof callee.property.value === 'string') return callee.property.value;
  }
}

/** Every call in `source` whose callee name passes `test` (a string for an exact name, or a predicate). */
export function callsTo(source, test) {
  const accept = typeof test === 'string' ? name => name === test : test;
  return [...walk(sourceTree(source))]
    .filter(({node}) => node.type === 'CallExpression' && accept(calleeName(node) || ''))
    .map(hit => hit.node);
}

/** Whether `text` occurs in a string literal, a template string or JSX text of `source` (not in comments). */
export function hasText(source, text) {
  for (const {node} of walk(sourceTree(source))) {
    if (node.type === 'Literal' && typeof node.value === 'string' && node.value.includes(text)) return true;
    if (node.type === 'JSXText' && node.value.includes(text)) return true;
    if (node.type === 'TemplateElement' && (node.value.cooked ?? '').includes(text)) return true;
  }
  return false;
}
