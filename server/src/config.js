import dotenv from 'dotenv';import {z} from 'zod';import {fileURLToPath} from 'url';import path from 'path';
dotenv.config({path:path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../.env')});
const s=z.object({NODE_ENV:z.enum(['development','production','test']).default('development'),PORT:z.coerce.number().default(5000),
MONGODB_URI:z.string().optional().transform(v=>v||undefined),CLIENT_ORIGIN:z.string().url().default('http://localhost:5173'),
JWT_SECRET:z.string().min(32),ADMIN_USERNAME:z.string().default('admin'),ADMIN_PASSWORD:z.string().min(12).optional(),DEFAULT_FEE_CENTS:z.coerce.number().int().default(500000)});
const p=s.safeParse(process.env);if(!p.success){console.error('Invalid environment:',p.error.issues.map(i=>i.path+': '+i.message).join('; '));process.exit(1)}
export const cfg={...p.data,isProd:p.data.NODE_ENV==='production'};
if(cfg.isProd&&(cfg.JWT_SECRET.length<64||!cfg.MONGODB_URI)){console.error('Production needs JWT_SECRET (64+ chars) and MONGODB_URI');process.exit(1)}
