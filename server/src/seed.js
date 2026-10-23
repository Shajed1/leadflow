import {User,Lead,Payment,Attendance,CallLog} from './models.js';import {hash,genPw} from './auth.js';
export async function seedDemo(){if(await User.exists({role:'agent'}))return console.log('Demo data already present');
const names=['Rafi Ahmed','Nusrat Jahan','Tanvir Hasan','Mitu Akter','Sabbir Khan'],ag=[];console.log('\nDemo agents (temporary passwords, change at first login):');
for(const n of names){const u=n.split(' ')[0].toLowerCase(),p=genPw();ag.push(await User.create({name:n,username:u,passwordHash:await hash(p),mustChangePassword:true}));console.log(`  ${u} / ${p}`)}
const admin=await User.findOne({role:'admin'}),day=o=>new Date(Date.now()+o*864e5).toISOString().slice(0,10);
const CO=['Bloom Cafe','Nova Dental','Urban Fit Gym','Pixel Studio','Green Leaf Foods','Skyline Realty','Zen Spa','Alpha Tutors','Maple Motors','Craft Bakery','Blue Wave Travel','Apex Legal'],CP=['Karim Uddin','Sadia Islam','Imran Hossain','Farhana Rahman'],ST=['passed','pending','failed','follow_up','passed','pending','follow_up','passed'];
for(let i=0;i<40;i++){const au=i%2,a=ag[i%5],st=ST[(i*3+(i/5|0)+i%7)%8],fee=st==='passed'?500000+(i%4)*250000:0,m=i%3,paid=st!=='passed'?0:m===0?fee:m===1?Math.round(fee*.4):0;
const l=await Lead.create({agent:a.id,createdBy:a.id,company:CO[i%12]+(i>=12?' '+(i/12|0):''),contact:CP[i%4],jobTitle:['Owner','Manager','Director'][i%3],phone:(au?'+6140':'+1416')+String(5550100+i).padStart(7,'0'),email:`info${i}@example.com`,
address:`${10+i} Main St, ${au?'Sydney NSW':'Toronto ON'}`,country:au?'Australia':'Canada',timeZone:au?'Australia/Sydney':'America/Toronto',currency:au?'AUD':'CAD',meetingDate:day((i%9)-2),meetingTime:`1${i%9}:30`,status:st,
followUpDate:st==='follow_up'?day(i%5+1):undefined,followUpReason:st==='follow_up'?'Waiting for decision':undefined,feeCents:fee,paidCents:paid,payStatus:!paid?'unpaid':paid>=fee?'paid':'partial',createdAt:new Date(Date.now()-(i%14)*864e5),log:[{by:a.name,text:'Lead submitted'}]});
if(paid)await Payment.create({lead:l.id,amountCents:paid,date:day(-2),note:'Seed payment',recordedBy:admin?.id})}
for(const a of ag){for(let d=1;d<=13;d++){const j=d*7+a.id.charCodeAt(23);await Attendance.create({agent:a.id,date:day(-d),status:j%11===0?'A':j%6===0?'L':'P',markedBy:admin?.id})}
for(let c=0;c<12;c++)await CallLog.create({agent:a.id,outcome:['connected','no_answer','follow_up','not_interested'][c%4],durationSec:60+c*20})}
console.log('Demo data created\n')}
