import test from 'node:test';
import assert from 'node:assert/strict';
import {captureCustomerRestriction,capturePartnerReference,creditLimitFor,deactivatePartnerRole,publishPartnerIdentity,resolvePartnerReference,sameCustomerRestriction,samePartnerReference} from '../src/domain/partner-identity.mjs';
import {validateSupplierQualification} from '../src/domain/purchasing.mjs';
import {validateOrderPriceReference} from '../src/domain/price-terms.mjs';
import {recallCommand,recallScopeFingerprint} from '../src/domain/recall.mjs';
import {inventoryStatus} from '../src/domain/inventory.mjs';

const org='法人甲 · 一工厂';
const state=()=>({partners:[],partnerRoles:[],partnerMigrationIssues:[],creditLimitsByPartner:{},creditLimits:{},sequences:{}});
const bp=(id,role,name,credit,date='2026-10-01')=>({id,code:'BP',org,date,status:'已完成',fields:{主体名称:name,角色标签:role,信用代码:credit}});
const transaction=(id,code,field,name)=>({id,code,org,date:'2026-10-02',fields:{[field]:name}});

test('CORE-K1-01 one credit identity owns independent supplier and customer role versions',()=>{
 const s=state(),supplier=bp('BP-S1','供应商','同一主体有限公司','913100001'),customer=bp('BP-C1','客户','同一主体有限公司','913100001');
 publishPartnerIdentity(s,supplier);publishPartnerIdentity(s,customer);
 assert.equal(s.partners.length,1);assert.equal(supplier.partnerId,customer.partnerId);
 assert.deepEqual(s.partnerRoles.map(row=>row.role).sort(),['供应商','客户']);
 deactivatePartnerRole(s,supplier,{on:'2026-10-03',reason:'停止采购'});
 assert.throws(()=>resolvePartnerReference(s,{org,name:'同一主体有限公司',role:'供应商'}),/没有有效的供应商角色资格/);
 assert.equal(resolvePartnerReference(s,{org,name:'同一主体有限公司',role:'客户'}).partnerId,customer.partnerId,'停用供应商角色不能连带停用客户角色');
});

test('CORE-K1-02 rename keeps the stable identity and freezes old and new transaction names separately',()=>{
 const s=state(),v1=bp('BP-R1','供应商','旧名称有限公司','913100002');publishPartnerIdentity(s,v1);
 const oldOrder=transaction('PO-OLD','PO','供应商','旧名称有限公司');capturePartnerReference(s,oldOrder);
 s.creditLimitsByPartner[v1.partnerId]=880000;
 const v2=bp('BP-R2','供应商','新名称有限公司','913100002','2026-10-03');publishPartnerIdentity(s,v2);
 const newOrder=transaction('PO-NEW','PO','供应商','新名称有限公司');capturePartnerReference(s,newOrder);
 assert.equal(v2.partnerId,v1.partnerId);assert.equal(oldOrder.partnerNameSnapshot,'旧名称有限公司');assert.equal(newOrder.partnerNameSnapshot,'新名称有限公司');
 assert.equal(oldOrder.partnerReference.nameSnapshot,'旧名称有限公司');assert.equal(creditLimitFor(s,oldOrder),880000);
 assert.throws(()=>capturePartnerReference(s,transaction('PO-STALE','PO','供应商','旧名称有限公司')),/没有找到唯一有效的客商身份/);
});

test('CORE-K1-03 equal display names never merge different credit identities and name-only selection becomes explicit ambiguity',()=>{
 const s=state(),a=bp('BP-A','供应商','重名公司','913100003'),b=bp('BP-B','供应商','重名公司','913100004');publishPartnerIdentity(s,a);publishPartnerIdentity(s,b);
 assert.notEqual(a.partnerId,b.partnerId);assert.equal(s.partners.length,2);
 assert.throws(()=>resolvePartnerReference(s,{org,name:'重名公司',role:'供应商'}),/多个稳定身份/);
 assert.equal(resolvePartnerReference(s,{org,name:'重名公司',role:'供应商',partnerId:b.partnerId}).partnerId,b.partnerId);
});

test('CORE-K1-06 supplier admission and fulfilment comparisons reject a same-name different identity',()=>{
 const s=state(),a=bp('BP-SAME-A','供应商','同名供方','913100005'),b=bp('BP-SAME-B','供应商','同名供方','913100006');publishPartnerIdentity(s,a);publishPartnerIdentity(s,b);
 const admission={source:'SUP-A',code:'SUP',org,status:'有效',partnerId:a.partnerId,partnerRole:'供应商',partnerRoleVersion:a.partnerRoleVersion,partnerNameSnapshot:'同名供方',creditCodeSnapshot:a.creditCodeSnapshot,fields:{供应商:'同名供方',证照有效期:'2027-12-31',样品报告:'样品报告',评价依据:'准入评审'},lines:[{scope:'葡萄糖',valid:'2027-12-31'}]};
 s.published=[admission];s.docs={'SUP-A':{id:'SUP-A',code:'SUP',org,date:'2026-10-01',status:'已完成'}};
 const order=transaction('PO-B','PO','供应商','同名供方');order.date='2026-10-02';order.lines=[{item:'葡萄糖'}];order.partnerId=b.partnerId;capturePartnerReference(s,order);
 assert.equal(samePartnerReference(admission,order,{leftName:'同名供方',rightName:'同名供方'}),false);
 assert.throws(()=>validateSupplierQualification(s,order),/尚未完成当前组织的准入评审/);
});

test('CORE-K1-07 renamed customer may use the same stable price identity while a tampered display name is rejected',()=>{
 const s=state(),old=bp('BP-PRICE-OLD','客户','旧客户名','913100007');publishPartnerIdentity(s,old);
 const price={source:'PRC-1',code:'PRC',org,status:'有效',partnerId:old.partnerId,partnerRole:'客户',partnerRoleVersion:old.partnerRoleVersion,partnerNameSnapshot:'旧客户名',creditCodeSnapshot:old.creditCodeSnapshot,fields:{适用客户:'旧客户名',币种:'CNY',产品:'产品A',基础单价:10,条款版本:'V1'},version:1,effectiveFrom:'2026-10-01',effectiveTo:null,lines:[{id:'L1',item:'产品A'}],priceBasis:{contract:{id:'CTR-1'},currency:'CNY',exchange:1,taxRate:0}};s.published=[price];
 const current=bp('BP-PRICE-NEW','客户','新客户名','913100007','2026-10-02');publishPartnerIdentity(s,current);
 const order=transaction('SO-1','SO','客户','新客户名');order.date='2026-10-03';order.fields={...order.fields,价目版本:'PRC-1',币种:'CNY',汇率:1,合同版本:'CTR-1'};order.lines=[{item:'产品A',tax:0}];capturePartnerReference(s,order);
 assert.equal(validateOrderPriceReference(s,order,{capture:true}).partnerId,old.partnerId);
 const tampered=structuredClone(order);tampered.fields['客户']='另一显示名';assert.throws(()=>validateOrderPriceReference(s,tampered,{capture:true}),/客户、币种或组织不一致/);
});

test('CORE-K1-08 recall notifications keep same-name customers separated by stable identity',()=>{
 const document={id:'TRACE-1',code:'TRACE'},sold=[
  {document:'SHIP-A',batch:'LOT-1',partnerId:'PARTNER:A',customer:'同名客户',qty:10},
  {document:'SHIP-B',batch:'LOT-2',partnerId:'PARTNER:B',customer:'同名客户',qty:20}
 ],recall={source:document.id,active:true,createdAt:'2026-10-01',sold,inventory:[],transit:[],outside:[],controlled:0,transitQty:0,outsideQty:0,shipped:30,notifications:[],scopeApproval:{status:'待批准',history:[]}},s={recalls:[recall],accessDate:'2026-10-02'},reviewer={id:'reviewer',role:'审核员'},maker={id:'maker',role:'经办员'};
 recallCommand(s,document,'approveRecallScope',{requestId:'SCOPE-1',fingerprint:recallScopeFingerprint(recall),level:'一级',responsibilities:{sold:'销售追回'}},reviewer);
 assert.deepEqual(recall.notifications.map(row=>[row.partnerId,row.customer,row.qty]),[['PARTNER:A','同名客户',10],['PARTNER:B','同名客户',20]]);
 assert.throws(()=>recallCommand(s,document,'notifyRecallCustomer',{requestId:'NOTICE-X',customer:'同名客户',channel:'电话',noticeRef:'N-X',notifiedAt:'2026-10-02'},maker),/同名客户存在多个稳定身份/);
 recallCommand(s,document,'notifyRecallCustomer',{requestId:'NOTICE-A',partnerId:'PARTNER:A',customer:'同名客户',channel:'电话',noticeRef:'N-A',notifiedAt:'2026-10-02'},maker);
 assert.deepEqual(recall.notifications.map(row=>row.notices.length),[1,0]);
});

test('CORE-K1-09 customer-restricted stock rejects a same-name different identity',()=>{
 const s=state(),a=bp('BP-CUST-A','客户','同名客户','913100008'),b=bp('BP-CUST-B','客户','同名客户','913100009');publishPartnerIdentity(s,a);publishPartnerIdentity(s,b);s.holds=[];s.stockReservations=[];s.recoveryQueue=[];s.configuration=[];
 const disposition={id:'MRB-1',code:'MRB',org,date:'2026-10-02',fields:{限定客户:'同名客户'},customerRestriction:{partnerId:a.partnerId}};captureCustomerRestriction(s,disposition);
 const batch={id:'LOT-1',org,item:'产品A',qty:10,quality:'让步放行',freeze:0,customer:'同名客户',customerRestriction:structuredClone(disposition.customerRestriction),ranges:[{start:0,end:10}],rangeEnd:10};
 const orderA={partnerId:a.partnerId,partnerNameSnapshot:'同名客户',fields:{客户:'同名客户'}},orderB={partnerId:b.partnerId,partnerNameSnapshot:'同名客户',fields:{客户:'同名客户'}};
 assert.equal(sameCustomerRestriction(batch,orderA),true);assert.equal(sameCustomerRestriction(batch,orderB),false);
 assert.equal(inventoryStatus(s,batch,{name:'同名客户',partnerId:a.partnerId},'2026-10-02').available,10);
 assert.equal(inventoryStatus(s,batch,{name:'同名客户',partnerId:b.partnerId},'2026-10-02').available,0);
});
