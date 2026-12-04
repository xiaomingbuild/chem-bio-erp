import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Desktop check of the flow index navigation (flows/index.html) at 1440×1000. Serve the repository root over HTTP and
// pass its URL in CB_FLOWS_URL (default http://127.0.0.1:5199); CB_INDEX_OUT redirects the report and screenshots.
// It checks the left tree against the module table and catalog (every module once under its business group, every
// domain, scenario and reference flow, every target present), that a tree entry opens and locates its card, that the
// current entry and breadcrumbs follow scrolling and deep links, the filter (codes, names, and roles inside module
// cards), branch toggles, that the wheel over a diagram keeps scrolling the page, and the diagram viewer: diagrams
// are copied into the page and render however it is opened, the toolbar sits in the frame, Ctrl + wheel zooms, a drag
// pans without following a link, keys and double-click, node links open their card, full screen toggles.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=process.env.CB_INDEX_OUT?path.resolve(process.env.CB_INDEX_OUT):path.join(root,'prototype/review-evidence');
const base=(process.env.CB_FLOWS_URL||'http://127.0.0.1:5199').replace(/\/$/,'')+'/flows/index.html';
const modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json'),'utf8'));
const catalog=JSON.parse(fs.readFileSync(path.join(root,'flows/catalog.json'),'utf8'));
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
const shots=[];const shot=async name=>{const file=path.join(out,`flow-index-${name}-desktop.png`);await page.screenshot({path:file});shots.push(path.relative(root,file));};
const attempt=async step=>{try{await step();return true;}catch{return false;}};
const state=()=>page.evaluate(()=>({hash:location.hash,current:document.querySelector('.tree a[aria-current]')?.dataset.target||null,
  currentInSide:(()=>{const a=document.querySelector('.tree a[aria-current]'),side=document.getElementById('side-nav');if(!a||!a.offsetParent)return false;const r=a.getBoundingClientRect(),s=side.getBoundingClientRect();return r.top>=s.top&&r.bottom<=s.bottom;})(),
  focused:document.activeElement?.closest('details')?.id||null,crumbs:document.getElementById('crumbs').innerText.replace(/\s*›\s*/g,' › ').replace(/\s+/g,' ').trim()}));
try{
  await page.goto(base,{waitUntil:'networkidle'});await page.waitForTimeout(500);
  // The tree is built from the same data as the page.
  const tree=await page.evaluate(()=>{
    const branch=label=>[...document.querySelectorAll('.tree li.branch')].find(li=>li.querySelector(':scope > .tree-toggle').firstChild.textContent===label);
    const targets=list=>[...list.querySelectorAll(':scope > ul > li:not(.branch) > a[data-target]')].map(a=>a.dataset.target);
    const modulesBranch=branch('模块（按业务组）');
    return{
      groups:[...modulesBranch.querySelectorAll(':scope > ul > li.branch')].map(li=>({group:li.querySelector(':scope > .tree-toggle').firstChild.textContent,count:Number(li.querySelector(':scope > .tree-toggle .count').textContent),modules:targets(li)})),
      domains:targets(branch('业务链')),scenes:targets(branch('专项场景')),refs:targets(branch('参考补全图')),
      missing:[...document.querySelectorAll('.tree a[data-target]')].map(a=>a.dataset.target).filter(id=>!document.getElementById(id)),
      toggleHidden:getComputedStyle(document.getElementById('nav-toggle')).display==='none',
    };
  });
  const expectedGroups=[...new Set(modules.map(m=>m.group))].map(group=>({group,count:modules.filter(m=>m.group===group).length,modules:modules.filter(m=>m.group===group).map(m=>m.flow)}));
  const treeMatchesData=JSON.stringify(tree.groups)===JSON.stringify(expectedGroups)&&
    JSON.stringify(tree.domains)===JSON.stringify(['domains',...Object.keys(catalog.domains).map(k=>'domain-'+k)])&&
    JSON.stringify(tree.scenes)===JSON.stringify(['F-SCENARIOS',...catalog.scenarios.map(s=>s.id)])&&
    JSON.stringify(tree.refs)===JSON.stringify(['reference-flows',...catalog.referenceFlows.map(r=>r.id)])&&!tree.missing.length;
  await shot('top');
  // A tree entry opens its card and puts it under the breadcrumb bar.
  await page.locator('.tree-toggle',{hasText:'模块（按业务组）'}).click();await page.locator('.tree-toggle',{hasText:'库存管理'}).click();
  await page.locator('.tree a[data-target="F-RCV"]').click();await page.waitForTimeout(800);
  const clicked={...await state(),open:await page.locator('details#F-RCV').evaluate(d=>d.open),top:await page.locator('details#F-RCV').evaluate(d=>Math.round(d.getBoundingClientRect().top))};
  const clickLocates=clicked.hash==='#F-RCV'&&clicked.open&&clicked.top>=40&&clicked.top<=120&&clicked.current==='F-RCV'&&clicked.currentInSide&&clicked.focused==='F-RCV'&&clicked.crumbs==='流程索引 › 模块 › 库存管理 › F-RCV 到货、过磅与实收入库';
  await shot('module');
  // The current entry follows scrolling.
  const scene=catalog.scenarios[3].id;
  await page.evaluate(id=>document.getElementById(id).scrollIntoView(),scene);await page.waitForTimeout(400);
  const scrolled=await state();
  const scrollFollows=scrolled.current===scene&&scrolled.currentInSide&&scrolled.crumbs.startsWith('流程索引 › 专项场景 ›');
  // A deep link to a node row selects its module and opens its group.
  await page.goto('about:blank');await page.goto(base+'#F-PAY-N05',{waitUntil:'networkidle'});await page.waitForTimeout(700);
  const deep={...await state(),open:await page.locator('details#F-PAY').evaluate(d=>d.open)};
  const deepLink=deep.open&&deep.current==='F-PAY'&&deep.crumbs.includes('财务管理')&&await page.locator('.tree a[data-target="F-PAY"]').isVisible();
  // Filter: a role inside module cards, nothing, then Esc clears.
  const visibleLeaves=()=>page.evaluate(()=>[...document.querySelectorAll('.tree li:not(.branch) > a')].filter(a=>a.offsetParent).map(a=>a.dataset.target||a.getAttribute('href')));
  await page.locator('#nav-filter').fill('仓管员');await page.waitForTimeout(200);
  const byRole={leaves:await visibleLeaves(),status:await page.locator('#nav-status').innerText()};
  await shot('filter');
  const find=async q=>{await page.locator('#nav-filter').fill(q);await page.waitForTimeout(150);return visibleLeaves();};
  const byCode=await find('T04'),byChain=await find('需求到付款'),byName=await find('到货'),byWord=await find('付款');
  const filterByCodeAndName=byCode.includes(catalog.scenarios.find(s=>s.id.startsWith('T04')).id)&&byChain.includes('domain-P2P')&&byName.includes('F-RCV');
  const filterIgnoresFooterLinks=!['F-BP','F-PRC','F-PLAN','F-STK'].some(id=>byWord.includes(id))&&byWord.includes('F-PAY');
  // With a filter on, scrolling the page does not move the tree when the current entry is filtered out.
  await page.locator('#nav-filter').fill('岗位');await page.waitForTimeout(150);
  const sideTop=await page.evaluate(()=>{const side=document.getElementById('side-nav');side.scrollTop=Math.round((side.scrollHeight-side.clientHeight)/2);return side.scrollHeight>side.clientHeight+200?side.scrollTop:-1;});
  for(const id of ['scope','F-MASTER','domain-CFG','F-SCENARIOS'])await page.evaluate(id=>document.getElementById(id).scrollIntoView(),id).then(()=>page.waitForTimeout(150));
  const filteredTreeStays=sideTop>0&&await page.evaluate(()=>document.getElementById('side-nav').scrollTop)===sideTop;
  await page.locator('#nav-filter').fill('不存在的岗位');await page.waitForTimeout(200);
  const none={leaves:await visibleLeaves(),status:await page.locator('#nav-status').innerText()};
  await page.locator('#nav-filter').press('Escape');await page.waitForTimeout(200);
  const cleared=await page.evaluate(()=>[...document.querySelectorAll('.tree li')].every(li=>!li.hidden));
  const filterWorks=byRole.leaves.includes('F-RCV')&&byRole.leaves.includes('F-STK')&&!byRole.leaves.includes('F-AP')&&byRole.status===`找到 ${byRole.leaves.length} 项`&&!none.leaves.length&&none.status==='没有匹配的项'&&cleared;
  // Branch toggles open and close.
  const toggle=page.locator('.tree-toggle',{hasText:'参考补全图'});
  const before=await toggle.getAttribute('aria-expanded');await toggle.click();const opened=await page.locator('#tree-refs').isVisible();await toggle.click();
  const toggles=before==='false'&&opened&&await toggle.getAttribute('aria-expanded')==='false'&&!(await page.locator('#tree-refs').isVisible());
  // The wheel over a diagram keeps scrolling the page, also after a zoomed diagram's box reaches its end.
  await page.goto('about:blank');await page.goto(base,{waitUntil:'networkidle'});await page.waitForTimeout(600);
  const wheel=async()=>{const y=await page.evaluate(()=>{const box=document.querySelector('#F-MASTER .diagram-scroll');scrollTo(0,box.getBoundingClientRect().top+scrollY-80);return scrollY;});for(let i=0;i<30;i++){await page.mouse.move(700,420);await page.mouse.wheel(0,400);await page.waitForTimeout(30);}await page.waitForTimeout(300);return(await page.evaluate(()=>scrollY))-y;};
  const fitMoved=await wheel();
  await page.locator('#F-MASTER [data-zoom="actual"]').click();await page.waitForTimeout(300);
  const zoomBox=await page.evaluate(()=>{const b=document.querySelector('#F-MASTER .diagram-scroll');return b.classList.contains('zoomed')&&b.scrollHeight>b.clientHeight&&document.querySelector('#F-MASTER output').textContent==='100%';});
  const zoomedMoved=await wheel();
  const diagramsScrollPage=fitMoved>3000&&zoomBox&&zoomedMoved>3000;
  // ---------- diagram viewer: copied into the page, toolbar in the frame, zoom, pan, keys, links, full screen ----------
  await page.goto('about:blank');await page.goto(base,{waitUntil:'networkidle'});await page.waitForTimeout(500);
  const fig='#F-MASTER .diagram';
  const vs=()=>page.evaluate(sel=>{const f=document.querySelector(sel),b=f.querySelector('.diagram-scroll'),c=f.querySelector('.diagram-canvas'),t=f.querySelector('.diagram-tools'),fr=f.getBoundingClientRect(),tr=t.getBoundingClientRect();
    return{svg:!!c.querySelector('svg'),links:c.querySelectorAll('a').length,width:Math.round(c.getBoundingClientRect().width),zoomed:b.classList.contains('zoomed'),scale:f.querySelector('output').textContent,left:Math.round(b.scrollLeft),top:Math.round(b.scrollTop),
      toolbarInFrame:tr.right<=fr.right+1&&tr.left>=fr.left&&tr.top>=fr.top-1&&tr.bottom<=fr.top+60};},fig);
  await page.evaluate(sel=>document.querySelector(sel).scrollIntoView({block:'start'}),fig);await page.waitForTimeout(200);
  const initial=await vs();
  const inlineRendered=initial.svg&&initial.links>0&&!(await page.locator('#F-MASTER object').count());
  const frame=await page.locator(`${fig} .diagram-scroll`).boundingBox();
  await page.mouse.move(frame.x+300,frame.y+250);await page.keyboard.down('Control');await page.mouse.wheel(0,-500);await page.keyboard.up('Control');await page.waitForTimeout(150);
  const wheeled=await vs();
  const wheelZooms=wheeled.zoomed&&wheeled.width>initial.width*1.3&&wheeled.scale!==initial.scale;
  const frame2=await page.locator(`${fig} .diagram-scroll`).boundingBox(),hashBefore=await page.evaluate(()=>location.hash);
  await page.mouse.move(frame2.x+500,frame2.y+300);await page.mouse.down();await page.mouse.move(frame2.x+380,frame2.y+220,{steps:6});await page.mouse.up();await page.waitForTimeout(150);
  const dragged=await vs();
  const dragPans=dragged.left-wheeled.left>=100&&dragged.top-wheeled.top>=60&&await page.evaluate(()=>location.hash)===hashBefore;
  await page.locator(`${fig} .diagram-scroll`).focus();await page.keyboard.press('0');await page.waitForTimeout(100);const key0=await vs();
  await page.keyboard.press('1');await page.waitForTimeout(100);const key1=await vs();
  const frame3=await page.locator(`${fig} .diagram-scroll`).boundingBox();await page.mouse.dblclick(frame3.x+200,frame3.y+200);await page.waitForTimeout(150);const dbl=await vs();
  const selection=await page.evaluate(()=>String(getSelection()));
  const keysAndDoubleClick=!key0.zoomed&&key0.width===initial.width&&key1.scale==='100%'&&!dbl.zoomed&&!selection;
  await attempt(()=>page.locator(`${fig} .diagram-canvas a`).first().click({timeout:3000}));await page.waitForTimeout(700);
  const linkTarget=await page.evaluate(()=>({hash:location.hash,open:location.hash?document.getElementById(decodeURIComponent(location.hash.slice(1)))?.open:null}));
  const nodeLinkOpens=/^#domain-/.test(linkTarget.hash)&&linkTarget.open===true;
  await page.evaluate(sel=>document.querySelector(sel).scrollIntoView({block:'start'}),fig);
  await attempt(()=>page.locator(`${fig} [data-fullscreen]`).click({timeout:3000}));await page.waitForTimeout(400);
  const full=await page.evaluate(sel=>document.fullscreenElement===document.querySelector(sel),fig),fullLabel=await page.locator(`${fig} [data-fullscreen]`).innerText();
  await shot('fullscreen');
  await attempt(()=>page.locator(`${fig} [data-fullscreen]`).click({timeout:3000}));await page.waitForTimeout(400);
  const fullscreenToggles=full&&fullLabel==='退出全屏'&&!(await page.evaluate(()=>!!document.fullscreenElement));
  if(await page.evaluate(()=>!!document.fullscreenElement))await page.evaluate(()=>document.exitFullscreen());
  await page.evaluate(()=>{document.getElementById('F-RCV').open=true;});await page.waitForTimeout(300);
  const cardDiagrams=await page.evaluate(()=>{const figures=[...document.querySelectorAll('#F-RCV .diagram')];return figures.length===2&&figures.every(f=>f.querySelector('.diagram-canvas svg')&&f.querySelector('.diagram-canvas').getBoundingClientRect().width>300);});
  await page.goto('about:blank');await page.goto(base,{waitUntil:'networkidle'});await page.waitForTimeout(400);
  const pageOrder=await page.evaluate(()=>{const els=[...document.querySelectorAll('.tree a[data-target]')].map(a=>document.getElementById(a.dataset.target));return els.every((e,i)=>!i||els[i-1].compareDocumentPosition(e)&(Node.DOCUMENT_POSITION_FOLLOWING|Node.DOCUMENT_POSITION_CONTAINED_BY));});
  await page.evaluate(()=>document.getElementById('F-PAY').scrollIntoView());await page.waitForTimeout(400);
  const financeOpened=await page.locator('.tree-toggle',{hasText:'财务管理'}).getAttribute('aria-expanded');
  await page.evaluate(id=>document.getElementById(id).scrollIntoView(),catalog.scenarios[5].id);await page.waitForTimeout(400);
  const financeClosed=await page.locator('.tree-toggle',{hasText:'财务管理'}).getAttribute('aria-expanded');
  const groupsFollowScroll=financeOpened==='true'&&financeClosed==='false';
  const docLinks=await page.evaluate(()=>[...document.querySelectorAll('.tree a:not([data-target]), .start-item')].map(a=>a.getAttribute('href')));
  const docsAsPages=docLinks.includes('node-coverage.html')&&docLinks.includes('audit-report.html')&&!docLinks.some(h=>h.endsWith('.md'))&&['node-coverage.html','audit-report.html'].every(name=>fs.existsSync(path.join(root,'flows',name)));
  const panoramaLink=await page.locator('details#F-RCV a[href="panorama.html#F-RCV"]').count()===1;
  const readable=await page.evaluate(()=>{const card=document.getElementById('F-ISS');card.open=true;return new Promise(done=>setTimeout(()=>{const f=card.querySelectorAll('.diagram');const values=[...f].map(x=>parseInt(x.querySelector('output').textContent,10));done(values.every(v=>v>=60));},300));});
  const documentOverflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  const visible={treeMatchesData,clickLocates,scrollFollows,deepLink,filterWorks,toggles,diagramsScrollPage,menuButtonHiddenOnDesktop:tree.toggleHidden,
    inlineRendered,toolbarInFrame:initial.toolbarInFrame,wheelZooms,dragPans,keysAndDoubleClick,nodeLinkOpens,fullscreenToggles,cardDiagrams,
    filterByCodeAndName,filterIgnoresFooterLinks,filteredTreeStays,pageOrder,groupsFollowScroll,docsAsPages,panoramaLink,readableDefaultScale:readable};
  const passed=Object.values(visible).every(Boolean)&&!documentOverflow&&!consoleProblems.length;
  const report={page:'flows/index.html',checkedAt:new Date().toISOString(),viewport:{width:1440,height:1000},visible,
    details:{groups:tree.groups.map(g=>`${g.group} ${g.count}`),missing:tree.missing,clicked,scrolled,deep,byRole,none,fitMoved,zoomedMoved,viewer:{initial,wheeled,dragged,key0,key1,dbl,linkTarget,full,fullLabel}},documentOverflow,consoleProblems,screenshots:shots,
    boundary:'只检查流程索引的左侧目录、滚动与流程图查看器：目录与模块表、目录数据一致，点击定位、滚动高亮、深链、筛选、折叠与图框滚动；图嵌入页面、工具栏在框内、Ctrl+滚轮缩放、拖动平移、按键与双击、图中节点链接、全屏；页面内容的正确性由流程审计与生成脚本保证',passed};
  fs.writeFileSync(path.join(out,'flow-index-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify({visible,consoleProblems,documentOverflow},null,1));
  console.log(JSON.stringify({passed,visible},null,2));
}finally{await browser.close();}
