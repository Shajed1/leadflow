import express from 'express';import pino from 'pino';import {security,csrf} from './security.js';import authR from './routes/authRoutes.js';import usersR from './routes/userRoutes.js';
import path from 'path';import {fileURLToPath} from 'url';import {cfg} from './config.js';import leadsR,{payR} from './routes/leadRoutes.js';import {attR,callR,anR,auR,setR,noR,shR} from './routes/miscRoutes.js';
import delR from './delivery.js';import invR from './invoices.js';import copilotR from './copilot.js';
export const log=pino({redact:['req.headers.cookie','password','*.password']});
export const app=express();security(app);
app.get('/api/v1/health',(q,s)=>s.json({ok:true}));
app.use('/api/v1',csrf);app.use('/api/v1/delivered',delR);
app.use('/api/v1/auth',authR);app.use('/api/v1/users',usersR);app.use('/api/v1/leads',leadsR);app.use('/api/v1/payments',payR);
app.use('/api/v1/attendance',attR);app.use('/api/v1/calls',callR);app.use('/api/v1/analytics',anR);app.use('/api/v1/audit',auR);app.use('/api/v1/settings',setR);app.use('/api/v1/notifications',noR);app.use('/api/v1/sheets',shR);app.use('/api/v1/invoices',invR);app.use('/api/v1/copilot',copilotR);
if(cfg.isProd){const dist=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../client/dist');app.use(express.static(dist));app.get(/^\/(?!api).*/,(q,s)=>s.sendFile(path.join(dist,'index.html')))}
app.use((q,s)=>s.status(404).json({error:'Not found'}));
app.use((e,q,s,_n)=>{log.error({err:e.message});s.status(e.status||500).json({error:'Server error'})});
