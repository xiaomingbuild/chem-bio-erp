import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moduleDisplayName, nodeView } from '../src/navigation.mjs';
import { seed, create, editable, users } from '../src/erp-store.mjs';

// A flow node's page address (#/CODE/N0x[/document]) opens the page where that node's work is done, so a node that
// registers or submits a document lands in the draft editor, not on the execution page.
const modules = JSON.parse(readFileSync(new URL('../src/modules.json', import.meta.url), 'utf8'));
const module = code => modules.find(m => m.code === code);
const step = id => id.split('-').pop();

test('NODE-ROUTE-1 a registering node opens the draft editor for a draft and the module list without a document', () => {
  const bp = module('BP');
  let s = seed(modules);
  const made = create(s, modules, 'BP', users.find(u => u.role === '经办员'));
  const draft = made.s.docs[made.id];
  assert.equal(editable(draft), true);
  assert.equal(nodeView(bp, 'N01', { document: draft, draft: editable(draft) }), 'C');
  assert.equal(nodeView(bp, 'N01'), 'L');
  assert.equal(nodeView(bp, 'N01', { document: { ...draft, status: '已批准' }, draft: false }), 'E');
});

test('NODE-ROUTE-2 approval and system nodes keep their pages; nodes after the approval open the execution queue', () => {
  // Pages a user reaches from each address, written out rather than derived from the rule under test.
  const expected = {
    'F-BP-N01': 'L', 'F-BP-N03': 'D', 'F-BP-N05': 'A', 'F-BP-N06': 'E',
    'F-FIN-N01': 'L', 'F-FIN-N04': 'A', 'F-FIN-N05': 'E',
    'F-SHIP-N01': 'L', 'F-SHIP-N02': 'L', 'F-SHIP-N04': 'A', 'F-SHIP-N07': 'E',
    'F-SUP-N02': 'L', 'F-AUTH-N05': 'E', 'F-VAR-N04': 'A', 'F-VAR-N06': 'E', 'F-RCV-N05': 'E',
  };
  for (const [id, view] of Object.entries(expected)) assert.equal(nodeView(module(id.split('-')[1]), step(id)), view, id);
  // Every node: approval nodes the review page, system nodes the detail page, and an operation node with a draft the editor.
  for (const m of modules) for (const n of m.nodes) {
    if (n.kind === 'approval') assert.equal(nodeView(m, step(n.id)), 'A', n.id);
    if (n.kind === 'system') assert.equal(nodeView(m, step(n.id)), 'D', n.id);
    if (n.kind === 'operation') assert.equal(nodeView(m, step(n.id), { document: {}, draft: true }), n.id==='F-AUTH-N06'?'Q':'C', n.id);
  }
});

test('NODE-ROUTE-3 sidebar, related links and workbench share the canonical module display name', () => {
  assert.equal(moduleDisplayName('CASH', modules), '收款核销单');
  assert.equal(moduleDisplayName('CMP', modules), '采购合规审查');
  assert.equal(moduleDisplayName('MD', modules), module('MD').name);
});
