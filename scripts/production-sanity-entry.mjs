// Generated from production-sanity-entry.mts by generate-asset-boundaries.ts; do not edit.
// Client and server deploy independently. Preserve the HTTP readiness and
// behavior budgets while verifying the deployed HTTP and gameplay protocols.
import process from 'node:process';
import { runNetworkSanity } from './production-sanity-network.mjs';
import { productionUrl, sanity } from './production-sanity-scenario.mjs';

try {
  const receipt = await runNetworkSanity({ scenario: { productionUrl, sanity } });
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  if (!receipt.success) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error('Production verification could not retain its receipt', error);
  process.exitCode = 1;
}
