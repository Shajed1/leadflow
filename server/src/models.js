import mongoose from 'mongoose';const {Schema,model}=mongoose,Id=Schema.Types.ObjectId,T={timestamps:true};
mongoose.set('sanitizeFilter',true);mongoose.set('strictQuery',true);
const str=(n,r=false)=>({type:String,trim:true,maxlength:n,required:r});
export const User=model('User',new Schema({name:str(80,true),username:{type:String,required:true,unique:true,lowercase:true,trim:true,match:/^[a-z0-9._-]{3,30}$/},
passwordHash:{type:String,select:false},role:{type:String,enum:['admin','agent'],default:'agent'},isActive:{type:Boolean,default:true},mustChangePassword:{type:Boolean,default:true},
failedLogins:{type:Number,default:0},lockUntil:Date,tokenVersion:{type:Number,default:0},monthlyTarget:{type:Number,default:30},lastLoginAt:Date,lastSeen:Date,totpSecret:{type:String,select:false},totpEnabled:{type:Boolean,default:false},backupCodes:{type:[String],select:false},passwordHistory:{type:[String],select:false}},T));
export const Lead=model('Lead',new Schema({agent:{type:Id,ref:'User',required:true,index:true},createdBy:{type:Id,ref:'User',required:true},
company:str(120,true),contact:str(80,true),jobTitle:str(80,true),phone:str(20,true),email:str(120),address:str(240,true),website:str(200),
country:{type:String,enum:['Canada','Australia','New Zealand','Bangladesh','Other'],default:'Canada'},timeZone:str(60),currency:{type:String,enum:['CAD','AUD','NZD','BDT','USD'],default:'CAD'},
meetingDate:{type:String,match:/^\d{4}-\d{2}-\d{2}$/,required:true},meetingTime:{type:String,match:/^\d{2}:\d{2}$/,required:true},notes:str(2000),adminNotes:str(2000),
priority:{type:String,enum:['low','medium','high'],default:'medium'},source:str(60),tags:[str(30)],status:{type:String,enum:['pending','passed','failed','follow_up'],default:'pending',index:true},
followUpDate:String,followUpReason:str(300),reviewedBy:{type:Id,ref:'User'},reviewedAt:Date,
feeCents:{type:Number,default:0,min:0,select:false},paidCents:{type:Number,default:0,min:0,select:false},payStatus:{type:String,enum:['unpaid','partial','paid'],default:'unpaid',select:false,index:true},deleted:{type:Boolean,default:false,index:true},
log:[{_id:false,at:{type:Date,default:Date.now},by:String,text:str(300)}]},T).index({company:'text',contact:'text',phone:'text'}).index({phone:1}).index({email:1}).index({deleted:1,createdAt:-1}).index({agent:1,deleted:1,createdAt:-1}).index({deleted:1,status:1,followUpDate:1}).index({deleted:1,meetingDate:1}));
export const Payment=model('Payment',new Schema({lead:{type:Id,ref:'Lead',required:true,index:true},amountCents:{type:Number,required:true,min:1},date:{type:String,required:true},
note:str(200),recordedBy:{type:Id,ref:'User'},voided:{type:Boolean,default:false},voidReason:str(200),voidedBy:{type:Id,ref:'User'}},T).index({voided:1,createdAt:-1}));
export const Attendance=model('Attendance',new Schema({agent:{type:Id,ref:'User',required:true},date:{type:String,required:true},status:{type:String,enum:['P','L','A'],required:true},markedBy:{type:Id,ref:'User'}},T).index({agent:1,date:1},{unique:true}).index({date:1}));
export const CallLog=model('CallLog',new Schema({agent:{type:Id,ref:'User',required:true,index:true},lead:{type:Id,ref:'Lead'},outcome:{type:String,enum:['connected','no_answer','follow_up','not_interested'],required:true},durationSec:{type:Number,min:0,max:36000,default:0},note:str(300)},T).index({createdAt:-1}));
// Daily call counts: one tiny document per agent per day (no per-call rows)
export const DailyCalls=model('DailyCalls',new Schema({agent:{type:Id,ref:'User',required:true},date:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/},count:{type:Number,required:true,min:0,max:5000}},T).index({agent:1,date:1},{unique:true}).index({date:1}));
// Call sheets: ONLY the sheet name/link/serial range is stored, never the sheet rows
export const Sheet=model('Sheet',new Schema({agent:{type:Id,ref:'User',required:true,index:true},name:str(120,true),link:str(500),serials:str(120),note:str(300),active:{type:Boolean,default:true},assignedBy:{type:Id,ref:'User'}},T));
export const AuditLog=model('AuditLog',new Schema({actor:{type:Id,ref:'User'},action:{type:String,index:true},target:String,meta:Schema.Types.Mixed,ip:String,ua:String},{timestamps:{createdAt:true,updatedAt:false}}).index({createdAt:-1}));
export const RefreshToken=model('RefreshToken',new Schema({user:{type:Id,ref:'User',index:true},hash:{type:String,unique:true},family:{type:String,index:true},used:{type:Boolean,default:false},expiresAt:{type:Date,index:{expires:0}}}));
export const Notification=model('Notification',new Schema({user:{type:Id,ref:'User',index:true},text:str(200),read:{type:Boolean,default:false}},{timestamps:{createdAt:true,updatedAt:false}}));
export const Settings=model('Settings',new Schema({key:{type:String,default:'main',unique:true},agencyName:{type:String,default:'LeadFlow',maxlength:80},agencyTimeZone:{type:String,default:'America/Toronto',maxlength:60},defaultFeeCents:{type:Number,default:500000,min:0},sources:[str(40)],tags:[str(30)]}));
export const RateHit=model('RateHit',new Schema({_id:String,n:Number,exp:{type:Date,index:{expires:0}}},{versionKey:false}));
