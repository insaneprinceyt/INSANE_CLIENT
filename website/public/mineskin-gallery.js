const el = id => document.getElementById(id);

export function mineFace(url,name) {
  const face = document.createElement('span');
  face.className = 'mine-face';
  face.setAttribute('role','img');
  face.setAttribute('aria-label',name);
  for (let layer=0; layer<2; layer++) {
    const image = new Image();
    image.alt=''; image.loading='lazy'; image.decoding='async'; image.src=url;
    face.append(image);
  }
  return face;
}

export function setupMineSkinGallery(open) {
  const grid=el('mine-grid'), more=el('mine-more'), retry=el('mine-retry'), status=el('mine-status');
  let cursor=null, controller=null, timer, active=true, started=false;
  const ids=new Set(), cursors=new Set();
  const observer=typeof IntersectionObserver==='function' ? new IntersectionObserver(entries=>{
    if(entries.some(e=>e.isIntersecting) && !more.hidden && !more.disabled) load();
  }) : null;

  function card(skin) {
    const button=document.createElement('button'); button.className='card';
    button.setAttribute('aria-haspopup','dialog');
    const stage=document.createElement('span'); stage.className='swatch';
    stage.append(mineFace(skin.textureUrl,skin.name));
    const name=document.createElement('strong'); name.className='caption'; name.textContent=skin.name;
    button.append(stage,name); button.addEventListener('click',()=>open(skin));
    return button;
  }
  async function load() {
    if(!active || controller || (started && !cursor)) return;
    const run=controller=new AbortController();
    observer?.unobserve(more); more.disabled=true; retry.hidden=true;
    const params=new URLSearchParams();
    if(cursor) params.set('after',cursor);
    const filter=el('mine-query').value.trim();
    if(filter) params.set('filter',filter);
    status.textContent='Loading MineSkin…';
    try {
      const reply=await fetch('/api/skins/mineskin?'+params,{signal:run.signal});
      const data=await reply.json();
      if(!reply.ok) throw Error(data.error || 'MineSkin could not load.');
      if(run.signal.aborted) return;
      for (const skin of data.skins) {
        if(ids.has(skin.id)) continue;
        ids.add(skin.id); grid.append(card(skin));
      }
      started=true;
      cursor=data.next && !cursors.has(data.next) ? data.next : null;
      if(cursor) cursors.add(cursor);
      more.hidden=!cursor;
      status.textContent=ids.size ? ids.size+' public skins loaded' : 'No matching public skins.';
    } catch(e) {
      if(run.signal.aborted) return;
      status.textContent=e.message || 'MineSkin could not load.';
      more.hidden=true; retry.hidden=false;
    } finally {
      if(controller===run) {
        controller=null; more.disabled=false;
        if(active && !more.hidden) observer?.observe(more);
      }
    }
  }
  function cancel() {
    clearTimeout(timer); controller?.abort(); controller=null; observer?.unobserve(more);
  }
  function reset() {
    cancel(); cursor=null; started=false; ids.clear(); cursors.clear(); grid.replaceChildren();
    more.hidden=retry.hidden=true; status.textContent='';
  }
  function switchSource(mine) {
    active=mine; el('mine-gallery').hidden=!mine; el('insane-gallery').hidden=mine;
    el('source-mine').setAttribute('aria-pressed',String(mine));
    el('source-insane').setAttribute('aria-pressed',String(!mine));
    if(!mine) { cancel(); more.disabled=false; }
    else if(!started) load();
    else if(!more.hidden) observer?.observe(more);
  }
  el('source-mine').addEventListener('click',()=>switchSource(true));
  el('source-insane').addEventListener('click',()=>switchSource(false));
  el('mine-query').addEventListener('input',()=>{reset();timer=setTimeout(load,350);});
  more.addEventListener('click',load); retry.addEventListener('click',load);
  load();
}
