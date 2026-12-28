import {mineFace} from './mineskin-gallery.js';
const el = id => document.getElementById(id);
const base = '/assets/wardrobe/';
const pageSize = 12;
const previewUrl = skin => base+skin.id+'-preview.png';

export function matchesSkin(skin, style, query) {
  const text = (skin.name+' '+skin.category+' '+skin.model).toLowerCase();
  return (style === 'All' || skin.category === style) && query.trim().toLowerCase().split(/\s+/).every(word=>text.includes(word));
}

export function setupGallery({signedIn, signIn, save}) {
  const dialog = el('detail');
  const wear = el('wear');
  let catalog = [], style = 'All', limit = pageSize, selected, afterLogin, saving = false;

  function showSkin(skin) {
    selected = skin;
    el('stage').style.setProperty('--tone',skin.color || '#813941');
    const remote = skin.source === 'MineSkin';
    el('portrait').hidden = remote;
    el('mine-portrait').hidden = !remote;
    el('mine-original').hidden = !remote;
    if (remote) {
      el('mine-portrait').replaceChildren(mineFace(skin.textureUrl,skin.name));
      el('mine-original').href='https://mineskin.org/'+skin.id;
    } else {
      el('mine-portrait').replaceChildren();
      el('portrait').src = previewUrl(skin);
    }
    el('skin-name').textContent = skin.name;
    el('skin-type').textContent = remote ? 'MineSkin' : skin.category+' · '+skin.model+' arms';
    el('selection-status').textContent = '';
    wear.textContent = signedIn() ? 'Use skin' : 'Sign in to use skin';
    wear.disabled = false;
    if (!dialog.open) dialog.showModal();
  }

  function card(skin, position) {
    const button = document.createElement('button');
    button.className = 'card';
    button.style.setProperty('--tone',skin.color);
    button.setAttribute('aria-haspopup','dialog');
    const stage = document.createElement('span'); stage.className = 'swatch';
    const img = new Image(148,192); img.alt = ''; img.decoding = 'async';
    img.loading = position < 6 ? 'eager' : 'lazy'; img.src = previewUrl(skin);
    stage.append(img);
    const caption = document.createElement('span'); caption.className = 'caption';
    const name = document.createElement('strong'); name.textContent = skin.name;
    const model = document.createElement('small'); model.textContent = skin.category+' · '+skin.model;
    caption.append(name,model); button.append(stage,caption);
    button.addEventListener('click',()=>showSkin(skin));
    return button;
  }

  function render(append = false) {
    const matches = catalog.filter(skin=>matchesSkin(skin,style,el('search').value));
    const grid = el('grid');
    if (!append) grid.replaceChildren();
    const start = grid.children.length;
    grid.append(...matches.slice(start,limit).map((skin,i)=>card(skin,start+i)));
    el('matches').textContent = matches.length ? grid.children.length+' of '+matches.length+' skins' : 'No matching skins. Try another name or style.';
    el('more').hidden = grid.children.length >= matches.length;
    if (append && grid.children[start]) grid.children[start].focus({preventScroll:true});
  }
  async function load() {
    el('retry').hidden = true; el('matches').textContent = 'Loading skins…';
    try {
      const res = await fetch(base+'catalog.json');
      if (!res.ok) throw Error();
      catalog = await res.json();
      const filters = el('filters');
      for (const name of ['All',...new Set(catalog.map(s=>s.category))]) {
        const button = document.createElement('button'); button.textContent = name;
        button.setAttribute('aria-pressed',String(name === style));
        button.addEventListener('click',()=>{
          style=name; limit=pageSize;
          for (const chip of filters.children) chip.setAttribute('aria-pressed',String(chip===button));
          render();
        });
        filters.append(button);
      }
      render();
    } catch {
      el('matches').textContent = 'The skin gallery could not load.'; el('retry').hidden = false;
    }
  }
  el('search').addEventListener('input',()=>{ limit=pageSize; if(catalog.length) render(); });
  el('more').addEventListener('click',()=>{ limit+=pageSize; render(true); });
  el('retry').addEventListener('click',load);
  el('dismiss').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('cancel',event=>{ if(saving) event.preventDefault(); });
  wear.addEventListener('click', async ()=>{
    if (!selected || saving) return;
    if (!signedIn()) {
      afterLogin=selected; dialog.close(); signIn(); return;
    }
    const skin=selected;
    saving=true; wear.disabled=true; el('dismiss').disabled=true;
    el('selection-status').textContent='Saving skin…';
    try {
      await save(skin.textureUrl || base+skin.id+'.png',skin.name);
      el('selection-status').textContent='Saved. Your linked launcher will sync when you open it.';
      wear.textContent='Skin saved';
    } catch(error) {
      el('selection-status').textContent=error.message;
      wear.textContent=signedIn() ? 'Try again' : 'Sign in to use skin'; wear.disabled=false;
    } finally {saving=false;el('dismiss').disabled=false;}
  });
  load();
  return {open:showSkin, signedIn() {
    if (afterLogin) {
      const skin=afterLogin; afterLogin=null; showSkin(skin);
    } else if (dialog.open && selected) showSkin(selected);
  }};
}
