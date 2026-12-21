import {googleButton} from './google-button.js';
const el=id=>document.getElementById(id);
const challenge=new URLSearchParams(location.hash.slice(1)).get('launcher');
try {
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge||'')) throw Error('Open Accounts → Add account → Continue with Google in the launcher.');
  await googleButton(el('google'),async ({credential})=>{
    try {
      const res=await fetch('/api/wardrobe/link',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'text/plain'},body:challenge,redirect:'error'});
      if (!res.ok) throw Error('Google sign-in could not finish. Try again.');
      const {code}=await res.json();
      el('return').href='insaneclient-red://wardrobe/signin?code='+encodeURIComponent(code);
      el('return').hidden=false;el('google').hidden=true;el('status').textContent='Signed in. Return to the launcher within five minutes.';
    } catch(error){el('status').textContent=error.message;}
  });
  el('status').textContent='';
} catch(error){el('status').textContent=error.message;}
