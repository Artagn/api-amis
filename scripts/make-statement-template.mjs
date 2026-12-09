// Regenerates frontend/public/mau-so-phu-ngan-hang.xlsx (the bank statement
// template downloadable from the "Nhập sổ phụ" dialog).
// Usage (after `npm install` in backend): node scripts/make-statement-template.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStatementTemplate } from '../backend/statementTemplate.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'frontend', 'public', 'mau-so-phu-ngan-hang.xlsx');
fs.writeFileSync(target, buildStatementTemplate());
console.log(`Wrote ${path.relative(root, target)}`);
