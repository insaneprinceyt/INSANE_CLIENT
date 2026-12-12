const menu=document.querySelector('#menu'),links=document.querySelector('#links'),mobile=matchMedia('(max-width:850px)');
function toggle(open=false){menu.hidden=!mobile.matches;links.hidden=mobile.matches&&!open;menu.setAttribute('aria-expanded',String(open));menu.textContent=open?'Close':'☰ Menu'}
toggle();
menu.onclick=()=>toggle(links.hidden);
links.onclick=()=>toggle();
mobile.onchange=()=>toggle();
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!menu.hidden&&!links.hidden){toggle();menu.focus()}});
const tabs=document.querySelectorAll('[data-page]');
for(const tab of tabs)tab.onclick=()=>{
 for(const item of tabs)item.setAttribute('aria-pressed',String(item===tab));
 const screen=document.querySelector('#screen');
 screen.src=document.querySelector('#full').href='/assets/'+tab.dataset.page+'.png';
 screen.alt='Desktop '+tab.textContent+' with sample instances. Open full size.';
};
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){entry.target.classList.add('arrive');observer.unobserve(entry.target)}});
 document.querySelectorAll('article,h2').forEach(el=>observer.observe(el));
}
