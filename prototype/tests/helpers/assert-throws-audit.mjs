// WP-FIX F9 GOV-07: an assert.throws / assert.rejects without an expected-error argument passes on any exception,
// including a TypeError from a broken fixture, so it does not prove the business guard fired.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const testsDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

// Splits the argument list of the call starting at `open` (index of '(') at depth 0, skipping strings,
// template literals, regex literals and comments well enough for test sources.
export function callArguments(text,open){
  const args=[];let depth=0,start=open+1,i=open;
  for(;i<text.length;i++){
    const ch=text[i],prev=text[i-1];
    if(ch==='\''||ch==='"'||ch==='`'){const q=ch;i++;while(i<text.length&&text[i]!==q){if(text[i]==='\\')i++;i++;}continue;}
    if(ch==='/'&&text[i+1]==='/'){while(i<text.length&&text[i]!=='\n')i++;continue;}
    if(ch==='/'&&text[i+1]==='*'){i=text.indexOf('*/',i+2)+1;continue;}
    // A regex literal follows an operator or an opening bracket.
    if(ch==='/'&&/[(,=:!&|?{};\[]\s*$|^\s*$/.test(text.slice(Math.max(0,i-20),i).replace(/.*[\n]/,''))&&prev!=='*'){
      i++;let cls=false;while(i<text.length&&(text[i]!=='/'||cls)){if(text[i]==='\\')i++;else if(text[i]==='[')cls=true;else if(text[i]===']')cls=false;i++;}continue;}
    if('([{'.includes(ch))depth++;
    else if(')]}'.includes(ch)){depth--;if(depth===0){args.push(text.slice(start,i));break;}}
    else if(ch===','&&depth===1){args.push(text.slice(start,i));start=i+1;}
  }
  return {args:args.map(a=>a.trim()).filter((a,k,all)=>a!==''||k<all.length-1),end:i};
}

export function unmatchedThrows(dir=testsDir){
  const out=[];
  for(const name of fs.readdirSync(dir).filter(f=>f.endsWith('.mjs')).sort()){
    const file=path.join(dir,name),text=fs.readFileSync(file,'utf8');
    for(const m of text.matchAll(/\bassert\.(throws|rejects)\s*\(/g)){
      const open=m.index+m[0].length-1,{args}=callArguments(text,open);
      // A string second argument is only the failure message, not an expected error. WP-FIX AUD-1-tokens-and-tests-13:
      // a regex that matches any message (/./, /.+/, /.*/) does not name the guard either.
      if(args.length<2||/^['"`]/.test(args[1])||/^\/\.[+*]?\/[a-z]*$/.test(args[1]))out.push({file:name,line:text.slice(0,m.index).split('\n').length,call:text.slice(m.index,m.index+90).split('\n')[0]});
    }
  }
  return out;
}
