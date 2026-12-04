import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {command,save,seed,users,KEY} from '../src/erp-store.mjs';
import {withProductionRouteEvidence} from '../tests/helpers/production-route-fixture.mjs';
import {withMrpGateReady} from '../tests/helpers/mrp-fixture.mjs';
import {withExecutionOutput} from '../tests/helpers/business-acceptance-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence');
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer,executor]=users;
const cmd=(state,id,type,user=executor,values={})=>command(state,modules,id,type,user,values);
const child=(state,parent,code)=>Object.values(state.docs).find(document=>document.source===parent&&document.code===code)?.id;
function approve(state,id){state=withProductionRouteEvidence(state,modules,id);state=withMrpGateReady(state,modules,id);let next=cmd(state,id,'submit',maker);while(next.docs[id].status==='待审核'){const route=next.docs[id].approvalPlan;next=cmd(next,id,'approve',users.find(user=>user.id===route.steps[route.index]));}return next;}
let state=seed(modules),plan='PLAN-202609-0001';
state=approve(state,plan);state=cmd(state,plan,'execute',executor);
const issue=child(state,plan,'ISS'),execution=child(state,plan,'EXEC');
state=approve(state,issue);state=cmd(state,issue,'execute',executor);state=cmd(state,issue,'confirmIssueReceipt',maker,{requestId:'UI-DEV-ISS',reason:'仓库实发批次、数量及交接凭证已核对'});
state=approve(state,execution);state=save(state,modules,execution,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'}},executor);
// WP-FIX UI-04 (CLOSE-desktop-3): the process output is entered at execution, never preset; the executor enters the SIM 60 kg per line.
state=withExecutionOutput(state,modules,execution);
state=cmd(state,execution,'submitWeighing',executor,{requestId:'UI-DEV-WEIGH',reason:'称量事实已核对'});state=cmd(state,execution,'reviewWeighing',reviewer,{requestId:'UI-DEV-WEIGH-REVIEW',reason:'称量独立复核一致',reviewedAt:'2026-10-01T08:05'});state=cmd(state,execution,'submitProcess',executor,{requestId:'UI-DEV-PROCESS',reason:'投入产出、操作人和批记录已核对'});

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
try{
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.workspace').waitFor();
  await page.evaluate(async ({key,value})=>{
    localStorage.setItem('cb-erp-user','u2');localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  },{key:KEY,value:state});
  await page.reload({waitUntil:'networkidle'});
  await page.goto(`${base}/#/EXEC/D/${execution}`,{waitUntil:'networkidle'});
  const loaded=await page.evaluate(async key=>{
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const value=await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readonly');const read=tx.objectStore('business-state').get(key);read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);});db.close();return value;
  },KEY);
  if(loaded?.docs?.[execution]?.processReview?.status!=='待复核')throw new Error(`桌面载入的过程复核状态异常：${loaded?.docs?.[execution]?.processReview?.status||'缺失'}`);
  await page.getByRole('button',{name:'登记过程偏差'}).click();
  const modal={reviewedAt:await page.getByLabel('过程复核时间').isVisible(),containment:await page.getByLabel('生产偏差遏制证据').isVisible(),reason:await page.getByLabel('处理说明').isVisible()};
  await page.getByLabel('过程复核时间').fill('2026-10-01T20:05');
  await page.getByLabel('生产偏差遏制证据').fill('已停止转序、标识在制品并隔离本次产出');
  await page.getByLabel('处理说明').fill('发酵温度短时超限，影响本次整批产出');
  fs.mkdirSync(evidence,{recursive:true});
  await page.screenshot({path:path.join(evidence,'production-deviation-review-modal.png'),fullPage:true});
  await page.getByRole('button',{name:'确认',exact:true}).click();
  await page.getByText('过程确认状态：偏差已登记',{exact:true}).waitFor();
  const registered={status:await page.getByText('过程确认状态：偏差已登记',{exact:true}).isVisible(),containment:await page.locator('.ant-descriptions-item-content').filter({hasText:'已停止转序、标识在制品并隔离本次产出'}).first().isVisible()};
  await page.screenshot({path:path.join(evidence,'production-deviation-registered.png'),fullPage:true});

  await page.evaluate(()=>localStorage.setItem('cb-erp-user','u3'));
  await page.reload({waitUntil:'networkidle'});
  await page.getByRole('button',{name:'确认工序报工'}).first().click();
  await page.getByRole('button',{name:'确认工序报工'}).last().click();
  await page.getByRole('button',{name:'查看质量处置'}).waitFor();
  await page.getByRole('button',{name:'查看质量处置'}).click();
  await page.waitForTimeout(300);
  const sourceHeading=page.getByRole('heading',{name:'生产偏差来源'});
  if(!await sourceHeading.isVisible())throw new Error(`质量处置下钻未显示来源面板：${page.url()}；${(await page.locator('main, .workspace').innerText()).slice(0,500)}`);
  const source={alert:await page.getByText('本单由过程记录偏差自动建立',{exact:true}).isVisible(),execution:await page.getByText(execution,{exact:true}).first().isVisible(),containment:await page.locator('.ant-descriptions-item-content').filter({hasText:'已停止转序、标识在制品并隔离本次产出'}).first().isVisible(),batchVisible:await page.getByText(/FG2026/).first().isVisible()};
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  await page.screenshot({path:path.join(evidence,'production-deviation-mrb-source.png'),fullPage:true});
  const passed=Object.values(modal).every(Boolean)&&Object.values(registered).every(Boolean)&&Object.values(source).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-PROD-48',checkedAt:new Date().toISOString(),viewport:{width:1440,height:1000},modal,registered,source,overflow,consoleProblems,screenshots:['prototype/review-evidence/production-deviation-review-modal.png','prototype/review-evidence/production-deviation-registered.png','prototype/review-evidence/production-deviation-mrb-source.png'],boundary:'隔离本地数据库的桌面路径；证明偏差入口、证据字段、隔离转序与来源下钻可达。状态副作用、批次锁定和放行阻断由领域测试验证。',passed};
  fs.writeFileSync(path.join(evidence,'production-deviation-mrb-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
