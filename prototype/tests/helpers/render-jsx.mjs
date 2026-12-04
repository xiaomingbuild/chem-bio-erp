// WP-FIX F7c: bundles one page component (with its src imports) and renders it on the server, recording console errors
// such as React key warnings. Libraries stay external and load from node_modules exactly as the page uses them.
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const external=['react','react-dom','antd','dayjs','@ant-design/icons','react/jsx-runtime'];
const loaded=new Map();
export function loadComponent(relative){
  const entry=new URL('../../src/'+relative,import.meta.url).pathname;
  if(loaded.has(entry))return loaded.get(entry);
  const {buildSync}=require('esbuild');
  const out=buildSync({entryPoints:[entry],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',external,loader:{'.css':'empty'},logLevel:'silent'});
  const mod={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,mod,mod.exports);
  loaded.set(entry,mod.exports);return mod.exports;
}
export function renderComponent(component,props){
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const errors=[],original=console.error;console.error=(...args)=>errors.push(args.map(String).join(' '));
  try{return {html:renderToStaticMarkup(React.createElement(component,props)),errors};}finally{console.error=original;}
}
