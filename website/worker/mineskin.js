import {upstream, validateSkinPng} from './java-skin.js';

const base = '/api/skins/mineskin';
const host = 'https://api.mineskin.org/v2/skins';
const idPattern = /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const hashPattern = /^[a-f0-9]{32,64}$/i;
const ua = 'INSANE-CLIENT/1.0 (+https://insane.insanehost.qzz.io)';
const id = value => typeof value === 'string' && idPattern.test(value) ? value.replaceAll('-','').toLowerCase() : null;
const error = (status,message) => Object.assign(new Error(message),{status});

export async function mineSkin(request, fetcher = fetch) {
  if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
  const url = new URL(request.url);
  const send = (bytes, type, ttl, status=200) => new Response(request.method==='HEAD'?null:bytes,{
    status, headers:{'Content-Type':type,'Cache-Control':ttl?'public, max-age='+ttl:'no-store',
      'X-Content-Type-Options':'nosniff',...(status===429?{'Retry-After':'60'}:{})}});
  const json = data => send(JSON.stringify(data),'application/json',300);
  const get = (address,max) => upstream(address,max,(u,init)=>fetcher(u,{...init,headers:{'User-Agent':ua}}));
  try {
    if (url.pathname===base) {
      const after=url.searchParams.get('after'), filter=(url.searchParams.get('filter')||'').trim();
      if (after!==null && !id(after)) throw error(400,'Invalid page cursor.');
      if (filter && !/^[a-zA-Z0-9_ -]{1,32}$/.test(filter)) throw error(400,'Search using up to 32 letters, numbers, spaces, hyphens or underscores.');
      const params=new URLSearchParams({size:'24'});
      if (after) params.set('after',id(after));
      if (filter) params.set('filter',filter);
      const data=JSON.parse(new TextDecoder().decode(await get(host+'?'+params,96*1024)));
      if (!Array.isArray(data.skins) || data.success===false) throw error(502,'Invalid MineSkin gallery response.');
      const skins=[];
      for (const skin of data.skins) {
        const uuid=id(skin?.uuid);
        if (!uuid || (skin.visibility && skin.visibility!=='public')) continue;
        const hash=typeof skin.texture==='string' && hashPattern.test(skin.texture)?skin.texture.toLowerCase():null;
        skins.push({id:uuid,name:typeof skin.name==='string' && skin.name.trim()?skin.name.trim().slice(0,80):'Skin '+uuid.slice(0,8),
          source:'MineSkin',textureUrl:base+'/'+(hash?'texture/'+hash:'skin/'+uuid)+'.png'});
      }
      let next=id(data.pagination?.next?.after);
      if (!next && typeof data.links?.next==='string') {
        next=id(new URL(data.links.next,host).searchParams.get('after'));
      }
      if (!data.skins.length || next===id(after) || data.warnings?.some(w=>w.code==='anchor_not_found')) next=null;
      return json({skins,next});
    }
    const match=/^\/api\/skins\/mineskin\/(texture|skin)\/([a-f0-9]{32,64})\.png$/i.exec(url.pathname);
    if (!match) throw error(404,'Unknown gallery endpoint.');
    let hash=match[2];
    if (match[1]==='skin') {
      if (!id(hash)) throw error(404,'Unknown skin.');
      const {skin}=JSON.parse(new TextDecoder().decode(await get(host+'/'+hash,32*1024)));
      if (skin?.visibility!=='public' || id(skin.uuid)!==hash.toLowerCase()) throw error(404,'Public skin not found.');
      hash=skin.texture?.hash?.skin;
      if (typeof hash!=='string' || !hashPattern.test(hash)) throw error(502,'Missing skin texture.');
    }
    const png=await get('https://textures.minecraft.net/texture/'+hash,128*1024);
    validateSkinPng(png);
    return send(png,'image/png',3600);
  } catch(e) {
    const status=[400,404,429,502].includes(e.status)?e.status:502;
    const message=status===400?e.message:status===404?'Skin not found.':status===429?'MineSkin is busy. Wait a minute and retry.':'MineSkin could not load. Try again.';
    return send(JSON.stringify({error:message}),'application/json',0,status);
  }
}
