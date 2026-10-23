const csrf=()=>document.cookie.split('; ').find(c=>c.startsWith('csrf_token='))?.split('=')[1];
export async function api(path,{method='GET',body,headers: customHeaders,raw}={},retry=true){
if(method!=='GET'&&!csrf())await fetch('/api/v1/auth/csrf',{credentials:'include'});
const isBlob = typeof Blob !== 'undefined' && body instanceof Blob;
const isRaw = Boolean(raw || isBlob);
const headers = {
  ...(!isRaw ? {'Content-Type':'application/json'} : (body?.type ? {'Content-Type': body.type} : {})),
  ...(method!=='GET'&&{'X-CSRF-Token':csrf()}),
  ...customHeaders
};
const bodyPayload = isRaw ? body : (body ? JSON.stringify(body) : undefined);
const r=await fetch('/api/v1'+path,{method,credentials:'include',headers,body:bodyPayload});
if(r.status===401&&retry&&!path.startsWith('/auth/')){try{await api('/auth/refresh',{method:'POST'},false);return api(path,{method,body,headers:customHeaders,raw},false)}catch{}}
const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(d.details?.join(', ')||d.error||'Request failed'),{status:r.status,data:d,code:d.code});return d}
export async function downloadBlob(path,fallbackName='download.pdf'){
const r=await fetch('/api/v1'+path,{credentials:'include'});
if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(d.error||'Download failed')}
const disp=r.headers.get('content-disposition');let filename=fallbackName;
if(disp&&disp.includes('filename=')){const m=disp.match(/filename="?([^"]+)"?/);if(m&&m[1])filename=m[1]}
const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
a.href=url;a.download=filename;document.body.appendChild(a);a.click();document.body.removeChild(a);
setTimeout(()=>URL.revokeObjectURL(url),2000)}
