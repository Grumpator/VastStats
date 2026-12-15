import {icon} from './ui.js?v=1.3.8';

export function bindPageRefresh(button,{endpoint,onRefresh,demo=false}){
  const label=button.getAttribute('aria-label'),feedback=document.querySelector('#refresh-status');
  button.append(icon('refresh'));
  button.disabled=demo;
  if(demo)button.title='Refresh is unavailable for sample data';
  let unlockAt=0,timer;
  function cooldown(){
    const seconds=Math.ceil((unlockAt-Date.now())/1000);
    button.disabled=seconds>0;
    button.title=seconds>0?'Refresh available in '+seconds+' seconds':label;
    button.setAttribute('aria-label',button.title);
    if(seconds>0)timer=setTimeout(cooldown,1000);
  }
  button.addEventListener('click',async()=>{
    clearTimeout(timer);button.disabled=true;button.setAttribute('aria-busy','true');
    feedback.textContent='';
    try{
      const response=await fetch(endpoint,{method:'POST',headers:{'X-VastStats-Refresh':'1'},cache:'no-store'});
      const result=await response.json();
      unlockAt=Date.now()+Math.max(0,Number(result.retryAfter)||0)*1000;
      await onRefresh();
      document.dispatchEvent(new Event('fleet-data-refreshed'));
      if(response.status===429)feedback.textContent='Recently refreshed. Please wait a moment.';
      else if(!response.ok)feedback.textContent=result.configured===false?'Vast API key is not configured.':'Refresh failed; saved figures retained.';
    }catch{feedback.textContent='Could not refresh; saved figures retained.';unlockAt=Math.max(unlockAt,Date.now()+60000);}
    finally{button.removeAttribute('aria-busy');cooldown();}
  });
}
