import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {configurationCommand,configurationImpact} from '../src/domain/configuration.mjs';
import {warehouseLocations,warehouseLocationValid} from '../src/domain/warehouse-configuration.mjs';
import {transferAction} from '../src/domain/transfers.mjs';
import {warehouseAction} from '../src/domain/warehouse.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));let seq=0;
const act=(s,id,action,payload={},user=users[4])=>configurationCommand(s,action,{id,editRevision:s.configuration.find(r=>r.id===id)?.editRevision,requestId:'WH-A-'+ ++seq,...payload},user).s;
function draft(s,payload={}){return configurationCommand(s,'draft',{type:'warehouse',key:'SIM-TANK',name:'SIM储罐区',org:s.organization,effective:'2026-09-01',content:{code:'SIM-TANK',name:'SIM储罐区',locations:['储罐区 T-01'],quarantineLocations:[],owner:'本法人'},evidence:'SIM演练新增正常储罐库位',sourceKind:'演示资料',requestId:'WH-A-'+ ++seq,...payload},users[4]);}
function publish(s,id){for(const a of ['simulate','submit','approve','publish'])s=act(s,id,a,{},a==='approve'?users[1]:users[4]);return s;}
function setup(payload={}){const x=draft(seed(modules),payload);return {s:publish(x.s,x.id),id:x.id};}
test('warehouse: real approved publication enables transfer dispatch and separate receipt, conserving stock value',()=>{
 let {s}=setup();const id='MOV-202609-0001',before=s.batches.reduce((n,b)=>n+b.cost,0);
 s=save(s,modules,id,{fields:{...s.docs[id].fields,调入位置:'储罐区 T-01'},lines:[{id:'L1',batch:'RM20260901',qty:10,location:'储罐区 T-01'}]},users[0]);
 for(const [a,u] of [['submit',users[0]],['approve',users[1]],['execute',users[2]]])s=command(s,modules,id,a,u);
 assert.equal(s.docs[id].status,'在途');assert.equal(s.batches.filter(b=>b.location==='储罐区 T-01').length,0);
 s=transferAction(s,'receive',{document:id,line:'L1',qty:10,date:'2026-09-26',reason:'SIM目标罐现场实收',requestId:'WH-RECEIPT'},users[2]);
 assert.equal(s.docs[id].status,'已完成');assert.equal(s.batches.find(b=>b.location==='储罐区 T-01').qty,10);assert.equal(s.batches.reduce((n,b)=>n+b.cost,0),before);
});
test('warehouse: successor replaces old location without rewriting historical original snapshot',()=>{
 let {s,id}=setup();s.docs['WH-HISTORY']={id:'WH-HISTORY',org:s.organization,code:'MOV',status:'已完成',fields:{调入位置:'储罐区 T-01'},lines:[]};const history=structuredClone(s.docs['WH-HISTORY']);
 const x=draft(s,{id,key:'SIM-TANK',effective:'2026-10-01',content:{code:'SIM-TANK',name:'SIM储罐区',locations:['储罐区 T-02'],quarantineLocations:[],owner:'本法人'}});s=publish(x.s,x.id);
 assert.ok(warehouseLocations(s,s.organization,'2026-09-30').includes('储罐区 T-01'));assert.ok(!warehouseLocations(s,s.organization,'2026-10-01').includes('储罐区 T-01'));assert.ok(warehouseLocations(s,s.organization,'2026-10-01').includes('储罐区 T-02'));assert.deepEqual(s.docs['WH-HISTORY'],history);
 assert.ok(configurationImpact(s,s.configuration.find(r=>r.id===x.id)).historical.includes('WH-HISTORY'));
});
test('warehouse: end is exclusive and current successor retirement cannot be bypassed by backdating',()=>{
 const expired=setup({ended:'2026-09-30'});assert.equal(warehouseLocationValid(expired.s,expired.s.organization,'储罐区 T-01','2026-09-30'),false);
 let {s,id}=setup();const x=draft(s,{id,key:'SIM-TANK',effective:'2026-09-20'});s=publish(x.s,x.id);s=act(s,x.id,'retire',{date:'2026-09-30',reason:'SIM停用'});assert.equal(warehouseLocationValid(s,s.organization,'储罐区 T-01','2026-09-10'),false);
});
test('warehouse: active completed resource and enabled warning remain live references, stopped history may retire',()=>{
 for(const kind of ['RM','WARN']){let {s,id}=setup();const d={id:'WH-'+kind,code:kind,org:s.organization,status:'已完成',fields:{范围:'储罐区 T-01'},lines:[{id:'L1',name:'储罐区 T-01'}]};s.docs[d.id]=d;
 if(kind==='RM')s.published.push({source:d.id,code:'RM',org:s.organization,status:'有效',fields:{生效日期:'2026-09-01'},lines:d.lines});else d.warningRule={status:'有效'};
 assert.throws(()=>act(s,id,'retire',{date:'2026-09-30',reason:'SIM停用'}),/现用资源、预警/);
 if(kind==='RM')s.published.at(-1).status='停用';else d.warningRule.status='被替代';s=act(s,id,'retire',{date:'2026-09-30',reason:'SIM引用已停止'});assert.equal(warehouseLocationValid(s,s.organization,'储罐区 T-01','2026-09-30'),false);}
});
test('warehouse: in-transit destination and open transform target prevent unsafe retirement',()=>{
 for(const type of ['transit','transform']){let {s,id}=setup();if(type==='transit')s.batches.push({id:'WH-TRANSIT',org:s.organization,qty:1,location:'原料库 A-01',destination:'储罐区 T-01',transit:true});else s.stockTransformations.push({id:'WH-TRANSFORM',org:s.organization,status:'已批准',payload:{outputs:[{location:'储罐区 T-01'}]}});
 const before=structuredClone(s);assert.throws(()=>act(s,id,'retire',{date:'2026-09-30',reason:'SIM禁止遗失接收目标'}),/在途库存|未完成业务/);assert.deepEqual(s,before);}
});
test('warehouse: approved transform cannot execute into a now invalid target',()=>{
 let {s,id}=setup();s=warehouseAction(s,'request',{requestId:'WH-SPLIT',date:'2026-09-30',inputs:[{batch:'RM20260901',qty:5}],outputs:[{batch:'WH-SPLIT-OUT',location:'储罐区 T-01',qty:5}],reason:'SIM拆包装'},users[0]);const job=s.stockTransformations.at(-1).id;s=warehouseAction(s,'approve',{id:job},users[1]);s.configuration.find(r=>r.id===id).retiredAt='2026-09-30';const before=structuredClone(s);assert.throws(()=>warehouseAction(s,'execute',{id:job},users[2]),/无有效配置|停用/);assert.deepEqual(s,before);
});

test('warehouse: a copied unpublished chain is not ownership and cannot conceal the real published warehouse',()=>{
 const original=seed(modules),rm=original.configuration.find(r=>r.type==='warehouse'&&r.key==='RM');
 const a=draft(original,{id:rm.id,key:'SIM-COPY',content:{...rm.content}}),b=draft(a.s,{id:a.id,key:'SIM-COPY'});
 const clean=publish(b.s,b.id);assert.equal(clean.configuration.find(r=>r.id===b.id).status,'有效');assert.ok(warehouseLocations(clean,clean.organization,'2026-09-30').includes('原料库 A-01'));
 assert.ok(!configurationImpact(b.s,b.s.configuration.find(r=>r.id===b.id)).stocks.includes('RM20260901'));
 const removed={...rm.content,locations:['待检区 A-02'],quarantineLocations:['待检区 A-02']};
 const x=draft(original,{id:rm.id,key:'RM',effective:'2026-10-01',content:removed}),y=draft(x.s,{id:x.id,key:'RM',effective:'2026-10-01',content:removed});const before=structuredClone(y.s);
 assert.throws(()=>publish(y.s,y.id),/仍有实物或在途库存/);assert.deepEqual(y.s,before);
});
test('warehouse: status-only published claims fail closed and do not become a first publication',()=>{
 const original=seed(modules),a=draft(original);a.s.configuration.find(r=>r.id===a.id).status='有效';
 const b=draft(a.s,{id:a.id,effective:'2026-10-01'}),before=structuredClone(b.s);
 assert.throws(()=>publish(b.s,b.id),/发布来源|批准指纹/);assert.deepEqual(b.s,before);
});
test('warehouse: published retired history remains in impact and altered retirement source fails closed',()=>{
 let {s,id}=setup();s=act(s,id,'retire',{date:'2026-09-30',reason:'SIM已核对空仓停用'});
 const x=draft(s,{id,effective:'2026-10-01',content:{code:'SIM-TANK',name:'SIM储罐区',locations:['储罐区 T-02'],quarantineLocations:[],owner:'本法人'}});
 x.s.docs['WH-RETIRED-HISTORY']={id:'WH-RETIRED-HISTORY',code:'MOV',org:s.organization,status:'已完成',fields:{调入位置:'储罐区 T-01'},lines:[]};
 assert.ok(configurationImpact(x.s,x.s.configuration.find(r=>r.id===x.id)).historical.includes('WH-RETIRED-HISTORY'));
 const bad=setup();bad.s.configuration.find(r=>r.id===bad.id).content.name='篡改后仓库';const before=structuredClone(bad.s);
 assert.throws(()=>act(bad.s,bad.id,'retire',{date:'2026-09-30',reason:'SIM拒绝篡改来源'}),/发布来源|批准指纹/);assert.deepEqual(bad.s,before);
});
