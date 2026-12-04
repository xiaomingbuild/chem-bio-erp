// WP-FIX F9 GOV-04: every piece of evidence a node in flows/节点覆盖分类.json cites must exist in the current code.
// A cited test must be a test that the suite defines (literal titles and titles built from a loop variable),
// a cited page label must be text the pages render, and a cited function must be defined in prototype/src.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const prototype=path.join(repoRoot,'prototype');
export const coveragePath=path.join(repoRoot,'flows/节点覆盖分类.json');
export const readCoverage=()=>JSON.parse(fs.readFileSync(coveragePath,'utf8'));

const walk=(dir,pattern,out=[])=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())walk(full,pattern,out);else if(pattern.test(entry.name))out.push(full);}return out;};
let srcCache;
export function sourceText(){return srcCache??=walk(path.join(prototype,'src'),/\.(jsx|mjs|js|json)$/).map(f=>fs.readFileSync(f,'utf8')).join('\n');}

const unescape=s=>s.replace(/\\(.)/g,'$1');
const escapeRe=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// Reads the title expression of each test(...) call: string literals joined by + with identifiers, or a template literal.
function titlePatterns(text){
  const out=[];
  for(const m of text.matchAll(/\btest(?:\.todo|\.skip|\.only)?\s*\(\s*/g)){
    let i=m.index+m[0].length,parts=[],ok=true;
    while(i<text.length){
      const ch=text[i];
      if(ch==='\''||ch==='"'){let j=i+1;while(j<text.length&&text[j]!==ch){if(text[j]==='\\')j++;j++;}parts.push({lit:unescape(text.slice(i+1,j))});i=j+1;}
      else if(ch==='`'){let j=i+1;while(j<text.length&&text[j]!=='`'){if(text[j]==='\\')j++;j++;}const raw=text.slice(i+1,j);raw.split(/\$\{[^}]*\}/).forEach((piece,k)=>{if(k)parts.push({any:true});parts.push({lit:unescape(piece)});});i=j+1;}
      else if(/[A-Za-z_$]/.test(ch)){let j=i;while(j<text.length&&/[\w$.[\]]/.test(text[j]))j++;parts.push({any:true});i=j;}
      else{ok=false;break;}
      while(/\s/.test(text[i]))i++;
      if(text[i]==='+'){i++;while(/\s/.test(text[i]))i++;continue;}
      break;
    }
    if(ok&&parts.length)out.push(new RegExp('^'+parts.map(p=>p.any?'.+?':escapeRe(p.lit)).join('')+'$'));
  }
  return out;
}
const titleCache=new Map();
export function testDefines(file,title){
  if(!titleCache.has(file))titleCache.set(file,fs.existsSync(file)?titlePatterns(fs.readFileSync(file,'utf8')):null);
  const patterns=titleCache.get(file);
  return patterns?patterns.some(re=>re.test(title)):null;
}
export function resolveTestFile(reference){
  const relative=reference.trim().replace(/^prototype\//,'').replace(/^tests\//,'');
  return path.join(prototype,'tests',relative);
}

const modules=()=>JSON.parse(fs.readFileSync(path.join(prototype,'src/modules.json'),'utf8'));
// Page labels the node cites: text in '…', 「…」 or 『…』 quotes inside evidence.ui.
export function uiLabels(ui){return [...String(ui||'').matchAll(/'([^'\n]{2,40})'|「([^」\n]{2,40})」|『([^』\n]{2,40})』/g)].map(m=>m[1]||m[2]||m[3]);}
export function uiLabelExists(label){
  const src=sourceText();
  if(src.includes(label))return true;
  // 「批准 / 驳回」 names two buttons; each must exist.
  if(label.includes('/'))return label.split('/').map(s=>s.trim()).filter(Boolean).every(part=>part!==label&&uiLabelExists(part));
  // The list page renders 新建{module name} for every module.
  const created=label.match(/^新建(.+)$/);
  return Boolean(created&&modules().some(m=>m.name===created[1]));
}
// Functions and fields the node cites: camelCase identifiers in evidence.domain must occur in prototype/src.
export function domainFunctions(domain){return [...new Set([...String(domain||'').matchAll(/\b([a-z][a-z0-9]*[A-Z][A-Za-z0-9]*)\b/g)].map(m=>m[1]))];}
export function functionDefined(name){return new RegExp(String.raw`(?<![\w$])${name}(?![\w$])`).test(sourceText());}

export function brokenEvidence(coverage=readCoverage()){
  const broken=[];
  for(const node of coverage.nodes){
    for(const reference of node.evidence?.tests||[]){
      const m=reference.match(/^([^:]+\.test\.mjs):\s*(.+)$/);
      if(!m){broken.push({node:node.node,kind:'test reference format',value:reference});continue;}
      const found=testDefines(resolveTestFile(m[1]),m[2].trim());
      if(found===null)broken.push({node:node.node,kind:'test file missing',value:reference});
      else if(!found)broken.push({node:node.node,kind:'test title missing',value:reference});
    }
    for(const label of uiLabels(node.evidence?.ui))if(!uiLabelExists(label))broken.push({node:node.node,kind:'page label missing',value:label});
    for(const name of domainFunctions(node.evidence?.domain))if(!functionDefined(name))broken.push({node:node.node,kind:'function missing',value:name});
  }
  return broken;
}

// The 原文 column of each flows/F-<module>-nodes.md row is the requirement section the node implements.
export function requirementSectionsFromFlows(){
  const sections=new Map();
  for(const file of fs.readdirSync(path.join(repoRoot,'flows')).filter(f=>/^F-[A-Z0-9]+-nodes\.md$/.test(f))){
    const lines=fs.readFileSync(path.join(repoRoot,'flows',file),'utf8').split('\n');
    const header=lines.find(l=>l.startsWith('|节点ID|'));if(!header)continue;
    const columns=header.split('|').map(s=>s.trim()),at=columns.indexOf('原文');
    // Only the node table itself: later tables (edges, recovery) also start rows with a node id.
    for(const line of lines.slice(lines.indexOf(header)+2)){if(!line.startsWith('|'))break;const cells=line.split('|').map(s=>s.trim());if(/^F-[A-Z0-9]+-N\d{2}$/.test(cells[1]||'')&&!sections.has(cells[1]))sections.set(cells[1],cells[at]);}
  }
  return sections;
}
