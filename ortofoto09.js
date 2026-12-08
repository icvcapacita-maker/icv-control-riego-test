/* ICV Riego GPS v0.9 - Ortofoto PRIVADA. No contiene codigos, tokens ni archivos de mapa.
 * Solo descargar desde Drive por intermedio de Google Apps Script autenticado.
 * Requiere Chrome Android moderno (WebCrypto, IndexedDB, DecompressionStream deflate-raw).
 */
'use strict';
(() => {
  const MAP = Object.freeze({
    version:'mina_2711_09', size:13922507, chunks:27,
    sha256:'327e6cdab5a310b78bb3975ba2d8b23afac09c02afb20d71bb1d4c00bf69ee9e',
    minZoom:12,maxZoom:18,
    bounds:[[-26.024302060471616,-68.9036183142935],[-25.997971394796107,-68.86987611244143]],
    prefix:'mapas/mina_2711/'
  });
  const DEVICE_KEY='icv_riego_v09_device',DB_NAME='icv_riego_cartografia_privada_v09';
  const API=()=>{
    const fromPublic=String(window.ICV_RIEGO_CONFIG?.appsScriptUrl||'').trim();
    let fromOperator='';try{fromOperator=JSON.parse(localStorage.getItem('icv_riego_v1_sync_config')||'{}').url||''}catch(_){}
    const fromSupervisor=localStorage.getItem('icv_riego_v05_apiurl')||'';
    return [fromPublic,fromOperator,fromSupervisor]
      .map(x=>String(x).trim().replace(/\/+$/,''))
      .find(x=>/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(x))||'';
  };
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  function rand(){const a=crypto.getRandomValues(new Uint8Array(16));return [...a].map(x=>x.toString(16).padStart(2,'0')).join('');}
  const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
  function device(){try{const x=JSON.parse(localStorage.getItem(DEVICE_KEY)||'{}');return x&&/^[a-f0-9]{32}$/.test(x.device_id||'')&&/^[a-f0-9]{64}$/.test(x.credencial||'')?x:null}catch(_){return null;}}
  let zip=null,entries=null,loading=null,activeMapLayer=new WeakMap(),dbPromise=null;
  const update=(state,msg)=>window.dispatchEvent(new CustomEvent('icv-map-status',{detail:{state,message:msg}}));
  async function post(body){
    const url=API();if(!url)throw Error('Falta URL /exec en config-publica.js (propiedad appsScriptUrl).');
    const controller=new AbortController();const time=setTimeout(()=>controller.abort(),45000);
    try{
      // La respuesta opaca NO es confirmacion. El GET posterior comprueba ticket en servidor.
      await fetch(url,{method:'POST',mode:'no-cors',cache:'no-store',redirect:'follow',
        headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({version:1,...body}),signal:controller.signal});
    }finally{clearTimeout(time);}
  }
  async function jsonp(accion,sol,timeout=30000){
    const base=API();if(!base)throw Error('Receptor sin configurar.');
    const callback='icvAck_'+rand().slice(0,20),url=new URL(base);
    for(const [k,v] of Object.entries({accion,solicitud_id:sol,prefix:callback}))url.searchParams.set(k,String(v));
    return new Promise((resolve,reject)=>{
      const tag=document.createElement('script');let done=false;
      const cleanup=()=>{clearTimeout(timer);tag.remove();try{delete window[callback]}catch(_){window[callback]=undefined;}};
      const finish=(err,data)=>{if(done)return;done=true;cleanup();err?reject(err):resolve(data)};
      const timer=setTimeout(()=>finish(Error('El servidor de cartografia no respondio.')),timeout);
      window[callback]=data=>finish(null,data);
      tag.onerror=()=>finish(Error('No se pudo leer respuesta del servidor de cartografia.'));
      tag.src=url.toString();tag.async=true;document.head.appendChild(tag);
    });
  }
  async function answer(accion,sol,tries=5){
    for(let i=0;i<tries;i++){
      const r=await jsonp(accion,sol,accion==='mapa_parte09'?40000:14000);
      if(r&&r.pendiente){await wait(700+300*i);continue;}
      if(!r||!r.ok)throw Error((r&&(r.mensaje||r.codigo))||'Solicitud rechazada.');
      return r;
    }
    throw Error('No se recibio acuse en el servidor; reintenta sin borrar datos.');
  }
  async function activar(codigo){
    if(!API())throw Error('Falta configurar /exec en config-publica.js.');
    if(device())return device();
    const cleaned=String(codigo||'').toUpperCase().replace(/[^0-9A-F]/g,'');
    if(!/^[A-F0-9]{24}$/.test(cleaned))throw Error('El codigo tiene 24 caracteres hexadecimales.');
    let deviceId=localStorage.getItem('icv_riego_v09_deviceid');
    if(!/^[a-f0-9]{32}$/.test(deviceId||'')){deviceId=rand();localStorage.setItem('icv_riego_v09_deviceid',deviceId);}
    let pending;try{pending=JSON.parse(localStorage.getItem('icv_riego_v09_pending_activation')||'null')}catch(_){}
    const pendingValid=!!(pending&&pending.device_id===deviceId&&
      /^[a-f0-9]{32}$/.test(pending.sol||'')&&Date.now()-pending.created_at<21600000);
    if(pendingValid){
      try{
        const previous=await answer('activacion_estado09',pending.sol,2);
        if(previous.device_id===deviceId&&/^[a-f0-9]{64}$/.test(previous.credencial||'')){
          const saved={device_id:deviceId,credencial:previous.credencial,alias:previous.alias,
            fecha:new Date().toISOString()};
          localStorage.setItem(DEVICE_KEY,JSON.stringify(saved));
          localStorage.removeItem('icv_riego_v09_pending_activation');return saved;
        }
      }catch(_){/* Reintentar el MISMO nonce, sin crear otra solicitud y perder el codigo unico. */}
    }
    const sol=pendingValid?pending.sol:rand();
    localStorage.setItem('icv_riego_v09_pending_activation',JSON.stringify({sol,device_id:deviceId,created_at:Date.now()}));
    await post({accion:'activar_dispositivo09',solicitud_id:sol,device_id:deviceId,codigo:cleaned});
    const respuesta=await answer('activacion_estado09',sol);
    if(respuesta.device_id!==deviceId||!/^[a-f0-9]{64}$/.test(respuesta.credencial||''))
      throw Error('No fue posible verificar la credencial de activacion.');
    const d={device_id:deviceId,credencial:respuesta.credencial,alias:respuesta.alias,
      fecha:new Date().toISOString()};
    localStorage.setItem(DEVICE_KEY,JSON.stringify(d));
    localStorage.removeItem('icv_riego_v09_pending_activation');
    update('activado',respuesta.alias+' autorizada.');
    return d;
  }
  function openDB(){
    if(dbPromise)return dbPromise;
    dbPromise=new Promise((resolve,reject)=>{
      if(!indexedDB){reject(Error('IndexedDB no disponible'));return;}
      const r=indexedDB.open(DB_NAME,1);
      r.onupgradeneeded=()=>{const db=r.result;if(!db.objectStoreNames.contains('archives'))db.createObjectStore('archives');
        if(!db.objectStoreNames.contains('parts'))db.createObjectStore('parts');};
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('No se pudo abrir la base local.'));
    });return dbPromise;
  }
  async function idbGet(store,key){const db=await openDB();return new Promise((ok,no)=>{
    const tx=db.transaction(store,'readonly'),r=tx.objectStore(store).get(key);
    r.onsuccess=()=>ok(r.result||null);r.onerror=()=>no(r.error);
  });}
  async function idbPut(store,key,value){const db=await openDB();return new Promise((ok,no)=>{
    const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(value,key);
    tx.oncomplete=()=>ok();tx.onerror=()=>no(tx.error);
  });}
  async function idbClearParts(){const db=await openDB();return new Promise((ok,no)=>{
    const tx=db.transaction('parts','readwrite');tx.objectStore('parts').clear();
    tx.oncomplete=()=>ok();tx.onerror=()=>no(tx.error);
  });}
  function bytesFromBase64(s){const b=atob(s),a=new Uint8Array(b.length);for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return a;}
  async function onePart(i,auth){
    const sol=rand(),payload={accion:'solicitar_mapa09',solicitud_id:sol,parte:i};
    if(auth&&auth.session_id&&auth.sessionKey){
      const ts=Date.now(),data='mapa09|'+i+'|'+sol+'|'+ts;
      const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(auth.sessionKey),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      payload.session_id=auth.session_id;payload.ts=ts;
      payload.sig=hex(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(data))));
    }else{
      const d=device();if(!d)throw Error('Debe autorizar esta tablet antes de descargar el mapa.');
      payload.device_id=d.device_id;payload.credencial=d.credencial;
    }
    await post(payload);
    const res=await answer('mapa_parte09',sol);
    if(res.parte!==i||res.mapa_version!==MAP.version||typeof res.base64!=='string')
      throw Error('Parte de mapa inconsistente.');
    const bytes=bytesFromBase64(res.base64);
    if(!bytes.length||bytes.length>524288)throw Error('Parte de mapa con longitud incorrecta.');
    return bytes;
  }
  function zipIndex(buffer){
    const dv=new DataView(buffer),bytes=new Uint8Array(buffer);
    let eocd=-1;for(let i=buffer.byteLength-22;i>=Math.max(0,buffer.byteLength-65557);i--){
      if(dv.getUint32(i,true)===0x06054b50){eocd=i;break;}}
    if(eocd<0)throw Error('Archivo ZIP sin indice valido.');
    const count=dv.getUint16(eocd+10,true),offset=dv.getUint32(eocd+16,true);
    const paths=new Map();let ptr=offset;
    for(let i=0;i<count;i++){
      if(dv.getUint32(ptr,true)!==0x02014b50)throw Error('Indice ZIP incompleto.');
      const method=dv.getUint16(ptr+10,true),size=dv.getUint32(ptr+20,true),nameLen=dv.getUint16(ptr+28,true),extra=dv.getUint16(ptr+30,true),comment=dv.getUint16(ptr+32,true),loc=dv.getUint32(ptr+42,true);
      const name=new TextDecoder().decode(bytes.subarray(ptr+46,ptr+46+nameLen));
      if(dv.getUint32(loc,true)!==0x04034b50)throw Error('Entrada ZIP corrupta.');
      const start=loc+30+dv.getUint16(loc+26,true)+dv.getUint16(loc+28,true);
      paths.set(name,{method,start,size});ptr+=46+nameLen+extra+comment;
    }
    return paths;
  }
  function decodeEntry(buffer,entry){
    const bytes=new Uint8Array(buffer,entry.start,entry.size);
    if(entry.method===0)return Promise.resolve(new Blob([bytes],{type:'image/jpeg'}));
    if(entry.method!==8||typeof DecompressionStream!=='function')
      return Promise.reject(Error('Navegador no compatible con descompresion ZIP. Usa Chrome actualizado.'));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).blob();
  }
  async function setZip(buffer){
    if(buffer.byteLength!==MAP.size)throw Error('Tamano ZIP no coincide con la ortofoto privada.');
    entries=zipIndex(buffer);zip=buffer;
    update('lista','Ortofoto actualizada disponible sin conexion.');
    window.dispatchEvent(new Event('icv-map-ready'));
  }
  async function ensure(auth=null){
    if(zip)return true;
    if(loading)return loading;
    loading=(async()=>{
      try{
        const saved=await idbGet('archives',MAP.version);
        if(saved){await setZip(await saved.arrayBuffer());return true;}
        if(!navigator.onLine){update('sin_red','Sin internet. El GPS funcionara; mapa aun no descargado.');return false;}
        if(!auth&&!device()){update('sin_autorizacion','Tablet no activada.');return false;}
        if(typeof DecompressionStream!=='function')throw Error('Actualiza Chrome para mostrar mapa offline.');
        let parts=[];
        for(let i=0;i<MAP.chunks;i++){
          const k=MAP.version+':'+i;let part=await idbGet('parts',k);
          if(!part){
            let lastError=null;
            for(let attempt=0;attempt<3;attempt++){
              try{part=await onePart(i,auth);lastError=null;break;}
              catch(err){lastError=err;if(!navigator.onLine)break;await wait(800*(attempt+1));}
            }
            if(lastError)throw lastError;
            await idbPut('parts',k,part);
          }
          parts.push(part);update('descargando','Descargando mapa privado '+(i+1)+'/'+MAP.chunks+'...');
        }
        const archive=new Blob(parts,{type:'application/zip'});
        const buffer=await archive.arrayBuffer();
        const sha=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)));
        if(sha!==MAP.sha256){await idbClearParts();throw Error('El mapa no supera la verificacion SHA-256.');}
        await idbPut('archives',MAP.version,archive);await idbClearParts();
        await setZip(buffer);return true;
      }catch(err){update('error','Mapa no disponible: '+err.message);console.warn('ICV ortofoto:',err);return false;}
      finally{loading=null;}
    })();return loading;
  }
  function layer(){
    if(!window.L||!zip||!entries)return null;
    const Grid=window.L.GridLayer.extend({
      createTile(coords,done){
        const img=document.createElement('img');img.alt='';img.width=256;img.height=256;
        img.style.width='256px';img.style.height='256px';
        const path=MAP.prefix+coords.z+'/'+coords.x+'/'+coords.y+'.jpg';
        const e=entries.get(path);
        if(!e){setTimeout(()=>done(null,img),0);return img;}
        decodeEntry(zip,e).then(blob=>{
          const url=URL.createObjectURL(blob);
          img.onload=()=>{URL.revokeObjectURL(url);done(null,img);};
          img.onerror=()=>{URL.revokeObjectURL(url);done(Error('Tile invalido.'),img);};
          img.src=url;
        }).catch(err=>done(err,img));
        return img;
      }
    });
    return new Grid({tileSize:256,minZoom:MAP.minZoom,maxZoom:MAP.maxZoom,noWrap:true,
      bounds:MAP.bounds,attribution:'Ortofoto Topografia ICV (27-11), acceso autorizado'});
  }
  function attach(map){
    if(!map||!zip||!window.L)return null;
    const previous=activeMapLayer.get(map);if(previous)return previous;
    const m=layer();if(!m)return null;m.addTo(map);m.bringToBack();activeMapLayer.set(map,m);
    return m;
  }
  async function initDevice(){
    const d=device();if(d){update('activado',d.alias+' autorizada.');ensure();}
    return !!d;
  }
  window.ICV_MAP09=Object.freeze({map:MAP,device,autorizado:()=>!!device(),api:API,
    activate:activar,ensure,attach,layer,initDevice,get ready(){return !!zip;},
    get alias(){return device()?.alias||'';}});
})();
