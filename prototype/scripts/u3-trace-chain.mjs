import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

// Domain equivalence probe, not browser evidence. Run only against disposable copies prepared by u3-equivalence.
const [root,output,only]=process.argv.slice(2);
if(!root||!output)throw Error('Expected isolated repository and output path');
const NativeDate=Date,fixed=NativeDate.parse('2026-10-16T00:00:00Z');
globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};
let uuid=0;Object.defineProperty(globalThis.crypto,'randomUUID',{value:()=>`00000000-0000-4000-8000-${String(++uuid).padStart(12,'0')}`,configurable:true});
const load=file=>import(pathToFileURL(path.join(root,'prototype',file)).href);
const store=await load('src/erp-store.mjs'),{seed,users,save,command,voucherAction}=store;
const {withReceiptEvidence}=await load('tests/helpers/receipt-fixture.mjs');
const {withInspectionEvidence}=await load('tests/helpers/inspection-fixture.mjs');
const {completeDemoReport}=await load('tests/helpers/production-fixtures.mjs');
// WP-04 R0-pre (tool owner): set-up helpers only; the tests use them to make the demo purchase documents valid
// under WP-FIX MD-02 (approved material archive + licensed compliance source) and the later submission evidence.
const {prepareExistingMaterialCompliance,selectFixtureCompliance}=await load('tests/helpers/compliance-fixture.mjs');
const {withBusinessSubmissionEvidence}=await load('tests/helpers/business-acceptance-fixture.mjs');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const [maker,reviewer,executor,poster]=users,records=[];
let chain='',s;
globalThis.__u3Trace=(entry)=>records.push({chain,...entry});
const checkpoint=(label)=>records.push({chain,label,state:structuredClone(s)});
const act=(id,type,user=executor,values={})=>{s=command(s,modules,id,type,user,values);};
const approve=id=>{act(id,'submit',maker);while(s.docs[id].status==='待审核'){const plan=s.docs[id].approvalPlan;act(id,'approve',users.find(user=>user.id===plan.steps[plan.index]));}};
const run=id=>{approve(id);act(id,'execute');};
const child=(parent,code)=>Object.values(s.docs).filter(d=>d.source===parent&&d.code===code).at(-1)?.id;
const reject=(label,fn,pattern)=>{const before=structuredClone(s);assert.throws(fn,pattern);assert.deepEqual(s,before,label+' must preserve input state');checkpoint(label);};

// Purchase chain remains the source of the finance chain, so payment assertions refer to the real matched invoice.
if(!only||['purchase','finance'].includes(only)){
  chain='purchase';s=seed(modules);checkpoint('initial');
  const pr='PR-202609-0001';
  s=save(s,modules,pr,{lines:s.docs[pr].lines.map(line=>({...line,qty:100,price:20}))},maker);checkpoint('request saved');
  reject('unknown action',()=>command(s,modules,pr,'U3-UNKNOWN',maker),/不支持该操作/);
  reject('maker cannot approve draft',()=>command(s,modules,pr,'approve',maker),/审核|权限|状态/);
  // Set-up (WP-04 R0-pre): approved material revision and licence for 葡萄糖, selected on the request and its order.
  const scope=id=>({use:s.docs[id].fields['用途'],market:s.docs[id].fields['适用市场']});
  const compliance=prepareExistingMaterialCompliance(s,{item:'葡萄糖',activity:'采购',date:s.docs[pr].date,...scope(pr)});
  s=compliance.s;
  const useCompliance=id=>{s=selectFixtureCompliance(s,id,{documents:[compliance.id],...scope(id)});};
  useCompliance(pr);
  run(pr);const po=child(pr,'PO');
  useCompliance(po);s=withBusinessSubmissionEvidence(s,modules,po);
  approve(po);
  act(po,'sendPO');act(po,'confirmPO',executor,{confirmedDate:s.docs[po].fields['承诺交期'],quantities:{L1:100}});
  reject('over receipt allocation',()=>command(s,modules,po,'execute',executor,{quantities:{L1:101},requestId:'U3-OVER'}),/超过/);
  act(po,'execute',executor,{quantities:{L1:100},requestId:'U3-RCV'});const rcv=child(po,'RCV');
  s=withReceiptEvidence(s,modules,rcv);checkpoint('receipt measurement evidence');run(rcv);
  const qc=child(rcv,'QC');s=withInspectionEvidence(s,modules,qc);checkpoint('inspection evidence');run(qc);
  const rel=child(qc,'REL');s=withInspectionEvidence(s,modules,rel);checkpoint('release evidence');run(rel);
  const ap='AP-202609-0001';s=save(s,modules,ap,{fields:{供应商:s.docs[po].fields['供应商'],发票号:'U3-INV-001',发票金额:2000,实收单:rcv,结算版本:''},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:100,price:20,tax:0,discount:0,source:rcv,receiptLine:'L1'}]},maker);checkpoint('invoice saved');run(ap);
  assert.equal(s.payables.find(row=>row.source===ap).open,200000);checkpoint('purchase terminal');
  if(!only||only==='finance'){
    chain='finance';checkpoint('matched payable opening');const pay=child(ap,'PAY');
    // Set-up (WP-04 R0-pre, WP-FIX UI-06 调用方式调整): the draft carries no bank result;
    // the cashier records it after approval, then executes.
    checkpoint('payment saved');approve(pay);
    s=save(s,modules,pay,{fields:{银行结果:'结果未知'}},executor);act(pay,'execute');
    assert.equal(s.docs[pay].status,'待查证');checkpoint('unknown result retained');
    reject('reviewer cannot query bank',()=>command(s,modules,pay,'bankQuery',reviewer,{result:'成功',sequence:2,eventId:'U3-BANK'}),/权限|执行/);
    act(pay,'bankQuery',executor,{result:'成功',sequence:2,eventId:'U3-BANK',reason:'固定银行回执证据'});
    act(pay,'bankQuery',executor,{result:'成功',sequence:2,eventId:'U3-BANK',reason:'固定银行回执证据'});
    assert.equal(s.payables.find(row=>row.source===ap).open,0);checkpoint('payment terminal');
    const ids=s.vouchers.filter(v=>v.status==='待审核').map(v=>v.id);
    s=voucherAction(s,ids,'approve',reviewer);checkpoint('vouchers reviewed');
    s=voucherAction(s,ids,'post',poster);checkpoint('vouchers posted');
    const close='CLOSE-202609-0001';approve(close);act(close,'cutoff');checkpoint('quantity cutoff');
  }
}
if(!only||only==='production'){
  chain='production';s=seed(modules);checkpoint('initial');
  // The helper invokes public command at each approval, issue, weighing, process review and execution stage.
  const result=completeDemoReport(s,modules,{issueQty:80,reportQty:80,reportOutput:60,prefix:'U3'});s=result.s;
  checkpoint('process output');const fin=child(result.report,'FIN');run(fin);checkpoint('finished inventory');
  const qc=child(fin,'QC');s=withInspectionEvidence(s,modules,qc);checkpoint('finished inspection evidence');run(qc);
  const rel=child(qc,'REL');s=withInspectionEvidence(s,modules,rel);checkpoint('finished release evidence');run(rel);
  const before=structuredClone(s);act(fin,'execute');assert.deepEqual(s,before,'repeat finish is idempotent');checkpoint('repeat finish');
  reject('maker cannot execute approved production action',()=>command(s,modules,result.plan,'calculateMRP',reviewer),/权限/);
  assert.equal(s.docs[fin].status,'已完成');checkpoint('production terminal');
}
assert(records.length>0&&records.some(row=>row.action),'No instrumented command stages');
fs.writeFileSync(output,JSON.stringify({clock:'2026-10-16T00:00:00Z',uuid:'sequential fixed UUID',only:only||null,records}));
console.log(JSON.stringify({chains:[...new Set(records.map(row=>row.chain))],stages:records.length,commandStages:records.filter(row=>row.action).length,errors:records.filter(row=>row.error).length}));
