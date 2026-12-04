import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dst=path.join(root,'prototype/public/review');
// Solution materials are optional and stay outside the prototype repository.
for(const name of ['flows','coverage']){
  const source=path.join(root,name);
  if(fs.existsSync(source)){
    fs.mkdirSync(dst,{recursive:true});
    fs.cpSync(source,path.join(dst,name),{recursive:true,filter:p=>!p.includes('__pycache__')});
  }
}
