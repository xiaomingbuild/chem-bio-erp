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
state=cmd(state,order,'execute',executor,{requestId:'DESKTOP-REVENUE-SHIP',quantities:{L1:40}});
const shipment=Object.values(state.docs).find(document=>document.code==='SHIP'&&document.source===order).id;
state=selectFixtureCompliance(state,shipment,{});
state=withShipmentTrip(state,modules,shipment);
state=cmd(cmd(state,shipment,'submit',maker),shipment,'approve',reviewer);
state=withShipmentWeighingReview(state,modules,shipment,{prefix:'DESKTOP-REVENUE'});
state=cmd(state,shipment,'execute',executor);
state=withShipmentGateRelease(state,modules,shipment);
state=salesAction(state,'delivery',{shipment,requestId:'DESKTOP-REVENUE-DELIVERY',date:'2026-09-25',evidence:'客户签收回执第一批',lines:[{sourceLine:state.docs[shipment].lines[0].id,qty:20}]},executor);
const revenue=Object.values(state.docs).find(document=>document.code==='AR'&&document.source===shipment).id;
state=save(state,modules,revenue,{fields:{收入金额:250}},maker);
state=cmd(cmd(state,revenue,'submit',maker),revenue,'approve',reviewer);
const approvedDelivery=state.docs[revenue].revenueApprovalBasis.deliveries[0].delivery;

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
try{
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('.workspace').waitFor(); // Finish initial persistence before loading this legacy fixture.
  await page.evaluate(async ({key,value})=>{
    localStorage.setItem('cb-erp-user','u3');localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  },{key:KEY,value:state});
  await page.reload({waitUntil:'networkidle'}); // Read the written legacy fixture before hash-only routing.
  await page.goto(`${base}/#/AR/D/${revenue}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'收入审批交付基线'}).waitFor();
  const visible={
    title:await page.getByRole('heading',{name:'收入审批交付基线'}).isVisible(),
    frozenMessage:await page.getByText('签收事件与收入金额已随送审版本冻结',{exact:true}).isVisible(),
    source:await page.getByText(shipment,{exact:true}).first().isVisible(),
    delivery:await page.getByText(approvedDelivery,{exact:true}).isVisible(),
    approvedAmount:await page.getByText('¥ 250.00',{exact:true}).isVisible(),
    detailAmount:await page.locator('.ant-table-tbody').filter({hasText:'250.00'}).first().isVisible(),
    invoiceFieldAbsent:await page.getByText('开票金额',{exact:true}).count()===0,
    executeEntry:await page.getByRole('button',{name:'确认收入',exact:true}).isEnabled()
  };
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/revenue-approval-basis-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-SALES-52',checkedAt:new Date().toISOString(),route:`#/AR/D/${revenue}`,viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,boundary:'隔离本地数据库的已批准收入确认详情；检查签收事件、批准金额、收款权和执行入口可见。并发余额抢占、批准后改写和失败原子性由领域测试验证。',passed};
  fs.writeFileSync(path.join(evidence,'revenue-approval-basis-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
