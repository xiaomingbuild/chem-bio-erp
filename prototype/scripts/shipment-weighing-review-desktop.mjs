import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {command,KEY,save,seed,users} from '../src/erp-store.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from '../tests/helpers/compliance-fixture.mjs';
import {withRegisteredScale} from '../tests/helpers/shipment-weighing-fixture.mjs';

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
state=cmd(state,order,'execute',executor,{requestId:'DESKTOP-SHIP-40',quantities:{L1:40}});
const shipment=Object.values(state.docs).find(document=>document.code==='SHIP'&&document.source===order).id;
state=selectFixtureCompliance(state,shipment,{});
state=save(state,modules,shipment,{fields:{车次:'陕A·DESKTOP01'}},maker);
state=cmd(cmd(state,shipment,'submit',maker),shipment,'approve',reviewer);
state=withRegisteredScale(state,'SCALE-OUT-01',{date:'2026-09-25'});
state=save(state,modules,shipment,{fields:{
  磅单号:'WB-DESKTOP-001',地磅编号:'SCALE-OUT-01',毛重时间:'2026-09-25T10:00',毛重:65,
  皮重时间:'2026-09-25T10:30',皮重:25,出厂复核依据:'门岗车辆、铅封与批准出库指令已核对'
},lines:state.docs[shipment].lines.map(line=>({...line,weight:40}))},executor);
state=cmd(state,shipment,'submitShipmentWeighing',executor,{requestId:'DESKTOP-SHIP-WEIGH-SUBMIT',reason:'磅单、车辆、批次和逐行实重已核对'});

const executablePath=process.env.CB_CHROMIUM_PATH;
const browser=await chromium.launch(executablePath?{executablePath}:{headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
try{
  await page.goto(base,{waitUntil:'networkidle'});
  await page.locator('.workspace').waitFor();
  await page.evaluate(async ({key,value})=>{
    localStorage.setItem('cb-erp-user','u2');localStorage.removeItem(key);
    const request=indexedDB.open('cb-erp-prototype',1);
    const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore('business-state');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction('business-state','readwrite');tx.objectStore('business-state').put(value,key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();
  },{key:KEY,value:state});
  await page.evaluate(()=>sessionStorage.setItem('cb-qa-user','u2'));
  await page.addInitScript(()=>{const user=sessionStorage.getItem('cb-qa-user');if(user)localStorage.setItem('cb-erp-user',user);});
  await page.reload({waitUntil:'networkidle'});
  await page.goto(`${base}/#/SHIP/D/${shipment}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'装车计量独立复核'}).waitFor();
  const reviewAction=page.getByRole('button',{name:'确认装车计量',exact:true});
  if(!await reviewAction.count())throw new Error(JSON.stringify({
    user:await page.locator('.current-user').textContent(),
    alerts:await page.locator('.ant-alert-message').allTextContents(),
    buttons:await page.getByRole('button').allTextContents(),
  }));
  const pendingVisible={
    title:await page.getByRole('heading',{name:'装车计量独立复核'}).isVisible(),
    status:await page.getByText('装车计量复核状态：待复核',{exact:true}).isVisible(),
    ticket:await page.getByText('WB-DESKTOP-001',{exact:true}).first().isVisible(),
    scale:await page.getByText('SCALE-OUT-01',{exact:true}).first().isVisible(),
    approveAction:await reviewAction.isEnabled(),
    rejectAction:await page.getByRole('button',{name:'退回装车计量',exact:true}).isEnabled()
  };
  await reviewAction.click();
  await page.getByLabel('装车计量复核时间').fill('2026-09-25T10:35');
  await page.getByLabel('处理说明').fill('毛皮净重、逐行实重和出厂依据复核一致');
  await page.getByRole('button',{name:'确认',exact:true}).click();
  await page.getByText('装车计量复核状态：已通过',{exact:true}).waitFor();
  await page.evaluate(()=>{sessionStorage.setItem('cb-qa-user','u3');localStorage.setItem('cb-erp-user','u3');});
  await page.reload({waitUntil:'networkidle'});
  const executeButton=page.getByRole('button',{name:'确认发货',exact:true});
  const approvedVisible={
    status:await page.getByText('装车计量复核状态：已通过',{exact:true}).isVisible(),
    reviewer:await page.getByText('王宁',{exact:true}).last().isVisible(),
    reviewedAt:await page.getByText('2026-09-25 10:35',{exact:true}).isVisible(), // 因规则变更更新预期: WP-FIX UI-16 shows business date-times as YYYY-MM-DD HH:mm (CLOSE-desktop-4)
    executeEntry:await executeButton.isEnabled(),
    separateDelivery:await page.getByText('客户实际签收在交付工作台另行登记，不能用出厂依据代替。',{exact:false}).isVisible()
  };
  await executeButton.click();
  await page.getByRole('button',{name:'确认发货',exact:true}).click();
  await page.getByText('门岗状态：待复核',{exact:true}).waitFor();
  await page.evaluate(()=>{sessionStorage.setItem('cb-qa-user','u2');localStorage.setItem('cb-erp-user','u2');});
  await page.reload({waitUntil:'networkidle'});
  const gateVisible={
    title:await page.getByRole('heading',{name:'独立门岗放行'}).isVisible(),
    status:await page.getByText('门岗状态：待复核',{exact:true}).isVisible(),
    vehicle:await page.getByText('陕A·DESKTOP01',{exact:true}).first().isVisible(),
    releaseAction:await page.getByRole('button',{name:'门岗放行',exact:true}).isEnabled(),
    returnAction:await page.getByRole('button',{name:'转待卸回',exact:true}).isEnabled(),
  };
  await page.getByRole('button',{name:'门岗放行',exact:true}).click();
  const dialog=page.getByRole('dialog');
  const gateDialogVisible={
    vehicle:await dialog.getByLabel('车辆或车次').inputValue()==='陕A·DESKTOP01',
    reviewedAt:await dialog.getByLabel('门岗复核时间').isVisible(),
    seal:await dialog.getByLabel('实际铅封号').isVisible(),
    releaseNumber:await dialog.getByLabel('放行编号').isVisible(),
    reason:await dialog.getByLabel('处理说明').isVisible(),
  };
  await dialog.getByLabel('门岗复核时间').fill('2026-09-25T10:40');
  await dialog.getByLabel('实际铅封号').fill('SEAL-DESKTOP-001');
  await dialog.getByLabel('放行编号').fill('RELEASE-DESKTOP-001');
  await dialog.getByLabel('处理说明').fill('门岗已独立核对车辆、铅封和有效出库指令');
  const dialogLayout=await dialog.evaluate(element=>({
    horizontalOverflow:element.scrollWidth>element.clientWidth,
    itemOverlap:[...element.querySelectorAll('.ant-form-item')].some((item,index,all)=>index>0&&item.getBoundingClientRect().top<all[index-1].getBoundingClientRect().bottom-1),
  }));
  const gateScreenshot='prototype/review-evidence/shipment-gate-review-desktop.png';
  await dialog.screenshot({path:path.join(root,gateScreenshot)});
  await dialog.getByRole('button',{name:'确认',exact:true}).click();
  await page.getByText('门岗状态：已放行',{exact:true}).waitFor();
  const releasedVisible={
    status:await page.getByText('门岗状态：已放行',{exact:true}).isVisible(),
    seal:await page.getByText('SEAL-DESKTOP-001',{exact:true}).isVisible(),
    releaseNumber:await page.getByText('RELEASE-DESKTOP-001',{exact:true}).isVisible(),
    reviewedAt:await page.getByText('2026-09-25 10:40',{exact:true}).isVisible(), // 因规则变更更新预期: WP-FIX UI-16 shows business date-times as YYYY-MM-DD HH:mm (CLOSE-desktop-4)
    reviewer:await page.getByText('王宁',{exact:true}).last().isVisible(),
  };
  const overflow=await page.evaluate(()=>({
    document:document.documentElement.scrollWidth>innerWidth,
    workspace:(()=>{const element=document.querySelector('.workspace');return element?element.scrollWidth>element.clientWidth:false;})()
  }));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/shipment-weighing-review-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const passed=Object.values(pendingVisible).every(Boolean)&&Object.values(approvedVisible).every(Boolean)&&Object.values(gateVisible).every(Boolean)&&Object.values(gateDialogVisible).every(Boolean)&&Object.values(releasedVisible).every(Boolean)&&!dialogLayout.horizontalOverflow&&!dialogLayout.itemOverlap&&!overflow.document&&!overflow.workspace&&!consoleProblems.length;
  const report={
    batch:'G-SALES-51',checkedAt:new Date().toISOString(),route:`#/SHIP/D/${shipment}`,
    viewport:{width:1440,height:1000},pendingVisible,approvedVisible,gateVisible,gateDialogVisible,dialogLayout,releasedVisible,overflow,consoleProblems,screenshots:[screenshot,gateScreenshot],
    boundary:'隔离本地数据库的发货详情页；实际完成装车计量独立复核、仓储唯一出库和独立门岗放行，核对车辆、时间、铅封、放行编号、办理人及桌面弹窗布局。库存原子扣减、拒绝卸回、重复请求、失效重审和失败不留副作用由领域测试验证。',
    passed
  };
  fs.writeFileSync(path.join(evidence,'shipment-weighing-review-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{
  await browser.close();
}
