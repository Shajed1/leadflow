import {Router} from 'express';import {z} from 'zod';import mongoose from 'mongoose';
import {Lead} from './models.js';import {auth,role} from './auth.js';import {v,rl,audit} from './security.js';
const {Schema,model}=mongoose,Id=Schema.Types.ObjectId,str=(n,r=false)=>({type:String,trim:true,maxlength:n,required:r});
export const Delivery=model('Delivery',new Schema({
lead:{type:Id,ref:'Lead',required:true,unique:true},
deliveredAt:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/},
followUpDays:{type:Number,default:45,min:1,max:365},
projectName:str(120),summary:str(1000),invoiceNo:str(60),contractUrl:str(500),invoiceUrl:str(500),
closed:{type:Boolean,default:false},
contacts:[{at:{type:Date,default:Date.now},by:str(80),kind:{type:String,enum:['call','sms','whatsapp','email','note'],required:true},outcome:{type:String,enum:['','reached','no_answer','voicemail','sent'],default:''},note:str(500)}]
},{timestamps:true}));
const DAY=864e5,today=()=>new Date().toISOString().slice(0,10),days=(a,b)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/DAY);
const POP={path:'lead',select:'company contact jobTitle phone email currency country timeZone agent deleted +feeCents +paidCents +payStatus',populate:{path:'agent',select:'name'}};
const view=d=>{const o=d.toObject();delete o.__v;const n=days(o.deliveredAt,today()),left=o.followUpDays-n,last=o.contacts.length?o.contacts[o.contacts.length-1].at:null,since=last?Math.floor((Date.now()-new Date(last))/DAY):null;
let state='ok';if(o.closed)state='closed';else if(left<0)state='ended';else if((since===null&&n>=3)||(since!==null&&since>=14))state='due';
return{...o,dayNum:n,daysLeft:left,lastContactAt:last,state}};
const idStr=z.string().regex(/^[a-f\d]{24}$/i),oid=z.object({id:idStr}),D=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const url=z.string().max(500).refine(u=>u===''||/^https?:\/\/\S+$/i.test(u),'Link must start with http:// or https://').optional();
const info={projectName:z.string().max(120).optional(),summary:z.string().max(1000).optional(),invoiceNo:z.string().max(60).optional(),contractUrl:url,invoiceUrl:url,followUpDays:z.number().int().min(1).max(365).optional()};
const r=Router();r.use(auth,role('admin'));
r.get('/',async(q,s)=>{const ds=await Delivery.find().sort('-deliveredAt').limit(500).populate(POP);s.json({deliveries:ds.filter(d=>d.lead&&!d.lead.deleted).map(view)})});
r.post('/',rl(30),v(z.object({leadId:idStr,deliveredAt:D.optional(),...info}).strict()),async(q,s)=>{
const {leadId,deliveredAt,...rest}=q.body,at=deliveredAt||today();if(at>today())return s.status(400).json({error:'Delivery date cannot be in the future'});
const l=await Lead.findOne({_id:leadId,deleted:false,status:'passed'}).select('_id');if(!l)return s.status(404).json({error:'Only passed leads can be marked delivered'});
if(await Delivery.exists({lead:l.id}))return s.status(409).json({error:'This project is already marked delivered'});
const d=await Delivery.create({lead:l.id,deliveredAt:at,...rest});await Lead.updateOne({_id:l.id},{$push:{log:{by:q.user.name,text:'Project marked delivered'}}});
await audit(q,'project_delivered',l.id);s.status(201).json({delivery:view(await Delivery.findById(d.id).populate(POP))})});
r.patch('/:id',rl(60),v(oid,'params'),v(z.object({...info,deliveredAt:D.optional(),closed:z.boolean().optional()}).strict()),async(q,s)=>{
const d=await Delivery.findByIdAndUpdate(q.params.id,{$set:q.body},{new:true,runValidators:true}).populate(POP);if(!d)return s.sendStatus(404);
await audit(q,'delivery_updated',d.id,{closed:q.body.closed});s.json({delivery:view(d)})});
r.post('/:id/contact',rl(60),v(oid,'params'),v(z.object({kind:z.enum(['call','sms','whatsapp','email','note']),outcome:z.enum(['','reached','no_answer','voicemail','sent']).optional(),note:z.string().max(500).optional()}).strict()),async(q,s)=>{
const c={at:new Date(),by:q.user.name,kind:q.body.kind,outcome:q.body.outcome||'',note:q.body.note||''};
const d=await Delivery.findByIdAndUpdate(q.params.id,{$push:{contacts:{$each:[c],$slice:-200}}},{new:true,runValidators:true}).populate(POP);if(!d)return s.sendStatus(404);
await audit(q,'delivery_contact_logged',d.id,{kind:c.kind});s.status(201).json({delivery:view(d)})});
export default r;
