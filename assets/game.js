'use strict';
const q=id=>document.getElementById(id);
const frame=q('frame'),canvas=q('unity-canvas'),landing=q('landing');
const start=q('start'),loading=q('loading'),statusLine=q('status');
const base=new URL(document.body.dataset.build,document.baseURI);
const gameName=document.body.dataset.product;
let failed=false,started=false;
function error(text){
  if(failed)return;
  failed=true;
  frame.classList.remove('active');
  landing.hidden=false;
  loading.hidden=true;
  q('line').textContent=text;
  start.querySelector('span').textContent='重新加载';
  start.hidden=false;
}
function progress(value,text){
  if(failed)return;
  loading.querySelector('progress').value=value;
  statusLine.textContent=text;
}
function banner(message,type){
  if(type==='error'){
    console.error(message);
    error('加载未完成，请检查网络并使用新版电脑浏览器重试。');
  }else console.warn(message);
}
q('help').onclick=()=>q('how').parentElement.showModal();
if(!document.fullscreenEnabled)q('expand').hidden=true;
q('expand').onclick=async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await frame.requestFullscreen();
    canvas.focus();
  }catch{q('hint').textContent='浏览器未允许全屏，请使用 F11'}
};
if(matchMedia('(orientation:portrait)').matches)q('hint').prepend('建议横屏 · ');
const fetchFile=window.fetch.bind(window);
const downloaded=new Map();
const preloaded=new Map();
let bootstrapSize=0;
let activeTransfers=0;
const waiting=[];
async function transfer(path,signal){
  if(activeTransfers>=6)await new Promise(resolve=>waiting.push(resolve));
  else activeTransfers++;
  try{return await part(path,signal)}
  finally{
    if(waiting.length)waiting.shift()();
    else activeTransfers--;
  }
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function part(path,signal){
  for(let n=0;n<3;n++){
    const controller=new AbortController();
    const stop=()=>controller.abort();
    if(signal?.aborted)throw signal.reason;
    signal?.addEventListener('abort',stop,{once:true});
    const timeout=setTimeout(stop,120000);
    try{
      const response=await fetchFile(new URL('data/'+path,base).href,{signal:controller.signal});
      if(!response.ok||response.status===204)throw new Error(path+' HTTP '+response.status);
      const reader=response.body.getReader(),chunks=[];
      let bytes=0;
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;
        chunks.push(value);
        if(!landing.hidden){
          downloaded.set(path,bytes);
          const total=[...downloaded.values()].reduce((a,b)=>a+b,0);
          progress(Math.min(93,total/bootstrapSize*93),'正在加载游戏资源　'+(total/1048576).toFixed(1)+' / '+(bootstrapSize/1048576).toFixed(1)+' MB');
        }
      }
      return new Blob(chunks);
    }catch(e){
      if(n===2||signal?.aborted)throw e;
      await sleep(900*(n+1));
    }finally{
      clearTimeout(timeout);
      signal?.removeEventListener('abort',stop);
    }
  }
}
async function useFiles(files){
  // Download scene bundles before the Unity splash screen so slower
  // connections keep showing the progress indicator during the first load.
  const resources=Object.values(files);
  bootstrapSize=resources.reduce((sum,item)=>sum+item.transfer,0);
  const controller=new AbortController();
  try{
    await Promise.all(resources.map(async entry=>{
      const parts=await Promise.all(entry.files.map(f=>transfer(f,controller.signal)));
      const body=new Blob(parts);
      if(body.size!==entry.transfer)throw new Error('Incomplete resource');
      preloaded.set(entry,body);
    }));
  }catch(err){
    controller.abort();
    preloaded.clear();
    throw err;
  }
  progress(94,'正在初始化游戏…');
  // GitHub Pages serves the small chunks as normal static files.
  // Return the original resource types and lengths to Unity's WebGL loader.
  const entries=new Map(Object.entries(files).map(([k,v])=>[new URL(k,base).pathname,v]));
  window.fetch=async(input,options={})=>{
    const url=new URL(input instanceof Request?input.url:input,document.baseURI);
    const entry=entries.get(url.pathname);
    if(url.origin!==base.origin||!entry)return fetchFile(input,options);
    const headers={'Content-Type':entry.mime,'Content-Length':String(entry.size)};
    if(options.method==='HEAD')return new Response(null,{headers});
    let body=preloaded.get(entry);
    if(body)preloaded.delete(entry);
    else body=new Blob(await Promise.all(entry.files.map(f=>transfer(f,options.signal))));
    if(body.size!==entry.transfer)throw new Error('Incomplete file '+url.pathname);
    let stream=body.stream();
    if(entry.gzip)stream=stream.pipeThrough(new DecompressionStream('gzip'));
    const response=new Response(stream,{headers});
    Object.defineProperty(response,'url',{value:url.href});
    return response;
  };
}
start.onclick=async()=>{
  if(failed){location.reload();return}
  if(started)return;
  started=true;
  start.hidden=true;
  loading.hidden=false;
  progress(0,'检查浏览器与游戏资源…');
  try{
    if(location.protocol==='file:')return error('请通过网站地址打开，浏览器无法直接从文件夹运行 Unity。');
    if(!window.DecompressionStream||!window.WebAssembly||!document.createElement('canvas').getContext('webgl2'))
      return error('请在支持 WebGL 2 的新版 Edge 或 Chrome 中打开，并开启硬件加速。');
    const manifest=await fetchFile(new URL('files.json',base),{cache:'no-cache'});
    if(!manifest.ok)throw new Error('HTTP '+manifest.status);
    await useFiles(await manifest.json());
    await createUnityInstance(canvas,{
      dataUrl:new URL('build.data',base).href,frameworkUrl:new URL('runtime.js',base).href,codeUrl:new URL('build.wasm',base).href,
      streamingAssetsUrl:new URL('StreamingAssets',base).href,companyName:'Starcade',productName:gameName,
      productVersion:'1.0',autoSyncPersistentDataPath:true,
      cacheControl:()=>'no-store',devicePixelRatio:Math.min(1.5,devicePixelRatio||1),
      showBanner:banner
    },v=>progress(94+6*v,'正在初始化游戏…'));
    if(failed)return;
    landing.hidden=true;
    frame.classList.add('active');
    canvas.focus();
    q('hint').textContent='全屏时按 Esc 返回';
  }catch(e){
    console.error(e);
    error('加载未完成，请检查网络并使用新版电脑浏览器重试。');
  }
};
