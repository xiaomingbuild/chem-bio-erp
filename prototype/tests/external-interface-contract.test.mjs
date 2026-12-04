import test from 'node:test';import assert from 'node:assert/strict';
import {externalInterfaceCatalog,createExternalEvent,recordExternalResult,recordManualExternalEvidence} from '../src/domain/external-interface-contract.mjs';

test('the confirmed external interface catalogue contains all eleven boundaries',()=>{
  assert.deepEqual(externalInterfaceCatalog.map(row=>row.id),['BANK','TAX','OA','SCALE','ESIGN','CUSTOMS','FILING','SAFETY','LIMS','DCS','3PL','U8']);
});

test('external events are idempotent, unknown results query the original event, and receipts are verifiable',()=>{
  let event=createExternalEvent({interface:'LIMS',eventId:'LIMS-1',fingerprint:'sha256:abc',source:'QC-1',createdAt:'2026-09-25T10:00'});
  event=recordExternalResult(event,{eventId:'LIMS-1',fingerprint:'sha256:abc',requestId:'SEND-1',action:'send',status:'已受理',occurredAt:'2026-09-25T10:01'});
  event=recordExternalResult(event,{eventId:'LIMS-1',fingerprint:'sha256:abc',requestId:'WAIT-1',action:'send',status:'结果未知',occurredAt:'2026-09-25T10:02'});
  assert.throws(()=>recordExternalResult(event,{eventId:'LIMS-1',fingerprint:'sha256:abc',requestId:'SEND-2',action:'send',status:'成功',receipt:'R1',signature:'H1',occurredAt:'2026-09-25T10:03'}),/只能查询原事件/);
  event=recordExternalResult(event,{eventId:'LIMS-1',fingerprint:'sha256:abc',requestId:'QUERY-1',action:'query',status:'成功',receipt:'LIMS-R1',signature:'sha256:receipt',occurredAt:'2026-09-25T10:03',queriedAt:'2026-09-25T10:04'});
  assert.equal(event.status,'成功');assert.equal(recordExternalResult(event,{eventId:'LIMS-1',fingerprint:'sha256:abc',requestId:'QUERY-1',action:'query',status:'成功',receipt:'LIMS-R1',signature:'sha256:receipt',occurredAt:'2026-09-25T10:03',queriedAt:'2026-09-25T10:04'}).history.length,3);
  assert.throws(()=>recordExternalResult(event,{eventId:'LIMS-1',fingerprint:'sha256:changed',requestId:'QUERY-2',action:'query',status:'成功',receipt:'R2',signature:'H2',occurredAt:'2026-09-25T10:05'}),/指纹/);
});

test('manual external evidence is visibly marked and independently reviewed',()=>{
  const event=createExternalEvent({interface:'SCALE',eventId:'SCALE-1',fingerprint:'sha256:scale',source:'RCV-1',createdAt:'2026-09-25T08:00'});
  assert.throws(()=>recordManualExternalEvidence(event,{evidence:'纸质磅单',enteredBy:'u1',reviewedBy:'u1'}),/独立复核/);
  const manual=recordManualExternalEvidence(event,{evidence:'纸质磅单及检定证书扫描件',enteredBy:'u1',reviewedBy:'u2',reviewedAt:'2026-09-25T09:30'});
  assert.equal(manual.manual,true);assert.equal(manual.receipt,'人工证据');assert.equal(manual.manualEvidence.reviewedBy,'u2');
});
