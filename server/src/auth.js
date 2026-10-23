import {Router} from 'express';import jwt from 'jsonwebtoken';import argon2 from 'argon2';import crypto from 'crypto';import {z} from 'zod';
import {cfg} from './config.js';import {User,RefreshToken} from './models.js';import {rl,v,audit,notify,CSRF} from './security.js';
export const AT='access_token',RTN='refresh_token',pw=z.string().min(12).max(128).regex(/[a-z]/,'needs a lowercase letter').regex(/[A-Z]/,'needs an uppercase letter').regex(/\d/,'needs a digit');
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',b32=b=>{let bits='',o='';for(const x of b)bits+=x.toString(2).padStart(8,'0');for(let i=0;i<bits.length;i+=5)o+=B32[parseInt(bits.slice(i,i+5).padEnd(5,'0'),2)];return o};
const unb32=s=>{let bits='';for(const c of s)bits+=B32.indexOf(c).toString(2).padStart(5,'0');const o=[];for(let i=0;i+8<=bits.length;i+=8)o.push(parseInt(bits.slice(i,i+8),2));return Buffer.from(o)};
const hotp=(sec,c)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(c));const h=crypto.createHmac('sha1',unb32(sec)).update(b).digest(),o=h[19]&15;return String((h.readUInt32BE(o)&0x7fffffff)%1e6).padStart(6,'0')};
const totp=(sec,code)=>{const c=Math.floor(Date.now()/30e3);return[-1,0,1].some(d=>hotp(sec,c+d)===String(code))};
const KEY=crypto.createHash('sha256').update(cfg.JWT_SECRET+'totp').digest(),enc=t=>{const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',KEY,iv),e=Buffer.concat([c.update(t,'utf8'),c.final()]);return[iv,c.getAuthTag(),e].map(x=>x.toString('base64')).join('.')};
const dec=t=>{const[iv,tag,e]=t.split('.').map(x=>Buffer.from(x,'base64')),d=crypto.createDecipheriv('aes-256-gcm',KEY,iv);d.setAuthTag(tag);return Buffer.concat([d.update(e),d.final()]).toString('utf8')};
const COMMON=['password','123456','qwerty','letmein','welcome','admin123','iloveyou','changeme','passw0rd','abc123'],weak=(p,u)=>COMMON.some(c=>p.toLowerCase().includes(c))||p.toLowerCase().includes(u)||/^(.)\1+$/.test(p);
const DUMMY=await argon2.hash('dummy-password-for-timing'),sha=x=>crypto.createHash('sha256').update(x).digest('hex'),J={algorithms:['HS256'],issuer:'leadflow',audience:'leadflow-web'};
export const hash=p=>argon2.hash(p,{type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
export const genPw=()=>crypto.randomBytes(9).toString('base64url')+'Aa1!';
export const isSuperAdmin=(u)=>Boolean(u&&u.isActive&&(u.role==='superadmin'||u.isSuperAdmin===true||(u.role==='admin'&&u.username===(cfg.ADMIN_USERNAME||'admin'))));
export const superAdminOnly=(q,s,n)=>isSuperAdmin(q.user)?n():s.status(403).json({error:'Super Admin access required',code:'SUPERADMIN_REQUIRED'});
export const pub=u=>({id:u.id,name:u.name,username:u.username,role:u.role,isSuperAdmin:isSuperAdmin(u),isActive:u.isActive,mustChangePassword:u.mustChangePassword,monthlyTarget:u.monthlyTarget,totpEnabled:u.totpEnabled,needs2fa:(u.role==='admin'||u.role==='superadmin')&&cfg.isProd&&!u.totpEnabled});
const base={httpOnly:true,secure:cfg.isProd,sameSite:'strict',path:'/'};
async function issue(res,u,family){const raw=crypto.randomBytes(32).toString('hex');
await RefreshToken.create({user:u.id,hash:sha(raw),family:family||crypto.randomUUID(),expiresAt:new Date(Date.now()+7*864e5)});
res.cookie(AT,jwt.sign({sub:u.id,role:u.role,tv:u.tokenVersion},cfg.JWT_SECRET,{algorithm:'HS256',expiresIn:'15m',issuer:J.issuer,audience:J.audience,jwtid:crypto.randomUUID()}),{...base,maxAge:9e5});
res.cookie(RTN,raw,{...base,path:'/api/v1/auth',maxAge:7*864e5});res.cookie(CSRF,crypto.randomBytes(24).toString('hex'),{...base,httpOnly:false,maxAge:7*864e5})}
export const auth=async(q,s,n)=>{try{const t=q.cookies[AT];if(!t)return s.status(401).json({error:'Unauthorized'});const p=jwt.verify(t,cfg.JWT_SECRET,J),u=await User.findById(p.sub);
if(!u||!u.isActive||u.tokenVersion!==p.tv)return s.status(401).json({error:'Unauthorized'});
if(u.role==='admin'&&u.lastSeen&&Date.now()-u.lastSeen>30*60e3)return s.status(401).json({error:'Session expired due to inactivity'});
if((u.mustChangePassword||(u.role==='admin'&&cfg.isProd&&!u.totpEnabled))&&!['/me','/change-password','/logout','/2fa/setup','/2fa/enable'].includes(q.path))return s.status(403).json({error:'Password change or 2FA setup required'});
if(!u.lastSeen||Date.now()-u.lastSeen>6e4)User.updateOne({_id:u.id},{lastSeen:new Date()}).catch(()=>{});q.user=u;n()}catch{s.status(401).json({error:'Unauthorized'})}};
export const role=(...r)=>(q,s,n)=>q.user&&(r.includes(q.user.role)||(r.includes('admin')&&isSuperAdmin(q.user)))?n():s.status(403).json({error:'Forbidden'});
const r=Router();
r.get('/csrf',(q,s)=>{s.cookie(CSRF,crypto.randomBytes(24).toString('hex'),{...base,httpOnly:false,maxAge:864e5});s.json({ok:true})});
r.post('/login',rl(5,15*60e3),v(z.object({username:z.string().min(1).max(40),password:z.string().min(1).max(128),code:z.string().max(20).optional()}).strict()),async(q,s)=>{
const u=await User.findOne({username:q.body.username.toLowerCase()}).select('+passwordHash'),locked=u?.lockUntil&&u.lockUntil>new Date();
const ok=await argon2.verify(u?.passwordHash||DUMMY,q.body.password).catch(()=>false);
if(!u||!ok||!u.isActive||locked){if(u&&!locked&&!ok){u.failedLogins+=1;if(u.failedLogins>=5){u.lockUntil=new Date(Date.now()+15*60e3);u.failedLogins=0;notify('admins','Account locked after failed logins: '+u.username)}await u.save()}
await audit(q,'login_failed',q.body.username.toLowerCase());return s.status(401).json({error:'Invalid username or password'})}
if(u.totpEnabled){const du=await User.findById(u.id).select('+totpSecret +backupCodes'),code=q.body.code;if(!code)return s.status(401).json({error:'Enter your 2FA code',code:'2FA_REQUIRED'});
let ok2=totp(dec(du.totpSecret),code);if(!ok2){const i=du.backupCodes.indexOf(sha(code.replace(/\s/g,'')));if(i>=0){du.backupCodes.splice(i,1);await du.save();ok2=true}}
if(!ok2){await audit(q,'2fa_failed',u.id);return s.status(401).json({error:'Invalid 2FA code',code:'2FA_REQUIRED'})}}
u.failedLogins=0;u.lockUntil=undefined;u.lastSeen=new Date();u.lastLoginAt=new Date();await u.save();await issue(s,u);q.user=u;await audit(q,'login_success',u.id);s.json({user:pub(u)})});
r.post('/refresh',async(q,s)=>{const raw=q.cookies[RTN];if(!raw)return s.status(401).json({error:'Unauthorized'});const t=await RefreshToken.findOne({hash:sha(raw)});
if(!t||t.expiresAt<new Date())return s.status(401).json({error:'Unauthorized'});if(t.used){await RefreshToken.deleteMany({family:t.family});return s.status(401).json({error:'Session revoked'})}
const u=await User.findById(t.user);if(!u||!u.isActive||(u.role==='admin'&&u.lastSeen&&Date.now()-u.lastSeen>30*60e3))return s.status(401).json({error:'Unauthorized'});t.used=true;await t.save();await issue(s,u,t.family);s.json({user:pub(u)})});
r.post('/logout',async(q,s)=>{const raw=q.cookies[RTN];if(raw){const t=await RefreshToken.findOne({hash:sha(raw)});if(t)await RefreshToken.deleteMany({family:t.family})}
for(const [c,p] of [[AT,'/'],[RTN,'/api/v1/auth'],[CSRF,'/']])s.clearCookie(c,{...base,path:p});s.json({ok:true})});
r.get('/me',auth,(q,s)=>s.json({user:pub(q.user)}));
r.post('/change-password',rl(5,15*60e3),auth,v(z.object({currentPassword:z.string().max(128),newPassword:pw}).strict()),async(q,s)=>{
const u=await User.findById(q.user.id).select('+passwordHash');if(!await argon2.verify(u.passwordHash,q.body.currentPassword).catch(()=>false))return s.status(400).json({error:'Current password is wrong'});
if(q.body.currentPassword===q.body.newPassword)return s.status(400).json({error:'Choose a different password'});
if(weak(q.body.newPassword,u.username))return s.status(400).json({error:'Password is too common or contains your username'});
const old=await User.findById(u.id).select('+passwordHistory'),oldHash=u.passwordHash;for(const h of old.passwordHistory||[])if(await argon2.verify(h,q.body.newPassword).catch(()=>false))return s.status(400).json({error:'You cannot reuse your last 5 passwords'});
u.passwordHash=await hash(q.body.newPassword);u.passwordHistory=[oldHash,...(old.passwordHistory||[])].slice(0,5);u.mustChangePassword=false;u.tokenVersion+=1;await u.save();await RefreshToken.deleteMany({user:u.id});await issue(s,u);await audit(q,'password_changed',u.id);s.json({user:pub(u)})});
r.post('/logout-all',auth,async(q,s)=>{await User.updateOne({_id:q.user.id},{$inc:{tokenVersion:1}});await RefreshToken.deleteMany({user:q.user.id});await audit(q,'logout_all',q.user.id);
for(const[c,p]of[[AT,'/'],[RTN,'/api/v1/auth'],[CSRF,'/']])s.clearCookie(c,{...base,path:p});s.json({ok:true})});
r.post('/2fa/setup',rl(5,15*60e3),auth,async(q,s)=>{const sec=b32(crypto.randomBytes(20));await User.updateOne({_id:q.user.id},{totpSecret:enc(sec),totpEnabled:false});s.json({secret:sec,uri:`otpauth://totp/LeadFlow:${q.user.username}?secret=${sec}&issuer=LeadFlow`})});
r.post('/2fa/enable',rl(5,15*60e3),auth,v(z.object({code:z.string().regex(/^\d{6}$/)}).strict()),async(q,s)=>{const u=await User.findById(q.user.id).select('+totpSecret');
if(!u.totpSecret||!totp(dec(u.totpSecret),q.body.code))return s.status(400).json({error:'Invalid code'});const codes=[...Array(10)].map(()=>crypto.randomBytes(5).toString('hex'));
u.totpEnabled=true;u.backupCodes=codes.map(sha);await u.save();await audit(q,'2fa_enabled',u.id);s.json({backupCodes:codes,user:pub(u)})});
export const stepUp=async(q,s,n)=>{const u=await User.findById(q.user.id).select('+passwordHash'),p=q.body?.confirmPassword;
if(!p||!await argon2.verify(u.passwordHash,String(p)).catch(()=>false)){await audit(q,'stepup_failed',q.user.id);return s.status(403).json({error:'Password confirmation failed',code:'STEPUP'})}delete q.body.confirmPassword;n()};
export default r;
