export async function googleButton(element,callback) {
  const res=await fetch('/api/wardrobe/config',{cache:'no-store'});
  if (!res.ok) throw Error('Could not load Google sign-in.');
  const {clientId}=await res.json();
  if (!clientId) throw Error('Google sign-in is unavailable.');
  const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';
  await new Promise((resolve,reject)=>{script.onload=resolve;script.onerror=()=>reject(Error('Google sign-in could not load.'));document.head.append(script);});
  google.accounts.id.initialize({client_id:clientId,callback,auto_select:false});
  google.accounts.id.renderButton(element,{theme:'filled_black',size:'large',text:'signin_with'});
}
