import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {command,KEY,save,seed,users} from '../src/erp-store.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from '../tests/helpers/compliance-fixture.mjs';
import {salesAction} from '../src/domain/sales.mjs';
import {withShipmentWeighingReview,withShipmentTrip,withShipmentGateRelease} from '../tests/helpers/shipment-weighing-fixture.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence');
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer,executor]=users;
const cmd=(state,id,type,user=executor,values={})=>command(state,modules,id,type,user,values);

const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
let state=prerequisites.s,order='SO-202609-0001';
state=selectFixtureCompliance(state,order,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
state=save(state,modules,order,{lines:[{...state.docs[order].lines[0],qty:40}]},maker);
state=cmd(cmd(state,order,'submit',maker),order,'approve',reviewer);
state=cmd(state,order,'execute',executor,{requestId:'DESKTOP-CONDITION-SHIP',quantities:{L1:40}});
const shipment=Object.values(state.docs).find(document=>document.code==='SHIP'&&document.source===order).id;
state=selectFixtureCompliance(state,shipment,{});
state=withShipmentTrip(state,modules,shipment);
state=cmd(cmd(state,shipment,'submit',maker),shipment,'approve',reviewer);
state=withShipmentWeighingReview(state,modules,shipment,{prefix:'DESKTOP-CONDITION'});
state=cmd(state,shipment,'execute',executor);
state=withShipmentGateRelease(state,modules,shipment);
state=salesAction(state,'delivery',{shipment,requestId:'DESKTOP-CONDITION-DELIVERY',date:'2026-09-25',evidence:'客户签收与验收回执',lines:[{sourceLine:state.docs[shipment].lines[0].id,qty:20}]},executor);
const revenue=Object.values(state.docs).find(document=>document.code==='AR'&&document.source===shipment).id;
state=save(state,modules,revenue,{fields:{收入金额:250,收款权:'附条件合同资产'}},maker);
state=cmd(cmd(state,revenue,'submit',maker),revenue,'approve',reviewer);
state=cmd(state,revenue,'execute',executor);
const receivable=state.receivables.find(row=>row.source===revenue).id;

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
const selectUser=async id=>{
  await page.evaluate(value=>localStorage.setItem('cb-erp-user',value),id);
  await page.reload({waitUntil:'networkidle'});
};
try{
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.workspace').waitFor(); // Finish initial persistence before loading this legacy fixture.
  await page.evaluate(async ({key,value})=>{
    localStorage.setItem('cb-erp-user','u1');localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  },{key:KEY,value:state});
  await page.reload({waitUntil:'networkidle'}); // Read the written legacy fixture before hash-only routing.
  await page.goto(`${base}/#/AR/D/${revenue}`,{waitUntil:'networkidle'});
  const routeButton=page.getByRole('button',{name:'办理条件解除',exact:true});
  await routeButton.waitFor();
  const directEntryAbsent=await page.getByRole('button',{name:'转为应收',exact:true}).count()===0;
  await routeButton.click();
  await page.getByRole('tab',{name:'合同资产与应收'}).waitFor();
  const routedToReceivable=locationHashIncludes(await page.evaluate(()=>location.hash),receivable);
  const requestEntry=page.getByRole('button',{name:'申请转应收',exact:true});
  await requestEntry.waitFor();
  await requestEntry.click();
  const dialog=page.getByRole('dialog',{name:'申请合同资产转应收'});
  await dialog.getByLabel('条件解除依据').fill('客户验收单已签署，收款权条件解除');
  await dialog.getByRole('button',{name:'确认',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'条件解除申请'}).click();
  await page.getByText('待审核',{exact:true}).waitFor();

  await selectUser('u2');
  await page.getByRole('tab',{name:'条件解除申请'}).click();
  const approve=page.getByRole('button',{name:'批准条件解除',exact:true});
  await approve.waitFor();await approve.click();
  await page.getByText('已批准',{exact:true}).waitFor();

  await selectUser('u3');
  await page.getByRole('tab',{name:'条件解除申请'}).click();
  const execute=page.getByRole('button',{name:'执行转应收',exact:true});
  await execute.waitFor();await execute.click();
  await page.getByText('已执行',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'合同资产与应收'}).click();
  await page.getByText('无条件应收',{exact:true}).waitFor();

  const finalState=await page.evaluate(async key=>{
    const request=indexedDB.open('cb-erp-prototype',1),db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const value=await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readonly'),get=tx.objectStore('business-state').get(key);get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);});db.close();return value;
  },KEY);
  const request=finalState.contractAssetRequests.find(row=>row.receivable===receivable);
  const finalReceivable=finalState.receivables.find(row=>row.id===receivable);
  const conversionVouchers=finalState.vouchers.filter(row=>row.source===request?.id&&row.type==='合同资产转应收');
  const visible={directEntryAbsent,routedToReceivable,requestCreated:request?.status==='已执行',independentReviewer:request?.reviewer==='u2',executor:request?.executor==='u3',convertedOnce:finalReceivable?.type==='无条件应收'&&conversionVouchers.length===1,amountPreserved:finalReceivable?.amount===25000&&finalReceivable?.open===25000};
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/contract-asset-workflow-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-SALES-53',checkedAt:new Date().toISOString(),route:`#/SALESFLOW/L?source=${receivable}`,viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,boundary:'隔离本地数据库实际完成经办员申请、独立审核员批准、执行员转换，并验证收入单不能直接转换；解除条件依据的企业正式证据格式仍待确认。',passed};
  fs.writeFileSync(path.join(evidence,'contract-asset-workflow-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}

function locationHashIncludes(hash,value){return decodeURIComponent(hash).includes(value);}
