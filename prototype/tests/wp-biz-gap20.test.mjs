import test from 'node:test';
import {withSimVoucherAccounts} from './helpers/voucher-accounts-fixture.mjs';
import {defaultAccounts} from '../src/domain/configuration.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,create,save,command,voucherAction} from '../src/erp-store.mjs';
import {journal} from '../src/domain/core.mjs';
import {resolveVoucherLines,auxiliaryCandidates,captureVoucherAuxiliary,requireVoucherAuxiliary,auxiliaryRequirements} from '../src/domain/voucher-auxiliary.mjs';
import {registerAssets} from '../src/domain/assets.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,,bookkeeper]=users;
const on='2026-09-30',customer='华北食品配料有限公司',supplier='江南生物材料有限公司';
// WP-FIX CLOSE-ui-p2-2（因规则变更更新夹具）：测试专用凭证类型“GAP20演练”须先发布凭证科目配置（Q11），按原型科目表逐项对应。
const fresh=()=>withSimVoucherAccounts(seed(modules),{GAP20演练:defaultAccounts.map(([code,name])=>code+' '+name)});
const lines=()=>[{id:'L1',account:'1122 应收账款',aux:customer,debit:100,credit:0},{id:'L2',account:'6001 主营业务收入',debit:0,credit:100}];
const post=(s,rows=lines(),source='G20')=>journal(s,{source,type:'GAP20演练',period:'2026-09',date:on,org:s.organization,maker:maker.id,lines:rows});
function atomic(s,fn,re){const before=structuredClone(s);assert.throws(fn,re);assert.deepEqual(s,before);}
test('GAP20: known requirement grammar and real role scoped candidates',()=>{
 const s=fresh();assert.deepEqual(auxiliaryRequirements('客商、部门、项目'),['客商','部门','项目']);assert.deepEqual(auxiliaryRequirements('可选'),[]);assert.throws(()=>auxiliaryRequirements('任意对象'),/未支持/);assert.throws(()=>auxiliaryRequirements('可选、客户'),/混用/);
 const choices=auxiliaryCandidates(s,'客户',on,s.organization);assert.equal(choices.length,2);assert.ok(choices.every(c=>c.role==='客户'&&c.credit&&c.source));assert.equal(auxiliaryCandidates(s,'客户',on,'其他组织').length,0);
});
test('GAP20: journal rejects missing, arbitrary, foreign or inactive objects without writes',()=>{
 for(const aux of ['', '随意文本']){const s=fresh(),rows=lines();rows[0].aux=aux;atomic(s,()=>post(s,rows),/第1行.*客商/);}
 const s=fresh(),partner=s.published.find(p=>p.code==='BP'&&p.fields['主体名称']===customer);partner.org='其他组织';atomic(s,()=>post(s),/有效对象/);partner.org=s.organization;partner.status='停用';atomic(s,()=>post(s),/有效对象/);
});
test('GAP20: role requirements do not infer trading licence restrictions',()=>{
 const s=fresh(),account=s.configuration.find(r=>r.type==='account'&&r.key==='1122');account.content.auxiliary='客户';const rows=lines();rows[0].aux=supplier;atomic(s,()=>post(s,rows),/有效对象/);
 s.published.find(p=>p.code==='BP'&&p.fields['主体名称']===customer).fields['证照有效期']='2000-01-01';assert.equal(post(s).lines[0].auxiliaryReference.objects.aux.name,customer);
});
test('GAP20: optional account keeps annotations and required multidimensional references are complete',()=>{
 const s=fresh();s.configuration.find(r=>r.type==='account'&&r.key==='1122').content.auxiliary='客户、部门、项目';s.capitalProjects.push({id:'CIP-G20',name:'发酵改造',status:'已批准',org:s.organization});const rows=lines();rows[0].department='发酵车间';rows[0].project='发酵改造';rows[1].aux='历史说明';const v=post(s,rows);assert.equal(Object.keys(v.lines[0].auxiliaryReference.objects).length,3);assert.deepEqual(v.lines[1].auxiliaryReference.objects,{});assert.equal(v.lines[1].aux,'历史说明');
});
test('GAP20: identical project names require typed identity; text cannot impersonate reference',()=>{
 const s=fresh();s.configuration.find(r=>r.type==='account'&&r.key==='1122').content.auxiliary='项目';s.capitalProjects.push({id:'CIP-G20',name:'同名',status:'已批准',org:s.organization});const rd=Object.values(s.docs).find(d=>d.code==='RD');rd.fields['项目']='同名';rd.status='已批准';const rows=lines();rows[0].project='同名';atomic(s,()=>post(s,rows),/无唯一/);
 const a=s.configuration.find(r=>r.type==='account'&&r.key==='1122');rows[0].auxiliaryReference={version:1,account:{id:a.id,key:a.key,org:a.org,version:a.version,content:structuredClone(a.content)},objects:{project:auxiliaryCandidates(s,'项目',on,s.organization).find(r=>r.kind==='CIP')}};assert.equal(post(s,rows).lines[0].auxiliaryReference.objects.project.kind,'CIP');
 rows[0].project='另一项目';atomic(s,()=>post(s,rows,'G20-other'),/显示名称/);
});
test('GAP20: automatic review/post enforce frozen amount and current versions; explicit reissue refreshes',()=>{
 let s=fresh();const v=post(s),id=v.id;s=voucherAction(s,[id],'approve',reviewer);const original=structuredClone(s.vouchers[0]);s.published.find(p=>p.code==='BP'&&p.fields['主体名称']===customer).version=2;atomic(s,()=>voucherAction(s,[id],'post',bookkeeper),/对象版本/);
 s=voucherAction(s,[id],'void',bookkeeper,'引用已变化');s=voucherAction(s,[id],'reissue',bookkeeper,'重新核对引用');const next=s.vouchers.at(-1);assert.equal(next.lines[0].auxiliaryReference.objects.aux.version,2);s=voucherAction(s,[next.id],'approve',reviewer);s=voucherAction(s,[next.id],'post',bookkeeper);assert.equal(s.vouchers.at(-1).status,'已记账');assert.deepEqual(original.lines,s.vouchers[0].lines);
});
test('GAP20: deleting or changing submitted references cannot bypass approval',()=>{
 for(const change of [v=>delete v.auxiliarySnapshot,v=>delete v.lines[0].auxiliaryReference,v=>v.lines[0].aux=supplier,v=>{v.lines[0].debit=101;v.lines[1].credit=101;}]){let s=fresh();const v=post(s);change(v);atomic(s,()=>voucherAction(s,[v.id],'approve',reviewer),/送审辅助引用/);}
});
test('GAP20: direct asset failure validates before IDs, payables and card writes',()=>{
 const s=fresh(),d={id:'FA-G20',org:s.organization,date:on,fields:{可使用日期:on,验收依据:'真实验收',可使用依据:'达到使用状态',供应商:'不存在',资产原值:100},lines:[{id:'L1',name:'设备',value:100,life:10,residual:5}]};atomic(s,()=>registerAssets(s,d),/客商.*有效对象/);
});
test('GAP20: manual draft can save incomplete but submit blocks; approved snapshot cannot be edited to post',()=>{
 let made=create(fresh(),modules,'VOUCH',maker),s=made.s,id=made.id,rows=lines();rows[0].aux='';s=save(s,modules,id,{fields:{期间:'2026-09',账簿:'一工厂法定账簿'},lines:rows},maker);atomic(s,()=>command(s,modules,id,'submit',maker),/第1行.*客商/);
 rows[0].aux=customer;s=save(s,modules,id,{lines:rows},maker);s=command(s,modules,id,'submit',maker);assert.equal(s.docs[id].lines[0].auxiliaryReference.objects.aux.name,customer);s=command(s,modules,id,'approve',reviewer);s=command(s,modules,id,'execute',bookkeeper);/* WP-FIX CST-07 调用方式调整：执行只生成待审核凭证，经凭证审核、记账后为已记账 */assert.equal(s.vouchers.find(v=>v.source===id).status,'待审核');s=voucherAction(s,[s.vouchers.find(v=>v.source===id).id],'approve',reviewer);s=voucherAction(s,[s.vouchers.find(v=>v.source===id).id],'post',bookkeeper);assert.equal(s.vouchers.find(v=>v.source===id).status,'已记账');assert.equal(s.docs[id].status,'已完成');
});

test('GAP20: conflicting historic credit identities remain readable but cannot create new accounting entries',()=>{
 // WP-FIX CLOSE-ui-p2-2（因规则变更更新夹具）：旧存档先按页面发布 SIM 凭证科目配置，再核对辅助对象身份。
 const s=withSimVoucherAccounts(JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-partial-delivery.json',import.meta.url))),{GAP20演练:defaultAccounts.map(([code,name])=>code+' '+name)});atomic(s,()=>post(s),/无唯一同组织有效对象/);assert.equal(s.published.filter(p=>p.code==='BP').length,4);
});
