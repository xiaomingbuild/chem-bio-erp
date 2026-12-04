import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {KEY,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {salesAction} from '../src/domain/sales.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence'),base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer,executor]=users;
let state=demoSeed(modules);const shipment=state.docs[state.demoScenarios.sales.shipment],receivable=state.receivables.find(row=>row.ship===shipment.id);
state=salesAction(state,'invoice',{requestId:'DESKTOP-SALES-INV',number:'DESKTOP-SALES-INV',customer:receivable.customer,date:'2026-09-28',lines:[{shipment:shipment.id,sourceLine:shipment.lines[0].id,receivable:receivable.id,qty:20,taxRate:13}]},maker);
const before={amount:state.receivables[0].amount,open:state.receivables[0].open,vouchers:state.vouchers.length};

const browser=await chromium.launch();const page=await browser.newPage({viewport:{width:1440,height:1000}}),consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
const selectUser=async id=>{await page.evaluate(value=>localStorage.setItem('cb-erp-user',value),id);await page.reload({waitUntil:'networkidle'});};
const readState=()=>page.evaluate(async key=>{const request=indexedDB.open('cb-erp-prototype',1),db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});const value=await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readonly'),get=tx.objectStore('business-state').get(key);get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);});db.close();return value;},KEY);
try{
  await page.goto(base,{waitUntil:'networkidle'});await page.evaluate(async ({key,value,user})=>{localStorage.setItem('cb-erp-user',user);localStorage.removeItem(key);const request=indexedDB.open('cb-erp-prototype',1),db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();},{key:KEY,value:state,user:maker.id});
  await page.reload({waitUntil:'networkidle'});await page.goto(`${base}/#/SALESFLOW/L`,{waitUntil:'networkidle'});await page.getByRole('tab',{name:'销售发票'}).click();await page.getByRole('button',{name:'申请红冲',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:/红冲销售发票/});await dialog.getByLabel('处理依据').fill('客户折价确认函 DESKTOP-001');await dialog.getByLabel('本次红冲 kg').fill('5');await dialog.getByRole('button',{name:'确认',exact:true}).click();await dialog.waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'销售更正申请'}).click();await page.getByText('待审核',{exact:true}).waitFor();const pending=await readState(),pendingRequest=pending.salesAdjustmentRequests[0];
  await selectUser(reviewer.id);await page.getByRole('tab',{name:'销售更正申请'}).click();await page.locator('[data-flow-button="approve"]').or(page.getByRole('button',{name:'批准',exact:true})).click();await page.getByText('已批准',{exact:true}).waitFor();
  await selectUser(executor.id);await page.getByRole('tab',{name:'销售更正申请'}).click();await page.getByRole('button',{name:'执行',exact:true}).click();await page.getByText('已执行',{exact:true}).waitFor();
  const finalState=await readState(),request=finalState.salesAdjustmentRequests[0];const visible={pendingDidNotMutate:pending.receivables[0].amount===before.amount&&pending.receivables[0].open===before.open&&pending.vouchers.length===before.vouchers,independentReview:request.maker===maker.id&&request.reviewer===reviewer.id,executedBySeparateRole:request.executor===executor.id&&request.status==='已执行',approvedImpactFrozen:request.approvedPreview?.net===10000&&request.approvedPreview?.tax===1300,appliedOnce:finalState.salesCredits.length===1&&finalState.receivables[0].amount===before.amount-11300,statusVisible:await page.getByText('已执行',{exact:true}).isVisible()};
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));fs.mkdirSync(evidence,{recursive:true});const screenshot='prototype/review-evidence/sales-adjustment-review-desktop.png';await page.screenshot({path:path.join(root,screenshot),fullPage:true});const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-SALES-56',checkedAt:new Date().toISOString(),route:'#/SALESFLOW/L',viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,boundary:'实际完成经办申请、独立复核和执行落账；退货、折价、红冲与退款的企业先后政策仍不在本原型中强制固化。',passed};fs.writeFileSync(path.join(evidence,'sales-adjustment-review-desktop.json'),JSON.stringify(report,null,2)+'\n');if(!passed)throw new Error(JSON.stringify(report));console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
