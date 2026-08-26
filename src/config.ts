/**
 * config.ts — Environment configuration
 */

import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';

// ESM equivalent of __dirname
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
