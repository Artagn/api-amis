import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

const DB_FILE = path.resolve('crm_db.json');
const ENV_FILE = path.resolve('.env');

// --- IN-MEMORY TOKEN CACHE VARIABLES (Managed here to avoid ES Module circular imports) ---
export let cachedToken = null;
export let cachedTokenExpiredTicks = 0;

export function updateTokenCache(token, ticks) {
  cachedToken = token;
  cachedTokenExpiredTicks = ticks;
}

export function invalidateTokenCache() {
  cachedToken = null;
  cachedTokenExpiredTicks = 0;
  console.log('[Token Cache] Memory token cache has been invalidated.');
}

// --- AES-256-GCM CRYPTO SECTION ---
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const KEY_LENGTH = 32;

function getOrCreateKey() {
  let keyHex = process.env.ENCRYPTION_KEY;
  
  if (!keyHex) {
    if (fs.existsSync(ENV_FILE)) {
      const envContent = fs.readFileSync(ENV_FILE, 'utf-8');
      const match = envContent.match(/^ENCRYPTION_KEY=(.+)$/m);
      if (match) {
        keyHex = match[1].trim();
      }
    }
  }

  if (!keyHex) {
    const newKey = crypto.randomBytes(KEY_LENGTH);
    keyHex = newKey.toString('hex');
    const envLine = `\nENCRYPTION_KEY=${keyHex}\n`;
    fs.appendFileSync(ENV_FILE, envLine, 'utf-8');
    process.env.ENCRYPTION_KEY = keyHex;
    console.log('Generated new secure ENCRYPTION_KEY and saved to .env');
  }

  try {
    return Buffer.from(keyHex, 'hex');
  } catch (error) {
    console.error('Invalid ENCRYPTION_KEY in .env, generating a temporary key.', error);
    return crypto.randomBytes(KEY_LENGTH);
  }
}

const ENCRYPTION_KEY = getOrCreateKey();

export function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
  
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decrypt(ciphertext) {
  if (!ciphertext) return '';
  try {
    const parts = ciphertext.split(':');
    if (parts.length !== 3) {
      throw new Error('Invalid ciphertext format');
    }
    
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encryptedText = Buffer.from(parts[2], 'hex');
    
    const decipher = crypto.createDecipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
    decipher.setAuthTag(authTag);
    
    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  } catch (error) {
    console.warn('[Crypto Fallback] Failed to decrypt data. Credential might be cleared or key changed.', error.message);
    return null;
  }
}

// --- QUEUE-BASED MUTEX LOCK SECTION ---
class Mutex {
  constructor() {
    this.queue = Promise.resolve();
  }

  async run(fn) {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });

    this.queue = this.queue.then(async () => {
      try {
        const result = await fn();
        resolve(result);
      } catch (err) {
        reject(err);
      }
    });

    return promise;
  }
}

const dbLock = new Mutex();

const DEFAULT_DB = {
  config: {
    app_id: '',
    access_code: '',
    org_company_code: '',
    env: 'test'
  },
  auth: {
    access_token: '',
    expired_time: '',
    expired_time_ticks: 0
  },
  orders: []
};

function rawRead() {
  if (!fs.existsSync(DB_FILE)) {
    return JSON.parse(JSON.stringify(DEFAULT_DB));
  }
  
  try {
    const data = fs.readFileSync(DB_FILE, 'utf-8');
    const db = JSON.parse(data);
    
    if (db.config) {
      if (db.config.access_code) {
        const decryptedCode = decrypt(db.config.access_code);
        if (decryptedCode === null) {
          console.warn('[DB Fallback] Clearing access_code due to decryption failure.');
          db.config.access_code = '';
        } else {
          db.config.access_code = decryptedCode;
        }
      }
    }
    
    if (db.auth) {
      if (db.auth.access_token) {
        const decryptedToken = decrypt(db.auth.access_token);
        if (decryptedToken === null) {
          console.warn('[DB Fallback] Clearing access_token due to decryption failure.');
          db.auth.access_token = '';
          db.auth.expired_time = '';
          db.auth.expired_time_ticks = 0;
          // Invalidate RAM cache since database token is unreadable/wiped
          invalidateTokenCache();
        } else {
          db.auth.access_token = decryptedToken;
        }
      }
    }
    
    return {
      config: { ...DEFAULT_DB.config, ...db.config },
      auth: { ...DEFAULT_DB.auth, ...db.auth },
      orders: db.orders || []
    };
  } catch (error) {
    console.error('Failed to parse database file. Resetting to defaults.', error);
    return JSON.parse(JSON.stringify(DEFAULT_DB));
  }
}

export async function getDb() {
  return dbLock.run(async () => {
    return rawRead();
  });
}

export async function saveDb(data) {
  return dbLock.run(async () => {
    return rawWrite(data);
  });
}

async function rawWrite(data) {
  try {
    const dbCopy = JSON.parse(JSON.stringify(data));
    
    if (dbCopy.config && dbCopy.config.access_code) {
      dbCopy.config.access_code = encrypt(dbCopy.config.access_code);
    }
    if (dbCopy.auth && dbCopy.auth.access_token) {
      dbCopy.auth.access_token = encrypt(dbCopy.auth.access_token);
    }
    
    const tmpFile = `${DB_FILE}.tmp`;
    const jsonContent = JSON.stringify(dbCopy, null, 2);
    
    await fs.promises.writeFile(tmpFile, jsonContent, 'utf-8');
    await fs.promises.rename(tmpFile, DB_FILE);
    return true;
  } catch (error) {
    console.error('Failed to write database file:', error);
    throw error;
  }
}

export async function updateDb(updateFn) {
  return dbLock.run(async () => {
    const db = rawRead();
    await updateFn(db);
    await rawWrite(db);
    return db;
  });
}
