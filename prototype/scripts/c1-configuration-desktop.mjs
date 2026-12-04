import {chromium} from 'playwright';
import fs from 'node:fs';
import {KEY} from '../src/erp-store.mjs';
const out=new URL('../review-evidence/configuration-prd/browser/',import.meta.url);fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CB_CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:4191');await page.waitForLoadState('networkidle');await page.evaluate(()=>localStorage.setItem('cb-erp-user','u5'));await page.goto('http://127.0.0.1:4191/#CFG/L');await page.reload({waitUntil:'networkidle'});
const read=()=>page.evaluate(async key=>{const req=indexedDB.open('cb-erp-prototype',1);const db=await new Promise((ok,no)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)});return new Promise((ok,no)=>{const r=db.transaction('business-state').objectStore('business-state').get(key);r.onsuccess=()=>{db.close();ok(r.result)};r.onerror=()=>no(r.error)});},KEY);
const switchUser=async user=>{await page.evaluate(user=>localStorage.setItem('cb-erp-user',user),user);await page.reload({waitUntil:'networkidle'});};
const results=[];
for(const type of ['unit','costing']){
  await switchUser(type==='costing'?'u1':'u5');let state=await read();const old=state.configuration.find(r=>r.type===type&&(type!=='unit'||r.key==='*:kg'));
  await page.goto('http://127.0.0.1:4191/#CFG/L?source='+old.id);await page.waitForLoadState('networkidle');
  await page.getByRole('button',{name:'复制为新版本',exact:true}).click();await page.getByRole('button',{name:'编辑配置',exact:true}).waitFor();
  state=await read();const draft=state.configuration.findLast(r=>r.type===type&&r.contractVersion===1);if(!draft)throw Error('UI未创建严格配置');
  await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.getByLabel('配置依据',{exact:true}).fill('');await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await page.getByRole('button',{name:'校验并模拟',exact:true}).click();await page.getByText('请填写配置依据',{exact:true}).waitFor();state=await read();if(state.configuration.find(r=>r.id===draft.id).evidence!=='')throw Error('缺依据草稿未保存');
  await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.getByLabel('配置依据',{exact:true}).fill('C1 浏览器演示依据\n仅用于能力验收');
  for(const width of [1440,1080]){await page.setViewportSize({width,height:1000});await page.waitForTimeout(250);await page.screenshot({path:new URL(type+'-edit-'+width+'.png',out).pathname,fullPage:true});if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('编辑页面横向溢出');}

  await page.getByRole('button',{name:'保存草稿',exact:true}).click();await page.getByRole('button',{name:'校验并模拟',exact:true}).click();
  await page.getByText('模拟结果',{exact:true}).waitFor();await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();
  await page.waitForTimeout(250);state=await read();if(state.configuration.find(r=>r.id===draft.id).status!=='待审核')throw Error('提交未完成');
  await switchUser('u2');await page.getByRole('button',{name:'批准配置',exact:true}).click();await page.waitForTimeout(250);
  await switchUser('u5');await page.getByRole('button',{name:'发布生效',exact:true}).click();await page.waitForTimeout(250);
  state=await read();const published=state.configuration.find(r=>r.id===draft.id);if(published.status!=='有效')throw Error('发布未完成');
  const sizes=[];for(const width of [1440,1080]){await page.setViewportSize({width,height:1000});await page.waitForTimeout(250);await page.screenshot({path:new URL(type+'-'+width+'.png',out).pathname,fullPage:true});const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);if(overflow)throw Error('页面横向溢出 '+width);sizes.push({width,overflow});}
  results.push({type,id:draft.id,previous:old.id,status:published.status,actions:published.history.map(h=>h.action),sizes});
  await page.keyboard.press('Escape');await page.getByLabel('配置类别',{exact:true}).click();await page.locator('.ant-select-item-option-content').filter({hasText:type==='unit'?'计量与包装':'计价与成本方法'}).click();
  await page.getByLabel('配置名称或编码',{exact:true}).fill('不存在的配置筛选');await page.getByText('当前没有符合条件的记录',{exact:true}).waitFor();await page.getByRole('button',{name:'清空筛选',exact:true}).click();
  await page.getByLabel('配置状态',{exact:true}).click();await page.locator('.ant-select-item-option-content').filter({hasText:'待生效'}).click();await page.getByText(published.name,{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'清空筛选',exact:true}).click();await page.getByLabel('配置适用范围',{exact:true}).click();await page.locator('.ant-select-item-option-content').filter({hasText:'所属组织默认'}).click();await page.getByText(published.name,{exact:true}).first().waitFor();await page.getByRole('button',{name:'清空筛选',exact:true}).click();results.at(-1).scopeFilter=true;results.at(-1).filterEmptyAndClear=true;results.at(-1).missingBasisDraftAndRecovery=true;

}
if(errors.length)throw Error(errors.join(';'));
fs.writeFileSync(new URL('C1-browser-self.json',out),JSON.stringify({executedAt:new Date().toISOString(),executor:'cfg_foundation',kind:'作者自检',results,errors},null,2));console.log(JSON.stringify(results));await browser.close();
