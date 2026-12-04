import test from 'node:test';
import assert from 'node:assert/strict';
import {migratePartnerIdentity,resolvePartnerReference} from '../src/domain/partner-identity.mjs';

const org='法人甲 · 一工厂';
const bp=(id,status,role,name,credit,date)=>({id,code:'BP',org,date,status,fields:{主体名称:name,角色标签:role,...(credit?{信用代码:credit}:{})}});

test('CORE-K1-04 migration prefers approved masters, is idempotent, and conserves balances and sources',()=>{
 const legacy={
  docs:{
   'BP-0000':bp('BP-0000','草稿','供应商','甲公司','CREDIT-A','2026-09-01'),
   'BP-0001':bp('BP-0001','已完成','供应商','甲公司','CREDIT-A','2026-09-02'),
   'BP-0002':bp('BP-0002','已完成','客户','甲公司','CREDIT-A','2026-09-03'),
   'BP-0003':bp('BP-0003','已完成','供应商','重名公司','CREDIT-B','2026-09-02'),
   'BP-0004':bp('BP-0004','已完成','供应商','重名公司','CREDIT-C','2026-09-02'),
   'BP-0005':bp('BP-0005','已完成','供应商','唯一公司','CREDIT-D','2026-09-02'),
   'BP-0006':bp('BP-0006','已完成','供应商','缺代码公司','', '2026-09-02'),
  },
  published:[],partners:[],partnerRoles:[],partnerMigrationIssues:[],creditLimitsByPartner:{},creditLimits:{唯一公司:50000},
  payables:[{id:'AP-AMB',source:'DOC-A',supplier:'重名公司',org,date:'2026-09-10',amount:10000,open:7000},{id:'AP-OK',source:'DOC-B',supplier:'唯一公司',org,date:'2026-09-10',amount:20000,open:20000}],
  estimates:[],receivables:[],funds:[],prepayments:[],
 };
 const original=structuredClone(legacy),beforeTotals=legacy.payables.map(row=>[row.id,row.source,row.amount,row.open]);
 const migrated=migratePartnerIdentity(structuredClone(legacy)),once=structuredClone(migrated);migratePartnerIdentity(migrated);
 assert.deepEqual(migrated,once,'重复迁移必须幂等');assert.deepEqual(legacy,original,'迁移调用方的隔离副本不能反向改写原数据');
 assert.deepEqual(migrated.payables.map(row=>[row.id,row.source,row.amount,row.open]),beforeTotals,'应付金额、余额和来源必须守恒');
 assert.equal(migrated.docs['BP-0000'].partnerId,undefined);assert.equal(migrated.partners.find(row=>row.creditCode==='CREDIT-A').id,'PARTNER:BP-0001','草稿不能建立或抢占正式主体身份');
 assert.equal(migrated.partnerRoles.filter(row=>row.partnerId===migrated.docs['BP-0001'].partnerId).length,2,'同一主体的供应商和客户角色独立迁移');
 assert.ok(!migrated.payables[0].partnerId&&migrated.payables[0].partnerIdentityStatus==='待核对'&&migrated.partnerMigrationIssues.some(row=>row.source==='AP-AMB'&&/多个/.test(row.reason)),'同名多主体进入待核对而不自动猜测');
 assert.ok(migrated.payables[1].partnerId&&migrated.payables[1].partnerReference);assert.equal(migrated.creditLimitsByPartner[migrated.payables[1].partnerId],50000);
 assert.ok(migrated.partnerMigrationIssues.some(row=>row.source==='BP-0006'&&/缺少/.test(row.reason)));
 assert.throws(()=>resolvePartnerReference(migrated,{org,name:'重名公司',role:'供应商'}),/多个稳定身份/,'待核对主体不能按名称用于新业务');
});

test('CORE-K1-05 migration retains historical rename snapshots while selecting the latest approved name',()=>{
 const legacy={docs:{
  OLD:bp('OLD','已完成','供应商','历史名称','CREDIT-R','2026-09-01'),
  NEW:bp('NEW','已完成','供应商','当前名称','CREDIT-R','2026-10-01'),
 },published:[],partners:[],partnerRoles:[],partnerMigrationIssues:[],creditLimitsByPartner:{},creditLimits:{},payables:[{id:'AP-OLD',source:'OLD-ORDER',supplier:'历史名称',org,date:'2026-09-20',amount:300,open:100}],estimates:[],receivables:[],funds:[],prepayments:[]};
 const migrated=migratePartnerIdentity(structuredClone(legacy)),identity=migrated.partners[0];
 assert.equal(identity.currentName,'当前名称');assert.equal(migrated.docs.OLD.partnerId,migrated.docs.NEW.partnerId);assert.equal(migrated.payables[0].partnerNameSnapshot,'历史名称');
 assert.deepEqual(migrated.partnerRoles.map(row=>[row.source,row.version,row.status]),[['OLD',1,'已替代'],['NEW',2,'有效']]);
 const once=structuredClone(migrated);migratePartnerIdentity(migrated);assert.deepEqual(migrated,once);
});
