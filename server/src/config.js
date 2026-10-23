import dotenv from 'dotenv';
import fs from 'fs';
import { z } from 'zod';
import { fileURLToPath } from 'url';
import path from 'path';

const curDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(curDir, '../../.env');
const serverEnv = path.resolve(curDir, '../.env');

// Support loading both root .env and server/.env with server/.env overriding
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });
if (fs.existsSync(serverEnv)) dotenv.config({ path: serverEnv, override: true });

const s = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(5000),
  MONGODB_URI: z.string().optional().transform(v => v || undefined),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  JWT_SECRET: z.string().min(32),
  ADMIN_USERNAME: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  DEFAULT_FEE_CENTS: z.coerce.number().int().default(500000),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-1.5-flash'),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().default('mistralai/ministral-3b-2512'),
  AI_PROVIDER: z.enum(['openrouter', 'gemini', 'mock']).default('openrouter'),
  SPEECH_SERVER_URL: z.string().trim().default('http://127.0.0.1:18000'),
  SPEECH_API_KEY: z.string().trim().optional(),
  N8N_WEBHOOK_URL: z.string().optional(),
  N8N_WEBHOOK_SECRET: z.string().optional(),
  COPILOT_MAX_TOKENS: z.coerce.number().int().default(1024),
  COPILOT_DAILY_LIMIT: z.coerce.number().int().default(200)
});

const p = s.safeParse(process.env);
if (!p.success) {
  console.error('Invalid environment:', p.error.issues.map(i => i.path + ': ' + i.message).join('; '));
  process.exit(1);
}

export const cfg = { ...p.data, isProd: p.data.NODE_ENV === 'production' };
if (cfg.isProd && (cfg.JWT_SECRET.length < 64 || !cfg.MONGODB_URI)) {
  console.error('Production needs JWT_SECRET (64+ chars) and MONGODB_URI');
  process.exit(1);
}
