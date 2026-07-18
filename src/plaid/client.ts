/**
 * client.ts — Plaid API client singleton.
 *
 * TypeScript lesson: We export a single `plaidClient` constant that is
 * instantiated once when the module is first imported. Any file that does
 * `import { plaidClient } from './client.js'` gets the same instance.
 * This is the module singleton pattern — no class needed.
 */

import { Configuration, PlaidApi, PlaidEnvironments } from 'plaid';
import { config } from '../config.js';

const baseUrl = config.plaid.env === 'production'
  ? PlaidEnvironments.production
  : PlaidEnvironments.sandbox;

export const plaidClient = new PlaidApi(
  new Configuration({
    basePath: baseUrl,
    baseOptions: {
      headers: {
        'PLAID-CLIENT-ID': config.plaid.clientId,
        'PLAID-SECRET': config.plaid.secret,
      },
    },
  })
);
