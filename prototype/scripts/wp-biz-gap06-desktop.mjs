import {chromium} from 'playwright';import fs from 'node:fs';import assert from 'node:assert/strict';
import {switchUser,selectOption,fillField,readState} from './u2-scene-helper.mjs';
const out=new URL('../review-evidence/business-gaps-prd/GAP-06/browser/',import.meta.url);fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
page.on('pageerror',e=>errors.push(e.message));const base=process.env.CB_QA_URL||'http://127.0.0.1:4191',id='COUNT-202609-0001';
const report={time:new Date().toISOString(),steps:[],layout:[],setup:'原有演示数据，未注入盘点状态；全过程UI操作。已完成生产的旧假在制20不再列出，未完工在制来源由专项领域和独立浏览器验证。'};
const edit=async()=>{await page.goto(base+'/#/COUNT/C/'+id);await page.getByText('盘点对象范围',{exact:true}).waitFor();};
try{
 await edit();await switchUser(page,'陈敏 · 经办员');await edit();await fillField(page,'业务日期','2026-09-30');
 await page.getByRole('button',{name:'清空对象选择',exact:true}).click();
 for(const type of ['库存','在外','线边']){await selectOption(page,'盘点对象类型',type);assert.ok(await page.getByRole('checkbox',{name:/选择盘点对象/}).count());report.steps.push(type+'来源候选可见');}
 await page.getByLabel('盘点对象搜索',{exact:true}).fill('找不到的演练对象');await page.getByText('暂无记录',{exact:true}).last().waitFor();await page.getByRole('button',{name:'清空范围筛选',exact:true}).click();
 await selectOption(page,'盘点对象类型','线边');await page.getByRole('checkbox',{name:/选择盘点对象 line:/}).first().check();
 await fillField(page,'盘点范围','演练生产线边盘点');await selectOption(page,'盘点方式','快照');
 const before=await readState(page);await page.getByRole('button',{name:'保存草稿',exact:true}).click();await page.getByText('修改已保存',{exact:true}).waitFor();let s=await readState(page);assert.equal(s.docs[id].countSelection.length,1);assert.equal(s.docs[id].countScope,null);for(const k of ['batches','vouchers','moves'])assert.deepEqual(s[k],before[k]);report.steps.push('选择真实线边来源，草稿保存不冻结、不改库存或凭证');
 await page.reload();await page.getByText('盘点对象范围',{exact:true}).waitFor();await selectOption(page,'盘点对象类型','线边');await page.getByRole('checkbox',{name:/选择盘点对象 line:/}).first().waitFor();assert.equal((await readState(page)).docs[id].countSelection.length,1);
 for(const width of [1440,1080]){await page.setViewportSize({width,height:1000});await page.reload();await page.getByText('盘点对象范围',{exact:true}).waitFor();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.scroll<=size.width);report.layout.push(size);await page.screenshot({path:new URL('scope-'+width+'.png',out).pathname,fullPage:true});}
 await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核',exact:true})).click();await page.getByText('待审核',{exact:true}).first().waitFor();s=await readState(page);assert.equal(s.docs[id].countScope.rows.length,1);assert.equal(s.docs[id].countScope.rows[0].type,'线边');assert.equal(s.docs[id].countScope.rows[0].qty,15);report.steps.push('真实提交冻结线边15来源快照，未变成库存');
 await switchUser(page,'王宁 · 审核员');await page.goto(base+'/#/COUNT/A/'+id);await page.locator('[data-flow-button="approve"]').or(page.getByRole('button',{name:'批准',exact:true})).click();await page.getByText('已批准',{exact:true}).first().waitFor();
 await switchUser(page,'李涛 · 执行员');await page.goto(base+'/#/COUNT/E/'+id);s=await readState(page);const prior=structuredClone(s);await page.getByRole('button',{name:'确认盘点差异',exact:true}).click();await page.getByText(/含线边或在制的盘点须先办理/).first().waitFor();s=await readState(page);assert.equal(s.docs[id].status,'已批准');for(const k of ['batches','moves','vouchers'])assert.deepEqual(s[k],prior[k]);report.steps.push('独立批准后，普通执行拒绝非库存范围，不假完成不记账');assert.deepEqual(errors,[]);report.result='passed';
}catch(e){report.result='failed';report.error=e.stack;report.body=(await page.locator('body').innerText()).slice(-7000);throw e;}
finally{await page.screenshot({path:new URL('final.png',out).pathname,fullPage:true});fs.writeFileSync(new URL('self-browser.json',out),JSON.stringify({...report,errors},null,2)+'\n');await browser.close();}
