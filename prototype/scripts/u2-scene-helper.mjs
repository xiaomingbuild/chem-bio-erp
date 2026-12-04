import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const out=path.join(root,'prototype/review-evidence/unfinished/U2');
export async function openScene(id){
 const browser=await chromium.launch({headless:true,...(process.env.CB_CHROMIUM_PATH?{executablePath:process.env.CB_CHROMIUM_PATH}:{})});
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
 const report={id,status:'running',source:`flows/F-SCENE-${id}.mmd`,setup:'Existing demo baseline in isolated context; all target transactions through UI',steps:[],errors:[],checks:[]};
 page.on('pageerror',e=>report.errors.push('pageerror: '+e.message));page.on('console',m=>{if(m.type()==='error')report.errors.push('console: '+m.text());});
 const base=process.env.CB_QA_URL||'http://127.0.0.1:4181';
 async function checkView(){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));const entry={name:'viewport '+new URL(page.url()).hash,passed:size.scroll<=size.width,...size};report.checks.push(entry);assert.ok(entry.passed,JSON.stringify(entry));}
 page.u2CheckView=checkView;
 async function goto(route){await page.goto(base+'/#/'+route);await page.locator('.workspace').waitFor();await checkView();}
 async function step(name,fn){await fn();report.steps.push(name);}
 let finished=false;
 async function finish(error){
  if(finished){if(error)throw error;return;}
  const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));report.checks.push({name:'no_page_horizontal_overflow',passed:overflow.scroll<=overflow.width,...overflow});
  await page.screenshot({path:path.join(out,id+'.png'),fullPage:true});
  if(error){report.failure=error.stack||String(error);report.visibleText=await page.locator('body').innerText();console.error(report.visibleText.slice(-7000));}
  report.status=!error&&!report.errors.length&&report.checks.every(c=>c.passed)?'passed':'failed';
  fs.writeFileSync(path.join(out,id+'.json'),JSON.stringify(report,null,2)+'\n');await browser.close();finished=true;
  if(report.status!=='passed')throw error||Error(JSON.stringify(report));
 }
 return {page,report,goto,step,finish,checkView};
}
export async function selectOption(page,field,label){await page.getByLabel(field,{exact:true}).click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click();}
export async function switchUser(page,name){
 await page.getByRole('button',{name:'演示工具',exact:true}).click();const drawer=page.locator('.ant-drawer-open').filter({has:page.locator('.ant-drawer-title').getByText('演示工具',{exact:true})});await drawer.getByRole('combobox').click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(name,{exact:true}).click();await drawer.locator('.ant-drawer-close').click();await page.locator('.current-user').filter({hasText:name}).waitFor();
}
export async function confirmAction(page,button,reason){await page.getByRole('button',{name:button,exact:true}).click();const modal=page.locator('.ant-modal:visible');await modal.getByLabel(button==='登记供方确认'?'供方回复依据':'处理说明',{exact:true}).fill(reason);await modal.getByRole('button',{name:'确认',exact:true}).click();await modal.waitFor({state:'hidden'});}
export function check(report,name,actual,expected){assert.deepEqual(actual,expected,name);report.checks.push({name,passed:true,actual,expected});}
export async function fillField(page,label,value){
 const input=page.getByLabel(label,{exact:true});
 // UX-FLOW-01: enumerated header fields are selects; pick the exact option instead of typing free text.
 if(await input.locator('xpath=ancestor::*[contains(@class,"ant-select")][1]').count()){await input.click();await input.fill(value);await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:value}).first().click();await page.u2CheckView?.();return;}
 const picker=await input.locator('xpath=ancestor::*[contains(@class,"ant-picker")][1]').count();
 await input.fill(picker?value.replace('T',' '):value);
 if(picker){await input.press('Enter');const ok=page.locator('.ant-picker-dropdown:visible .ant-picker-ok button');if(await ok.count())await ok.click();await input.press('Tab');}
 await page.u2CheckView?.();
}
// Supplementary assertions only: no write transaction and no domain command injection.
export async function readState(page){return page.evaluate(async()=>{
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('cb-erp-prototype',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 try{return await new Promise((resolve,reject)=>{const r=db.transaction('business-state','readonly').objectStore('business-state').get('cb-erp-v3');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}finally{db.close();}
});}
// WP-CORE submit gates for PR/PO/SO editors (src/domain/compliance-configuration.mjs, partner-trade-scope.mjs capturePartnerTradeScope,
// commercial-configuration.mjs price policy): explicitly choose the approved license per material line and confirm each preview
// through the editor UI, mirroring tests/helpers/compliance-fixture.mjs selectFixtureCompliance. Data preparation only.
export async function confirmSourcePreviews(page,{compliance=true,select=true,scope=true,price=true}={}){
 if(compliance){
  // SHIP/EXPORT inherit the order's licenses (selector disabled); only the preview is confirmed there.
  const rows=page.locator('.surface').filter({has:page.getByRole('button',{name:'确认合规来源预览',exact:true})}).locator('.ant-table-row');const count=select?await rows.count():0;
  for(let i=0;i<count;i++){
   const row=rows.nth(i),item=(await row.getByRole('cell').first().innerText()).split(' · ')[0].trim();
   await row.getByRole('combobox').click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:' · '+item+' · 证照 V'}).first().click();await page.keyboard.press('Escape');
   await row.locator('.ant-select-selection-item').first().waitFor();
  }
  await page.getByRole('button',{name:'确认合规来源预览',exact:true}).click();await page.getByText('尚未保存来源预览',{exact:true}).waitFor({state:'detached'});
 }
 if(scope){await page.getByRole('button',{name:'核对当前交易范围',exact:true}).click();await page.getByText('尚未保存客商范围预览',{exact:true}).waitFor({state:'detached'});}
 if(price){await page.getByRole('button',{name:'按当前单据重新试算',exact:true}).click();await page.getByText('提交前须按当前业务价格运行政策试算',{exact:true}).waitFor({state:'detached'});}
 await page.u2CheckView?.();
}
// WP-CORE resource gate (src/domain/resource-references.mjs: '请先预览并保存资源及证书来源'): the scale must be chosen after the
// gross weight it is checked against, then its certificate source preview is confirmed in the editor.
export async function confirmResourcePreview(page){
 const section=page.locator('.surface').filter({has:page.getByRole('button',{name:'确认资源来源预览',exact:true})});
 await section.getByRole('button',{name:'确认资源来源预览',exact:true}).click();await section.locator('.ant-table-row').first().waitFor();await page.u2CheckView?.();
}
// WP-FIX AUD-1-ui-e2e-9 (CLOSE-desktop-5): a line added on the page starts without item, spec, quantity, price and date;
// the scene enters them explicitly through the line editor (the values the scenes previously took from the line defaults).
export async function fillLine(page,index,values){
 const cell=field=>page.locator(`[data-line-field="${index}-${field}"]`);
 for(const [field,value] of Object.entries(values)){
  if(value==null)continue;
  if(field==='item'){const select=cell('item').locator('.ant-select').first();await select.click();await select.locator('input').fill(String(value));await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(String(value),{exact:true}).click();continue;}
  const input=cell(field).locator('input,textarea').first();
  if(await input.locator('xpath=ancestor::*[contains(@class,"ant-picker")][1]').count()){await input.click();await input.fill(String(value));await input.press('Enter');await input.press('Tab');continue;}
  await input.fill(String(value));
 }
 await page.u2CheckView?.();
}
// Searchable selects render a virtual list; type the exact label first so options beyond the first page become reachable.
export async function selectSearchOption(page,field,label){const input=page.getByLabel(field,{exact:true});await input.click();await input.fill(label);await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click();}
// WP-BIZ G3 strict inspection chain (src/domain/inspection-plan.mjs, quality-chain.mjs): before results are submitted, the maker
// requests a controlled sampling plan with a basis file, a different reviewer confirms it, the maker hands the sample over and
// a named executor receives it. Driven through QualityChainPanel on the saved QC draft, mirroring
// tests/helpers/inspection-fixture.mjs withInspectionPlanAndSample. Returns the handoff facts the results must quote.
export async function confirmInspectionPlanAndSample(page,{goto,id,sampleId,basis,maker='陈敏 · 经办员',confirmer='王宁 · 审核员',receiver='李涛 · 执行员'}){
 await goto('QC/D/'+id);await switchUser(page,maker);
 await page.getByRole('button',{name:'刷新标准预览',exact:true}).click();await page.getByText('检验对象',{exact:true}).waitFor();
 await page.getByLabel('本次取样依据',{exact:true}).fill(basis);
 await page.locator('#inspection-plan-file-'+id).setInputFiles({name:sampleId+'-取样方案依据.txt',mimeType:'text/plain',buffer:Buffer.from('U2 simulated sampling basis '+sampleId)});await page.getByText(sampleId+'-取样方案依据.txt · v1',{exact:true}).waitFor();
 await page.getByRole('button',{name:'提交方案确认',exact:true}).click();await page.locator('.surface').filter({hasText:'取样方案'}).getByText('待确认',{exact:true}).first().waitFor();
 await switchUser(page,confirmer);await page.getByLabel('方案决定依据',{exact:true}).fill('独立核对批次、受控标准、方法及检验项目');await page.getByRole('button',{name:'确认取样方案',exact:true}).click();await page.locator('.surface').filter({hasText:'取样方案'}).getByText('已确认',{exact:true}).first().waitFor();
 await switchUser(page,maker);await page.getByLabel('样品编号',{exact:true}).fill(sampleId);await page.getByLabel('样品交接依据',{exact:true}).fill('样品封签与交出记录 '+sampleId);await page.getByRole('button',{name:'登记样品交出',exact:true}).click();await page.getByRole('cell',{name:sampleId,exact:true}).waitFor();
 await switchUser(page,receiver);await page.getByLabel('接样依据',{exact:true}).fill('实际接收样品并核对封签 '+sampleId);await page.getByRole('button',{name:'登记实际接收',exact:true}).click();await page.getByRole('button',{name:'登记实际接收',exact:true}).and(page.locator('[disabled]')).waitFor();
 await page.u2CheckView?.();
 const state=await readState(page),handoff=state.docs[id].sampleHandoffs.at(-1);
 return {sampleId:handoff.sampleId,sampler:handoff.handedByName,sampledAt:handoff.sampledAt};
}
