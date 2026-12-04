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
function approve(state,id){state=withProductionRouteEvidence(state,modules,id);let next=cmd(state,id,'submit',maker);while(next.docs[id].status==='待审核'){const route=next.docs[id].approvalPlan;next=cmd(next,id,'approve',users.find(user=>user.id===route.steps[route.index]));}return next;}
// 数据准备跟进：镜像 tests/production-finish-output.test.mjs finishDraft()，以真实报工（completeDemoReport）作为完工来源，满足完工来源报工路线快照一致性。
const actual=completeDemoReport(seed(modules),modules);let state=actual.s;
const order=actual.plan,execution=actual.report;
const created=create(state,modules,'FIN',maker);state=created.s;
state=save(state,modules,created.id,{fields:{工单:order,来源批:execution,仓库:'成品库 C-02',来源数量:60,留样数量:0,损耗数量:0},lines:[
  {id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'FG-DESKTOP-KG',qty:40,unit:'kg',location:'成品库 C-02'},
  {id:'L2',item:'生物多糖A',outputClass:'主产品',batch:'FG-DESKTOP-T',qty:0.02,unit:'t',location:'成品库 C-02'}
]},maker);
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
  await page.getByText('完工产出按基本单位守恒',{exact:true}).waitFor();
  const outputTable=page.locator('table').filter({has:page.getByRole('columnheader',{name:'产出角色'})});
  const visible={
    rule:await page.getByText('完工产出按基本单位守恒',{exact:true}).isVisible(),
    roleHeader:await page.getByRole('columnheader',{name:'产出角色'}).isVisible(),
    mainRoles:await page.getByRole('cell',{name:'主产品'}).count()===2,
    baseHeader:await page.getByRole('columnheader',{name:'基本数量 kg'}).isVisible(),
    kgBatch:await outputTable.getByText('FG-DESKTOP-KG',{exact:true}).isVisible(),
    tonneBatch:await outputTable.getByText('FG-DESKTOP-T',{exact:true}).isVisible(),
    mixedTotal:await page.getByText('40 kg / 0.02 t',{exact:true}).isVisible(),
    base40:await page.getByRole('cell',{name:'40'}).first().isVisible(),
    base20:await page.getByRole('cell',{name:'20'}).first().isVisible()
  };
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/production-finish-output-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-PROD-49',checkedAt:new Date().toISOString(),route:`#/FIN/D/${created.id}`,viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,boundary:'隔离本地数据库的完工详情页；证明混合计量包装批、基本数量列、守恒提示和布局可见。原子守恒、批次谱系和错误拒绝由领域测试验证。',passed};
  fs.writeFileSync(path.join(evidence,'production-finish-output-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
