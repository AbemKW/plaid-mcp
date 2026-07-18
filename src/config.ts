/**
 * config.ts — Environment configuration
 *
 * TypeScript lesson: `process.env` reads environment variables — identical
 * to Python's `os.environ`. The `dotenv/config` import auto-loads the .env file.
 */

import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';

// ESM equivalent of __dirname (not available in ES modules by default)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required env var: ${key}\nCopy .env.example to .env and fill it in.`);
  }
  return value;
}

export const config = {
  plaid: {
    clientId: requireEnv('PLAID_CLIENT_ID'),
    secret: requireEnv('PLAID_SECRET'),
    // TypeScript: `as 'sandbox' | 'production'` narrows the type from generic string
    // so the compiler catches typos (e.g. 'prodution') at build time.
    env: (process.env['PLAID_ENV'] ?? 'sandbox') as 'sandbox' | 'production',
  },
  encryption: {
    key: requireEnv('ENCRYPTION_KEY'),
  },
  // Where we store the single encrypted JSON file containing access tokens
  tokensPath: path.resolve(
    PROJECT_ROOT,
    process.env['TOKENS_PATH'] ?? './tokens.enc.json'
  ),
} as const;
