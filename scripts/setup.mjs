import fs from 'fs';import crypto from 'crypto';
if(!fs.existsSync('.env')){const r=n=>crypto.randomBytes(n).toString('hex'),pw=r(8)+'Aa1!';
fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace('__JWT__',r(48)).replace('__ADMINPW__',pw),{mode:0o600});
console.log(`\n.env created with fresh secrets.\nFirst admin -> username: admin   password: ${pw}\n(You must change it at first login.)\n`)}
