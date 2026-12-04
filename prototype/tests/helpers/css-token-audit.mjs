// WP-FIX F9 (F10 merged): finds visual values written by hand instead of coming from design-system/tokens.json.
// The rules below are the policy. A value is hand-written when the page source states a colour, a length,
// a font weight, a line height, a stacking order, a duration or a shadow itself. Layout keywords, 0, percentages,
// viewport units, fr units, grid line numbers, flex factors and token references (var(--cb-*), tokens.*) are allowed.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const prototypeRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const repoRoot=path.resolve(prototypeRoot,'..');

// Every page source that renders: the stylesheet source, all JSX (app, gallery, design-system theme) and
// UI modules that hand style values to components.
export function auditedFiles(){
  const out=[path.join(prototypeRoot,'src/style.source.css'),path.join(repoRoot,'design-system/theme.jsx')];
  const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())walk(full);else if(/\.(jsx|mjs|js)$/.test(entry.name))out.push(full);}};
  walk(path.join(prototypeRoot,'src'));
  return out;
}

const NAMED_COLOURS='white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|brown|silver|navy|teal|maroon|olive|lime|aqua|fuchsia';
const COLOUR=new RegExp(String.raw`#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(|(?<![-\w])(?:${NAMED_COLOURS})(?![-\w])`);
const LENGTH=/(?<![-\w.])-?\d*\.?\d+(?:px|rem|em|ch|pt|vmin|vmax)\b/;
const DURATION=/(?<![-\w.])\d*\.?\d+m?s\b/;
const UNITLESS_PROPS=new Set(['font-weight','line-height','z-index','opacity']);

const lineOf=(text,index)=>text.slice(0,index).split('\n').length;

export function auditCss(text,file){
  const findings=[];
  const clean=text.replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' '));
  // Declarations live inside braces; selectors and @media preludes are not values.
  const decl=/([{;]\s*)([-a-z]+)\s*:\s*([^;{}]+)/g;
  for(const m of clean.matchAll(decl)){
    const prop=m[2],value=m[3].replace(/!important/,'').trim(),at=lineOf(clean,m.index+m[1].length);
    const values=value.replace(/var\(--cb-[-a-z0-9]+\)/g,'');
    const flag=reason=>findings.push({file,line:at,value:`${prop}:${value}`,reason});
    if(COLOUR.test(values))flag('colour literal');
    if(LENGTH.test(values))flag('length literal');
    if(/^(transition|animation)/.test(prop)&&DURATION.test(values)&&!/^0m?s$/.test(values))flag('duration literal');
    if(UNITLESS_PROPS.has(prop)&&/(?<![-\w])\d*\.?\d+(?![\w%])/.test(values)&&!/^0$/.test(values))flag(`${prop} literal`);
    if(prop==='box-shadow'&&values.trim()&&values.trim()!=='none')flag('shadow literal');
  }
  return findings;
}

// Style object keys whose numeric value is a CSS length (React appends px) or a visual scale value.
const STYLE_KEYS='width|height|minWidth|maxWidth|minHeight|maxHeight|margin|marginTop|marginBottom|marginLeft|marginRight|marginInline|marginBlock|marginInlineStart|marginInlineEnd|padding|paddingTop|paddingBottom|paddingLeft|paddingRight|paddingInline|paddingBlock|gap|rowGap|columnGap|fontSize|lineHeight|borderRadius|borderWidth|zIndex|top|left|right|bottom|inset|fontWeight|flexBasis|letterSpacing|outlineOffset|outlineWidth|opacity';
const STYLE_NUMBER=new RegExp(String.raw`(?<![\w.$])(${STYLE_KEYS})\s*:\s*(-?\d*\.?\d+)(?![\w.])`,'g');
// JSX props that take pixels or a visual scale: overlay sizes, table scroll width, spacing, SVG text size and shape radius.
const JSX_NUMBER=/\b(width|height|size|gutter|fontSize|strokeWidth|rx|ry|r|minWidth|maxWidth)=(?:\{\s*(-?\d*\.?\d+)\s*\}|"(-?\d*\.?\d+)")/g;
const SCROLL_NUMBER=/\bscroll=\{\{[^}]*?\b[xy]\s*:\s*(\d+)/g;
// Numeric constants named after a visual dimension, e.g. `const width=640,left=70` in a chart.
const DIMENSION_CONST=/(?<![\w.$])(width|height|left|right|top|bottom|barWidth|fontSize|radius)\s*=\s*(\d*\.?\d+)(?![\w.])/g;
const STRING_LITERAL=/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g;

function stripComments(text){
  return text.replace(/\/\*[\s\S]*?\*\//g,m=>m.replace(/[^\n]/g,' ')).replace(/(^|[^:\\'"`])\/\/[^\n]*/g,(m,p)=>p+' '.repeat(m.length-p.length));
}

export function auditScript(text,file){
  const findings=[];
  const clean=stripComments(text);
  const add=(index,value,reason)=>findings.push({file,line:lineOf(clean,index),value,reason});
  for(const m of clean.matchAll(STYLE_NUMBER))if(Number(m[2])!==0)add(m.index,m[0],'style number literal');
  for(const m of clean.matchAll(JSX_NUMBER)){const n=m[2]??m[3];if(Number(n)!==0)add(m.index,m[0],'JSX size literal');}
  for(const m of clean.matchAll(SCROLL_NUMBER))add(m.index,m[0],'table scroll width literal');
  if(/\.jsx$/.test(file))for(const m of clean.matchAll(DIMENSION_CONST))add(m.index,m[0],'dimension constant literal');
  for(const m of clean.matchAll(STRING_LITERAL)){
    const s=m[2];
    // Only strings that look like CSS values: a colour, or a length/duration standing alone or in a CSS list.
    if(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/.test(s)&&!/^#\S*[^0-9a-fA-F\s]/.test(s))add(m.index,m[0],'colour literal');
    else if(/^\s*(?:-?\d*\.?\d+(?:px|rem|em|ch|pt)\b\s*)+(?:\s+(?:-?\d*\.?\d+(?:px|rem|em|ch|pt)|0)\b)*\s*$/.test(s)||/(?:^|[\s(,])-?\d*\.?\d+(?:px|rem|em)\b/.test(s)&&/^[\d\s.a-z%(),+*\/-]+$/.test(s))add(m.index,m[0],'length literal');
  }
  return findings;
}

export function auditAll(){
  const findings=[];
  for(const file of auditedFiles()){
    const text=fs.readFileSync(file,'utf8'),rel=path.relative(repoRoot,file);
    findings.push(...(file.endsWith('.css')?auditCss(text,rel):auditScript(text,rel)));
  }
  return findings;
}

// tokens.<group>.<key> references must resolve, otherwise the component silently gets `undefined`.
export function unresolvedTokenReferences(){
  const tokens=JSON.parse(fs.readFileSync(path.join(repoRoot,'design-system/tokens.json'),'utf8'));
  const missing=[];
  for(const file of auditedFiles().filter(f=>!f.endsWith('.css'))){
    const text=stripComments(fs.readFileSync(file,'utf8'));
    for(const m of text.matchAll(/\btokens\.([a-zA-Z]+)\.([a-zA-Z0-9]+)\b/g)){
      if(!(m[1] in tokens)||!(m[2] in tokens[m[1]]))missing.push({file:path.relative(repoRoot,file),line:lineOf(text,m.index),value:m[0]});
    }
    for(const m of text.matchAll(/\btokens\.([a-zA-Z]+)\[['"]([^'"]+)['"]\]/g)){
      if(!(m[1] in tokens)||!(m[2] in tokens[m[1]]))missing.push({file:path.relative(repoRoot,file),line:lineOf(text,m.index),value:m[0]});
    }
  }
  return missing;
}

// var(--cb-*) references in the stylesheet and JSX must be generated by tokens.css.
export function unresolvedCssVariables(){
  const generated=new Set([...fs.readFileSync(path.join(repoRoot,'design-system/tokens.css'),'utf8').matchAll(/--cb-[-a-z0-9]+(?=:)/g)].map(m=>m[0]));
  const missing=[];
  for(const file of auditedFiles()){
    const text=fs.readFileSync(file,'utf8');
    for(const m of text.matchAll(/var\((--cb-[-a-z0-9]+)\)/g))if(!generated.has(m[1]))missing.push({file:path.relative(repoRoot,file),line:lineOf(text,m.index),value:m[1]});
  }
  return missing;
}
