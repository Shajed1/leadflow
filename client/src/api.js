const csrf=()=>document.cookie.split('; ').find(c=>c.startsWith('csrf_token='))?.split('=')[1];
export async function api(path,{method='GET',body}={},retry=true){
if(method!=='GET'&&!csrf())await fetch('/api/v1/auth/csrf',{credentials:'include'});
const r=await fetch('/api/v1'+path,{method,credentials:'include',headers:{'Content-Type':'application/json',...(method!=='GET'&&{'X-CSRF-Token':csrf()})},body:body&&JSON.stringify(body)});
if(r.status===401&&retry&&!path.startsWith('/auth/')){try{await api('/auth/refresh',{method:'POST'},false);return api(path,{method,body},false)}catch{}}
const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(d.details?.join(', ')||d.error||'Request failed'),{status:r.status,data:d});return d}
export async function downloadBlob(path,fallbackName='download.pdf'){
const r=await fetch('/api/v1'+path,{credentials:'include'});
if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'Download failed')}
const disp=r.headers.get('content-disposition');let filename=fallbackName;
if(disp&&disp.includes('filename=')){const m=disp.match(/filename="?([^"]+)"?/);if(m&&m[1])filename=m[1]}
const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
a.href=url;a.download=filename;document.body.appendChild(a);a.click();document.body.removeChild(a);
setTimeout(()=>URL.revokeObjectURL(url),2000)}
