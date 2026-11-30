import { createCmc } from '../src/setup.ts';
import { runTool } from '../src/tools.ts';

/**
 * Calls every tool once against the real CMC API and prints which ones the current key's
 * plan allows. Each successful raw response is saved under samples/ as evidence.
 * Usage: npm run probe
 */
const cmc = createCmc();
const checks: [string, Record<string, unknown>][] = [
  ['get_market_overview', {}],
  ['get_fear_and_greed', {}],
  ['get_quotes', { symbols: ['BTC', 'ETH', 'SOL'] }],
  ['get_top_coins', { limit: 5 }],
  ['get_trending_gainers_losers', { time_period: '24h', limit: 5 }],
  ['get_coin_info', { symbols: ['SOL'] }],
  ['get_rwa_assets', { limit: 5 }],
  ['get_rwa_quotes', { symbols: ['GOLD'] }],
  ['get_rwa_issuers', { limit: 5 }],
  ['check_rwa_peg', { symbols: ['GOLD', 'NVDA'] }],
];

for (const [name, args] of checks) {
  const result = await runTool(cmc, name, args);
  const preview = result.ok ? JSON.stringify(result.data).slice(0, 160) : result.error;
  console.log(`${result.ok ? 'OK  ' : 'FAIL'} ${name.padEnd(28)} ${preview}`);
}
console.log(`\nCredits used: ${cmc.creditsUsed}. Raw responses saved in samples/.`);
