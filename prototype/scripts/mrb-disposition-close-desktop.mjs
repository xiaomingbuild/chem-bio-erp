import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seed, save, command, users, KEY } from '../src/erp-store.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence');
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer,executor,poster]=users;
const id='MRB-202609-0001';
let state=seed(modules);
state=save(state,modules,id,{fields:{处置方式:'报废',处置数量:10,风险依据:'隔离批复核后按批准数量报废'}},maker);
for(const [action,user] of [['submit',maker],['approve',reviewer],['approve',poster],['execute',executor]])state=command(state,modules,id,action,user);

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
try{
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.workspace').waitFor();
  await page.evaluate(async ({key,value})=>{
    localStorage.setItem('cb-erp-user','u2');
    localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
    db.close();
  },{key:KEY,value:state});
  await page.reload({waitUntil:'networkidle'});
  await page.goto(`${base}/#/MRB/D/${id}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'处置执行与独立关闭复核'}).waitFor();
  const pending={
    status:await page.getByText('待关闭复核',{exact:true}).first().isVisible(),
    warning:await page.getByText('处置已执行，尚未完成关闭复核',{exact:true}).isVisible(),
    actionEnabled:await page.getByRole('button',{name:'复核并关闭'}).isEnabled(),
  };
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const el=document.querySelector('.workspace');return el?el.scrollWidth>el.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});
  await page.screenshot({path:path.join(evidence,'mrb-disposition-close-pending.png'),fullPage:true});
  await page.getByRole('button',{name:'复核并关闭'}).click();
  const fields={
    quality:await page.getByLabel('质量关闭证据').isVisible(),
    financial:await page.getByLabel('处置价值影响证据').isVisible(),
    environment:await page.getByLabel('环保交接证据').isVisible(),
    reason:await page.getByLabel('处理说明').isVisible(),
  };
  await page.getByLabel('质量关闭证据').fill('隔离批报废结果与批准范围一致');
  await page.getByLabel('处置价值影响证据').fill('报废账面价值及损失凭证已核对');
  await page.getByLabel('环保交接证据').fill('环保转运和交接记录已核对');
  await page.getByLabel('处理说明').fill('处置数量、批次及关闭条件已核对');
  await page.screenshot({path:path.join(evidence,'mrb-disposition-close-modal.png'),fullPage:true});
  await page.getByRole('button',{name:'确认',exact:true}).click();
  await page.getByText('质量处置已独立复核关闭',{exact:true}).waitFor();
  const closed={
    status:await page.getByText('已完成',{exact:true}).first().isVisible(),
    reviewer:await page.getByText('王宁',{exact:true}).last().isVisible(),
    qualityEvidence:await page.locator('.ant-descriptions-item-content').filter({hasText:'隔离批报废结果与批准范围一致'}).isVisible(),
    financialEvidence:await page.locator('.ant-descriptions-item-content').filter({hasText:'报废账面价值及损失凭证已核对'}).isVisible(),
    environmentEvidence:await page.locator('.ant-descriptions-item-content').filter({hasText:'环保转运和交接记录已核对'}).isVisible(),
  };
  await page.screenshot({path:path.join(evidence,'mrb-disposition-close-complete.png'),fullPage:true});
  const passed=Object.values(pending).every(Boolean)&&Object.values(fields).every(Boolean)&&Object.values(closed).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-PROD-47',checkedAt:new Date().toISOString(),route:`#/MRB/D/${id}`,viewport:{width:1440,height:1000},pending,modalFields:fields,closed,overflow,consoleProblems,screenshots:['prototype/review-evidence/mrb-disposition-close-pending.png','prototype/review-evidence/mrb-disposition-close-modal.png','prototype/review-evidence/mrb-disposition-close-complete.png'],boundary:'隔离本地数据库中的桌面实际操作；证明入口、必填证据、独立审核员关闭和布局可达。业务状态与副作用由领域测试验证，未连接外部环保、财务或质量系统。',passed};
  fs.writeFileSync(path.join(evidence,'mrb-disposition-close-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
