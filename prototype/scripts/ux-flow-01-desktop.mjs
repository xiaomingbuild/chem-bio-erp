// UX-FLOW-01 page acceptance: flow position, button labels, workbench focus, list gating and purchase header selects.
// Usage: start `npm run dev -- --port 4181`, then `node scripts/ux-flow-01-desktop.mjs` (CB_QA_URL overrides the address).
import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {nodeProgress} from '../src/flow-progress.mjs';
import {readState} from './u2-scene-helper.mjs';

const base=(process.env.CB_QA_URL||'http://127.0.0.1:4181').replace(/\/$/,'');
const out=new URL('../review-evidence/ux-flow-01/',import.meta.url);fs.mkdirSync(out,{recursive:true});
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url),'utf8'));
const report={script:'ux-flow-01-desktop',url:base,viewport:'1440x1000',checks:[],errors:[]};
const check=(name,actual,expected)=>{assert.deepEqual(actual,expected,name);report.checks.push({name,passed:true,actual,expected});};

const browser=await chromium.launch({headless:true,...(process.env.CB_CHROMIUM_PATH?{executablePath:process.env.CB_CHROMIUM_PATH}:{})});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await context.newPage();
page.on('console',message=>{if(message.type()==='error')report.errors.push(message.text());});
page.on('pageerror',error=>report.errors.push(error.message));
const as=async(user,hash)=>{await page.evaluate(id=>{localStorage.setItem('cb-erp-user',id);sessionStorage.clear();},user);await page.goto(`${base}/#/${hash}`);await page.reload({waitUntil:'networkidle'});await page.locator('.current-user').waitFor();};
const noOverflow=()=>page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth);
const field=async label=>(await page.locator('.ant-descriptions-item').filter({has:page.locator('.ant-descriptions-item-label',{hasText:label})}).first().locator('.ant-descriptions-item-content').innerText()).trim();
const expected=async id=>{const state=await readState(page),d=state.docs[id];return nodeProgress(modules.find(m=>m.code===d.code),d,state);};

try{
  await page.goto(`${base}/#/HOME`,{waitUntil:'networkidle'});

  // #1 #6 home heading
  await as('u1','HOME');
  check('home shows demo data tag',await page.locator('.home-guide .ant-tag').filter({hasText:'演示数据'}).isVisible(),true);
  await page.locator('.home-guide').getByRole('button',{name:'完整业务演练'}).click();
  check('guide opens from home',await page.locator('.ant-drawer-open .ant-drawer-title').filter({hasText:'完整业务演练'}).isVisible(),true);
  await page.keyboard.press('Escape');
  await page.screenshot({path:new URL('ux-flow-01-home.png',out).pathname});

  // #4 #8 workbench per role
  const counts={};
  for(const [user,view] of [['u1','全部授权任务'],['u2','财务任务'],['u3','仓库任务']]){
    await as(user,'HOME');
    check(user+' default view',(await page.locator('[aria-label="任务视图"]').locator('xpath=ancestor::*[contains(@class,"ant-select")][1]').innerText()).trim(),view);
    check(user+' mine-only on by default',await page.getByRole('switch',{name:'只看我能办'}).getAttribute('aria-checked'),'true');
    const mine=Number((await page.locator('.section-title').first().innerText()).match(/显示 (\d+) 行/)[1]);
    await page.getByRole('switch',{name:'只看我能办'}).click();
    const all=Number((await page.locator('.section-title').first().innerText()).match(/显示 (\d+) 行/)[1]);
    counts[user]={mine,all};
    check(user+' mine-only never shows more than all',mine<=all,true);
  }
  check('mine-only narrows the 经办员 list',counts.u1.mine<counts.u1.all,true);
  report.counts=counts;

  // #7 list gating
  await as('u1','RCV/L');
  const makerRow=page.locator('.ant-table-row').filter({hasText:'RCV-202609-0004'});
  check('maker sees no 审核 on own pending receipt',await makerRow.getByRole('button',{name:'审核',exact:true}).count(),0);
  await as('u2','RCV/L');
  check('assigned reviewer still sees 审核',await page.locator('.ant-table-row').filter({hasText:'RCV-202609-0004'}).getByRole('button',{name:'审核',exact:true}).count(),1);

  // #2 flow position and labels derived from modules.json
  await as('u1','PR/C/PR-202609-0001');
  let p=await expected('PR-202609-0001');
  check('edit page carries the step on its button only',await page.locator('[data-flow-step]').count(),0);
  // 因规则变更更新预期 (WP-FIX UI-13, §7.1): buttons read 提交 / 批准; the node action is shown only in 当前环节.
  check('PR submit label is 提交',(await page.locator('[data-flow-button="submit"]').innerText()).replace(/\s+/g,''),'提交');
  // #3 #5 purchase header selects and pinned line columns
  for(const field of ['用途','适用市场','成本中心','管制类别'])check(field+' is a select',await page.getByLabel(field,{exact:true}).locator('xpath=ancestor::*[contains(@class,"ant-select")][1]').count(),1);
  check('line table pins identity columns',await page.locator('.surface .ant-table thead th.ant-table-cell-fix-start').count()>=2,true);
  check('PR edit page has no horizontal overflow',await noOverflow(),true);
  await page.screenshot({path:new URL('ux-flow-01-pr-edit.png',out).pathname});

  await as('u1','PR/D/PR-202609-0001');
  check('detail fields show the current flow step',await field('当前环节'),p.node.action);
  check('detail fields show the handling post',await field('办理岗位'),p.node.role);
  check('document meta keeps only number and status',/N\d{2}|环节/.test(await page.locator('.document-meta').innerText()),false);
  const title=await page.locator('.page-title h2').boundingBox(),meta=await page.locator('.document-meta').boundingBox();
  check('document number aligns with the title',Math.round(meta.x),Math.round(title.x));
  check('no internal step codes in visible step text',/N\d{2}/.test(await field('当前环节')),false);
  await as('u2','RCV/A/RCV-202609-0004');
  p=await expected('RCV-202609-0004');
  check('RCV approval has no flow node and keeps 批准',p,null);
  check('RCV approve label falls back',(await page.locator('[data-flow-button="approve"]').innerText()).replace(/\s+/g,''),'批准');
  await as('u2','ISS/A/ISS-202609-0001');
  p=await expected('ISS-202609-0001');
  check('ISS approve label is 批准',(await page.locator('[data-flow-button="approve"]').innerText()).replace(/\s+/g,''),'批准'); // 因规则变更更新预期 (WP-FIX UI-13)
  await as('u1','MRB/D/MRB-202609-0001');
  p=await expected('MRB-202609-0001');
  check('MRB detail names the pending step',await field('当前环节'),p.node.action);
  await page.screenshot({path:new URL('ux-flow-01-detail.png',out).pathname});
  await as('u1','PO/D/PO-202609-0001');
  check('confirmed PO hands off without a current step',await page.locator('[data-flow-step]').count(),0);
  check('detail page has no horizontal overflow',await noOverflow(),true);

  check('browser console errors',report.errors,[]);
  report.passed=true;
}catch(error){report.passed=false;report.failure=error.message;throw error;}
finally{fs.writeFileSync(new URL('ux-flow-01-desktop.json',out),JSON.stringify(report,null,2)+'\n');await browser.close();}
console.log('UX-FLOW-01 desktop: '+report.checks.length+' checks passed');
