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

/**
 * Read a secret from process.env / .env; if missing, generate a random hex value,
 * append it to .env and return it. Never logs the secret value itself.
 */
export function getOrCreateEnvSecret(name, byteLength = 32) {
  let value = process.env[name];

  if (!value && fs.existsSync(ENV_FILE)) {
    const envContent = fs.readFileSync(ENV_FILE, 'utf-8');
    const match = envContent.match(new RegExp(`^${name}=(.+)$`, 'm'));
    if (match) {
      value = match[1].trim();
    }
  }

  if (!value) {
    value = crypto.randomBytes(byteLength).toString('hex');
    fs.appendFileSync(ENV_FILE, `\n${name}=${value}\n`, 'utf-8');
    console.log(`Generated new secure ${name} and saved to ${ENV_FILE}`);
  }

  process.env[name] = value;
  return value;
}

function getOrCreateKey() {
  const keyHex = getOrCreateEnvSecret('ENCRYPTION_KEY', KEY_LENGTH);
  // Buffer.from(..., 'hex') never throws on bad input, so validate explicitly.
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error('ENCRYPTION_KEY in .env must be exactly 64 hex characters (32 bytes).');
  }
  return Buffer.from(keyHex, 'hex');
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
  orders: [],
  // Payment reconciliation
  bank_accounts: [],
  bank_transactions: [],
  statement_batches: []
};

const ARRAY_COLLECTIONS = ['orders', 'bank_accounts', 'bank_transactions', 'statement_batches'];

export class DbCorruptedError extends Error {
  constructor(message, backupFile) {
    super(message);
    this.name = 'DbCorruptedError';
    this.backupFile = backupFile;
  }
}

let corruptBackupFile = null;

/**
 * Called when crm_db.json exists but cannot be parsed. Keeps one backup copy of the
 * broken file and throws, so that no caller can ever overwrite real data with an
 * empty default database.
 */
function handleCorruptDb(parseError) {
  if (!corruptBackupFile) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    corruptBackupFile = `${DB_FILE}.corrupt-${stamp}`;
    try {
      fs.copyFileSync(DB_FILE, corruptBackupFile);
    } catch (copyError) {
      console.error('[DB] Could not back up corrupted database file:', copyError.message);
    }
  }
  const message =
    `Database file ${DB_FILE} is corrupted (${parseError.message}). ` +
    `All reads/writes are blocked to prevent data loss. A copy was saved to ${corruptBackupFile}. ` +
    `Repair or restore the file, then restart the server.`;
  console.error(`[DB] ${message}`);
  throw new DbCorruptedError(message, corruptBackupFile);
}

function rawRead() {
  if (!fs.existsSync(DB_FILE)) {
    return JSON.parse(JSON.stringify(DEFAULT_DB));
  }

  let db;
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    if (!db || typeof db !== 'object' || Array.isArray(db)) {
      throw new Error('root value is not an object');
    }
    for (const name of ARRAY_COLLECTIONS) {
      if (db[name] !== undefined && !Array.isArray(db[name])) {
        throw new Error(`"${name}" is not an array`);
      }
    }
  } catch (error) {
    handleCorruptDb(error);
  }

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
    orders: db.orders || [],
    bank_accounts: db.bank_accounts || [],
    bank_transactions: db.bank_transactions || [],
    statement_batches: db.statement_batches || []
  };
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
