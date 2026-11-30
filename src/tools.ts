import { z } from 'zod';
import { CmcError, type CmcClient } from './cmc/client.ts';
import {
  ENDPOINTS,
  RWA_ASSET_TYPES,
  getFearAndGreed,
  getGainersLosers,
  getGlobalMetrics,
  getInfo,
  getListings,
  getQuotes,
  getRwaIssuers,
  getRwaList,
  getRwaQuotes,
} from './cmc/endpoints.ts';
import { getRwaPegCheck } from './cmc/peg.ts';

/**
 * The agent's tools. Defined once and shared by the LLM agent (as OpenAI-style function
 * tools) and the MCP server (so Claude Desktop, Cursor etc. can use them too).
 */
export type Tool = {
  name: string;
  description: string;
  endpoint: string;
  shape: z.ZodRawShape;
  run: (cmc: CmcClient, args: Record<string, unknown>) => Promise<unknown>;
};

const symbols = z
  .array(z.string().min(1).max(20))
  .min(1)
  .max(20)
  .describe('Ticker symbols, e.g. ["BTC","ETH","SOL"]');

function define<S extends z.ZodRawShape>(tool: {
  name: string;
  description: string;
  endpoint: string;
  shape: S;
  run: (cmc: CmcClient, args: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}): Tool {
  return tool as unknown as Tool;
}

export const TOOLS: Tool[] = [
  define({
    name: 'get_market_overview',
    description:
      'Whole-market snapshot: total market cap and 24h change, total volume, BTC/ETH dominance, DeFi and stablecoin market caps. Use for "how is the market doing" questions.',
    endpoint: ENDPOINTS.globalMetrics,
    shape: {},
    run: (cmc) => getGlobalMetrics(cmc),
  }),
  define({
    name: 'get_fear_and_greed',
    description:
      'CoinMarketCap Fear & Greed index (0-100) and its label. Use for sentiment / mood questions.',
    endpoint: ENDPOINTS.fearGreed,
    shape: {},
    run: (cmc) => getFearAndGreed(cmc),
  }),
  define({
    name: 'get_quotes',
    description:
      'Live price, 1h/24h/7d % change, 24h volume (and its change), market cap and rank for specific CRYPTOCURRENCIES by symbol. Never use it for real-world assets (gold, stocks, ETFs, treasuries): crypto tickers like GOLD or NVDA are unrelated tokens. Use get_rwa_quotes for those.',
    endpoint: ENDPOINTS.quotes,
    shape: { symbols },
    run: (cmc, a) => getQuotes(cmc, a.symbols),
  }),
  define({
    name: 'get_top_coins',
    description:
      'Ranked list of coins from CMC listings. sort=market_cap for the largest, volume_24h for the most traded, percent_change_24h (with sort_dir desc/asc) to screen biggest movers within the top coins.',
    endpoint: ENDPOINTS.listings,
    shape: {
      limit: z.number().int().min(1).max(100).default(20),
      sort: z
        .enum(['market_cap', 'volume_24h', 'percent_change_1h', 'percent_change_24h', 'percent_change_7d'])
        .default('market_cap'),
      sort_dir: z.enum(['desc', 'asc']).default('desc'),
    },
    run: (cmc, a) => getListings(cmc, { limit: a.limit, sort: a.sort, sortDir: a.sort_dir }),
  }),
  define({
    name: 'get_trending_gainers_losers',
    description:
      'Top gaining coins over a time period across the whole market (needs the Startup plan or above). If it fails with a plan error, fall back to get_top_coins sorted by percent change.',
    endpoint: ENDPOINTS.gainersLosers,
    shape: {
      time_period: z.enum(['1h', '24h', '7d', '30d']).default('24h'),
      limit: z.number().int().min(1).max(50).default(10),
    },
    run: (cmc, a) => getGainersLosers(cmc, { timePeriod: a.time_period, limit: a.limit }),
  }),
  define({
    name: 'get_coin_info',
    description:
      'What a coin is: description, category, tags, platform/chain, website. Use for "what is X" questions.',
    endpoint: ENDPOINTS.info,
    shape: { symbols },
    run: (cmc, a) => getInfo(cmc, a.symbols),
  }),
  define({
    name: 'get_rwa_assets',
    description:
      'Tokenized real-world assets (stocks, commodities like gold, treasuries/government securities, ETFs, currencies, real estate) ranked by tokenized market cap or volume.',
    endpoint: ENDPOINTS.rwaList,
    shape: {
      asset_type: z.enum(RWA_ASSET_TYPES).optional(),
      sort: z.enum(['tokenized_market_cap', 'tokenized_volume_24h', 'rwa_rank']).default('tokenized_market_cap'),
      limit: z.number().int().min(1).max(50).default(15),
    },
    run: (cmc, a) => getRwaList(cmc, { assetType: a.asset_type, sort: a.sort, limit: a.limit }),
  }),
  define({
    name: 'get_rwa_quotes',
    description:
      'Detail for specific real-world assets by CMC RWA symbol (e.g. ["GOLD","AAPL","NVDA"]; gold is GOLD, not XAU; if unsure, call get_rwa_assets first to see exact symbols): average tokenized price, tokenized market cap and volume, and the tokens that represent it (e.g. PAXG, XAUt for gold) with each token\'s issuer, price, market cap and volume. This is THE tool for "how is <asset> doing" and "who issues <asset>".',
    endpoint: ENDPOINTS.rwaQuotes,
    shape: { symbols },
    run: (cmc, a) => getRwaQuotes(cmc, a.symbols),
  }),
  define({
    name: 'check_rwa_peg',
    description:
      'Peg check for tokenized real-world assets: for each token representing the asset (e.g. XAUt, PAXG for GOLD; NVDAX, NVDAon for NVDA), its premium/discount vs the asset\'s average tokenized price, liquidity (deep/ok/thin), the cheapest and priciest token and the spread between them. Per-gram gold tokens are converted to per-ounce; derivatives and tokens without price or market cap are listed as excluded with the reason. Use for "is X on peg", "which token is cheapest / best to hold", "any depegs", "compare issuers of X". Statuses: on_peg (within 0.5%), premium/discount, large_premium/large_discount (over 2%). Max 5 symbols.',
    endpoint: ENDPOINTS.rwaQuotes,
    shape: { symbols: symbols.max(5) },
    run: (cmc, a) => getRwaPegCheck(cmc, a.symbols),
  }),
  define({
    name: 'get_rwa_issuers',
    description:
      'Market-wide list of tokenized-RWA issuers and how many tokens each issues across ALL assets. Not per asset: for who issues a specific asset, use get_rwa_quotes.',
    endpoint: ENDPOINTS.rwaIssuers,
    shape: { limit: z.number().int().min(1).max(100).default(20) },
    run: (cmc, a) => getRwaIssuers(cmc, a.limit),
  }),
];

export function findTool(name: string): Tool | undefined {
  return TOOLS.find((t) => t.name === name);
}

/**
 * Validates arguments and runs a tool. Never throws: errors come back as data the model
 * can reason about (e.g. "this needs a higher plan, try another tool").
 */
export async function runTool(
  cmc: CmcClient,
  name: string,
  rawArgs: unknown,
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const tool = findTool(name);
  if (!tool) return { ok: false, error: `Unknown tool: ${name}` };
  const parsed = z.object(tool.shape).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return { ok: false, error: `Invalid arguments: ${z.prettifyError(parsed.error)}` };
  }
  try {
    return { ok: true, data: await tool.run(cmc, parsed.data) };
  } catch (error) {
    if (error instanceof CmcError) {
      const hint = error.isPlanLimit
        ? ' (not available on the current CMC plan; use another tool)'
        : error.httpStatus === 429
          ? ' (rate limited; try again shortly)'
          : '';
      return { ok: false, error: `CoinMarketCap: ${error.message}${hint}` };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
