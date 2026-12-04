import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {KEY,seed,users} from '../src/erp-store.mjs';
import {accountingPartnerReference,withAccountingPartners} from '../tests/accounting-fixtures.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const evidence=path.join(root,'prototype/review-evidence');
const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
const [maker,reviewer]=users,customer='桌面对账客户';

// 数据准备跟进（稳定客商身份规则 0774505）：应收余额须引用唯一有效的已批准客户档案，与 tests/receivable-reconciliation.test.mjs 同法建立。
const state=withAccountingPartners(seed(modules),[[customer,'客户']]),partner=accountingPartnerReference(state,customer,'客户');
state.receivables=[
  {id:'AR-DESK-A',source:'OPENING-AR-A',customer,org:state.organization,date:'2026-08-20',period:'2026-08',type:'无条件应收',amount:10000,open:7000,version:1,...partner},
  {id:'AR-DESK-B',source:'REVENUE-AR-B',customer,org:state.organization,date:'2026-09-12',period:'2026-09',type:'无条件应收',amount:5000,open:5000,version:1,...partner},
  {id:'CA-DESK-C',source:'REVENUE-CA-C',customer,org:state.organization,date:'2026-09-15',period:'2026-09',type:'附条件合同资产',amount:4000,open:4000,version:1,...partner}
];
state.cashMatches=[{id:'MATCH-DESK-A',source:'CLEAR-DESK-A',receivable:'AR-DESK-A',customer,org:state.organization,date:'2026-09-20',period:'2026-09',amount:3000,reversals:[]}];
const ledgerBefore=structuredClone(state.receivables);

const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
const selectUser=async id=>{
  await page.evaluate(value=>localStorage.setItem('cb-erp-user',value),id);
  await page.reload({waitUntil:'networkidle'});
};
const readState=()=>page.evaluate(async key=>{
  const request=indexedDB.open('cb-erp-prototype',1),db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const value=await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readonly'),get=tx.objectStore('business-state').get(key);get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);});db.close();return value;
},KEY);

try{
  await page.goto(base,{waitUntil:'networkidle'});
  await page.evaluate(async ({key,value,user})=>{
    localStorage.setItem('cb-erp-user',user);localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  },{key:KEY,value:state,user:maker.id});
  await page.reload({waitUntil:'networkidle'});
  await page.goto(`${base}/#/SALESFLOW/L`,{waitUntil:'networkidle'});
  await page.getByRole('tab',{name:'客户对账'}).click();
  await page.getByRole('button',{name:'生成客户对账单',exact:true}).click();
  const prepare=page.getByRole('dialog',{name:'生成客户对账单'});
  const customerSelect=prepare.locator('.ant-select').first();
  await prepare.locator('#customer').click();
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  await customerSelect.getByText(customer,{exact:true}).waitFor();
  await prepare.getByRole('button',{name:'确认',exact:true}).click();
  await prepare.waitFor({state:'hidden'});
  await page.getByText('待核对',{exact:true}).waitFor();
  const pendingBlankBalances=await page.getByText('—',{exact:true}).count()>=2;

  await selectUser(reviewer.id);
  await page.getByRole('tab',{name:'客户对账'}).click();
  await page.getByRole('button',{name:'复核对账',exact:true}).click();
  const review=page.getByRole('dialog',{name:/复核客户对账单/});
  await review.getByLabel('客户确认余额（元）').fill('119');
  await review.getByLabel('客户回执或核对依据').fill('客户盖章对账回函 2026-09');
  await review.getByLabel('核对说明').fill('客户少列一元，保留差异待后续查明');
  await review.getByRole('button',{name:'确认',exact:true}).click();
  await review.waitFor({state:'hidden'});
  await page.getByText('差异待跟踪',{exact:true}).waitFor();
  await page.getByRole('button',{name:'查看来源',exact:true}).click();
  const drawer=page.getByRole('dialog',{name:/客户对账来源/});
  await drawer.getByText('AR-DESK-A',{exact:true}).waitFor();

  const finalState=await readState();
  const statement=finalState.receivableStatements[0];
  const visible={
    generated:statement?.maker===maker.id,
    independentReview:statement?.reviewer===reviewer.id,
    periodAndScope:statement?.period==='2026-09'&&statement?.scope==='无条件应收',
    balances:statement?.opening===10000&&statement?.movement===2000&&statement?.ending===12000,
    differenceTracked:statement?.externalBalance===11900&&statement?.difference===-100&&statement?.status==='差异待跟踪',
    ledgerUnchanged:JSON.stringify(finalState.receivables)===JSON.stringify(ledgerBefore),
    contractAssetExcluded:statement?.lines.every(row=>row.id!=='CA-DESK-C'),
    sourceBreakdown:statement?.lines.some(row=>row.id==='AR-DESK-A'&&row.opening===10000&&row.movement===-3000&&row.ending===7000),
    blankBeforeReview:pendingBlankBalances,
    evidenceShown:await drawer.getByText('客户盖章对账回函 2026-09',{exact:true}).isVisible()
  };
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/receivable-reconciliation-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(visible).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={batch:'G-SALES-54',checkedAt:new Date().toISOString(),route:'#/SALESFLOW/L',viewport:{width:1440,height:1000},visible,overflow,consoleProblems,screenshot,boundary:'隔离本地数据库实际完成经办员生成、独立审核员复核和差异留存；客户回函的正式签章、传输和归档格式仍由企业制度确认。',passed};
  fs.writeFileSync(path.join(evidence,'receivable-reconciliation-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{await browser.close();}
