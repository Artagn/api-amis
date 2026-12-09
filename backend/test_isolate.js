// Import this FIRST in every test file (before db.js / server.js / misaClient.js).
// ES modules are evaluated in import order, so the process moves into a fresh
// temporary directory before db.js resolves crm_db.json and .env: tests can never
// read, overwrite or delete the real database or keys. The directory is removed
// when the process exits.
import fs from 'fs';
import os from 'os';
import path from 'path';

export const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amis-crm-test-'));
process.chdir(testDir);

process.on('exit', () => {
  try {
    process.chdir(os.tmpdir());
    fs.rmSync(testDir, { recursive: true, force: true });
  } catch {
    // best effort: the OS cleans its temp directory eventually
  }
});
