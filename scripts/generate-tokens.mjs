import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const url=new URL('../design-system/',import.meta.url);
const kebab=s=>s.replace(/([a-z0-9])([A-Z])/g,'$1-$2').toLowerCase();
const unit=(k,v)=>typeof v==='number'&&!['fontWeightStrong','lineHeight'].includes(k)?v+'px':v;
// WP-FIX F9: the generation is a pure function so a test can prove the committed CSS is what tokens.json produces.
export function generateTokenFiles(){
  const t=JSON.parse(fs.readFileSync(new URL('tokens.json',url),'utf8'));
  const lines=[...Object.entries(t.token).filter(([k])=>k!=='motion'),...Object.entries(t.layout)].map(([k,v])=>`  --cb-${kebab(k)}: ${unit(k,v)};`);
  lines.push(...Object.entries(t.css||{}).map(([k,v])=>`  --cb-${k}: ${v};`));
  const tokensCss='/* GENERATED from tokens.json; npm run tokens */\n:root {\n'+lines.join('\n')+'\n}\n';
  const responsive={MOBILE:t.layout.breakpointMobile,TABLET:t.layout.breakpoint,DESKTOP:t.layout.breakpointDesktop};
  let source=fs.readFileSync(new URL('../prototype/src/style.source.css',url),'utf8');
  source=source.replace(/__CB_(MOBILE|TABLET|DESKTOP)__/g,(_,key)=>responsive[key]+'px');
  return {tokensCss,styleCss:'/* GENERATED from style.source.css + tokens.json; npm run tokens */\n'+source};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const {tokensCss,styleCss}=generateTokenFiles();
  fs.writeFileSync(new URL('tokens.css',url),tokensCss);
  fs.writeFileSync(new URL('../prototype/src/style.css',url),styleCss);
  if(fs.existsSync(new URL('../flows/',url)))fs.writeFileSync(new URL('../flows/tokens.css',url),tokensCss);
  console.log('Theme, responsive stylesheet and standalone flow tokens generated');
}
