import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {selectOption,switchUser,fillField,readState} from './u2-scene-helper.mjs';
const out=new URL('../review-evidence/business-gaps-prd/GAP-15/browser/',import.meta.url);fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CB_CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
const report={time:new Date().toISOString(),executor:'/root',steps:[],checks:[],errors,setup:'独立浏览器上下文；原有演示种子；全部到账及分配由UI完成'};
page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
const base=process.env.CB_QA_URL||'http://127.0.0.1:4191';
const modal=()=>page.locator('.ant-modal:visible');
const field=(k,v)=>fillField(page,k,v);
const assertSameMoney=(a,b)=>{for(const key of ['funds','allocations','cashEvents','vouchers'])assert.deepEqual(a[key],b[key],key);};
try{
 await page.goto(base+'/#/FUNDS/L');await page.locator('.workspace').waitFor();await switchUser(page,'陈敏 · 经办员');
 const before=await readState(page);
 await page.getByRole('button',{name:'登记到账',exact:true}).click();
 await field('银行流水号','BA09-CURRENCY');await selectOption(page,'付款客户','华北食品配料有限公司');await field('到账金额','1000');
 await selectOption(page,'到账币种','USD');await modal().getByRole('button',{name:'确认',exact:true}).click();
 await modal().getByText(/缺少批准的本位币折算依据/).waitFor();assertSameMoney(await readState(page),before);assert.equal(await page.getByLabel('银行流水号',{exact:true}).inputValue(),'BA09-CURRENCY');assert.equal(Number(await page.getByLabel('到账金额',{exact:true}).inputValue()),1000);
 report.steps.push('USD到账被拒且金额/流水输入保留，凭证与资金无变化');
 await selectOption(page,'到账币种','CNY');await modal().getByRole('button',{name:'确认',exact:true}).click();await modal().waitFor({state:'hidden'});
 let s=await readState(page);assert.equal(s.funds.find(f=>f.id==='BA09-CURRENCY').currency,'CNY');assert.equal(s.funds.find(f=>f.id==='BA09-CURRENCY').amount,100000);
 const row=()=>page.locator('.ant-table-row').filter({hasText:'BA09-CURRENCY'});
 for(const [amount,remaining] of [[300,70000],[701,null],[400,30000]]){
  await row().getByRole('button',{name:'分配订单',exact:true}).click();await page.getByLabel('销售订单',{exact:true}).click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'SO-202609-0001'}).click();await field('分配金额',String(amount));const prior=await readState(page);await modal().getByRole('button',{name:'确认',exact:true}).click();
  if(remaining===null){await modal().getByText(/余额不足/).waitFor();assertSameMoney(await readState(page),prior);assert.equal(Number(await page.getByLabel('分配金额',{exact:true}).inputValue()),701);await modal().getByRole('button',{name:'取消',exact:true}).click();report.steps.push('超余额701拒绝，输入保留且不占用资金');}
  else{await modal().waitFor({state:'hidden'});s=await readState(page);const fund=s.funds.find(f=>f.id==='BA09-CURRENCY');assert.equal(fund.amount-fund.allocated,remaining);report.steps.push('实际分配'+amount+'，剩余'+remaining/100);}
 }
 s=await readState(page);assert.equal(s.cashEvents.filter(e=>e.number==='BA09-CURRENCY').length,1);assert.equal(s.vouchers.length-before.vouchers.length,1);assert.deepEqual(s.allocations.filter(a=>a.fund==='BA09-CURRENCY').map(a=>[a.amount,a.currency]),[[30000,'CNY'],[40000,'CNY']]);
 report.money={amount:100000,allocated:70000,free:30000,currency:'CNY',cashEvents:1,newVouchers:1};
 for(const width of [1440,1080]){
  await page.setViewportSize({width,height:1000});await page.reload();await row().waitFor();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await page.keyboard.press('Tab');
  const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,focus:document.activeElement?.tagName}));assert.ok(size.scroll<=size.width,JSON.stringify(size));report.checks.push(size);await page.screenshot({path:new URL('funds-'+width+'.png',out).pathname,fullPage:true});
 }
 await page.getByRole('tab',{name:'订单保障分配',exact:true}).click();await page.getByRole('cell',{name:'BA09-CURRENCY',exact:true}).first().waitFor();report.steps.push('下游订单保障分配可查询同币种两笔记录');
 assert.deepEqual(errors,[]);report.result='passed';
}catch(e){report.result='failed';report.error=e.stack;report.body=(await page.locator('body').innerText()).slice(-9000);throw e;}
finally{await page.screenshot({path:new URL('final.png',out).pathname,fullPage:true});fs.writeFileSync(new URL('self-browser.json',out),JSON.stringify(report,null,2)+'\n');await browser.close();}
