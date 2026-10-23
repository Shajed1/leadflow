// Server entry point
import {cfg} from './config.js';import {connect} from './db.js';import {app,log} from './app.js';import {User} from './models.js';import {hash} from './auth.js';import {seedDemo} from './seed.js';
await connect();
if(!await User.exists({$or:[{role:'admin'},{role:'superadmin'}]})&&cfg.ADMIN_PASSWORD){await User.create({name:'Admin',username:cfg.ADMIN_USERNAME,role:'superadmin',isSuperAdmin:true,passwordHash:await hash(cfg.ADMIN_PASSWORD),mustChangePassword:true});log.info('First super admin created from .env')}
if(process.argv.includes('--seed-demo')&&!cfg.isProd)await seedDemo();
app.listen(cfg.PORT,()=>console.log(`\nLeadFlow API  -> http://localhost:${cfg.PORT}/api/v1/health\nLeadFlow Web  -> ${cfg.CLIENT_ORIGIN}\n`));
