import {googleButton} from './google-button.js';
const el=id=>document.getElementById(id);
const windows=[['recent','Last 15 minutes'],['today','Last 24 hours'],['week','Last 7 days'],['month','Last 30 days']];
const platforms={android:'Android',windows:'Windows',macos:'macOS',linux:'Linux'};
let token,request;
function clearSession() {
  token=null;request?.abort();el('report').hidden=true;el('login').hidden=false;
  el('rows').replaceChildren();el('metrics').replaceChildren();
}
async function refresh() {
  if(!token)return;
  request?.abort();
  const active=request=new AbortController();
  try {
    const res=await fetch('/api/admin/activity',{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:active.signal});
    const data=await res.json();
    if(active!==request || active.signal.aborted)return;
    if(!res.ok){
      if(res.status===401 || res.status===403)clearSession();
      throw Error(data.error || 'Could not load activity.');
    }
    el('metrics').replaceChildren(...windows.map(([key,label])=>{
      const card=document.createElement('article'),number=document.createElement('strong');
      number.textContent=data.platforms.reduce((sum,row)=>sum+row[key],0).toLocaleString();card.append(label,number);return card;
    }));
    el('rows').replaceChildren(...data.platforms.map(row=>{
      const tr=document.createElement('tr');
      for(const value of [platforms[row.platform],...windows.map(([key])=>row[key].toLocaleString())]){
        const cell=document.createElement('td');cell.textContent=value;tr.append(cell);
      }
      return tr;
    }));
    el('updated').textContent='Updated '+new Date(data.asOf).toLocaleTimeString();
    el('login').hidden=true;el('report').hidden=false;el('intro').textContent='Active launcher installations';el('status').textContent='';
  } catch(e){if(e.name!=='AbortError')el('status').textContent=e.message;}
}
el('refresh').onclick=refresh;
el('logout').onclick=()=>{clearSession();google.accounts.id.disableAutoSelect();el('status').textContent='Signed out.';};
setInterval(()=>{if(!document.hidden)refresh();},60000);
try {await googleButton(el('login'),({credential})=>{token=credential;refresh();});el('status').textContent='';}
catch(e){el('status').textContent=e.message;}
