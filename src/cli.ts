/**
 * cli.ts — One-shot JSON snapshot for scheduled jobs (no MCP).
 *
 *   node dist/cli.js snapshot [--days 14 | --since YYYY-MM-DD --until YYYY-MM-DD] [--upcoming-days 30]
 *
 * Calls the same tool functions the MCP server registers (index.ts) and prints ONE JSON object
 * to stdout:
 *   { pulled_at, institutions, balances, credit_cards, loans, net_worth, upcoming_payments,
 *     transactions, recurring_charges, errors, warnings }
 * A section that failed is null, with its error in `errors[section]`. `warnings` holds what the
 * tools logged and skipped (liabilities.ts logs, rather than throws, a per-institution error).
 *
 * Exit codes:
 *   0  every section succeeded
 *   1  a section failed (not auth, not transient)
 *   2  usage or config error (missing .env var, unreadable token store)
 *   3  Plaid auth error: an item needs re-linking (ITEM_LOGIN_REQUIRED, INVALID_ACCESS_TOKEN, ...)
 *   4  transient only (network, Plaid 5xx, rate limit, institution down): worth a retry
 */

import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

// config.ts loads `.env` from the current directory; load the project's own first so the CLI
// works from any cwd (dotenv never overrides a variable that is already set).
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

const AUTH_CODES = new Set([
  'ITEM_LOGIN_REQUIRED', 'INVALID_ACCESS_TOKEN', 'ITEM_NOT_FOUND', 'INVALID_API_KEYS',
  'ACCESS_NOT_GRANTED', 'USER_PERMISSION_REVOKED', 'PENDING_EXPIRATION', 'ITEM_LOCKED',
]);
const TRANSIENT_TYPES = new Set(['RATE_LIMIT_EXCEEDED', 'API_ERROR', 'INSTITUTION_ERROR']);
const TRANSIENT_CODES = new Set(['PRODUCT_NOT_READY', 'INTERNAL_SERVER_ERROR', 'INSTITUTION_DOWN',
  'INSTITUTION_NOT_RESPONDING', 'INSTITUTION_NOT_AVAILABLE']);
const NETWORK_CODES = new Set(['ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED',
  'ECONNABORTED', 'EPIPE', 'ERR_NETWORK']);

type Kind = 'auth' | 'transient' | 'other';
interface SectionError { kind: Kind; code: string | null; type: string | null; status: number | null; message: string }

function classify(err: unknown): SectionError {
  const e = err as any;
  const data = e?.response?.data ?? {};
  const code: string | null = data.error_code ?? null;
  const type: string | null = data.error_type ?? null;
  const status: number | null = e?.response?.status ?? null;
  const message = String(data.error_message ?? e?.message ?? err).slice(0, 500);
  let kind: Kind = 'other';
  if (code && AUTH_CODES.has(code)) kind = 'auth';
  else if ((type && TRANSIENT_TYPES.has(type)) || (code && TRANSIENT_CODES.has(code))
           || (status !== null && (status === 429 || status >= 500))
           || (e?.code && NETWORK_CODES.has(e.code))) kind = 'transient';
  return { kind, code, type, status, message };
}

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function usage(msg: string): never {
  process.stderr.write(`plaid-mcp cli: ${msg}\nusage: node dist/cli.js snapshot [--days N | --since D --until D] [--upcoming-days N]\n`);
  process.exit(2);
}

async function snapshot(argv: string[]): Promise<number> {
  const days = Number(arg(argv, '--days') ?? 14);
  const upcomingDays = Number(arg(argv, '--upcoming-days') ?? 30);
  if (!Number.isInteger(days) || days < 1 || !Number.isInteger(upcomingDays) || upcomingDays < 1) {
    usage('--days and --upcoming-days must be positive integers');
  }
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - days);
  const until = arg(argv, '--until') ?? localDate(today);
  const since = arg(argv, '--since') ?? localDate(start);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until)) usage('dates must be YYYY-MM-DD');

  // Imported here, after .env is loaded: config.ts throws at import time on a missing variable.
  let tools;
  try {
    const [tokens, accounts, liabilities, transactions, insights] = await Promise.all([
      import('./tokens.js'), import('./tools/accounts.js'), import('./tools/liabilities.js'),
      import('./tools/transactions.js'), import('./tools/insights.js'),
    ]);
    tools = { ...tokens, ...accounts, ...liabilities, ...transactions, ...insights };
  } catch (err) {
    process.stderr.write(`plaid-mcp cli: config error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  let institutions;
  try {
    institutions = tools.listItems();
  } catch (err) {
    process.stderr.write(`plaid-mcp cli: token store unreadable: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (institutions.length === 0) {
    process.stderr.write('plaid-mcp cli: no linked institutions (run `npm run link-account`)\n');
    return 2;
  }

  const warnings: string[] = [];
  const logged = console.error;
  console.error = (...a: unknown[]) => { warnings.push(a.map(String).join(' ').slice(0, 500)); };

  const sections: Record<string, () => Promise<unknown>> = {
    balances: () => tools.getBalances(),
    credit_cards: () => tools.getCreditCards(),
    loans: () => tools.getLoans(),
    net_worth: () => tools.getNetWorth(),
    upcoming_payments: () => tools.getUpcomingPayments(upcomingDays),
    transactions: () => tools.getTransactions({ since, until, pending: true, limit: 5000 }),
    recurring_charges: () => tools.findRecurringCharges(),
  };
  const out: Record<string, unknown> = { pulled_at: new Date().toISOString(), institutions };
  const errors: Record<string, SectionError> = {};
  try {
    for (const [name, fn] of Object.entries(sections)) {
      try {
        out[name] = await fn();
      } catch (err) {
        // Token decryption failing is a config problem, not a Plaid one.
        const decrypt = err instanceof Error && /unable to authenticate data|Invalid token format/i.test(err.message);
        errors[name] = decrypt ? { kind: 'other', code: 'TOKEN_DECRYPT_FAILED', type: null, status: null,
                                   message: err.message } : classify(err);
        out[name] = null;
        if (errors[name].kind === 'auth' || decrypt) break;   // every later section would fail the same way
      }
    }
  } finally {
    console.error = logged;
  }
  out.errors = errors;
  out.warnings = warnings;
  process.stdout.write(JSON.stringify(out) + '\n');

  const errs = Object.entries(errors);
  if (errs.length === 0) return 0;
  const detail = errs.map(([s, e]) => `${s}: ${e.code ?? e.kind} ${e.message}`).join('; ');
  process.stderr.write(`plaid-mcp cli: ${errs.length} section(s) failed: ${detail}\n`);
  if (errs.some(([, e]) => e.code === 'TOKEN_DECRYPT_FAILED')) return 2;
  if (errs.some(([, e]) => e.kind === 'auth')) return 3;
  if (errs.every(([, e]) => e.kind === 'transient')) return 4;
  return 1;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd !== 'snapshot') usage(`unknown command ${cmd ?? '(none)'}`);
// exitCode, not exit(): lets a large stdout write drain before the process ends.
snapshot(rest).then(code => { process.exitCode = code; },
                    err => { process.stderr.write(`plaid-mcp cli: crashed: ${err?.stack ?? err}\n`); process.exitCode = 1; });
