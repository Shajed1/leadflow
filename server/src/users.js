import {Router} from 'express';import argon2 from 'argon2';import {z} from 'zod';import {User,RefreshToken} from './models.js';import {auth,role,hash,genPw,pub,stepUp,isSuperAdmin} from './auth.js';import {v,rl,audit,notify} from './security.js';
const r=Router();r.use(auth,role('admin'));const oid=z.object({id:z.string().regex(/^[a-f\d]{24}$/i)});
r.get('/',async(q,s)=>s.json({users:(await User.find().sort('name')).map(pub)}));
r.post('/',rl(5,15*60e3),v(z.object({name:z.string().min(2).max(80),username:z.string().regex(/^[a-zA-Z0-9._-]{3,30}$/),role:z.enum(['agent','admin','superadmin','manager','staff']).default('agent'),isSuperAdmin:z.boolean().optional(),monthlyTarget:z.number().int().min(0).max(1000).optional(),confirmPassword:z.string().max(128).optional()}).strict()),async(q,s)=>{
if(q.body.role==='superadmin'||q.body.isSuperAdmin){if(!isSuperAdmin(q.user))return s.status(403).json({error:'Only Super Admins can assign Super Admin privileges'})}
if(q.body.role==='admin'||q.body.role==='superadmin'){const me=await User.findById(q.user.id).select('+passwordHash');if(!q.body.confirmPassword||!await argon2.verify(me.passwordHash,q.body.confirmPassword).catch(()=>false))return s.status(403).json({error:'Confirm your password to create an admin'})}
if(await User.exists({username:q.body.username.toLowerCase()}))return s.status(409).json({error:'Username already taken'});
const {confirmPassword,...d}=q.body,temp=genPw();
if(d.role==='superadmin')d.isSuperAdmin=true;
const u=await User.create({...d,passwordHash:await hash(temp),mustChangePassword:true});
await audit(q,'user_created',u.id,{role:u.role,isSuperAdmin:u.isSuperAdmin});if(u.role==='admin'||u.role==='superadmin')notify('admins','New admin account created: '+u.username);s.status(201).json({user:pub(u),temporaryPassword:temp})});
r.patch('/:id/status',v(oid,'params'),v(z.object({isActive:z.boolean()}).strict()),async(q,s)=>{
const u=await User.findById(q.params.id);if(!u)return s.sendStatus(404);
if(!q.body.isActive){if(u.id===q.user.id)return s.status(400).json({error:'You cannot deactivate yourself'});if(u.role==='admin'&&await User.countDocuments({role:'admin',isActive:true})<=1)return s.status(400).json({error:'The last admin cannot be deactivated'})}
u.isActive=q.body.isActive;u.tokenVersion+=1;await u.save();if(!u.isActive)await RefreshToken.deleteMany({user:u.id});await audit(q,u.isActive?'user_activated':'user_deactivated',u.id);s.json({user:pub(u)})});
r.post('/:id/reset-password',rl(5,15*60e3),stepUp,v(oid,'params'),async(q,s)=>{const u=await User.findById(q.params.id);if(!u)return s.sendStatus(404);
const temp=genPw();u.passwordHash=await hash(temp);u.mustChangePassword=true;u.tokenVersion+=1;await u.save();await RefreshToken.deleteMany({user:u.id});await audit(q,'password_reset',u.id);s.json({temporaryPassword:temp})});
r.patch('/:id',v(oid,'params'),v(z.object({name:z.string().min(2).max(80).optional(),monthlyTarget:z.number().int().min(0).max(1000).optional(),role:z.enum(['agent','admin','superadmin','manager','staff']).optional(),isSuperAdmin:z.boolean().optional()}).strict()),async(q,s)=>{
if((q.body.role==='superadmin'||q.body.isSuperAdmin!==undefined)&&!isSuperAdmin(q.user))return s.status(403).json({error:'Only Super Admins can alter Super Admin status'});
if(q.body.role==='superadmin')q.body.isSuperAdmin=true;
const u=await User.findByIdAndUpdate(q.params.id,{$set:q.body},{new:true});if(!u)return s.sendStatus(404);await audit(q,'user_updated',u.id,q.body);s.json({user:pub(u)})});
export default r;
