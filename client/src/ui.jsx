import {useState,useEffect,createContext,useContext} from 'react';import {api} from './api';import {Icon,SC,LB} from './charts';
export const Ctx=createContext(),useA=()=>useContext(Ctx),PC={paid:['Fully paid','#05CD99'],partial:['Partially paid','#FFB547'],unpaid:['Unpaid','#EE5D50']};
const SY={CAD:'CA$',AUD:'A$',NZD:'NZ$',USD:'$',BDT:'৳'};
export const $$=(c,cur='CAD')=>{const r=Math.round(c||0),w=r%100===0,n=(Math.abs(r)/100).toLocaleString('en-US',{minimumFractionDigits:w?0:2,maximumFractionDigits:w?0:2});return(r<0?'-':'')+(SY[cur]||cur+' ')+n},ago=n=>new Date(Date.now()-n*864e5).toISOString().slice(0,10),ini=n=>n.split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase();
export const Badge=({t,c})=><span className="b" style={{background:c+'22',color:c}}>{t}</span>,SB=({s})=><Badge t={LB[s]} c={SC[s]}/>,PB=({s})=>s?<Badge t={PC[s][0]} c={PC[s][1]}/>:<span style={{color:'#A3AED0'}}>-</span>;
export const KC=({i,l,v,x})=><div className="card kc"><div className="ki"><Icon n={i}/></div><div><small>{l}</small><b>{v}</b> {x}</div></div>;
export const Modal=({onClose,children})=><div className="mo" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><div className="mb">{children}</div></div>;
export const Creds=({title,u,p,onClose})=><Modal onClose={onClose}><h3>{title}</h3><p>Share these credentials once. A password change is required at first login.</p><p><b>Username:</b> {u}<br/><b>Password:</b> {p}</p><button className="btn" onClick={()=>navigator.clipboard?.writeText(`${u} / ${p}`)}>Copy</button> <button className="btn o" onClick={onClose}>Done</button></Modal>;
export function useGet(path){const [d,setD]=useState(),[e,setE]=useState(),[n,setN]=useState(0);useEffect(()=>{if(!path)return;let ok=true;setE();api(path).then(r=>ok&&setD(r)).catch(x=>ok&&setE(x.message));return()=>{ok=false}},[path,n]);return[d,e,()=>setN(v=>v+1)]}
export const Load=({d,e})=>e?<p className="err">{e}</p>:d?null:<p style={{color:'#A3AED0'}}>Loading...</p>;
