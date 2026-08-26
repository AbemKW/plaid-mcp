/**
 * link-cli.ts — One-time CLI for linking bank accounts via Plaid Link.
 *
 * Run this once per bank: `npm run link-account`
 *
 * What it does:
 *   1. Calls /link/token/create to get a short-lived link_token
 *   2. Spins up a temporary local web server on port 8765
 *   3. Opens your browser to a simple page that loads Plaid Link
 *   4. You log into your bank in the browser — Plaid handles the auth UI
 *   5. The browser posts the public_token back to the local server
 *   6. We exchange public_token → access_token via /item/public_token/exchange
 *   7. access_token is encrypted and saved to tokens.enc.json
 *   8. Done — the server shuts down, you run this again for the next bank
 *
 * This script is intentionally NOT part of the MCP server — it's a one-off
 * setup tool you run manually from the terminal.
 */

import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import open from 'open';
import { Configuration, PlaidApi, PlaidEnvironments, CountryCode, Products } from 'plaid';
import { config } from '../src/config.js';
import { saveToken, listItems } from '../src/tokens.js';

// ─── Plaid client (same config as the main server) ────────────────────────────

const plaidClient = new PlaidApi(
  new Configuration({
    basePath: config.plaid.env === 'production'
      ? PlaidEnvironments.production
      : PlaidEnvironments.sandbox,
    baseOptions: {
      headers: {
        'PLAID-CLIENT-ID': config.plaid.clientId,
        'PLAID-SECRET': config.plaid.secret,
      },
    },
  })
);

// ─── Main flow ────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n🏦  Plaid Account Linker\n');
  console.log(`Environment: ${config.plaid.env.toUpperCase()}`);

  // Show already-linked accounts
  const existing = listItems();
  if (existing.length > 0) {
    console.log('\nCurrently linked institutions:');
    for (const item of existing) {
      console.log(`  • ${item.institution_name} (linked ${item.added_at.slice(0, 10)})`);
    }
  } else {
    console.log('No accounts linked yet.\n');
  }

  // Step 1: Create a link token
  console.log('\nCreating Plaid Link token...');
  const linkTokenRes = await plaidClient.linkTokenCreate({
    user: { client_user_id: 'local-personal-user' },
    client_name: process.env['PLAID_CLIENT_NAME'] ?? 'Personal Finance MCP',
    products: [Products.Transactions],
    optional_products: [Products.Investments, Products.Liabilities],
    country_codes: [CountryCode.Us],
    language: 'en',
  });

  const linkToken = linkTokenRes.data.link_token;
  console.log('Link token created.\n');

  // Step 2: Serve the Plaid Link page locally
  const PORT = 8765;
  const app = express();
  app.use(express.json());

  // The HTML page that opens Plaid Link
  // Plaid's Link SDK is loaded from their CDN and opens in an iframe/popup
  app.get('/', (_req, res) => {
    res.send(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Link Bank Account</title>
  <style>
    body { font-family: -apple-system, sans-serif; max-width: 500px; margin: 80px auto; text-align: center; }
    button { padding: 14px 28px; font-size: 16px; background: #00b4b4; color: white; border: none; border-radius: 8px; cursor: pointer; }
    button:hover { background: #009999; }
    #status { margin-top: 20px; color: #555; }
  </style>
</head>
<body>
  <h1>🏦 Link Bank Account</h1>
  <p>Click below to connect your bank via Plaid's secure interface.</p>
  <button id="link-btn">Connect Bank Account</button>
  <p id="status"></p>

  <script src="https://cdn.plaid.com/link/v2/stable/link-initialize.js"></script>
  <script>
    const handler = Plaid.create({
      token: "${linkToken}",
      onSuccess: async (publicToken, metadata) => {
        document.getElementById('status').textContent = 'Linking... please wait.';
        const res = await fetch('/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ public_token: publicToken, institution: metadata.institution }),
        });
        const data = await res.json();
        if (data.success) {
          document.getElementById('status').textContent =
            '✅ ' + data.institution + ' linked successfully! You can close this tab.';
          document.getElementById('link-btn').disabled = true;
        } else {
          document.getElementById('status').textContent = '❌ Error: ' + data.error;
        }
      },
      onExit: (err) => {
        if (err) {
          document.getElementById('status').textContent = 'Exited with error: ' + err.display_message;
        } else {
          document.getElementById('status').textContent = 'Cancelled.';
        }
      },
    });

    document.getElementById('link-btn').onclick = () => handler.open();
  </script>
</body>
</html>`);
  });

  // Step 3: Handle the token exchange after Plaid Link completes
  app.post('/exchange', async (req, res) => {
    try {
      const { public_token, institution } = req.body as {
        public_token: string;
        institution: { institution_id: string; name: string };
      };

      console.log(`\nExchanging public token for ${institution.name}...`);

      const exchangeRes = await plaidClient.itemPublicTokenExchange({
        public_token,
      });

      const { item_id, access_token } = exchangeRes.data;

      // Save the encrypted token
      saveToken({
        item_id,
        institution_id: institution.institution_id,
        institution_name: institution.name,
        access_token,
      });

      console.log(`✅ Successfully linked: ${institution.name}`);
      console.log(`   Item ID: ${item_id}`);
      console.log(`   Token saved to: ${config.tokensPath}`);
      console.log('\nYou can now close the browser and run the MCP server.');
      console.log('Run this script again to link another institution.\n');

      res.json({ success: true, institution: institution.name });

      // Give the browser a moment to show the success message, then shut down
      setTimeout(() => process.exit(0), 2000);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Exchange error:', message);
      res.json({ success: false, error: message });
    }
  });

  // Step 4: Start server and open browser
  const httpServer = createServer(app);
  httpServer.listen(PORT, () => {
    const url = `http://localhost:${PORT}`;
    console.log(`Local server started at ${url}`);
    console.log('Opening browser...\n');
    open(url);
  });

  // If using sandbox, print test credentials
  if (config.plaid.env === 'sandbox') {
    console.log('SANDBOX MODE — Use these test credentials:');
    console.log('  Username: user_good');
    console.log('  Password: pass_good');
    console.log('  MFA code: 1234 (if prompted)\n');
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
