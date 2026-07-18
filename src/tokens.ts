/**
 * tokens.ts — Read and write the encrypted access tokens file.
 *
 * This is the ONLY thing we persist to disk. The file is a JSON object
 * mapping item_id → { institution_name, access_token_enc }.
 *
 * Encryption: AES-256-GCM using Node's built-in `crypto` module.
 * Format of each encrypted value: "base64(iv):base64(authTag):base64(ciphertext)"
 *
 * TypeScript lesson:
 *   - `interface` defines a named object shape (like a dataclass without behavior)
 *   - `Record<string, T>` = dictionary with string keys and values of type T
 *   - `fs.existsSync` — synchronous file check, safe here since it's startup-only
 */

import crypto from 'crypto';
import fs from 'fs';
import { config } from './config.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TokenEntry {
  institution_id: string;
  institution_name: string;
  access_token_enc: string; // AES-256-GCM encrypted access token
  added_at: string;         // ISO timestamp when we linked this account
}

// The shape of the JSON file on disk
type TokensFile = Record<string, TokenEntry>; // item_id → TokenEntry

// ─── Encryption helpers ───────────────────────────────────────────────────────

function deriveKey(): Buffer {
  // SHA-256 of the passphrase gives a 32-byte key (required for AES-256)
  return crypto.createHash('sha256').update(config.encryption.key).digest();
}

function encryptString(plaintext: string): string {
  const key = deriveKey();
  const iv = crypto.randomBytes(12); // 12 bytes standard for AES-GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString('base64'), authTag.toString('base64'), encrypted.toString('base64')].join(':');
}

function decryptString(encoded: string): string {
  const key = deriveKey();
  const [ivB64, authTagB64, ciphertextB64] = encoded.split(':');
  if (!ivB64 || !authTagB64 || !ciphertextB64) throw new Error('Invalid token format');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(authTagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

// ─── File I/O ─────────────────────────────────────────────────────────────────

function readTokensFile(): TokensFile {
  if (!fs.existsSync(config.tokensPath)) return {};
  const raw = fs.readFileSync(config.tokensPath, 'utf8');
  return JSON.parse(raw) as TokensFile;
}

function writeTokensFile(data: TokensFile): void {
  fs.writeFileSync(config.tokensPath, JSON.stringify(data, null, 2), 'utf8');
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Save a new linked account's access token (encrypted) */
export function saveToken(params: {
  item_id: string;
  institution_id: string;
  institution_name: string;
  access_token: string; // plain text — encrypted before writing
}): void {
  const tokens = readTokensFile();
  tokens[params.item_id] = {
    institution_id: params.institution_id,
    institution_name: params.institution_name,
    access_token_enc: encryptString(params.access_token),
    added_at: new Date().toISOString(),
  };
  writeTokensFile(tokens);
}

/** Get the decrypted access token for a specific item */
export function getToken(item_id: string): string {
  const tokens = readTokensFile();
  const entry = tokens[item_id];
  if (!entry) throw new Error(`No token found for item: ${item_id}`);
  return decryptString(entry.access_token_enc);
}

/** List all stored items (without exposing the actual tokens) */
export function listItems(): Array<{ item_id: string; institution_name: string; added_at: string }> {
  const tokens = readTokensFile();
  return Object.entries(tokens).map(([item_id, entry]) => ({
    item_id,
    institution_name: entry.institution_name,
    added_at: entry.added_at,
  }));
}

/** Remove a linked account */
export function removeToken(item_id: string): boolean {
  const tokens = readTokensFile();
  if (!tokens[item_id]) return false;
  delete tokens[item_id];
  writeTokensFile(tokens);
  return true;
}

/** Get all item_ids */
export function getAllItemIds(): string[] {
  return Object.keys(readTokensFile());
}
