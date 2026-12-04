import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {KEY,seed,users} from '../src/erp-store.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const admin=users.find(user=>user.role==='系统管理员'),maker=users.find(user=>user.role==='经办员');
const systemChrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser=await chromium.launch(fs.existsSync(systemChrome)?{executablePath:systemChrome}:{});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
const inject=async(value,user)=>page.evaluate(async ({key,value,user})=>{localStorage.setItem('cb-erp-user',user);localStorage.removeItem(key);const request=indexedDB.open('cb-erp-prototype',1);const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();},{key:KEY,value,user});
const readState=()=>page.evaluate(async key=>{const request=indexedDB.open('cb-erp-prototype',1),db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});const value=await new Promise((resolve,reject)=>{const read=db.transaction('business-state').objectStore('business-state').get(key);read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);});db.close();return value;},KEY);

try{
  await page.goto(base,{waitUntil:'networkidle'});await inject(seed(modules),admin.id);await page.reload({waitUntil:'networkidle'});
  await page.goto(`${base}/#/OPS`,{waitUntil:'networkidle'});await page.getByRole('tab',{name:'业务日'}).click();
  await page.getByLabel('新的演示业务日').fill('2026-10-15');await page.getByLabel('业务日调整依据').fill('进入十月演练并复核授权有效期');
  await page.getByRole('button',{name:'设置业务日'}).click();await page.getByText('当前演示业务日：2026-10-15').waitFor();
  const changed=await readState();const adminVisible=await page.getByText('进入十月演练并复核授权有效期',{exact:true}).first().isVisible();
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  const screenshot='prototype/review-evidence/business-date-desktop.png';await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  await page.evaluate(user=>localStorage.setItem('cb-erp-user',user),maker.id);await page.reload({waitUntil:'networkidle'});await page.goto(`${base}/#/OPS`,{waitUntil:'networkidle'});
  const hiddenForBusinessUser=!(await page.getByRole('tab',{name:'业务日'}).count())&&!(await page.getByRole('tab',{name:'备份与恢复'}).count());
  const visible={adminVisible,hiddenForBusinessUser,dateStored:changed.accessDate==='2026-10-15',historyStored:changed.businessDateChanges?.length===1,auditStored:changed.events.some(event=>event.action==='设置演示业务日')};
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const result={checkedAt:new Date().toISOString(),route:'#/OPS',viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,passed};
  fs.writeFileSync(path.join(root,'prototype/review-evidence/business-date-desktop.json'),JSON.stringify(result,null,2)+'\n');if(!passed)throw new Error(JSON.stringify(result));console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
