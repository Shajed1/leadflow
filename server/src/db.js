import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { cfg } from './config.js';

export const MONGO_OPTIONS = {
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  maxPoolSize: 10,
  minPoolSize: 1,
  heartbeatFrequencyMS: 10000,
  autoIndex: !cfg.isProd
};

// Safe URI string without exposing credentials
export function maskUri(uri) {
  if (!uri) return 'undefined';
  return uri.replace(/\/\/[^:]+:[^@]+@/, '//***:***@');
}

export function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

export function getDbState() {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  const code = mongoose.connection.readyState;
  return {
    connected: code === 1,
    state: states[code] || 'unknown',
    code
  };
}

let listenersInitialized = false;
function initListeners() {
  if (listenersInitialized) return;
  listenersInitialized = true;

  mongoose.connection.on('connected', () => {
    console.log('MongoDB connection established successfully.');
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('MongoDB connection lost. Mongoose will attempt automatic reconnection...');
  });

  mongoose.connection.on('reconnected', () => {
    console.log('MongoDB reconnected successfully.');
  });

  mongoose.connection.on('error', (err) => {
    console.error(`MongoDB connection error: ${err.message}`);
  });
}

export async function connect() {
  initListeners();
  let uri = cfg.MONGODB_URI;

  if (uri && uri.includes('<db_password>')) {
    if (cfg.isProd) {
      console.error('MONGODB_URI still contains <db_password>. Set your real password in .env');
      process.exit(1);
    }
    console.warn('\n!!! MONGODB_URI still contains <db_password>, so data goes to the EMBEDDED local database, NOT Atlas.\n!!! Put your Atlas password in .env and restart.\n');
    uri = undefined;
  }

  if (!uri) {
    if (cfg.isProd) throw new Error('MONGODB_URI required in production');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const dbPath = path.resolve(process.cwd(), '../.data/mongo');
    fs.mkdirSync(dbPath, { recursive: true });
    const m = await MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger', port: 27018 } });
    uri = m.getUri('leadflow');
    console.log('Embedded MongoDB started (dev only)');
  }

  await mongoose.connect(uri, MONGO_OPTIONS);
  return mongoose.connection;
}

export async function connectWithRetry(maxRetries = 3, initialDelayMs = 1000) {
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt++;
    try {
      await connect();
      return true;
    } catch (err) {
      console.error(`MongoDB connection attempt ${attempt}/${maxRetries} failed: ${err.message}`);
      if (attempt < maxRetries) {
        const delay = initialDelayMs * Math.pow(2, attempt - 1);
        console.log(`Retrying MongoDB connection in ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  return false;
}
