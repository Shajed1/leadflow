import helmet from 'helmet';import cors from 'cors';import hpp from 'hpp';import mongoSanitize from 'express-mongo-sanitize';import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';import crypto from 'crypto';import express from 'express';import {cfg} from './config.js';import {AuditLog,RateHit,Notification,User} from './models.js';
export const CSRF='csrf_token';
let RLN=0;class MStore{constructor(p){this.p=p}init(o){this.w=o.windowMs}
async increment(k){const d=await RateHit.findOneAndUpdate({_id:this.p+k},{$inc:{n:1},$setOnInsert:{exp:new Date(Date.now()+this.w)}},{upsert:true,new:true});return{totalHits:d.n,resetTime:d.exp}}
async decrement(k){await RateHit.updateOne({_id:this.p+k},{$inc:{n:-1}})}async resetKey(k){await RateHit.deleteOne({_id:this.p+k})}}
export const notify=async(who,text)=>{try{const ids=who==='admins'?(await User.find({role:'admin',isActive:true}).select('_id')).map(u=>u.id):[].concat(who);await Notification.insertMany(ids.map(user=>({user,text})))}catch{}};
export const rl=(limit,windowMs=60e3)=>rateLimit({windowMs,limit,store:cfg.isProd?new MStore('rl'+(RLN++)+':'):undefined,standardHeaders:true,legacyHeaders:false,skip:()=>process.env.NODE_ENV==='test',message:{error:'Too many requests, slow down'}});
export function security(app){app.disable('x-powered-by');app.set('trust proxy',cfg.isProd?1:0);
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'",'https://fonts.googleapis.com'],fontSrc:["'self'",'https://fonts.gstatic.com'],imgSrc:["'self'",'data:'],connectSrc:["'self'"],objectSrc:["'none'"],baseUri:["'self'"],formAction:["'self'"],frameAncestors:["'none'"],upgradeInsecureRequests:cfg.isProd?[]:null}},
hsts:{maxAge:63072000,includeSubDomains:true,preload:true},referrerPolicy:{policy:'strict-origin-when-cross-origin'},crossOriginOpenerPolicy:{policy:'same-origin'},crossOriginResourcePolicy:{policy:'same-origin'}}));
app.use((q,s,n)=>{s.setHeader('Permissions-Policy','camera=(), microphone=(self), geolocation=()');s.setHeader('Cache-Control','no-store');n()});
app.use(cors({origin:[cfg.CLIENT_ORIGIN],credentials:true,methods:['GET','POST','PUT','PATCH','DELETE'],allowedHeaders:['Content-Type','X-CSRF-Token']}));
app.use(rl(100));app.use(express.json({limit:'10kb',type:'application/json'}));app.use(cookieParser());app.use(mongoSanitize());app.use(hpp())}
export function csrf(q,s,n){if(['GET','HEAD','OPTIONS'].includes(q.method))return n();const o=q.get('origin');if(o&&o!==cfg.CLIENT_ORIGIN)return s.status(403).json({error:'Bad origin'});
const c=q.cookies[CSRF]||'',h=q.get('x-csrf-token')||'';if(!c||c.length!==h.length||!crypto.timingSafeEqual(Buffer.from(c),Buffer.from(h)))return s.status(403).json({error:'CSRF check failed'});n()}
export const v=(schema,where='body')=>(q,s,n)=>{const r=schema.safeParse(q[where]);if(!r.success)return s.status(400).json({error:'Invalid input',details:r.error.issues.map(i=>i.path.join('.')+': '+i.message)});q[where]=r.data;n()};
export const audit=(q,action,target,meta)=>AuditLog.create({actor:q.user?.id,action,target,meta,ip:q.ip,ua:(q.get('user-agent')||'').slice(0,200)}).catch(()=>{});
