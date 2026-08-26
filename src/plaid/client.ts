/**
 * client.ts — Plaid API client instance.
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
