import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {command,create,KEY,save,seed,users} from '../src/erp-store.mjs';
import {withProductionRouteEvidence} from '../tests/helpers/production-route-fixture.mjs';
import {completeDemoReport} from '../tests/helpers/production-fixtures.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence');
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer,executor]=users;
const cmd=(state,id,type,user=executor,values={})=>command(state,modules,id,type,user,values);
function approve(state,id){state=withProductionRouteEvidence(state,modules,id);
  let next=cmd(state,id,'submit',maker);
  while(next.docs[id].status==='待审核'){
    const route=next.docs[id].approvalPlan;
    next=cmd(next,id,'approve',users.find(user=>user.id===route.steps[route.index]));
  }
  return next;
}

// 数据准备跟进：镜像 tests/production-finish-output.test.mjs “multiple completed reports allocate ...”，两张真实报工之间完成设备清洗，满足完工来源报工路线快照一致性。
const actual=completeDemoReport(seed(modules),modules,{reportQty:40,reportOutput:30});let state=actual.s;
const order=actual.plan,first=actual.report;
const clean=create(state,modules,'EQ',maker);state=clean.s;delete state.docs[clean.id].cleaningContractVersion;
state=save(state,modules,clean.id,{fields:{设备:state.docs[first].fields.设备,工单:order,开始时间:'2026-10-01T20:10',结束时间:'2026-10-01T21:00',清洗方案:'TEST-CIP清洗规程'},lines:[{...state.docs['EQ-202609-0001'].lines[0]}]},maker);state=approve(state,clean.id);
state=save(state,modules,clean.id,{fields:{实际清洗开始时间:'2026-10-01T20:10',实际清洗完成时间:'2026-10-01T21:00',清洗证据:'TEST两次报工之间实际清洗',复核依据:'TEST独立验收'},lines:[{...state.docs[clean.id].lines[0],pass:true,result:'验收合格',operator:'TEST执行员'}]},executor);
state=cmd(state,clean.id,'execute',executor);state=cmd(state,clean.id,'verifyEquipment',reviewer,{reason:'TEST清洗结果独立复核',reviewedAt:'2026-10-01T21:05'});
const next=create(state,modules,'EXEC',maker),second=next.id;
state=save(next.s,modules,second,{fields:{...state.docs[first].fields,业务日期:'2026-09-26',称量时间:'2026-10-02T06:50',实际用罐开始时间:'2026-10-02T07:00',实际用罐结束时间:'2026-10-02T07:30'},lines:structuredClone(state.docs[first].lines)},maker);state=approve(state,second);
for(const [action,user,extra] of [['submitWeighing',executor],['reviewWeighing',reviewer,{reviewedAt:'2026-10-02T06:55'}],['submitProcess',executor],['reviewProcess',reviewer,{reviewedAt:'2026-10-02T07:35'}]])state=cmd(state,second,action,user,{requestId:'UI-MERGE-'+action,reason:'TEST第二次真实报工独立复核',...extra});
state=cmd(state,second,'execute',executor);
const created=create(state,modules,'FIN',maker);state=created.s;
state=save(state,modules,created.id,{
  fields:{业务日期:'2026-09-26',工单:order,来源批:first,仓库:'成品库 C-02',来源数量:80,留样数量:0,损耗数量:20},
  lines:[
    {id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'FG-MERGED-A',qty:40,unit:'kg',location:'成品库 C-02',sources:[
      {id:'A1',source:first,sourceQty:40,outputQty:30,sampleQty:0,lossQty:10},
      {id:'A2',source:second,sourceQty:10,outputQty:10,sampleQty:0,lossQty:0}
    ]},
    {id:'L2',item:'生物多糖A',outputClass:'主产品',batch:'FG-MERGED-B',qty:20,unit:'kg',location:'成品库 C-02',sources:[
      {id:'B1',source:second,sourceQty:30,outputQty:20,sampleQty:0,lossQty:10}
    ]}
  ]
},maker);
state=cmd(approve(state,created.id),created.id,'execute',executor);

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
try{
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.workspace').waitFor();
  await page.evaluate(async ({key,value})=>{
    localStorage.setItem('cb-erp-user','u1');localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  },{key:KEY,value:state});
  await page.reload({waitUntil:'networkidle'});
  await page.goto(`${base}/#/FIN/D/${created.id}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'完工来源分配'}).waitFor();
  const visible={
    rule:await page.getByText('完工产出按基本单位守恒',{exact:true}).isVisible(),
    allocationTitle:await page.getByRole('heading',{name:'完工来源分配'}).isVisible(),
    sourceHeader:await page.getByRole('columnheader',{name:'来源报工'}).isVisible(),
    sourceQuantityHeader:await page.getByRole('columnheader',{name:'来源量 kg'}).isVisible(),
    outputQuantityHeader:await page.getByRole('columnheader',{name:'分配产出 kg'}).isVisible(),
    firstSource:await page.getByText(first,{exact:true}).first().isVisible(),
    secondSource:await page.getByText(second,{exact:true}).first().isVisible(),
    firstBatch:await page.getByText('FG-MERGED-A',{exact:true}).first().isVisible(),
    secondBatch:await page.getByText('FG-MERGED-B',{exact:true}).first().isVisible(),
    balancedRows:await page.getByText('平衡',{exact:true}).count()===3
  };
  const overflow=await page.evaluate(()=>({
    document:document.documentElement.scrollWidth>innerWidth,
    workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()
  }));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/production-finish-multisource-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={
    batch:'G-PROD-50',checkedAt:new Date().toISOString(),route:`#/FIN/D/${created.id}`,
    viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,
    boundary:'隔离本地数据库的已执行完工详情页；证明两张来源报工、两个产出批和三条逐来源分配可见且逐行平衡。每一来源累计余额、原子拒绝和谱系数量由领域测试验证。',
    passed
  };
  fs.writeFileSync(path.join(evidence,'production-finish-multisource-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{
  await browser.close();
}
