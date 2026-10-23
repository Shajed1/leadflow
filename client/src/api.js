const csrf=()=>document.cookie.split('; ').find(c=>c.startsWith('csrf_token='))?.split('=')[1];
export async function api(path,{method='GET',body}={},retry=true){
if(method!=='GET'&&!csrf())await fetch('/api/v1/auth/csrf',{credentials:'include'});
const r=await fetch('/api/v1'+path,{method,credentials:'include',headers:{'Content-Type':'application/json',...(method!=='GET'&&{'X-CSRF-Token':csrf()})},body:body&&JSON.stringify(body)});
if(r.status===401&&retry&&!path.startsWith('/auth/')){try{await api('/auth/refresh',{method:'POST'},false);return api(path,{method,body},false)}catch{}}
const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(d.details?.join(', ')||d.error||'Request failed'),{status:r.status,data:d});return d}
