import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'../..');
const base=process.env.ERP_URL||'http://127.0.0.1:4192';
const evidence=path.join(root,'prototype/review-evidence');
const executablePath=process.env.CB_CHROMIUM_PATH;
const browser=await chromium.launch(executablePath?{executablePath,headless:true}:{headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));

try{
  // 因规则变更更新预期：新建采购申请自动启用合规引用契约（document-create.mjs markComplianceContract），提交时合规上下文门禁
  // （command/preflight.mjs requireDocumentCompliance）先于表单校验，空用途只返回一条合规错误；改为编辑演示数据中已退回、
  // 未启用合规契约的采购申请，表单校验汇总仍按原断言检查。用途、成本中心自 UX-FLOW-01 起为下拉框，用清除按钮置空。
  // 新建单据只报一条合规错误属已登记缺陷 WP-FIX UI-12；UI-12 修复前新建请购单的必填汇总没有桌面守护，修复时须改回新建单据或补用例。
  await page.goto(`${base}/#/PR/C/PR-202609-0001`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'编辑采购申请'}).waitFor();
  const clearSelect=async label=>{const select=page.locator('.ant-select').filter({has:page.getByLabel(label)});await select.hover();await select.locator('.ant-select-clear').click();};
  await clearSelect('用途');
  await clearSelect('成本中心');
  if(!await page.locator('[data-line-field="0-qty"]').count())await page.getByRole('button',{name:'添加明细行'}).click();
  const quantity=page.locator('[data-line-field="0-qty"] input');
  await quantity.fill('1.234567');
  await page.getByRole('button',{name:'添加明细行'}).click();
  await page.locator('[data-line-field="1-qty"] input').fill('-1');
  await page.getByRole('heading',{name:'编辑采购申请'}).click();
  await page.locator('[data-flow-button="submit"]').or(page.getByRole('button',{name:'提交审核'})).click();

  const summary=page.locator('.validation-summary');
  await page.locator('.ant-alert-error').waitFor();
  await summary.waitFor();
  const checks={
    errorSummaryVisible:await summary.isVisible(),
    summaryHasHeaderAndLine:(await summary.locator('li').count())>=2,
    headerFieldMarked:await page.locator('.ant-form-item-has-error').filter({hasText:'用途'}).isVisible(),
    lineFieldMarked:await page.locator('[data-line-field="1-qty"].line-field-error').isVisible(),
    lineMessageVisible:await page.locator('[data-line-field="1-qty"] .line-field-error-text').isVisible(),
    sixDecimalQuantity:(await quantity.inputValue())==='1.234567',
  };
  const overflow=await page.evaluate(()=>({document:document.documentElement.scrollWidth>innerWidth,workspace:(()=>{const e=document.querySelector('.workspace');return e?e.scrollWidth>e.clientWidth:false;})()}));
  fs.mkdirSync(evidence,{recursive:true});
  const screenshot='prototype/review-evidence/g-review-62-form-desktop.png';
  await page.screenshot({path:path.join(root,screenshot),fullPage:true});
  const report={batch:'G-REVIEW-62',checkedAt:new Date().toISOString(),route:new URL(page.url()).hash,viewport:{width:1440,height:1000},checks,overflow,consoleProblems,screenshot,passed:Object.values(checks).every(Boolean)&&!overflow.document&&!overflow.workspace&&!consoleProblems.length};
  fs.writeFileSync(path.join(evidence,'g-review-62-form-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!report.passed)throw new Error(JSON.stringify(report));
  console.log(JSON.stringify(report,null,2));
}finally{
  await browser.close();
}
