// In-memory stand-ins for the browser storage the page uses (WP-FIX F3 STATE-06 / STATE-08): IndexedDB with the subset
// src/adapters/storage.mjs calls, a Web Storage object and a BroadcastChannel. Values are structured-cloned like the
// browser does, so a test sees exactly what would be stored.
const later=fn=>setTimeout(fn,0);

function request(run){
  const r={result:undefined,error:null,onsuccess:null,onerror:null};
  r.run=()=>{try{r.result=run();r.onsuccess?.({target:r});}catch(error){r.error=error;r.onerror?.({target:r});}};
  return r;
}

export function fakeIndexedDB(){
  const databases=new Map(),log=[];
  function database(name){
    if(!databases.has(name))databases.set(name,new Map());
    const stores=databases.get(name);
    return {
      objectStoreNames:{contains:key=>stores.has(key)},
      createObjectStore(key){stores.set(key,new Map());},
      close(){},
      transaction(storeName,mode){
        const data=stores.get(storeName),pending=new Map();let aborted=false,done=false;
        const queue=[];const tx={oncomplete:null,onabort:null,error:null,
          abort(){aborted=true;},
          objectStore(){return {
            get(key){const r=request(()=>structuredClone(pending.has(key)?pending.get(key):data.get(key)));queue.push(r);return r;},
            count(key){const r=request(()=>(pending.has(key)?pending.get(key)!==undefined:data.has(key))?1:0);queue.push(r);return r;},
            put(value,key){if(mode!=='readwrite')throw Error('ReadOnlyError');const copy=structuredClone(value);const r=request(()=>{pending.set(key,copy);return key;});queue.push(r);later(drain);return r;},
            delete(key){if(mode!=='readwrite')throw Error('ReadOnlyError');const r=request(()=>{pending.set(key,undefined);});queue.push(r);later(drain);return r;},
          };}};
        function drain(){
          if(done)return;
          while(queue.length&&!aborted)queue.shift().run();
          if(queue.length&&!aborted){later(drain);return;}
          done=true;
          if(aborted){tx.onabort?.();return;}
          for(const [key,value] of pending){if(value===undefined)data.delete(key);else data.set(key,value);log.push({store:storeName,key,op:value===undefined?'delete':'put'});}
          tx.oncomplete?.();
        }
        later(drain);return tx;
      },
    };
  }
  return {
    log,
    raw:(name,store)=>databases.get(name)?.get(store),
    open(name){
      const r={result:null,error:null,onsuccess:null,onerror:null,onupgradeneeded:null,onblocked:null};
      later(()=>{const fresh=!databases.has(name);r.result=database(name);if(fresh)r.onupgradeneeded?.();r.onsuccess?.();});
      return r;
    },
  };
}

export function fakeWebStorage({failWrites=false,failReads=false}={}){
  const data=new Map(),writes=[];
  const fail=()=>{const e=new Error('The quota has been exceeded.');e.name='QuotaExceededError';throw e;};
  const store={
    writes,
    getItem(key){if(failReads){const e=new Error('Access is denied for this document.');e.name='SecurityError';throw e;}return data.has(key)?data.get(key):null;},
    setItem(key,value){writes.push(key);if(failWrites)fail();data.set(key,String(value));},
    removeItem(key){data.delete(key);},
    key(index){return [...data.keys()][index]??null;},
    get length(){return data.size;},
  };
  return new Proxy(store,{ownKeys:()=>[...data.keys()],getOwnPropertyDescriptor:(target,key)=>data.has(key)?{enumerable:true,configurable:true,value:data.get(key)}:Object.getOwnPropertyDescriptor(target,key)});
}

export function fakeBroadcastChannel(){
  const messages=[];
  class Channel{constructor(name){this.name=name;this.listeners=new Set();}postMessage(data){messages.push({name:this.name,data});}addEventListener(type,fn){if(type==='message')this.listeners.add(fn);}removeEventListener(type,fn){this.listeners.delete(fn);}}
  return {Channel,messages};
}

// Installs the fakes as browser globals and returns them; the storage adapter must be imported afterwards so that
// its module-level connection uses them.
export function installBrowserStorage(options={}){
  const indexedDB=fakeIndexedDB(),localStorage=fakeWebStorage(options.local),sessionStorage=fakeWebStorage(options.session),channel=fakeBroadcastChannel();
  Object.assign(globalThis,{indexedDB,localStorage,sessionStorage,BroadcastChannel:channel.Channel});
  globalThis.window??={addEventListener(){},removeEventListener(){}};
  return {indexedDB,localStorage,sessionStorage,channel};
}
