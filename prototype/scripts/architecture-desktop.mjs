import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Desktop check of docs/architecture/technical-overview.html at 1440×1000. Serve the repository root over HTTP and
// pass its URL in CB_DOCS_URL (default http://127.0.0.1:5199); CB_ARCHITECTURE_OUT redirects the report.
// In the topology and the state machine it checks that every text fits the box it sits in, labels and free texts
// overlap no box and straddle no container border, wires pass through no box they do not join and through no text,
// the counts are filled from the generated flow data, and the page has no horizontal overflow or console problem.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=process.env.CB_ARCHITECTURE_OUT?path.resolve(process.env.CB_ARCHITECTURE_OUT):path.join(root,'prototype/review-evidence');
const url=(process.env.CB_DOCS_URL||'http://127.0.0.1:5199').replace(/\/$/,'')+'/docs/architecture/technical-overview.html';
const data=JSON.parse(fs.readFileSync(path.join(root,'flows/panorama-data.js'),'utf8').replace(/^[\s\S]*?window\.PANORAMA = /,'').replace(/;\s*$/,''));
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const consoleProblems=[];
page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleProblems.push(`${message.type()}: ${message.text()}`);});
page.on('pageerror',error=>consoleProblems.push(`pageerror: ${error.message}`));
try{
  await page.goto(url,{waitUntil:'networkidle'});await page.waitForTimeout(300);
  const result=await page.evaluate(()=>{
    const diagrams={};
    for(const [name,svg] of [['topology',document.querySelector('section[aria-labelledby="s1"] svg')],['stateMachine',document.querySelector('svg[aria-label="单据主状态机"]')]]){
      const bb=e=>{const b=e.getBBox();return{l:b.x,t:b.y,r:b.x+b.width,b:b.y+b.height};};
      const ov=(a,b,p=0)=>a.l<b.r-p&&b.l<a.r-p&&a.t<b.b-p&&b.t<a.b-p;
      const inside=(a,b,p=0,q=p)=>a.l>=b.l+p&&a.r<=b.r-p&&a.t>=b.t+q&&a.b<=b.b-q;
      const rects=[...svg.querySelectorAll('rect')].filter(x=>!x.closest('marker'));
      const containers=rects.filter(x=>x.getAttribute('fill')==='none').map(x=>({e:x,...bb(x)}));
      const labels=rects.filter(x=>x.classList.contains('lb')).map(x=>({e:x,...bb(x)}));
      const solid=rects.filter(x=>x.getAttribute('fill')!=='none'&&!x.classList.contains('lb')).map(x=>({e:x,...bb(x)}));
      const texts=[...svg.querySelectorAll('text')];
      const problems=[];
      for(const t of texts){
        const b=bb(t),cx=(b.l+b.r)/2,cy=(b.t+b.b)/2;
        const holder=[...solid,...labels].filter(x=>cx>x.l&&cx<x.r&&cy>x.t&&cy<x.b).sort((a,c)=>(a.r-a.l)*(a.b-a.t)-(c.r-c.l)*(c.b-c.t))[0];
        if(holder){if(!inside(b,holder,2,0))problems.push(`文字超出所在框：${t.textContent}`);}
        else{
          for(const x of solid)if(ov(b,x))problems.push(`文字压框：${t.textContent}`);
          for(const o of texts)if(o!==t&&ov(b,bb(o),1)&&t.compareDocumentPosition(o)&Node.DOCUMENT_POSITION_FOLLOWING)problems.push(`文字重叠：${t.textContent} / ${o.textContent}`);
        }
        for(const c of containers)if(ov(b,c)&&!inside(b,c))problems.push(`文字跨容器边框：${t.textContent}`);
      }
      for(const l of labels){
        const text=l.e.nextElementSibling?.textContent||'';
        for(const x of solid)if(ov(l,x))problems.push(`标签压框：${text}`);
        for(const c of containers)if(ov(l,c)&&!inside(l,c))problems.push(`标签压容器边框：${text}`);
      }
      for(const p of svg.querySelectorAll('path')){
        if(p.closest('marker'))continue;
        const len=p.getTotalLength(),a=p.getPointAtLength(0),z=p.getPointAtLength(len);
        const at=pt=>solid.filter(x=>pt.x>=x.l-3&&pt.x<=x.r+3&&pt.y>=x.t-3&&pt.y<=x.b+3),ends=new Set([...at(a),...at(z)]);
        const under=new Set();
        for(let i=2;i<58;i++){const q=p.getPointAtLength(len*i/60);for(const x of solid)if(!ends.has(x)&&q.x>x.l+2&&q.x<x.r-2&&q.y>x.t+2&&q.y<x.b-2)under.add(x.e.nextElementSibling?.textContent||'?');}
        if(under.size)problems.push(`连线穿框：${p.getAttribute('d').slice(0,40)} 经过 ${[...under].join('、')}`);
        for(const t of texts){const b=bb(t);for(let i=1;i<60;i++){const q=p.getPointAtLength(len*i/60);if(q.x>b.l+1&&q.x<b.r-1&&q.y>b.t+1&&q.y<b.b-1){problems.push(`连线穿过文字：${t.textContent}`);break;}}}
      }
      diagrams[name]={texts:texts.length,boxes:solid.length,labels:labels.length,wires:svg.querySelectorAll('path:not(marker path)').length,problems};
    }
    return{diagrams,counts:Object.fromEntries([...document.querySelectorAll('[data-count]')].map(x=>[x.dataset.count,x.textContent])),overflow:document.documentElement.scrollWidth>innerWidth};
  });
  const countsMatch=Object.entries(result.counts).every(([key,value])=>String(data.counts[key])===value);
  const shots=[];
  for(const [name,selector] of [['topology','section[aria-labelledby="s1"] .panel'],['state-machine','section[aria-labelledby="s4"]']]){
    const file=path.join(out,`architecture-${name}-desktop.png`);await page.locator(selector).screenshot({path:file});shots.push(path.relative(root,file));
  }
  const passed=Object.values(result.diagrams).every(d=>!d.problems.length)&&countsMatch&&!result.overflow&&!consoleProblems.length;
  const report={page:'docs/architecture/technical-overview.html',checkedAt:new Date().toISOString(),viewport:{width:1440,height:1000},...result,countsMatch,consoleProblems,screenshots:shots,
    boundary:'只检查版式：文字在框内、标签与文字不压框不跨容器边框、连线不穿过无关的框与文字、统计数字来自生成数据；页面描述是否与代码一致由人工复核',passed};
  fs.writeFileSync(path.join(out,'architecture-desktop.json'),JSON.stringify(report,null,2)+'\n');
  if(!passed)throw new Error(JSON.stringify({problems:Object.fromEntries(Object.entries(result.diagrams).map(([k,d])=>[k,d.problems.slice(0,10)])),countsMatch,overflow:result.overflow,consoleProblems},null,1));
  console.log(JSON.stringify({passed,diagrams:Object.fromEntries(Object.entries(result.diagrams).map(([k,d])=>[k,{texts:d.texts,boxes:d.boxes,labels:d.labels,wires:d.wires,problems:d.problems.length}])),counts:result.counts},null,2));
}finally{await browser.close();}
