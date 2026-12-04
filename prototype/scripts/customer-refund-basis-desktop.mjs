import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {KEY,seed,users} from '../src/erp-store.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence');
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer,executor]=users;
let state=seed(modules);const customer=state.docs['SO-202609-0001'].fields['客户'];
state=treasuryAction(state,'incoming',{currency:'CNY',number:'DESKTOP-REFUND-IN',customer,amount:50000,date:'2026-09-20',source:'DESKTOP-REFUND-IN'},maker);

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
const selectUser=async id=>{await page.evaluate(value=>localStorage.setItem('cb-erp-user',value),id);await page.reload({waitUntil:'networkidle'});};
const readState=()=>page.evaluate(async key=>{const request=indexedDB.open('cb-erp-prototype',1),db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});const value=await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readonly'),get=tx.objectStore('business-state').get(key);get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);});db.close();return value;},KEY);

try{
  await page.goto(base,{waitUntil:'networkidle'});
  await page.evaluate(async ({key,value,user})=>{localStorage.setItem('cb-erp-user',user);localStorage.removeItem(key);const request=indexedDB.open('cb-erp-prototype',1);const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();},{key:KEY,value:state,user:maker.id});
  await page.reload({waitUntil:'networkidle'});await page.goto(`${base}/#/FUNDS/L`,{waitUntil:'networkidle'});
  await page.getByRole('button',{name:'退款',exact:true}).click();
  const create=page.getByRole('dialog',{name:'退回客户自由余额'});
  await create.getByLabel('银行指令号').fill('DESKTOP-REFUND-OUT');
  await create.getByLabel('金额').fill('300');
  await create.getByLabel('退款原因').fill('退回客户确认的多收款');
  await create.getByLabel('退款来源依据').fill('客户退款确认函及原到账 DESKTOP-REFUND-IN');
  await create.getByRole('button',{name:'提交独立审核',exact:true}).click();await create.waitFor({state:'hidden'});

  await selectUser(reviewer.id);await page.getByRole('tab',{name:'付款指令与查证'}).click();
  await page.getByRole('button',{name:'批准指令',exact:true}).click();await page.getByText('已批准',{exact:true}).waitFor();

  await selectUser(executor.id);await page.getByRole('tab',{name:'付款指令与查证'}).click();
  await page.getByRole('button',{name:'发送付款',exact:true}).click();
  const send=page.getByRole('dialog',{name:'发送模拟银行指令'});await send.getByRole('button',{name:'确认',exact:true}).click();await send.waitFor({state:'hidden'});await page.getByText('结果未知',{exact:true}).waitFor();
  await page.getByRole('button',{name:'查证结果',exact:true}).click();
  const query=page.getByRole('dialog',{name:'查询原银行指令'});await query.getByRole('button',{name:'确认',exact:true}).click();await query.waitFor({state:'hidden'});await page.getByText('成功',{exact:true}).waitFor();

  const finalState=await readState(),instruction=finalState.paymentInstructions.find(row=>row.number==='DESKTOP-REFUND-OUT'),fund=finalState.funds.find(row=>row.id==='DESKTOP-REFUND-IN');
  const visible={
    basisPersisted:instruction?.reason==='退回客户确认的多收款'&&instruction?.evidence==='客户退款确认函及原到账 DESKTOP-REFUND-IN',
    independentReview:instruction?.maker===maker.id&&instruction?.reviewer===reviewer.id,
    unknownThenSuccess:instruction?.history?.some(row=>row.result==='结果未知')&&instruction?.history?.some(row=>row.result==='成功'),
    oneBankDebit:finalState.cashEvents.filter(row=>row.source===instruction?.id&&row.direction===-1).length===1,
    refundAppliedOnce:fund?.refunded===30000,
    tableShowsBasis:await page.getByText('客户退款确认函及原到账 DESKTOP-REFUND-IN',{exact:true}).isVisible()
  };
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});const screenshot='prototype/review-evidence/customer-refund-basis-desktop.png';await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-SALES-55',checkedAt:new Date().toISOString(),route:'#/FUNDS/L',viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,boundary:'隔离本地数据库实际完成退款申请、独立批准、结果未知查询和成功承接；具体退款类别、所需企业签章及红冲先后仍按企业政策确认。',passed};
  fs.writeFileSync(path.join(evidence,'customer-refund-basis-desktop.json'),JSON.stringify(report,null,2)+'\n');if(!passed)throw new Error(JSON.stringify(report));console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
