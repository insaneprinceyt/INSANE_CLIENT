import {setupMineSkinGallery} from './mineskin-gallery.js';
import {setupGallery} from './skin-gallery.js';
const el = id => document.getElementById(id);
const challenge = new URLSearchParams(location.hash.slice(1)).get('launcher');
const linking = /^[A-Za-z0-9_-]{43}$/.test(challenge || '');
el('return').addEventListener('click', () => history.replaceState(null,'',location.pathname));
let credential, pending, saved, epoch = 0, ready = false, busy = false;
const status = message => { el('status').textContent = message; };

function reset() {
  epoch++;
  ready = false;
  credential = pending = saved = null;
  el('account').hidden = el('face').hidden = el('return').hidden = true;
  el('empty').hidden = el('login').hidden = false;
  el('save').disabled = true;
  el('file').value = '';
  el('link').hidden = false;
  el('return').removeAttribute('href');
}
async function api(path, method = 'GET', body, type) {
  const session = credential;
  const headers = {Authorization:'Bearer '+session};
  if (type) headers['Content-Type'] = type;
  const res = await fetch('/api/wardrobe/'+path,{method,headers,body,cache:'no-store',redirect:'error'});
  if (credential !== session) throw Error('Your sign-in changed. Try again.');
  if (!res.ok) {
    if (res.status === 401) reset();
    throw Error((await res.json()).error || 'Try again.');
  }
  return res;
}
async function pixels(blob) {
  if (blob.size > 512*1024) throw Error('Choose a skin PNG smaller than 512 KiB.');
  const h = new DataView(await blob.slice(0,24).arrayBuffer());
  if (h.byteLength < 24 || h.getUint32(0) !== 0x89504e47 || h.getUint32(4) !== 0x0d0a1a0a ||
      h.getUint32(12) !== 0x49484452 || h.getUint32(16) !== 64 || ![32,64].includes(h.getUint32(20)))
    throw Error('Choose a 64×64 or 64×32 Minecraft PNG.');
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap,0,0);
    return ctx.getImageData(0,0,canvas.width,canvas.height);
  } finally { bitmap.close(); }
}
function preview(image) {
  el('face').hidden = !image; el('empty').hidden = !!image;
  if (!image) return;
  drawFace(el('face'),image);
}
function drawFace(face,image) {
  const src = document.createElement('canvas');
  src.width = image.width; src.height = image.height; src.getContext('2d').putImageData(image,0,0);
  const ctx = face.getContext('2d');
  ctx.clearRect(0,0,8,8); ctx.drawImage(src,8,8,8,8,0,0,8,8); ctx.drawImage(src,40,8,8,8,0,0,8,8);
}
async function signIn(response) {
  reset();
  const current = epoch;
  credential = response.credential;
  try {
    const res = await api('skin');
    const image = res.status === 204 ? null : await pixels(await res.blob());
    if (current !== epoch) return;
    saved = image; ready = true; preview(saved);
    el('account').hidden = false; el('login').hidden = true; el('remove').hidden = !saved;
    el('link-section').hidden = !linking;
    status(saved ? 'Your saved skin is ready.' : 'Choose a gallery skin or upload a PNG.');
    gallery.signedIn();
  } catch (error) {if(current===epoch || !credential){reset();status(error.message);}}
}
function toggleControls(locked) {
  busy = locked;
  for(const node of el('account').querySelectorAll('button,input')) node.disabled=locked;
  el('save').disabled=locked || !pending;
}
async function saveSkin(image, name) {
  await api('skin','PUT',image.data,'application/octet-stream');
  saved=image; pending=null; preview(saved);
  el('file').value=''; el('remove').hidden=false;
  status(name ? name+' saved to your wardrobe.' : 'Skin saved. Your linked launcher will load it when opened.');
}
const gallery = setupGallery({
  signedIn:()=>ready,
  signIn:()=>{
    status('Sign in with Google to use the selected skin.');
    el('my-skin').focus();
  },
  async save(url, name) {
    if (busy) throw Error('Your wardrobe is updating. Try again in a moment.');
    const current=epoch;
    toggleControls(true);
    try {
      const response=await fetch(url);
      if(!response.ok) throw Error('This skin could not load. Try again.');
      const image=await pixels(await response.blob());
      if(current!==epoch || !ready) throw Error('Sign in again to save this skin.');
      await saveSkin(image,name);
    } finally { toggleControls(false); }
  }
});
setupMineSkinGallery(gallery.open);
for (const [id,action] of Object.entries({
  file: async () => {
    pending=null; el('save').disabled=true; preview(saved);
    if (!el('file').files[0]) return;
    pending=await pixels(el('file').files[0]); preview(pending); el('save').disabled=false; status('Preview ready. Save to sync this skin.');
  },
  save: async () => {
    await saveSkin(pending);
  },
  remove: async () => {
    if (!confirm('Remove the saved skin from your wardrobe?')) return;
    await api('skin','DELETE'); saved=pending=null; preview(null); el('file').value='';el('remove').hidden=true;status('Saved skin removed.');
  },
  link: async () => {
    const {code}=await (await api('link','POST',challenge,'text/plain')).json();
    el('return').href='insaneclient-red://wardrobe/complete?code='+encodeURIComponent(code);
    el('return').hidden=false;el('link').hidden=true;status('Tap Return to INSANE CLIENT within five minutes.');
  },
  revoke: async () => {
    if (!confirm('Disconnect every launcher linked to this wardrobe?')) return;
    await api('devices','DELETE');status('Launchers disconnected.');
  },
  logout: async () => {google.accounts.id.disableAutoSelect();reset();status('Signed out.');}
})) {
  el(id).addEventListener(id === 'file' ? 'change' : 'click', async () => {
    if(busy) return;
    toggleControls(true);
    try { await action(); } catch(error) {status(error.message);}
    finally { toggleControls(false); }
  });
}
let foundSkin = null, lookupRequest;
const usernameStatus = text => { el('username-status').textContent = text; };
function clearLookup() {
  lookupRequest?.abort();
  foundSkin = null;
  el('username-result').hidden = true;
  usernameStatus('');
}
el('username').addEventListener('input', clearLookup);
el('username-form').addEventListener('submit', async event => {
  event.preventDefault();
  clearLookup();
  const run = lookupRequest = new AbortController();
  usernameStatus('Looking up skin…');
  try {
    const reply = await fetch('/api/skins/java/'+encodeURIComponent(el('username').value.trim()),{signal:run.signal});
    if (!reply.ok) throw Error((await reply.json()).error || 'Skin lookup failed.');
    const info = await reply.json();
    const png = await fetch(info.skinUrl,{signal:run.signal});
    if (!png.ok) throw Error('Could not load the skin image. Try again.');
    const image = await pixels(await png.blob());
    if (run.signal.aborted) return;
    foundSkin = {info,image};
    drawFace(el('username-face'),image);
    el('username-result').hidden = false;
    usernameStatus(info.username+' · '+info.model+' model');
  } catch(error) { if(!run.signal.aborted) usernameStatus(error.message); }
});
el('username-wear').addEventListener('click',async () => {
  if (!foundSkin || busy) return;
  if (!ready) { status('Sign in with Google to save this skin.'); el('my-skin').focus(); return; }
  const {info,image} = foundSkin;
  toggleControls(true);
  try { await saveSkin(image,info.username); usernameStatus(info.username+' saved to your wardrobe.'); }
  catch(error) { usernameStatus(error.message); }
  finally { toggleControls(false); }
});
el('username-copy').addEventListener('click',async () => {
  if (!foundSkin) return;
  const cmd=foundSkin.info.command;
  try { await navigator.clipboard.writeText(cmd); usernameStatus('Copied '+cmd); }
  catch { usernameStatus(cmd); }
});
try {
  const config = await (await fetch('/api/wardrobe/config',{cache:'no-store'})).json();
  if (!config.clientId) throw Error('Google sign-in will be available after the site owner connects Google.');
  const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';
  await new Promise((resolve,reject)=>{script.onload=resolve;script.onerror=()=>reject(Error('Google sign-in could not load.'));document.head.append(script);});
  google.accounts.id.initialize({client_id:config.clientId,callback:signIn,auto_select:false});
  google.accounts.id.renderButton(el('google'),{theme:'filled_black',size:'large',text:'signin_with'});
  status('');
} catch(error){status(error.message);}
