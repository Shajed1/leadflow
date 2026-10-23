import mongoose from 'mongoose';import fs from 'fs';import path from 'path';import {cfg} from './config.js';
export async function connect(){let uri=cfg.MONGODB_URI;
if(uri&&uri.includes('<db_password>')){if(cfg.isProd){console.error('MONGODB_URI still contains <db_password>. Set your real password in .env');process.exit(1)}
console.warn('\n!!! MONGODB_URI still contains <db_password>, so data goes to the EMBEDDED local database, NOT Atlas.\n!!! Put your Atlas password in .env and restart.\n');uri=undefined}
if(!uri){if(cfg.isProd)throw new Error('MONGODB_URI required in production');
const {MongoMemoryServer}=await import('mongodb-memory-server');const dbPath=path.resolve(process.cwd(),'../.data/mongo');fs.mkdirSync(dbPath,{recursive:true});
const m=await MongoMemoryServer.create({instance:{dbPath,storageEngine:'wiredTiger',port:27018}});uri=m.getUri('leadflow');console.log('Embedded MongoDB started (dev only)')}
await mongoose.connect(uri,{autoIndex:!cfg.isProd})}
