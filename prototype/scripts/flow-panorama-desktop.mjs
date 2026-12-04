import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Desktop check of flows/panorama.html at 1440×1000. Serve the repository root over HTTP and pass its URL in
// CB_FLOWS_URL (default http://127.0.0.1:5199); CB_PANORAMA_OUT redirects the report and screenshots (used for the
// counterexample run on a deliberately broken copy).
// What it checks on the rendered page, against the generated data (tests/flow-panorama.test.mjs checks the data
// against the flow sources):
// - the overview, all six chains and all 59 modules: every wire starts at its source card and ends at its target
//   card, no wire passes under a card it does not join, shown hand-off labels overlap no card and no other label, the
//   main flow fits its panel with the end card in view;
// - each module: business and end cards under the column of their post, the columns only the main flow's posts, the
//   exceptions in one row in the band below it naming their posts, the recovery node stating where it resumes and no
//   wire from it to each step, no card clipped or overlapped, no empty row or padded gap, the frame scrolling within
//   the window; AR, SEED and SHIP also by keyboard (Tab to the recovery card, Enter opens it, the frame shortens);
// - each business node's colour bar has the colour the legend gives its coverage category; a node's detail shows
//   exactly the fields the node table fills, and a form node only the fields it owns, by role;
// - hovering any card of the overview, a chain or a module highlights exactly the cards and wires it hands off with
//   and fades the rest, and the labels then shown overlap no card or other label;
// - a module opens in a modal over its chain (page behind inert, Esc and the mask close it, focus returns, one module
//   at a time); the legend counts match the data;
// - drill-down and collapse, browser back and forward, invalid and corrected addresses, breadcrumbs, search ranking.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=process.env.CB_PANORAMA_OUT?path.resolve(process.env.CB_PANORAMA_OUT):path.join(root,'prototype/review-evidence');
const base=(process.env.CB_FLOWS_URL||'http://127.0.0.1:5199').replace(/\/$/,'')+'/flows/panorama.html';
const data=JSON.parse(fs.readFileSync(path.join(root,'flows/panorama-data.js'),'utf8').replace(/^[\s\S]*?window\.PANORAMA = /,'').replace(/;\s*$/,''));
const FIELDS=[['role','责任岗位'],['trigger','触发条件'],['input','输入要求'],['guard','校验规则'],['permission','权限范围'],['state','状态变化'],['next','下一步'],['failure','异常处理']];
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
const consoleProblems=[];
const open=async()=>{const tab=await browser.newPage({viewport:{width:1440,height:1000}});
  tab.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
  tab.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));return tab;};
let page=await open();
const shots=[];const shot=async(name,locator)=>{const file=path.join(out,`flow-panorama-${name}-desktop.png`);await(locator||page).screenshot({path:file,...(locator?{}:{fullPage:false})});shots.push(path.relative(root,file));};
const hash=()=>page.evaluate(()=>location.hash);
const settle=async(ms=450)=>{await page.mouse.move(2,2);await page.waitForTimeout(ms);};
// A step that cannot be done (a button behind a mask that did not close) counts as failed and the run goes on.
const attempt=async step=>{try{await step();return true;}catch{return false;}};
const closeModal=async()=>{if(!(await page.evaluate(()=>document.getElementById('pano-modal').hidden)))await attempt(()=>page.locator('#pano-modal .pano-panel-head').first().getByRole('button',{name:'关闭'}).click({timeout:3000}));await page.waitForTimeout(200);};
// Geometry of one stage: wire ends, cards passed under, shown labels overlapping cards or labels, overflow.
const geometry=selector=>page.evaluate(selector=>{
  const stage=document.querySelector(selector);if(!stage)return{missing:true};
  const base=stage.getBoundingClientRect(),ox=stage.scrollLeft-base.left,oy=stage.scrollTop-base.top;
  const cards=[...stage.querySelectorAll('.pano-card')].filter(c=>c.offsetParent).map(c=>{const r=c.getBoundingClientRect();return{key:c.dataset.key||c.dataset.node,l:r.left+ox,t:r.top+oy,r:r.right+ox,b:r.bottom+oy};});
  const byKey=new Map(cards.map(c=>[c.key,c])),wrongEnds=[],through=[],labels=[];
  const near=(p,c)=>c&&p.x>=c.l-2&&p.x<=c.r+2&&p.y>=c.t-2&&p.y<=c.b+2;
  for(const g of stage.querySelectorAll(':scope > svg.pano-wires > g')){
    const p=g.querySelector('path'),len=p.getTotalLength(),A=byKey.get(g.dataset.from),B=byKey.get(g.dataset.to);
    if(!near(p.getPointAtLength(0),A)||!near(p.getPointAtLength(len),B))wrongEnds.push(`${g.dataset.from}>${g.dataset.to}`);
    const under=new Set();
    for(let i=1;i<80;i++){const q=p.getPointAtLength(len*i/80);for(const c of cards)if(c!==A&&c!==B&&q.x>c.l+3&&q.x<c.r-3&&q.y>c.t+3&&q.y<c.b-3)under.add(c.key);}
    if(under.size)through.push(`${g.dataset.from}>${g.dataset.to} 经过 ${[...under].join('、')}`);
    const t=g.querySelector('text');
    if(t&&getComputedStyle(t).display!=='none'){const b=t.getBBox();labels.push({l:b.x,t:b.y,r:b.x+b.width,b:b.y+b.height,text:t.textContent});}
  }
  const ov=(a,b)=>a.l<b.r&&b.l<a.r&&a.t<b.b&&b.t<a.b,labelOverlaps=[];
  labels.forEach((a,i)=>{labels.slice(i+1).forEach(b=>{if(ov(a,b))labelOverlaps.push(`${a.text} / ${b.text}`);});cards.forEach(c=>{if(ov(a,c))labelOverlaps.push(`${a.text} @ ${c.key}`);});});
  const end=stage.querySelector('.pano-node.end'),endInView=!end||end.getBoundingClientRect().right<=base.right+1;
  return{cards:cards.length,wires:stage.querySelectorAll(':scope > svg.pano-wires > g').length,shownLabels:labels.length,wrongEnds,through,labelOverlaps,stageOverflow:Math.max(0,stage.scrollWidth-stage.clientWidth),endInView};
},selector);
const problems={wires:[],labels:[],layout:[],colours:[],chips:[],hover:[]};
// Hover every card of a stage: active, linked and faded cards and the highlighted wires follow the data; the labels then
// shown overlap no card and no other label.
const hoverCheck=async(selector,edges,keys,where,listed=edges)=>{
  for(const key of keys){
    await page.locator(`${selector} .pano-card[data-key="${key}"], ${selector} .pano-card[data-node="${key}"]`).first().hover();await page.waitForTimeout(40);
    const seen=await page.evaluate(selector=>{
      const stage=document.querySelector(selector),base=stage.getBoundingClientRect(),ox=stage.scrollLeft-base.left,oy=stage.scrollTop-base.top;
      const cards=[...stage.querySelectorAll('.pano-card')].map(c=>{const r=c.getBoundingClientRect();return{key:c.dataset.key||c.dataset.node,l:r.left+ox,t:r.top+oy,r:r.right+ox,b:r.bottom+oy,state:['pano-active','pano-linked','pano-faded'].find(k=>c.classList.contains(k))||''};});
      const all=[...stage.querySelectorAll(':scope > svg.pano-wires > g')],hot=all.filter(g=>g.classList.contains('hot'));
      const undimmed=all.filter(g=>!g.classList.contains('hot')&&!g.classList.contains('dim')).length;
      const labels=all.map(g=>g.querySelector('text')).filter(t=>t&&getComputedStyle(t).display!=='none').map(t=>{const b=t.getBBox();return{l:b.x,t:b.y,r:b.x+b.width,b:b.y+b.height,text:t.textContent};});
      const ov=(a,b)=>a.l<b.r&&b.l<a.r&&a.t<b.b&&b.t<a.b,overlaps=[];
      labels.forEach((a,i)=>{labels.slice(i+1).forEach(b=>{if(ov(a,b))overlaps.push(`${a.text} / ${b.text}`);});cards.forEach(c=>{if(ov(a,c))overlaps.push(`${a.text} @ ${c.key}`);});});
      // The hover list under a stage, or for the overview the lit lines of its hand-off list.
      const next=stage.nextElementSibling,strip=next?.classList.contains('pano-handoffs')?next:next?.classList.contains('pano-handoff-box')?{querySelectorAll:()=>next.querySelectorAll('li.hot')}:null;
      return{cards:cards.map(c=>[c.key,c.state]),hot:hot.map(g=>`${g.dataset.from}>${g.dataset.to}`).sort(),undimmed,shown:labels.length,overlaps,strip:strip?strip.querySelectorAll('li').length:-1};
    },selector);
    const touching=edges.filter(e=>e.from!==e.to&&(e.from===key||e.to===key)),linked=new Set([key,...touching.flatMap(e=>[e.from,e.to])]);
    const wrong=seen.cards.filter(([k,state])=>state!==(k===key?'pano-active':linked.has(k)?'pano-linked':'pano-faded')).map(([k])=>k);
    if(wrong.length)problems.hover.push(`${where} 悬停 ${key}：卡片高亮与数据不符 ${wrong.join('、')}`);
    if(JSON.stringify(seen.hot)!==JSON.stringify(touching.map(e=>`${e.from}>${e.to}`).sort()))problems.hover.push(`${where} 悬停 ${key}：高亮连线 ${seen.hot.length}，应为 ${touching.length}`);
    for(const o of seen.overlaps)problems.hover.push(`${where} 悬停 ${key}：标签重叠 ${o}`);
    if(seen.undimmed)problems.hover.push(`${where} 悬停 ${key}：${seen.undimmed} 条无关连线未变淡`);
    // A recovery node also lists the checkpoint it resumes, which is no card of the chart.
    const resumes=Object.values(data.modules).some(m=>m.nodes.some(n=>n.id===key&&n.recoveryCheckpoint));
    const expectedListed=listed.filter(e=>e.from!==e.to&&(e.from===key||e.to===key)).length+(resumes?1:0);
    if(seen.strip!==expectedListed)problems.hover.push(`${where} 悬停 ${key}：交接列表 ${seen.strip} 条，应为 ${expectedListed}`);
    counts.hovers++;counts.hoverLabels+=seen.shown;
  }
  await page.mouse.move(2,2);
};const note=(where,g,expect)=>{
  if(g.missing){problems.layout.push(`${where}: 未打开`);return;}
  if(expect.cards!==undefined&&g.cards!==expect.cards)problems.layout.push(`${where}: 卡片 ${g.cards}，应为 ${expect.cards}`);
  if(expect.wires!==undefined&&g.wires!==expect.wires)problems.wires.push(`${where}: 连线 ${g.wires}，应为 ${expect.wires}`);
  for(const w of g.wrongEnds)problems.wires.push(`${where}: 连线 ${w} 的起止不在对应卡片`);
  for(const w of g.through)problems.wires.push(`${where}: 连线 ${w}`);
  for(const l of g.labelOverlaps)problems.labels.push(`${where}: 标签重叠 ${l}`);
  if(g.stageOverflow>1)problems.layout.push(`${where}: 横向溢出 ${g.stageOverflow}px`);
  if(!g.endInView)problems.layout.push(`${where}: 结束节点未完整显示`);
};
const homeFor=flow=>{for(const [key,domain] of Object.entries(data.domains))if(Object.values(domain.steps).some(s=>s.modules.includes(flow)))return key;const block=Object.entries(data.master.nodes).find(([,n])=>n.modules?.includes(flow));return block?block[0]:'OTHER';};
const counts={chains:0,modules:0,wires:0,shownLabels:0,nodesColoured:0,hovers:0,hoverLabels:0};
try{
  // ---------- overview ----------
  await page.goto(base,{waitUntil:'networkidle'});await settle();
  note('总览',await geometry('#overview-stage'),{cards:Object.keys(data.master.nodes).length,wires:data.master.edges.length});
  await page.locator('#pano-labels').check();await settle(200);
  const overviewLabels=await geometry('#overview-stage');note('总览（显示交接说明）',overviewLabels,{});counts.shownLabels+=overviewLabels.shownLabels;
  await shot('overview');
  await page.locator('#pano-labels').uncheck();await hoverCheck('#overview-stage',data.master.edges,Object.keys(data.master.nodes),'总览');
  // Business users read module names, not codes: no module code is left in the overview gists or the hand-off list.
  const codes=[...new Set(Object.values(data.modules).map(m=>m.code))];
  const prose=await page.evaluate(()=>[...document.querySelectorAll('.pano-domain .detail, .pano-handoff-list .what')].map(e=>e.textContent));
  const codesLeft=prose.flatMap(text=>codes.filter(code=>new RegExp(`(?<![A-Za-z0-9-])${code}(?![A-Za-z0-9-])`).test(text)).map(code=>`${code}：${text}`));
  // The figures above the overview follow the data; every overview wire carries the number of its line in the list.
  const business=Object.values(data.modules).flatMap(m=>m.nodes).filter(n=>n.kind==='business');
  const summary=await page.evaluate(()=>({tops:[...document.querySelectorAll('.pano-summary .tile')].map(x=>Math.round(x.getBoundingClientRect().top)),tiles:Object.fromEntries([...document.querySelectorAll('.pano-summary .tile[data-figure]')].map(t=>[t.dataset.figure,Number(t.querySelector('strong').textContent)])),parts:Object.fromEntries([...document.querySelectorAll('.pano-summary [data-category]')].map(s=>[s.dataset.category,Number(s.textContent.match(/(\d+)$/)[1])]))}));
  // The five figures sit side by side at 1440 wide (a style lost would stack them).
  const summaryMatches=summary.tops.length===5&&Math.max(...summary.tops)-Math.min(...summary.tops)<=2&&summary.tiles['业务块']===Object.keys(data.master.nodes).length&&summary.tiles['模块']===data.counts.modules&&summary.tiles['业务节点']===data.counts.businessNodes&&summary.tiles['异常与恢复节点']===data.counts.exceptionNodes
    &&Object.entries(summary.parts).every(([name,n])=>n===business.filter(b=>b.category===name).length)&&Object.values(summary.parts).reduce((a,b)=>a+b,0)===business.length;
  const numbering=await page.evaluate(()=>{const wires=[...document.querySelectorAll('#overview-stage > svg.pano-wires > g')].map(g=>({key:g.dataset.from+'>'+g.dataset.to,no:g.querySelector('text')?.textContent,shown:!!g.querySelector('text')&&getComputedStyle(g.querySelector('text')).display!=='none'}));
    const rows=[...document.querySelectorAll('.pano-handoff-list li')].map(li=>({key:li.dataset.from+'>'+li.dataset.to,no:li.querySelector('.no').textContent}));return{wires,rows};});
  const wiresNumbered=numbering.wires.length===data.master.edges.length&&numbering.rows.length===data.master.edges.length&&numbering.wires.every(w=>w.shown&&numbering.rows.some(r=>r.key===w.key&&r.no===w.no))
    &&new Set(numbering.rows.map(r=>r.no)).size===numbering.rows.length&&data.master.edges.every(e=>numbering.rows.some(r=>r.key===e.from+'>'+e.to));
  // Hovering a line of the list lights only its wire and the two cards it joins.
  const sample=data.master.edges.find(e=>!e.dashed);
  await page.locator(`.pano-handoff-list li[data-from="${sample.from}"][data-to="${sample.to}"]`).hover();await page.waitForTimeout(80);
  const rowHover=await page.evaluate(([from,to])=>{const gs=[...document.querySelectorAll('#overview-stage > svg.pano-wires > g')],cards=[...document.querySelectorAll('#overview-stage .pano-card')];
    return gs.filter(g=>g.classList.contains('hot')).map(g=>g.dataset.from+'>'+g.dataset.to).join()===from+'>'+to&&cards.every(c=>c.classList.contains([from,to].includes(c.dataset.key)?'pano-linked':'pano-faded'));},[sample.from,sample.to]);
  await page.mouse.move(2,2);
  // All modules by group: each tile names the overview blocks holding it, a hovered block lights exactly its modules,
  // and a tile opens its module.
  const holds=key=>{const d=data.domains[key];return new Set(d?[...Object.values(d.steps).flatMap(s=>s.modules),...d.others]:data.master.nodes[key]?.modules||[]);};
  const blockKeys=Object.keys(data.master.nodes);
  const tiles=await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('.pano-mod')].map(t=>[t.dataset.flow,t.dataset.blocks.split(' ').filter(Boolean)])));
  const moduleMapMatches=Object.keys(tiles).length===Object.keys(data.modules).length&&Object.entries(tiles).every(([flow,blocks])=>JSON.stringify([...blocks].sort())===JSON.stringify(blockKeys.filter(k=>holds(k).has(flow)).sort()));
  await page.locator('#overview-stage .pano-domain[data-key="O2C"]').hover();await page.waitForTimeout(80);
  const litTiles=await page.evaluate(()=>[...document.querySelectorAll('.pano-mod.hot')].map(t=>t.dataset.flow).sort());
  const blockLightsModules=JSON.stringify(litTiles)===JSON.stringify([...holds('O2C')].sort());
  await page.mouse.move(2,2);
  await page.locator('.pano-mod[data-flow="F-QC"]').click();await page.waitForTimeout(500);
  const tileOpens=(await hash()).endsWith('/F-QC')&&await page.locator('#pano-modal:not([hidden]) .pano-module[data-flow="F-QC"]').count()===1;
  await closeModal();await page.goto(base,{waitUntil:'networkidle'});await settle();
  // Keyboard focus highlights like hover.
  await page.mouse.move(2,2);await page.locator('#overview-stage .pano-domain[data-key="R2P"]').focus();await page.waitForTimeout(60);
  const focusState=await page.evaluate(()=>[...document.querySelectorAll('#overview-stage .pano-card')].map(c=>[c.dataset.key,['pano-active','pano-linked','pano-faded'].find(k=>c.classList.contains(k))||'']));
  const r2pLinked=new Set(['R2P',...data.master.edges.filter(e=>e.from==='R2P'||e.to==='R2P').flatMap(e=>[e.from,e.to])]);
  const focusHighlights=focusState.every(([k,s])=>s===(k==='R2P'?'pano-active':r2pLinked.has(k)?'pano-linked':'pano-faded'));
  await page.evaluate(()=>document.activeElement.blur());await page.locator('#pano-labels').check();
  // ---------- every chain, with the labels shown ----------
  for(const [key,domain] of Object.entries(data.domains)){
    await page.locator(`#overview-stage .pano-domain[data-key="${key}"]`).click();await settle(600);
    const panel=`#pano-panels > .pano-panel[data-key="${key}"]`;
    const g=await geometry(`${panel} > .pano-panel-body > .pano-stage`);note(`业务链 ${key}`,g,{cards:Object.keys(domain.steps).length,wires:domain.edges.length});
    counts.chains++;counts.wires+=g.wires;counts.shownLabels+=g.shownLabels;
    const chips=await page.locator(`${panel} .pano-step`).evaluateAll(cards=>Object.fromEntries(cards.map(c=>[c.dataset.key,[...c.querySelectorAll('button.pano-chip')].map(b=>b.dataset.flow)])));
    for(const [step,info] of Object.entries(domain.steps))if(JSON.stringify(chips[step])!==JSON.stringify(info.modules))problems.chips.push(`业务链 ${key}: 环节 ${step} 的模块胶囊 ${chips[step]}，应为 ${info.modules}`);
    if(key==='RET')await shot('chain',page.locator(panel));
    await page.locator('#pano-labels').uncheck();await hoverCheck(`${panel} > .pano-panel-body > .pano-stage`,domain.edges,Object.keys(domain.steps),`业务链 ${key}`);await page.locator('#pano-labels').check();
    await page.locator(`${panel} > .pano-panel-head button:has-text("关闭")`).click();await page.waitForTimeout(150);
  }
  await page.locator('#pano-labels').uncheck();
  // Legend colours by category name, read from the page.
  const legend=await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('.pano-legend li')].filter(li=>li.querySelector('.swatch')&&li.querySelector('[data-category-count]')).map(li=>[li.querySelector('.name').textContent.trim(),getComputedStyle(li.querySelector('.swatch')).backgroundColor])));
  const legendCounts=await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('[data-category-count]')].map(node=>[node.dataset.categoryCount,node.textContent])));
  const tally={};for(const m of Object.values(data.modules))for(const n of m.nodes)if(n.kind==='business')tally[n.category]=(tally[n.category]||0)+1;
  // ---------- every module, opened where the overview puts it ----------
  for(const [flow,m] of Object.entries(data.modules)){
    const key=homeFor(flow);
    await page.goto(`${base}#${key}/${flow}`,{waitUntil:'networkidle'});await settle(350);
    // With the labels switched on, so the label checks below cover the module charts too.
    await page.locator('#pano-labels').check();await settle(150);
    const box=`#pano-modal:not([hidden]) .pano-module[data-key="${key}"][data-flow="${flow}"]`;
    const main=m.nodes.filter(n=>n.kind!=='exception'),business=m.nodes.filter(n=>n.kind==='business');
    const mainKeys=new Set(main.map(n=>n.id));
    const g=await geometry(`${box} .pano-stage`);note(`模块 ${flow}`,g,{cards:m.nodes.length,wires:m.edges.filter(e=>e.from!==e.to).length});
    // No two wires that neither leave nor enter the same card run on top of each other (they would read as one, or as
    // a two-way arrow): sampled points of each pair may share only the few cells of a crossing.
    const overlaps=await page.locator(`${box} .pano-stage`).evaluate(stage=>{
      const wires=[...stage.querySelectorAll(':scope > svg.pano-wires > g')].map(g=>{const p=g.querySelector('path'),len=p.getTotalLength(),cells=new Set();for(let d=0;d<=len;d+=2){const q=p.getPointAtLength(d);cells.add(Math.round(q.x/2)+','+Math.round(q.y/2));}return{from:g.dataset.from,to:g.dataset.to,cells};});
      const found=[];for(let i=0;i<wires.length;i++)for(let j=i+1;j<wires.length;j++){const a=wires[i],b=wires[j];if(a.from===b.from||a.to===b.to)continue;let n=0;for(const c of a.cells)if(b.cells.has(c))n++;if(n>=8)found.push(`${a.from}>${a.to} 与 ${b.from}>${b.to}`);}
      return found;});
    for(const o of overlaps)problems.wires.push(`模块 ${flow}: 连线重叠 ${o}`);
    // A wire from a node to itself is stated on its card.
    const loopsShown=await page.locator(`${box} .pano-node .loop`).count(),loopsExpected=new Set(m.edges.filter(e=>e.from===e.to).map(e=>e.from)).size;
    if(loopsShown!==loopsExpected)problems.layout.push(`模块 ${flow}: 自身循环说明 ${loopsShown} 处，应为 ${loopsExpected}`);
    counts.modules++;counts.wires+=g.wires||0;
    const exceptions=await page.locator(`${box} .pano-swim .pano-node.exception`).count();
    // The chart is complete: every wire, exceptions' included, is drawn and shown without hovering.
    const hiddenWires=await page.locator(`${box} .pano-stage`).evaluate(s=>[...s.querySelectorAll(':scope > svg.pano-wires > g')].filter(g=>getComputedStyle(g).display==='none'||getComputedStyle(g.querySelector('path')).display==='none').length);
    if(hiddenWires)problems.wires.push(`模块 ${flow}: ${hiddenWires} 条连线未显示`);
    if(exceptions!==m.nodes.length-main.length)problems.layout.push(`模块 ${flow}: 异常卡片 ${exceptions}，应为 ${m.nodes.length-main.length}`);
    const colours=await page.locator(`${box} .pano-swim .pano-node`).evaluateAll(cards=>Object.fromEntries(cards.map(c=>[c.dataset.node,getComputedStyle(c).borderLeftColor])));
    // Each business and end card sits under the column title of its post, and the columns are the posts of the main
    // flow only. The exceptions sit side by side in the band below it, in order, each card naming its post.
    const lanes=await page.locator(`${box} .pano-swim`).evaluate(swim=>{const titles=[...swim.querySelectorAll('.pano-vlane-title')].map(t=>({r:t.getBoundingClientRect(),post:t.textContent}));
      return{titles:titles.map(t=>t.post),cards:Object.fromEntries([...swim.querySelectorAll('.pano-node')].map(c=>{if(c.closest('.pano-band'))return[c.dataset.node,'处理带：'+(c.querySelector('.post')?.textContent||'')];const r=c.getBoundingClientRect(),x=(r.left+r.right)/2;const t=titles.find(t=>x>=t.r.left&&x<=t.r.right&&r.top>=t.r.bottom);return[c.dataset.node,t?.post||''];}))};});
    for(const n of m.nodes){const want=n.kind==='exception'?'处理带：'+n.role:n.role;if(lanes.cards[n.id]!==want)problems.layout.push(`模块 ${flow}: ${n.id} 在「${lanes.cards[n.id]||'无'}」，应在「${want}」`);}
    if(JSON.stringify([...lanes.titles].sort())!==JSON.stringify([...new Set(main.map(n=>n.role))].sort()))problems.layout.push(`模块 ${flow}: 泳道 ${lanes.titles.join('、')} 不是主流程的岗位`);
    // The band lies below the main flow, its cards in one row from X1 on; the chart frame scrolls instead of growing
    // past the window, no gap row is padded beyond its wires, no row is empty, and no card is clipped or overlapped.
    const frame=await page.locator(`${box} .pano-swim-stage`).evaluate((stage,ids)=>{
      const rect=n=>n.getBoundingClientRect(),swim=stage.querySelector('.pano-swim'),band=[...stage.querySelectorAll('.pano-band .pano-node')],main=[...stage.querySelectorAll('.pano-node')].filter(c=>!c.closest('.pano-band'));
      const bandTop=Math.min(...band.map(c=>rect(c).top)),order=band.map(c=>c.dataset.node),lefts=band.map(c=>rect(c).left),tops=band.map(c=>rect(c).top);
      const rows=getComputedStyle(swim).gridTemplateRows.split(' ').map(parseFloat),gaps=rows.filter((_,i)=>i%2===1);
      const cells=[...stage.querySelectorAll('.pano-cell:not([data-band])')],used=new Set(cells.filter(c=>c.firstElementChild).map(c=>c.dataset.row)),allRows=new Set(cells.map(c=>c.dataset.row));
      const cards=[...stage.querySelectorAll('.pano-node')],clipped=cards.filter(c=>c.scrollHeight>c.clientHeight+1||c.scrollWidth>c.clientWidth+1||[...c.children].some(k=>k.scrollWidth>k.clientWidth+1&&getComputedStyle(k).textOverflow!=='ellipsis')).map(c=>c.dataset.node);
      const touching=[];for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++){const a=rect(cards[i]),b=rect(cards[j]);if(a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom)touching.push(cards[i].dataset.node+'/'+cards[j].dataset.node);}
      const limit=Math.max(360,innerHeight-330)+2;
      return{ordered:JSON.stringify(order)===JSON.stringify(ids),oneRow:Math.max(...tops)-Math.min(...tops)<=2&&lefts.every((x,i)=>!i||x>lefts[i-1]),below:main.every(c=>rect(c).bottom<bandTop),title:!!stage.querySelector('.pano-band-title'),
        height:Math.round(rect(stage).height),fits:rect(stage).height<=limit,scrolls:stage.scrollHeight<=stage.clientHeight+1||getComputedStyle(stage).overflowY==='auto',maxGap:Math.max(...gaps),emptyRows:[...allRows].filter(r=>!used.has(r)),clipped,touching};
    },m.nodes.filter(n=>n.kind==='exception').map(n=>n.id));
    if(!frame.ordered||!frame.oneRow||!frame.below||!frame.title)problems.layout.push(`模块 ${flow}: 异常处理带排列不对 ${JSON.stringify(frame)}`);
    if(!frame.fits||!frame.scrolls)problems.layout.push(`模块 ${flow}: 图框高 ${frame.height}px，超出窗口或不能滚动`);
    if(frame.maxGap>72||frame.emptyRows.length)problems.layout.push(`模块 ${flow}: 留白过大（最大间隔 ${frame.maxGap}px，空行 ${frame.emptyRows.join('、')||'无'}）`);
    if(frame.clipped.length||frame.touching.length)problems.layout.push(`模块 ${flow}: 卡片截断 ${frame.clipped.join('、')||'无'}，卡片重叠 ${frame.touching.join('、')||'无'}`);
    counts.tallestFrame=Math.max(counts.tallestFrame||0,frame.height);
    // The recovery node states where it resumes instead of a wire to every step.
    const resume=m.nodes.filter(n=>n.recoveryCheckpoint),resumeShown=await page.locator(`${box} .pano-node .resume`).allInnerTexts();
    if(JSON.stringify(resumeShown)!==JSON.stringify(resume.map(n=>`↩ ${n.recoveryCheckpoint.rule}`)))problems.layout.push(`模块 ${flow}: 恢复说明 ${JSON.stringify(resumeShown)}`);
    const fanDrawn=await page.locator(`${box} .pano-stage`).evaluate((stage,{x,steps})=>[...stage.querySelectorAll(':scope > svg.pano-wires > g')].filter(g=>x.includes(g.dataset.from)&&steps.includes(g.dataset.to)).length,{x:resume.map(n=>n.id),steps:business.map(n=>n.id)});
    if(fanDrawn)problems.wires.push(`模块 ${flow}: 仍画了 ${fanDrawn} 条恢复节点到业务节点的连线`);
    for(const n of business){if(colours[n.id]!==legend[n.category])problems.colours.push(`模块 ${flow}: ${n.id}（${n.category}）色条 ${colours[n.id]}，图例为 ${legend[n.category]}`);else counts.nodesColoured++;}
    await hoverCheck(`${box} .pano-stage`,m.edges,m.nodes.map(n=>n.id),`模块 ${flow}`,m.edges);
    if(flow==='F-AR')await shot('module');
  }
  // ---------- node detail, collapse, folded panel (a fresh tab: Chrome caps a tab's history at 50 entries) ----------
  await page.close();page=await open();
  await page.goto(base,{waitUntil:'networkidle'});await settle(200);
  const before=await page.evaluate(()=>history.length);
  await page.locator('#overview-stage .pano-domain[data-key="P2P"]').click();await settle();
  const chain=page.locator('#pano-panels > .pano-panel[data-key="P2P"]');
  await chain.locator('.pano-chip[data-flow="F-RCV"]').first().click();await settle();
  const module=page.locator('#pano-modal .pano-module[data-flow="F-RCV"]').first();
  await module.locator('.pano-node[data-node="F-RCV-N04"]').click();await settle(300);
  const detail=module.locator('.pano-detail');
  const node=data.modules['F-RCV'].nodes.find(n=>n.id==='F-RCV-N04');
  const detailInView=await detail.evaluate(d=>{const r=d.getBoundingClientRect();return r.top>=0&&r.top<innerHeight-120;});
  // The selected card stays in sight above its detail; the modal is titled with the module's name.
  const chartStaysInView=await module.locator('.pano-node.selected').evaluate(c=>{const r=c.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;});
  const modalTitleIsName=(await page.locator('#pano-modal-title').innerText()).startsWith(data.modules['F-RCV'].name);
  const shownFields=await detail.locator(':scope > .pano-fields dt').allInnerTexts(),expectedFields=FIELDS.filter(([field])=>node[field]&&!(field==='guard'&&node.guard===node.input.replace(/^原文：/,''))).map(([,name])=>name);
  // The fields filled at the node are shown first, as the data says (F-RCV-N04 is worked in a panel of its own).
  const fillChips=await detail.locator('.pano-fill .f').allInnerTexts(),fillHead=await detail.locator('.pano-fill .head').innerText().catch(()=>'');
  const fillShown=node.fill?.basis==='dialog'&&fillHead.includes(node.fill.title)&&JSON.stringify(fillChips)===JSON.stringify(node.fill.fields);
  const crumbs=await page.locator('.pano-crumbs').innerText();
  await detail.scrollIntoViewIfNeeded();await shot('node');
  const drilledHash=await hash(),drilledEntries=await page.evaluate(()=>history.length)-before;
  // Back and forward step through the levels.
  await page.goBack();await page.waitForTimeout(400);const back1={hash:await hash(),detail:await module.locator('.pano-detail').count()};
  await page.goBack();await page.waitForTimeout(400);const back2={hash:await hash(),module:await page.locator('#pano-modal:not([hidden]) .pano-module').count()};
  await page.goBack();await page.waitForTimeout(400);const back3={hash:await hash(),panels:await page.locator('#pano-panels > .pano-panel').count()};
  for(let i=0;i<3;i++){await page.goForward();await page.waitForTimeout(400);}
  const forward={hash:await hash(),detail:await page.locator('.pano-module[data-flow="F-RCV"] .pano-detail').count()};
  // Collapse in place.
  await page.locator('.pano-module[data-flow="F-RCV"] .pano-node[data-node="F-RCV-N04"]').click();await page.waitForTimeout(200);
  const detailCollapsed=!(await page.locator('.pano-module[data-flow="F-RCV"] .pano-detail').count())&&await hash()==='#P2P/F-RCV';
  await attempt(()=>page.locator('.pano-module[data-flow="F-RCV"] > .pano-panel-head').first().getByRole('button',{name:'关闭'}).click({timeout:3000}));await page.waitForTimeout(200);
  const moduleCollapsed=!(await page.locator('.pano-module[data-flow="F-RCV"]').count())&&await hash()==='#P2P';
  // The module opens in a modal over its chain: the page behind is inert; Esc and the mask close it and focus returns
  // to the chip; a module opened from 也出现在 replaces it.
  const chip=page.locator('#pano-panels > .pano-panel[data-key="P2P"] .pano-step .pano-chip[data-flow="F-RCV"]').first();
  await chip.click();await page.waitForTimeout(400);
  const modalState=await page.evaluate(()=>{const modal=document.getElementById('pano-modal'),dialog=modal.querySelector('[role="dialog"]');
    return{shown:!modal.hidden,ariaModal:dialog?.getAttribute('aria-modal')==='true',labelled:!!document.getElementById(dialog?.getAttribute('aria-labelledby')||''),
      inert:['body > header','body > main','body > footer'].every(selector=>document.querySelector(selector)?.inert)&&!document.querySelector('.pano-toolbar').inert,locked:document.documentElement.classList.contains('pano-modal-open'),
      chainBehind:!!document.querySelector('#pano-panels > .pano-panel[data-key="P2P"]'),modules:document.querySelectorAll('.pano-module').length};});
  await shot('modal');
  await page.keyboard.press('Escape');await page.waitForTimeout(300);
  const escCloses=await page.evaluate(()=>document.getElementById('pano-modal').hidden&&location.hash==='#P2P'&&document.activeElement?.dataset?.flow==='F-RCV'&&!document.querySelector('body > main').inert);await closeModal();
  // Focusing the toolbar does not scroll the page.
  const yBefore=await page.evaluate(()=>scrollY);await page.locator('#pano-search').click();await page.locator('.pano-toggle').click();await page.locator('.pano-toggle').click();await page.waitForTimeout(150);
  const focusKeepsScroll=await page.evaluate(()=>scrollY)===yBefore;await page.mouse.move(2,2);
  await chip.click();await page.waitForTimeout(300);await page.mouse.click(8,500);await page.waitForTimeout(300);
  const maskCloses=await page.evaluate(()=>document.getElementById('pano-modal').hidden&&document.activeElement?.dataset?.flow==='F-RCV');await closeModal();
  // The breadcrumb's chain level closes the modal; the toolbar stays usable above the mask.
  await chip.click();await page.waitForTimeout(300);const crumbClicked=await attempt(()=>page.locator('.pano-crumbs button',{hasText:'需求到付款'}).click({timeout:3000}));await page.waitForTimeout(400);
  const crumbClosesModal=crumbClicked&&await page.evaluate(()=>document.getElementById('pano-modal').hidden&&location.hash==='#P2P');await closeModal();
  await chip.click();await page.waitForTimeout(300);await page.locator('#pano-modal .tags .pano-chip').first().click();await page.waitForTimeout(500);
  const switched=await page.evaluate(()=>({modules:document.querySelectorAll('.pano-module').length,key:document.querySelector('#pano-modal:not([hidden]) .pano-module')?.dataset.key,hash:location.hash,panel:!!document.querySelector(`#pano-panels > .pano-panel[data-key="${document.querySelector('#pano-modal .pano-module')?.dataset.key}"]`)}));
  // Search from the open modal switches it to the module found.
  const behind=await page.evaluate(()=>scrollY);await attempt(async()=>{await page.getByLabel('搜索模块或节点').focus();await page.keyboard.type('F-PO',{delay:30});});await page.waitForTimeout(150);
  const typingKeepsPage=await page.evaluate(()=>scrollY)===behind;await attempt(()=>page.getByLabel('搜索模块或节点').fill('',{timeout:3000}));
  const searched=await attempt(async()=>{await page.getByLabel('搜索模块或节点').fill('F-PAY-N05',{timeout:3000});await page.waitForTimeout(150);await page.keyboard.press('Enter');});await page.waitForTimeout(500);
  // Esc in the search box closes its list, not the modal.
  await attempt(()=>page.getByLabel('搜索模块或节点').fill('RCV',{timeout:3000}));await page.waitForTimeout(150);await page.keyboard.press('Escape');await page.waitForTimeout(150);
  const searchEscKeepsModal=await page.evaluate(()=>!document.getElementById('pano-modal').hidden&&document.getElementById('pano-results').hidden);
  const searchFromModal=searched&&await page.evaluate(()=>document.querySelectorAll('.pano-module').length===1&&!!document.querySelector('#pano-modal:not([hidden]) .pano-module[data-flow="F-PAY"] .pano-node.selected[data-node="F-PAY-N05"]'));
  await closeModal();
  // A folded chain opens again from its overview card instead of closing.
  await page.locator('#pano-panels > .pano-panel[data-key="P2P"] > .pano-panel-head').getByRole('button',{name:'折叠'}).click();await page.waitForTimeout(200);
  await page.locator('#overview-stage .pano-domain[data-key="P2P"]').click();await page.waitForTimeout(400);
  const foldedReopens=await page.locator('#pano-panels > .pano-panel[data-key="P2P"]:not(.folded)').count()===1;
  // ---------- addresses ----------
  const address=async target=>{await page.goto('about:blank');await page.goto(base+target,{waitUntil:'networkidle'});await page.waitForTimeout(500);
    return{hash:await hash(),panels:await page.locator('#pano-panels > .pano-panel').evaluateAll(ps=>{const m=document.querySelector('#pano-modal:not([hidden]) .pano-module');return ps.map(p=>p.dataset.key+':'+(m&&m.dataset.key===p.dataset.key?m.dataset.flow:''));}),detail:await page.locator('.pano-detail').count()};};
  const deepLink=await address('#INV/F-STK/F-STK-N02');
  const moduleOnly=await address('#F-PO');
  const wrongNode=await address('#P2P/F-RCV/F-RCV-N99');
  const otherModulesNode=await address('#P2P/F-RCV/F-PAY-N05');
  const wrongChain=await address('#P2P/F-ENV');
  const unknown=await address('#XXX');
  const malformed=await address('#P2P//F-RCV-N04');
  // A node done by the system when another button is pressed says so, rather than naming a button to press.
  await page.goto(base+'#P2P/F-RCV/F-RCV-N07',{waitUntil:'networkidle'});await settle(400);
  const autoWorded=(await page.locator('#pano-modal .pano-fill').innerText()).includes('自动完成');
  // Esc after searching from an open module closes the modal only: it stays on the page, on the chain.
  await page.goto('about:blank');await page.goto(base,{waitUntil:'networkidle'});await settle();
  await page.locator('#overview-stage .pano-domain[data-key="P2P"]').click();await settle(400);
  await page.locator('#pano-panels .pano-chip[data-flow="F-RCV"]').first().click();await settle(400);
  await page.locator('#pano-modal .pano-node[data-node="F-RCV-N04"]').click();await page.waitForTimeout(300);
  for(let i=0;i<2;i++){await attempt(()=>page.getByLabel('搜索模块或节点').fill('F-RCV-N04',{timeout:3000}));await page.waitForTimeout(150);await page.keyboard.press('Enter');await page.waitForTimeout(300);}
  await page.keyboard.press('Escape');await page.waitForTimeout(600);
  // A page left behind (history stepped back off it) counts as a failure, not a crash of the check.
  const escState=await page.evaluate(()=>({here:location.pathname.endsWith('panorama.html'),hash:location.hash,modal:!!document.getElementById('pano-modal')&&!document.getElementById('pano-modal').hidden}));
  // ... and after a module opened from an address, then another found by search.
  await page.goto('about:blank');await page.goto(base+'#P2P/F-RCV',{waitUntil:'networkidle'});await settle();
  await attempt(()=>page.getByLabel('搜索模块或节点').fill('F-PO',{timeout:3000}));await page.waitForTimeout(150);await page.keyboard.press('Enter');await page.waitForTimeout(400);
  await page.keyboard.press('Escape');await page.waitForTimeout(600);
  const escFromAddress=await page.evaluate(()=>({hash:location.hash,modal:!!document.getElementById('pano-modal')&&!document.getElementById('pano-modal').hidden}));
  // In a tall chart, the lowest card selected and its detail are both in sight (the chart scrolls in a shorter frame).
  await page.goto(base+'#F-PO',{waitUntil:'networkidle'});await settle(400);
  await page.locator('#pano-modal .pano-node[data-node="F-PO-X4"]').click();await page.waitForTimeout(500);
  const tallChartInView=await page.evaluate(()=>{const c=document.querySelector('.pano-node.selected')?.getBoundingClientRect(),d=document.querySelector('.pano-detail')?.getBoundingClientRect();return !!c&&!!d&&c.top>=0&&c.bottom<=innerHeight&&d.top<innerHeight-120;});
  // The next post is named once (对应下游岗位接收, not …接收接收).
  await page.goto(base+'#CFG/F-MD/F-MD-N06',{waitUntil:'networkidle'});await settle(400);
  const receiverOnce=!(await page.locator('#pano-modal .pano-detail').innerText()).includes('接收接收');
  // Keyboard: Enter on a block hands focus to its opened panel; a hand-off line takes focus and lights its wire.
  await page.goto(base,{waitUntil:'networkidle'});await settle(300);
  await page.locator('#overview-stage .pano-domain[data-key="O2C"]').focus();await page.keyboard.press('Enter');await page.waitForTimeout(500);
  const enterFocusesPanel=await page.evaluate(()=>document.activeElement?.tagName==='H2'&&!!document.activeElement.closest('#pano-panels .pano-panel[data-key="O2C"]'));
  await page.goto(base,{waitUntil:'networkidle'});await settle(300);
  await page.locator('.pano-handoff-list li').first().focus();await page.waitForTimeout(100);
  const rowFocusLights=await page.evaluate(()=>{const li=document.querySelector('.pano-handoff-list li');return [...document.querySelectorAll('#overview-stage > svg.pano-wires > g.hot')].map(g=>g.dataset.from+'>'+g.dataset.to).join()===li.dataset.from+'>'+li.dataset.to;});
  await page.evaluate(()=>document.activeElement?.blur());
  // A module shared by several chains opens in the chain of its business group; the chain crumb then keeps that chain.
  const homes={};
  for(const [flow,expected] of [['F-PLAN','R2P'],['F-VOUCH','FIN'],['F-STK','INV'],['F-SO','O2C']]){await page.goto(base,{waitUntil:'networkidle'});await settle(300);await page.locator(`.pano-mod[data-flow="${flow}"]`).click();await page.waitForTimeout(400);homes[flow]=await hash()===`#${expected}/${flow}`;}
  await page.locator('.pano-crumbs button').nth(1).click();await page.waitForTimeout(700);
  const crumbState=await page.evaluate(()=>({hash:location.hash,modal:!document.getElementById('pano-modal').hidden,panels:[...document.querySelectorAll('#pano-panels > .pano-panel')].map(p=>p.dataset.key)}));
  // Exception nodes show the fields of their row in the node table.
  await page.goto(base+'#CFG/F-BP/F-BP-X1',{waitUntil:'networkidle'});await settle(400);
  const exceptionFields=await page.evaluate(()=>[...document.querySelectorAll('#pano-modal .pano-detail > .pano-fields dt')].map(d=>d.textContent));
  await page.goto(base+'#P2P/F-RCV/F-RCV-N04',{waitUntil:'networkidle'});await page.waitForTimeout(400);
  // The flow section and the sources and evidence start folded; opened, the flow section names each linked node and opens it.
  const linkState=await page.evaluate(()=>{const d=document.querySelector('#pano-modal .pano-detail'),a=d?.querySelector('.pano-flowto button.pano-node-link');return{folded:d?.querySelector('.pano-proof')?.open===false&&d?.querySelector('.pano-flowto')?.open===false,id:a?.querySelector('.nid').textContent||'',named:!!a&&a.textContent.trim().length>a.querySelector('.nid').textContent.length+1};});
  if(linkState.id){await page.locator('#pano-modal .pano-detail .pano-flowto summary').click();await attempt(()=>page.locator('#pano-modal .pano-detail .pano-flowto button.pano-node-link').first().click({timeout:3000}));await page.waitForTimeout(300);}
  const nodeLinkOpens=linkState.named&&await hash()===`#P2P/F-RCV/${linkState.id}`&&(await page.locator('#pano-modal .pano-detail h4').innerText()).startsWith(linkState.id);
  const evidenceFolded=linkState.folded;
  await page.evaluate(()=>{location.hash='#P2P';});await page.waitForTimeout(400);
  const shallower={hash:await hash(),modules:await page.locator('.pano-module').count(),panels:await page.locator('#pano-panels > .pano-panel').count()};
  await page.evaluate(()=>{location.hash='';});await page.waitForTimeout(400);
  const emptied={panels:await page.locator('#pano-panels > .pano-panel').count(),crumbs:(await page.locator('.pano-crumbs').innerText()).trim()};
  // ---------- search ----------
  const search=async q=>{if(!(await attempt(()=>page.getByLabel('搜索模块或节点').fill(q,{timeout:3000}))))return [];await page.waitForTimeout(150);return page.locator('#pano-results li').evaluateAll(items=>items.map(li=>li.innerText.replace(/\s+/g,' ')));};
  const arHits=await search('F-AR');await page.keyboard.press('Enter');await page.waitForTimeout(500);
  // 应收与收入 belongs to the finance group, so it opens in the finance block.
  const arOpensModule=await hash()==='#FIN/F-AR';
  const finHits=await search('FIN');await page.keyboard.press('Escape');
  // A bare code: the module, not a step or node that mentions it.
  const codeHits=await search('AR');await page.keyboard.press('Escape');
  await search('PLAN');await page.keyboard.press('Enter');await page.waitForTimeout(500);
  const planOpensModule=(await hash()).endsWith('/F-PLAN');
  await search('F-PAY-N05');await attempt(()=>page.locator('#pano-results li').first().click({timeout:3000}));await page.waitForTimeout(500);
  const nodeSearch=await page.locator('.pano-module[data-flow="F-PAY"] .pano-node.selected[data-node="F-PAY-N05"]').count()===1;
  await shot('search');
  await search('计量与实收');await attempt(()=>page.locator('#pano-results li').first().click({timeout:3000}));await page.waitForTimeout(300);
  const stepSearch=await page.locator('#pano-panels > .pano-panel[data-key="P2P"] .pano-step[data-key="P2P_N5"].pano-flash').count()===1;
  const noResult=(await search('不存在的东西')).join('')==='没有找到匹配的模块、节点或环节';await page.keyboard.press('Escape');
  // Back after closing a module opened from the overview returns to the overview, it does not reopen the module.
  await page.goto('about:blank');await page.goto(base,{waitUntil:'networkidle'});await page.waitForTimeout(300);
  await page.locator('#overview-stage .pano-domain[data-key="P2P"]').click();await page.waitForTimeout(400);
  await page.locator('#pano-panels > .pano-panel[data-key="P2P"] .pano-chip[data-flow="F-PO"]').first().click();await page.waitForTimeout(400);
  await attempt(()=>page.locator('#pano-modal .pano-node[data-node="F-PO-N01"]').click({timeout:3000}));await page.waitForTimeout(300);await page.keyboard.press('Escape');await page.waitForTimeout(400);
  const closedHash=await hash();await page.goBack();await page.waitForTimeout(500);
  const backAfterClose=closedHash==='#P2P'&&await hash()===''&&await page.evaluate(()=>document.getElementById('pano-modal').hidden&&!document.querySelectorAll('#pano-panels > .pano-panel').length);
  await page.goto('about:blank');await page.goto(base+'#P2P',{waitUntil:'networkidle'});await page.waitForTimeout(400);
  await attempt(()=>page.getByRole('button',{name:'全部关闭'}).click({timeout:3000}));await page.waitForTimeout(200);
  const allCollapsed=!(await page.locator('#pano-panels > .pano-panel').count())&&await hash()==='';
  // A node on a form lists only its own fields, grouped by role in this order, not the whole form.
  const ROLES=[['fill','本节点填写'],['execution','执行时补录'],['inherited','上游继承'],['system','系统生成'],['readonly','只读核对']];
  const formFill={};
  for(const id of ['F-PO-N02','F-PO-N04','F-RCV-N06','F-SHIP-N02']){
    const flow='F-'+id.split('-')[1],n=data.modules[flow].nodes.find(x=>x.id===id);
    await page.goto('about:blank');await page.goto(`${base}#${homeFor(flow)}/${flow}/${id}`,{waitUntil:'networkidle'});await page.waitForTimeout(400);
    const shown=await page.locator('#pano-modal .pano-detail .pano-fill .row').evaluateAll(rows=>rows.map(r=>[r.querySelector('.label').textContent,[...r.querySelectorAll('.f')].map(f=>f.textContent)]));
    const expected=ROLES.filter(([role])=>n.fill.fields?.[role]?.length).map(([role,name])=>[name,n.fill.fields[role].map(f=>f.label+(f.line?'明细':''))]);
    formFill[id]=JSON.stringify(shown)===JSON.stringify(expected)&&!(await page.locator('#pano-modal .pano-detail .pano-fill').innerText()).includes('共用这张表');
  }
  // ---------- targeted: AR (main chain and recovery), SEED (many posts), SHIP (most business nodes and wires) ----------
  const targeted={};
  for(const flow of ['F-AR','F-SEED','F-SHIP']){
    const m=data.modules[flow],x4=m.nodes.find(n=>n.recoveryCheckpoint),x3=m.nodes.find(n=>n.id.endsWith('-X3'));
    await page.goto('about:blank');await page.goto(`${base}#${homeFor(flow)}/${flow}`,{waitUntil:'networkidle'});await settle(400);
    // Without scrolling, the whole chart and the band, each exception with its post, are in sight.
    const first=await page.evaluate(()=>{const s=document.querySelector('#pano-modal .pano-swim-stage'),band=[...s.querySelectorAll('.pano-band .pano-node')];
      return{inView:band.length>0&&band.every(c=>{const r=c.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.height>0;}),posts:band.map(c=>c.querySelector('.post')?.textContent||''),frame:s.clientHeight,whole:s.scrollHeight<=s.clientHeight+1};});
    await shot('module-'+m.code);
    // Keyboard: Tab goes from X3 to the recovery card, Enter opens its detail, and the frame shortens with the card in sight.
    await page.locator(`#pano-modal .pano-node[data-node="${x3.id}"]`).focus();await page.keyboard.press('Tab');
    const tabbed=await page.evaluate(()=>document.activeElement?.dataset.node);
    await page.keyboard.press('Enter');await page.waitForTimeout(700);
    const opened=await page.evaluate(id=>{const s=document.querySelector('#pano-modal .pano-swim-stage'),c=document.querySelector(`#pano-modal .pano-node[data-node="${id}"]`).getBoundingClientRect(),f=s.getBoundingClientRect(),d=document.querySelector('#pano-modal .pano-detail');
      const dts=[...d.querySelectorAll(':scope > .pano-fields dt')].map(x=>x.textContent),how=dts.indexOf('恢复方式');
      return{hash:location.hash,frame:s.clientHeight,short:s.clientHeight<=innerHeight*.42+2,cardInFrame:c.top>=f.top-1&&c.bottom<=f.bottom+1,rule:how>=0?d.querySelectorAll(':scope > .pano-fields dd')[how].textContent:'',flow:d.querySelector('.pano-flowto summary')?.textContent||'',dest:!!d.querySelector('.pano-flowto')?.textContent.includes('原失败事件记录的未完成检查点')};},x4.id);
    await page.locator(`#pano-modal .pano-node[data-node="${x4.id}"]`).hover();await page.waitForTimeout(250);
    const strip=await page.locator('#pano-modal .pano-handoffs').innerText();
    targeted[m.code]={first,tabbed,opened,stripNamesCheckpoint:strip.includes('原失败事件记录的未完成检查点'),
      ok:first.whole&&first.inView&&JSON.stringify(first.posts)===JSON.stringify(m.nodes.filter(n=>n.kind==='exception').map(n=>n.role))&&tabbed===x4.id&&opened.hash.endsWith('/'+x4.id)&&opened.short&&opened.cardInFrame&&opened.rule.startsWith(x4.recoveryCheckpoint.rule)&&opened.dest&&strip.includes('原失败事件记录的未完成检查点')};
    await page.keyboard.press('Escape');await page.waitForTimeout(300);
  }
  const documentOverflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  const visible={
    wiresMatchData:!problems.wires.length,labelsClear:!problems.labels.length,flowsFit:!problems.layout.length,coverageColours:!problems.colours.length,stepChips:!problems.chips.length,
    hoverMatchesData:!problems.hover.length,legendCounts:Object.entries(legendCounts).every(([name,text])=>text===`${tally[name]||0} 个`),
    modalOverChain:Object.entries(modalState).every(([k,v])=>k==='modules'?v===1:v),escCloses,maskCloses,oneModuleAtATime:switched.modules===1&&switched.key==='INV'&&switched.hash==='#INV/F-RCV'&&switched.panel,
    summaryMatches,wiresNumbered,rowHover,moduleMapMatches,blockLightsModules,tileOpens,detailFields:JSON.stringify(shownFields)===JSON.stringify(expectedFields),fillShown,formFieldsByRole:Object.values(formFill).every(Boolean),targetedModules:Object.values(targeted).every(t=>t.ok),nodeLinkOpens,evidenceFolded,detailInView,focusKeepsScroll,typingKeepsPage,focusHighlights,searchEscKeepsModal,noResult,backAfterClose,
    moduleOnlyAddress:moduleOnly.hash==='#P2P/F-PO'&&JSON.stringify(moduleOnly.panels)==='["P2P:F-PO"]',crumbs:crumbs.includes('需求到付款')&&crumbs.includes('F-RCV-N04'),
    drillHistory:drilledHash==='#P2P/F-RCV/F-RCV-N04'&&drilledEntries===3,crumbClosesModal,searchFromModal,
    back:back1.hash==='#P2P/F-RCV'&&back1.detail===0&&back2.hash==='#P2P'&&back2.module===0&&back3.hash===''&&back3.panels===0,
    forward:forward.hash==='#P2P/F-RCV/F-RCV-N04'&&forward.detail===1,
    detailCollapsed,moduleCollapsed,foldedReopens,
    deepLink:deepLink.hash==='#INV/F-STK/F-STK-N02'&&deepLink.detail===1,
    invalidNode:wrongNode.hash==='#P2P/F-RCV'&&wrongNode.detail===0&&otherModulesNode.hash==='#P2P/F-RCV'&&otherModulesNode.detail===0,
    moduleMovedToItsPanel:wrongChain.hash==='#R2P/F-ENV'&&JSON.stringify(wrongChain.panels)==='["R2P:F-ENV"]',
    malformedAddress:malformed.hash==='#P2P'&&malformed.detail===0,
    escClosesModalOnly:escState.here&&escState.hash==='#P2P'&&!escState.modal,escAfterAddressedModule:escFromAddress.hash==='#P2P'&&!escFromAddress.modal,
    sharedModuleHome:Object.values(homes).every(Boolean),chainCrumbKeepsChain:crumbState.hash==='#O2C'&&!crumbState.modal&&crumbState.panels.includes('O2C'),
    exceptionDetail:exceptionFields.includes('触发条件')&&exceptionFields.includes('下一步'),
    unknownCleared:unknown.hash===''&&unknown.panels.length===0,
    shallowerAddress:shallower.hash==='#P2P'&&shallower.modules===0&&shallower.panels===1,emptyAddress:emptied.panels===0&&emptied.crumbs==='业务总览',
    moduleRanksFirst:/^模块 AR 应收与收入/.test(arHits[0]||'')&&arOpensModule&&/^模块 AR 应收与收入/.test(codeHits[0]||'')&&planOpensModule,
    chartStaysInView,tallChartInView,receiverOnce,enterFocusesPanel,rowFocusLights,modalTitleIsName,autoWorded,namesNotCodes:codesLeft.length===0,
    finBothKinds:finHits.some(h=>h.startsWith('业务块 FIN'))&&finHits.some(h=>h.startsWith('模块 FIN 完工入库')),
    nodeSearch,stepSearch,allCollapsed,
  };
  const passed=Object.values(visible).every(Boolean)&&!documentOverflow&&!consoleProblems.length;
  const report={page:'flows/panorama.html',checkedAt:new Date().toISOString(),viewport:{width:1440,height:1000},visible,counts,problems:Object.fromEntries(Object.entries(problems).map(([kind,list])=>[kind,{count:list.length,first:list.slice(0,20)}])),
    details:{shownFields,expectedFields,formFill,targeted,legendCounts,modalState,switched,codeHits:codeHits.slice(0,3),back1,back2,back3,forward,deepLink,wrongNode,otherModulesNode,wrongChain,unknown,shallower,emptied,arHits:arHits.slice(0,3),finHits:finHits.slice(0,3)},
    documentOverflow,consoleProblems,screenshots:shots,
    boundary:'在渲染后的页面上对照生成数据检查：总览、6 条业务链（打开交接说明）与 59 个模块的每条连线起止卡片、不经过无关卡片、显示的标签不压卡片与其他标签、主流程不溢出且结束卡完整；逐张卡片悬停时高亮与淡化的卡片和连线与数据中的上下游一致、显示的标签不重叠；业务节点色条与图例同类颜色一致，图例节点数与数据一致；节点详情字段集合，表单节点按角色只列本节点字段；每个模块业务卡在其岗位列下、泳道只含主流程岗位、异常卡横排在图下方处理带并标出岗位、恢复节点写明恢复规则且不逐节点连线、卡片不截断不重叠、无空行与过大间隔、图框不超出窗口；应收、菌种、发货三个模块另查处理带首屏可见、键盘 Tab/Enter 打开恢复节点后图框收短且卡片在框内；模块在业务链上方的弹窗中打开（背景不可操作，Esc 与遮罩关闭并回到原胶囊，同时只开一个）；下钻、关闭、折叠后重开、浏览器后退前进、非法地址纠正、面包屑回到上一级时关闭弹窗、弹窗中搜索切换模块、搜索排序。数据与流程源的一致性由 tests/flow-panorama.test.mjs 与流程审计保证',passed};
  fs.writeFileSync(path.join(out,'flow-panorama-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify({visible,problems:Object.fromEntries(Object.entries(problems).map(([k,v])=>[k,v.slice(0,5)])),consoleProblems},null,1));
  console.log(JSON.stringify({passed,visible,counts},null,2));
}finally{await browser.close();}
