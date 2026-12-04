import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
// The drill-down panorama (flows/panorama.html) shows generated data: it has to match the flow sources, reach every
// module and node, and the per-node coverage evidence it shows has to cite tests that exist. When a fix changes a flow
// source or the node coverage, or renames a cited test, these tests fail until the evidence and the panorama follow.
const root=new URL('../../',import.meta.url);
const read=path=>fs.readFileSync(new URL(path,root),'utf8');
const panorama=()=>JSON.parse(read('flows/panorama-data.js').replace(/^[\s\S]*?window\.PANORAMA = /,'').replace(/;\s*$/,''));

test('FLOW-PANO-1: the panorama data equals a fresh build from the flow sources and node coverage',()=>{
  // Exits non-zero (and throws) when flows/panorama-data.js is stale or a flow source does not parse.
  assert.match(execFileSync('python3',['scripts/build-flow-panorama.py','--check'],{cwd:root,encoding:'utf8'}),/"panoramaUpToDate": true/);
});

test('FLOW-PANO-2: each step lists the modules its chart names, and every module and node opens from the overview',()=>{
  const data=panorama(),modules=JSON.parse(read('prototype/src/modules.json'));
  const codes=new Map(modules.map(m=>[m.code,m.flow]));
  assert.deepEqual(Object.keys(data.modules).sort(),modules.map(m=>m.flow).sort());
  for(const m of modules){
    const graph=data.modules[m.flow],ids=new Set(graph.nodes.map(n=>n.id));
    assert.deepEqual(graph.nodes.filter(n=>n.kind==='business').map(n=>n.id),m.nodes.map(n=>n.id),m.flow+' 业务节点与节点表一致');
    assert.deepEqual(graph.edges.filter(e=>!ids.has(e.from)||!ids.has(e.to)).map(e=>`${e.from}>${e.to}`),[],m.flow+' 每条边的两端都是已声明的节点');
  }
  // Read from the domain charts here, not from the generator: every module code in a step's label, plus the module
  // its click opens, is a chip of that step; nothing else is.
  for(const [key,domain] of Object.entries(data.domains)){
    const source=read(`flows/F-DOMAIN-${key}.mmd`);
    const labels=new Map([...source.matchAll(/^\s*(\w+)\s*[[{(]+"(.*)"[\]})]+\s*$/gm)].map(m=>[m[1],m[2]]));
    assert.deepEqual(Object.keys(domain.steps).sort(),[...labels.keys()].sort(),key+' 环节与分域图一致');
    for(const [step,label] of labels){
      const named=label.split(/<br\s*\/?>|[\s·/、，,；;]+/).filter(token=>codes.has(token)).map(token=>codes.get(token));
      const clicked=source.match(new RegExp(`^\\s*click\\s+${step}\\s+"[^"#]*#([^"]+)"`,'m'))?.[1];
      const expected=new Set([...named,...(clicked in data.modules?[clicked]:[])]);
      assert.deepEqual([...domain.steps[step].modules].sort(),[...expected].sort(),`${key} ${step} 的模块与标签中的代码一致`);
      assert.ok(domain.steps[step].modules.length||domain.steps[step].link,`${key} ${step} 能打开模块或说明`);
    }
    for(const edge of domain.edges)assert.ok(edge.from in domain.steps&&edge.to in domain.steps,domain.title+' 交接两端都是环节');
  }
  // Blocks without a chart list their declared group; the rest is the catch-all, and each of those still belongs to
  // a domain whose panel lists it.
  const stepped=new Set(Object.values(data.domains).flatMap(domain=>Object.values(domain.steps).flatMap(step=>step.modules)));
  const blocks=Object.values(data.master.nodes).filter(node=>!node.domain);
  for(const node of blocks)assert.deepEqual(node.modules,modules.filter(m=>m.group===node.group).map(m=>m.flow),node.title+' 按声明的分组列出模块');
  const listed=new Set(blocks.flatMap(node=>node.modules));
  assert.deepEqual(data.unchained,modules.map(m=>m.flow).filter(flow=>!stepped.has(flow)&&!listed.has(flow)));
  assert.deepEqual(data.unchained.filter(flow=>!Object.values(data.domains).some(domain=>domain.others.includes(flow))),[],'未进环节的模块都在所属分域的面板中列出');
  assert.deepEqual(data.master.edges.filter(edge=>!(edge.from in data.master.nodes&&edge.to in data.master.nodes)),[]);
});

test('FLOW-PANO-3: every test the node coverage cites exists under that name and is not skipped',()=>{
  const coverage=JSON.parse(read('flows/节点覆盖分类.json')),titles=new Map(),missing=[];
  // Titles built in a loop over a literal list (`${c} …` or c+' …') are expanded with that list.
  const titlesOf=file=>{
    if(titles.has(file))return titles.get(file);
    const source=fs.existsSync(new URL('prototype/'+file,root))?read('prototype/'+file):'',found=new Set();
    for(const m of source.matchAll(/(?<![\w.])test(\.skip|\.todo)?\(\s*(?:(\w+)\s*\+\s*)?(['"`])((?:\\.|(?!\3)[^\\])*)\3\s*,\s*(\{[^{}]*\})?/g)){
      if(m[1]||/\b(skip|todo)\s*:/.test(m[5]||''))continue;
      const title=m[4].replace(/\\(.)/g,'$1');
      if(!m[2]&&!(m[3]==='`'&&title.includes('${'))){found.add(title);continue;}
      const loops=[...source.slice(0,m.index).matchAll(/for\s*\(\s*const\s+(\[[^\]]*\]|\w+)\s+of\s*(\[[\s\S]*?\])\s*\)/g)],loop=loops.at(-1);
      assert.ok(loop&&m.index-(loop.index+loop[0].length)<200,`${file} 的测试标题无法按循环列表展开：${title}`);
      const names=loop[1].startsWith('[')?loop[1].slice(1,-1).split(',').map(name=>name.trim()):[loop[1]];
      for(const item of Function(`return ${loop[2]}`)()){
        const value=Object.fromEntries(names.map((name,i)=>[name,names.length>1?item[i]:item]));
        found.add((m[2]?String(value[m[2]]):'')+title.replace(/\$\{(\w+)\}/g,(_,name)=>String(value[name])));
      }
    }
    titles.set(file,found);return found;
  };
  let cited=0;
  for(const node of coverage.nodes)for(const reference of node.evidence?.tests||[]){
    const match=reference.match(/^(?:prototype\/)?(?:tests\/)?([\w.-]+\.test\.mjs):\s*(.+)$/);
    if(!match){missing.push(node.node+' 无法解析：'+reference);continue;}
    cited++;if(!titlesOf('tests/'+match[1]).has(match[2].trim()))missing.push(node.node+' → '+reference);
  }
  assert.deepEqual(missing,[],'节点证据引用的测试须存在');
  assert.ok(cited>600,'节点证据引用了测试');
});

test('FLOW-PANO-4: the page shows every coverage category of the node coverage with its own colour and legend entry',()=>{
  const coverage=JSON.parse(read('flows/节点覆盖分类.json')),script=read('flows/panorama.js'),page=read('flows/panorama.html'),style=read('flows/panorama.css');
  const map=Object.fromEntries([...script.match(/const CATEGORY = \{([^}]*)\}/)[1].matchAll(/'([^']+)':\s*'(\w+)'/g)].map(m=>[m[1],m[2]]));
  assert.deepEqual(Object.keys(map).sort(),[...coverage.categories].sort(),'页面的分类映射与节点覆盖分类一致');
  assert.equal(new Set(Object.values(map)).size,coverage.categories.length,'每个分类有自己的样式');
  for(const [name,cls] of Object.entries(map)){
    assert.match(page,new RegExp(`<span class="swatch ${cls}"></span><span class="name">${name}</span><span class="count" data-category-count="${name}">`),name+' 在图例中并显示节点数');
    assert.match(style,new RegExp(`\\.pano-node\\.${cls}\\s*\\{[^}]*border-left-color`),name+' 节点色条');
  }
});

test('FLOW-PANO-5: the recovery node resumes the checkpoint of its failed event: one rule on the node, no wire per step',()=>{
  // X4 is a dynamic recovery rule, not a menu of arbitrary destinations. Formal module graphs and the panorama both
  // keep the rule on X4 and do not draw one misleading wire to every business node.
  const data=panorama(),modules=JSON.parse(read('prototype/src/modules.json'));
  const rule='恢复到原失败事件记录的未完成检查点；恢复前重新校验权限、来源版本和剩余量；已成功范围不得重复执行。';
  let replaced=0;
  for(const m of modules){
    const id=key=>key.replace(/_/g,'-');
    const source=[...read(`flows/${m.flow}.mmd`).matchAll(/^\s*(\w+)\s*(?:-->|-\.->)\s*(?:\|"([^"]*)"\|)?\s*(\w+)\s*$/gm)].map(x=>({from:id(x[1]),to:id(x[3]),label:x[2]||''}));
    const business=m.nodes.map(n=>n.id),x4=`F-${m.code}-X4`;
    const fan=source.filter(e=>e.from===x4&&business.includes(e.to));
    assert.deepEqual(fan,[],m.flow+' 正式源图不把X4画成任意节点入口');
    const graph=data.modules[m.flow],node=graph.nodes.find(n=>n.id===x4);
    assert.deepEqual(node.recoveryCheckpoint,{rule,condition:'原失败事件已查明，未执行范围明确',replacedWires:0},m.flow+' X4记录动态恢复检查点规则');
    assert.deepEqual(graph.nodes.filter(n=>n.recoveryCheckpoint).map(n=>n.id),[x4],m.flow+' 只有X4是统一恢复');
    assert.deepEqual(graph.edges.filter(e=>e.from===x4&&business.includes(e.to)),[],m.flow+' 全景数据不再逐节点连线');
    const key=e=>`${e.from}>${e.to}>${e.label}`;
    assert.deepEqual(graph.edges.map(key).sort(),source.map(key).sort(),m.flow+' 正式源图连线全部保留');
    // The node table keeps X4 and the same dynamic contract, without enumerating destinations.
    assert.match(read(`flows/${m.flow}-nodes.md`),new RegExp(`^\\|${x4}\\|`,'m'),m.flow+' 节点表保留X4');
    assert.match(read(`flows/${m.flow}-nodes.md`),new RegExp(`^\\|${x4}\\|[^\\n]*原失败事件记录的未完成检查点`,'m'),m.flow+' 节点表写明动态恢复目标');
    replaced+=fan.length;
  }
  assert.equal(replaced,0,'正式源图与全景均不再保留逐节点X4返回线');
});
