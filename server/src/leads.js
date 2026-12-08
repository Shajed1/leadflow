import {Router} from 'express';import {z} from 'zod';import mongoose from 'mongoose';import {Lead,Payment,User,Settings,Invoice} from './models.js';import {auth,role,stepUp} from './auth.js';import {v,rl,audit,notify} from './security.js';import {cfg} from './config.js';
const r=Router(),payR=Router(),idStr=z.string().regex(/^[a-f\d]{24}$/i),oid=z.object({id:idStr}),adm=q=>Boolean(q.user&&(q.user.role==='admin'||q.user.role==='superadmin'||q.user.isSuperAdmin)),M='+feeCents +paidCents +payStatus',trusted=mongoose.trusted,today=()=>new Date().toISOString().slice(0,10);
r.use(auth);payR.use(auth,role('admin'));
const D=z.string().regex(/^\d{4}-\d{2}-\d{2}$/),T=z.string().regex(/^\d{2}:\d{2}$/),ST=z.enum(['pending','passed','failed','follow_up']),em=z.literal('');
const base={company:z.string().min(1).max(120),contact:z.string().min(1).max(80),jobTitle:z.string().min(1).max(80),phone:z.string().regex(/^\+[1-9]\d{7,14}$/,'Use international format, e.g. +14165550123'),
email:z.string().email().max(120).optional().or(em),address:z.string().min(1).max(240),website:z.string().url().max(200).optional().or(em),country:z.enum(['Canada','Australia','New Zealand','Bangladesh','Other']).optional(),
timeZone:z.string().max(60).optional(),currency:z.enum(['CAD','AUD','NZD','BDT','USD']).optional(),meetingDate:D,meetingTime:T,notes:z.string().max(2000).optional(),priority:z.enum(['low','medium','high']).optional(),source:z.string().max(60).optional(),tags:z.array(z.string().max(30)).max(10).optional()};
const out=(l,u)=>{const o=l.toObject?l.toObject():{...l};delete o.__v;if(u.role!=='admin'&&u.role!=='superadmin'&&!u.isSuperAdmin){delete o.feeCents;delete o.paidCents;delete o.payStatus;delete o.adminNotes}return o};
const scope=q=>adm(q)?{deleted:false}:{deleted:false,agent:q.user.id},find=(q,x={})=>{const c=Lead.find({...scope(q),...x});return adm(q)?c.select(M):c};
export const recalc=async l=>{
const a=await Payment.aggregate([{$match:{lead:l._id,voided:false}},{$group:{_id:null,t:{$sum:'$amountCents'}}}]);
l.paidCents=a[0]?.t||0;l.payStatus=!l.paidCents?'unpaid':l.paidCents>=l.feeCents?'paid':'partial';await l.save();
const invPays=await Payment.aggregate([{$match:{lead:l._id,voided:false,invoice:{$exists:true,$ne:null}}},{$group:{_id:'$invoice',t:{$sum:'$amountCents'}}}]);
const payMap=new Map(invPays.map(x=>[String(x._id),x.t]));
const invs=await Invoice.find({lead:l._id,voided:false});
for(const inv of invs){
if(inv.type==='final'){inv.paidCents=l.paidCents;inv.status=(l.paidCents>=l.feeCents&&l.feeCents>0)?'paid':'partial'}
else{const p=payMap.get(String(inv._id))||0;inv.paidCents=p;inv.status=(p>=inv.amountDueCents)?'paid':(p>0?'partial':'requested')}
await inv.save();
}
};
r.get('/',v(z.object({status:ST.optional(),agent:idStr.optional(),q:z.string().max(60).optional(),pay:z.enum(['paid','partial','unpaid']).optional(),page:z.coerce.number().int().min(1).max(1000).default(1),limit:z.coerce.number().int().min(1).max(100).default(25)}).strict(),'query'),async(q,s)=>{
const {status,agent,q:text,pay,page,limit}=q.query,f={};if(status)f.status=status;if(adm(q)){if(agent)f.agent=agent;if(pay){f.status='passed';f.payStatus=pay}}
if(text){const re=new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');f.$or=[{company:re},{contact:re},{phone:re}]}
const [items,total]=await Promise.all([find(q,f).sort('-createdAt').skip((page-1)*limit).limit(limit).populate('agent','name'),Lead.countDocuments({...scope(q),...f})]);s.json({leads:items.map(l=>out(l,q.user)),total,page,limit})});
r.get('/:id',v(oid,'params'),async(q,s)=>{const l=await find(q,{_id:q.params.id}).findOne().populate('agent','name');if(!l)return s.sendStatus(404);s.json({lead:out(l,q.user)})});
r.post('/',rl(30),v(z.object({...base,agentId:idStr.optional(),force:z.boolean().optional()}).strict()),async(q,s)=>{
const {agentId,force,...d}=q.body;if(!adm(q)&&agentId)return s.status(403).json({error:'Forbidden'});let agent=q.user.id;
if(adm(q)&&agentId){if(!await User.exists({_id:agentId,role:'agent',isActive:true}))return s.status(400).json({error:'Unknown agent'});agent=agentId}
if(!force){const dup=await Lead.find({deleted:false,$or:[{phone:d.phone},...(d.email?[{email:d.email}]:[]),{company:d.company}]}).limit(3).select('company');
if(dup.length)return s.status(409).json({error:'Possible duplicate lead',code:'DUPLICATE',...(adm(q)&&{duplicates:dup.map(x=>({id:x.id,company:x.company}))})})}
const l=await Lead.create({...d,agent,createdBy:q.user.id,log:[{by:q.user.name,text:'Lead submitted'+(adm(q)?' by admin':'')}]});await audit(q,'lead_created',l.id);if(!adm(q))notify('admins',`New lead from ${q.user.name}: ${l.company}`);s.status(201).json({lead:out(l,q.user)})});
const eA=z.object(base).partial().strict(),eB=z.object({...base,adminNotes:z.string().max(2000).optional(),agentId:idStr.optional()}).partial().strict();
r.patch('/:id',v(oid,'params'),(q,s,n)=>v(adm(q)?eB:eA)(q,s,n),async(q,s)=>{
const f={_id:q.params.id,...scope(q)};if(!adm(q))f.status=trusted({$in:['pending','follow_up']});const {agentId,...d}=q.body;
if(agentId){if(!await User.exists({_id:agentId,role:'agent'}))return s.status(400).json({error:'Invalid agent'});d.agent=agentId}
const l=await Lead.findOneAndUpdate(f,{$set:d,$push:{log:{by:q.user.name,text:'Lead edited'}}},{new:true,runValidators:true});if(!l)return s.sendStatus(404);await audit(q,'lead_edited',l.id);s.json({lead:out(l,q.user)})});
r.patch('/:id/status',role('admin'),v(oid,'params'),v(z.object({status:ST,followUpDate:D.optional(),reason:z.string().max(300).optional()}).strict().superRefine((d,c)=>{
if(d.status==='follow_up'&&!d.followUpDate)c.addIssue({code:'custom',path:['followUpDate'],message:'Follow-up date required'});if(['failed','follow_up'].includes(d.status)&&!d.reason)c.addIssue({code:'custom',path:['reason'],message:'Reason required'})})),async(q,s)=>{
const l=await Lead.findOne({_id:q.params.id,deleted:false}).select(M);if(!l)return s.sendStatus(404);const {status,followUpDate,reason}=q.body;
l.status=status;l.followUpDate=status==='follow_up'?followUpDate:undefined;l.followUpReason=status==='follow_up'?reason:undefined;if(status==='passed'&&!l.feeCents)l.feeCents=(await Settings.findOne({key:'main'}))?.defaultFeeCents??cfg.DEFAULT_FEE_CENTS;if(reason)l.adminNotes=reason;
l.reviewedBy=q.user.id;l.reviewedAt=new Date();l.log.push({by:q.user.name,text:`Status: ${status}`+(reason?` (${reason})`:'')});await l.save();await audit(q,'lead_status',l.id,{status});notify(l.agent,`Your lead ${l.company} is now ${status}`);s.json({lead:out(l,q.user)})});
r.delete('/:id',role('admin'),v(oid,'params'),async(q,s)=>{const l=await Lead.findByIdAndUpdate(q.params.id,{deleted:true});if(!l)return s.sendStatus(404);await audit(q,'lead_deleted',l.id);s.json({ok:true})});
r.get('/:id/payments',role('admin'),v(oid,'params'),async(q,s)=>s.json({payments:await Payment.find({lead:q.params.id}).sort('-date').populate('recordedBy','name').populate('invoice','number status')}));
r.get('/:id/invoices',role('admin'),v(oid,'params'),async(q,s)=>s.json({invoices:await Invoice.find({lead:q.params.id}).sort('-createdAt').populate('approvedBy','name').populate('createdBy','name')}));
r.post('/:id/payments',role('admin'),rl(30),v(oid,'params'),v(z.object({amountCents:z.number().int().min(1).max(1e9),date:D,note:z.string().max(200).optional(),method:z.enum(['Bank transfer','Apple Pay','Payoneer','PayPal','Other']).optional(),reference:z.string().max(100).optional(),invoiceId:idStr.optional(),confirmOver:z.boolean().optional()}).strict()),async(q,s)=>{
if(q.body.date>today())return s.status(400).json({error:'Payment date cannot be in the future'});
const l=await Lead.findOne({_id:q.params.id,deleted:false,status:'passed'}).select(M);if(!l)return s.status(404).json({error:'Only passed leads can take payments'});
if(l.paidCents+q.body.amountCents>l.feeCents&&!q.body.confirmOver)return s.status(409).json({error:'This is more than the agreed fee',code:'OVERPAY'});
let invId=q.body.invoiceId;if(!invId){const open=await Invoice.find({lead:l.id,voided:false,status:trusted({$in:['requested','partial']})});if(open.length===1)invId=open[0].id}
const p=await Payment.create({lead:l.id,amountCents:q.body.amountCents,date:q.body.date,note:q.body.note,method:q.body.method,reference:q.body.reference,invoice:invId,recordedBy:q.user.id});
l.log.push({by:q.user.name,text:'Payment recorded'});await recalc(l);await audit(q,'payment_recorded',l.id,{amountCents:p.amountCents,method:p.method,invoice:invId});
if(p.method)await audit(q,'payment_method_recorded',p.id,{method:p.method});
s.status(201).json({payment:p,lead:out(l,q.user)})});
r.patch('/:id/fee',role('admin'),v(oid,'params'),v(z.object({feeCents:z.number().int().min(0).max(1e9)}).strict()),async(q,s)=>{
const l=await Lead.findOne({_id:q.params.id,deleted:false,status:'passed'}).select(M);if(!l)return s.sendStatus(404);l.feeCents=q.body.feeCents;l.log.push({by:q.user.name,text:'Agreed fee updated'});await recalc(l);await audit(q,'fee_updated',l.id);s.json({lead:out(l,q.user)})});
payR.get('/',v(z.object({pay:z.enum(['paid','partial','unpaid']).optional()}).strict(),'query'),async(q,s)=>{
const f={deleted:false,status:'passed'};if(q.query.pay)f.payStatus=q.query.pay;
const [leads,totals]=await Promise.all([Lead.find(f).select(M).sort('-updatedAt').populate('agent','name'),Lead.aggregate([{$match:{deleted:false,status:'passed'}},{$group:{_id:'$currency',billed:{$sum:'$feeCents'},collected:{$sum:'$paidCents'},clients:{$sum:1},
fullyPaid:{$sum:{$cond:[{$eq:['$payStatus','paid']},1,0]}},partial:{$sum:{$cond:[{$eq:['$payStatus','partial']},1,0]}},unpaid:{$sum:{$cond:[{$eq:['$payStatus','unpaid']},1,0]}}}}])]);
s.json({leads:leads.map(l=>out(l,q.user)),totals:totals.map(t=>({currency:t._id,...t,outstanding:t.billed-t.collected}))})});
payR.post('/:pid/void',rl(30),stepUp,v(z.object({pid:idStr}),'params'),v(z.object({reason:z.string().min(3).max(200)}).strict()),async(q,s)=>{
const p=await Payment.findById(q.params.pid);if(!p||p.voided)return s.status(404).json({error:'Payment not found or already voided'});p.voided=true;p.voidReason=q.body.reason;p.voidedBy=q.user.id;await p.save();
const l=await Lead.findById(p.lead).select(M);l.log.push({by:q.user.name,text:'Payment voided'});await recalc(l);await audit(q,'payment_voided',p.id,{reason:q.body.reason});s.json({lead:out(l,q.user)})});
r.post('/bulk',role('admin'),rl(20),v(z.object({ids:z.array(idStr).min(1).max(100),status:ST,followUpDate:D.optional(),reason:z.string().max(300).optional()}).strict()),async(q,s)=>{
const {ids,status,followUpDate,reason}=q.body;if((status==='follow_up'&&!followUpDate)||(['failed','follow_up'].includes(status)&&!reason))return s.status(400).json({error:'Reason (and date for follow-up) required'});
const f={_id:trusted({$in:ids}),deleted:false},set={status,reviewedBy:q.user.id,reviewedAt:new Date()};let un={};if(status==='follow_up'){set.followUpDate=followUpDate;set.followUpReason=reason}else un={followUpDate:1,followUpReason:1};
await Lead.updateMany(f,{$set:set,$unset:un,$push:{log:{by:q.user.name,text:`Status: ${status} (bulk)`}}});
if(status==='passed')await Lead.updateMany({...f,feeCents:0},{$set:{feeCents:(await Settings.findOne({key:'main'}))?.defaultFeeCents??cfg.DEFAULT_FEE_CENTS}});await audit(q,'lead_bulk_status',undefined,{status,count:ids.length});s.json({ok:true,count:ids.length})});
r.post('/export',role('admin'),rl(5,3600e3),stepUp,async(q,s)=>{const ls=await Lead.find({deleted:false}).select(M).populate('agent','name').lean();
const esc=x=>{x=x==null?'':String(x);if(/^[=+\-@\t\r]/.test(x))x="'"+x;return'"'+x.replace(/"/g,'""')+'"'},cols=['company','contact','jobTitle','phone','email','address','country','timeZone','meetingDate','meetingTime','status','source','currency'];
const rows=[[...cols,'agent','feeCents','paidCents','payStatus'].join(','),...ls.map(l=>[...cols.map(c=>esc(l[c])),esc(l.agent?.name),l.feeCents??'',l.paidCents??'',l.payStatus??''].join(','))];
await audit(q,'leads_exported',undefined,{count:ls.length});notify('admins',`${q.user.name} exported ${ls.length} leads`);s.type('text/csv').attachment('leads.csv').send(rows.join('\n'))});
export default r;export {payR};
