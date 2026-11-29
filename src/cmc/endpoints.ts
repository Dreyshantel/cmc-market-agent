import type { CmcClient } from './client.ts';

/**
 * Every CMC endpoint the agent uses, each returning a compact shape: only the fields an
 * analyst needs, numbers rounded. Raw CMC payloads are large; trimming them keeps the
 * LLM prompt small and cheap, while the full raw response is still saved in samples/.
 */

export const ENDPOINTS = {
  listings: '/v1/cryptocurrency/listings/latest',
  quotes: '/v2/cryptocurrency/quotes/latest',
  info: '/v2/cryptocurrency/info',
  globalMetrics: '/v1/global-metrics/quotes/latest',
  fearGreed: '/v3/fear-and-greed/latest',
  gainersLosers: '/v1/cryptocurrency/trending/gainers-losers',
  rwaList: '/v5/real-world-assets/assets/list',
  rwaQuotes: '/v5/real-world-assets/quotes/latest',
  rwaIssuers: '/v5/real-world-assets/issuers/list',
} as const;

type Envelope<T> = { data: T };

type UsdQuote = {
  price?: number | null;
  volume_24h?: number | null;
  volume_change_24h?: number | null;
  percent_change_1h?: number | null;
  percent_change_24h?: number | null;
  percent_change_7d?: number | null;
  market_cap?: number | null;
  market_cap_dominance?: number | null;
};

type CoinRow = {
  id: number;
  name: string;
  symbol: string;
  cmc_rank?: number | null;
  last_updated?: string;
  quote: Record<string, UsdQuote>;
};

export type Coin = {
  rank: number | null;
  name: string;
  symbol: string;
  price: number | null;
  change1hPct: number | null;
  change24hPct: number | null;
  change7dPct: number | null;
  volume24h: number | null;
  volumeChange24hPct: number | null;
  marketCap: number | null;
  dominancePct: number | null;
  lastUpdated?: string;
};

/** Rounds to a sensible precision: values below 1 keep 4 significant digits. */
export function round(value: number | null | undefined, digits = 2): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value !== 0 && Math.abs(value) < 1) return Number(value.toPrecision(4));
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function toCoin(row: CoinRow, convert = 'USD'): Coin {
  const q = row.quote[convert] ?? {};
  return {
    rank: row.cmc_rank ?? null,
    name: row.name,
    symbol: row.symbol,
    price: round(q.price, 4),
    change1hPct: round(q.percent_change_1h),
    change24hPct: round(q.percent_change_24h),
    change7dPct: round(q.percent_change_7d),
    volume24h: round(q.volume_24h, 0),
    volumeChange24hPct: round(q.volume_change_24h),
    marketCap: round(q.market_cap, 0),
    dominancePct: round(q.market_cap_dominance),
    lastUpdated: row.last_updated,
  };
}

function normalizeSymbols(symbols: string[]): string[] {
  return [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
}

export type ListingsSort =
  | 'market_cap'
  | 'volume_24h'
  | 'percent_change_1h'
  | 'percent_change_24h'
  | 'percent_change_7d';

export async function getListings(
  cmc: CmcClient,
  opts: { limit?: number; sort?: ListingsSort; sortDir?: 'asc' | 'desc'; convert?: string } = {},
): Promise<Coin[]> {
  const convert = opts.convert ?? 'USD';
  const res = await cmc.get<Envelope<CoinRow[]>>(ENDPOINTS.listings, {
    start: 1,
    limit: opts.limit ?? 20,
    sort: opts.sort ?? 'market_cap',
    sort_dir: opts.sortDir ?? 'desc',
    convert,
  });
  return res.data.map((r) => toCoin(r, convert));
}

/**
 * Quotes by symbol. CMC returns an array per symbol because symbols are not unique
 * (many tokens share a ticker), so we keep the best-ranked match.
 */
export async function getQuotes(
  cmc: CmcClient,
  symbols: string[],
  convert = 'USD',
): Promise<{ quotes: Coin[]; notFound: string[] }> {
  const wanted = normalizeSymbols(symbols);
  const res = await cmc.get<Envelope<Record<string, CoinRow[]>>>(ENDPOINTS.quotes, {
    symbol: wanted.join(','),
    convert,
    skip_invalid: true,
  });
  const quotes: Coin[] = [];
  const notFound: string[] = [];
  for (const symbol of wanted) {
    const rows = res.data[symbol] ?? [];
    const best = [...rows].sort(
      (a, b) => (a.cmc_rank ?? Infinity) - (b.cmc_rank ?? Infinity),
    )[0];
    if (best) quotes.push(toCoin(best, convert));
    else notFound.push(symbol);
  }
  return { quotes, notFound };
}

type InfoRow = {
  name: string;
  symbol: string;
  category?: string;
  description?: string;
  tags?: string[] | null;
  date_added?: string;
  platform?: { name?: string } | null;
  urls?: { website?: string[] };
};

export async function getInfo(cmc: CmcClient, symbols: string[]) {
  const wanted = normalizeSymbols(symbols);
  const res = await cmc.get<Envelope<Record<string, InfoRow[]>>>(ENDPOINTS.info, {
    symbol: wanted.join(','),
    skip_invalid: true,
  });
  return wanted.flatMap((symbol) => {
    const row = res.data[symbol]?.[0];
    if (!row) return [];
    return [
      {
        name: row.name,
        symbol: row.symbol,
        category: row.category ?? null,
        description: row.description?.slice(0, 600) ?? null,
        tags: (row.tags ?? []).slice(0, 10),
        platform: row.platform?.name ?? null,
        dateAdded: row.date_added ?? null,
        website: row.urls?.website?.[0] ?? null,
      },
    ];
  });
}

type GlobalRow = {
  active_cryptocurrencies?: number;
  btc_dominance?: number;
  eth_dominance?: number;
  btc_dominance_24h_percentage_change?: number;
  last_updated?: string;
  quote: Record<
    string,
    {
      total_market_cap?: number;
      total_volume_24h?: number;
      total_market_cap_yesterday_percentage_change?: number;
      total_volume_24h_yesterday_percentage_change?: number;
      defi_market_cap?: number;
      stablecoin_market_cap?: number;
      derivatives_volume_24h?: number;
    }
  >;
};

export async function getGlobalMetrics(cmc: CmcClient, convert = 'USD') {
  const res = await cmc.get<Envelope<GlobalRow>>(ENDPOINTS.globalMetrics, { convert });
  const d = res.data;
  const q = d.quote[convert] ?? {};
  return {
    totalMarketCap: round(q.total_market_cap, 0),
    totalMarketCapChange24hPct: round(q.total_market_cap_yesterday_percentage_change),
    totalVolume24h: round(q.total_volume_24h, 0),
    totalVolumeChange24hPct: round(q.total_volume_24h_yesterday_percentage_change),
    btcDominancePct: round(d.btc_dominance),
    ethDominancePct: round(d.eth_dominance),
    btcDominanceChange24hPct: round(d.btc_dominance_24h_percentage_change),
    defiMarketCap: round(q.defi_market_cap, 0),
    stablecoinMarketCap: round(q.stablecoin_market_cap, 0),
    derivativesVolume24h: round(q.derivatives_volume_24h, 0),
    activeCryptocurrencies: d.active_cryptocurrencies ?? null,
    lastUpdated: d.last_updated ?? null,
  };
}

export async function getFearAndGreed(cmc: CmcClient) {
  const res = await cmc.get<
    Envelope<{ value: number; value_classification: string; update_time: string }>
  >(ENDPOINTS.fearGreed);
  return {
    value: res.data.value,
    classification: res.data.value_classification,
    updated: res.data.update_time,
    scale: '0 = extreme fear, 100 = extreme greed',
  };
}

export async function getGainersLosers(
  cmc: CmcClient,
  opts: { timePeriod?: '1h' | '24h' | '7d' | '30d'; limit?: number; convert?: string } = {},
) {
  const convert = opts.convert ?? 'USD';
  const timePeriod = opts.timePeriod ?? '24h';
  const res = await cmc.get<Envelope<CoinRow[]>>(ENDPOINTS.gainersLosers, {
    start: 1,
    limit: opts.limit ?? 10,
    time_period: timePeriod,
    sort_dir: 'desc',
    convert,
  });
  return { timePeriod, coins: res.data.map((r) => toCoin(r, convert)) };
}

// ---------- Real World Assets (v5, available from the Basic plan) ----------

export const RWA_ASSET_TYPES = [
  'stock',
  'commodity',
  'currency',
  'government_security',
  'etf',
  'real_estate',
] as const;
export type RwaAssetType = (typeof RWA_ASSET_TYPES)[number];

type RwaRow = {
  name: string;
  symbol: string;
  rwa_id: number;
  asset_type: string;
  rwa_rank?: number | null;
  average_tokenized_price?: number | null;
  tokenized_market_cap?: number | null;
  tokenized_volume_24h?: number | null;
  last_updated?: string;
  tokens?: {
    symbol: string;
    name: string;
    price?: number | null;
    issuer_name?: string | null;
    market_cap?: number | null;
    volume_24h?: number | null;
  }[];
  tradfi_markets?: { exchange?: { name?: string }; ticker?: string }[];
};

function toRwa(r: RwaRow) {
  return {
    rank: r.rwa_rank ?? null,
    name: r.name,
    symbol: r.symbol,
    rwaId: r.rwa_id,
    assetType: r.asset_type,
    avgTokenizedPrice: round(r.average_tokenized_price, 4),
    tokenizedMarketCap: round(r.tokenized_market_cap, 0),
    tokenizedVolume24h: round(r.tokenized_volume_24h, 0),
    lastUpdated: r.last_updated ?? null,
  };
}

export async function getRwaList(
  cmc: CmcClient,
  opts: {
    assetType?: RwaAssetType;
    sort?: 'rwa_rank' | 'tokenized_market_cap' | 'tokenized_volume_24h';
    limit?: number;
  } = {},
) {
  const sort = opts.sort ?? 'tokenized_market_cap';
  const res = await cmc.get<Envelope<{ total_size?: number; rwa_assets: RwaRow[] }>>(
    ENDPOINTS.rwaList,
    {
      asset_type: opts.assetType,
      sort,
      // Rank reads best ascending; money columns read best descending.
      sort_dir: sort === 'rwa_rank' ? 'asc' : 'desc',
      start: 1,
      limit: opts.limit ?? 15,
    },
  );
  return {
    totalAssets: res.data.total_size ?? null,
    assets: res.data.rwa_assets.map(toRwa),
  };
}

export async function getRwaQuotes(cmc: CmcClient, symbols: string[]) {
  const wanted = normalizeSymbols(symbols);
  const res = await cmc.get<Envelope<{ rwa_assets: RwaRow[] }>>(ENDPOINTS.rwaQuotes, {
    symbol: wanted.join(','),
    skip_invalid: 'true',
  });
  return res.data.rwa_assets.map((r) => ({
    ...toRwa(r),
    tokens: [...(r.tokens ?? [])]
      .sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0))
      .slice(0, 8)
      .map((t) => ({
        symbol: t.symbol,
        name: t.name,
        issuer: t.issuer_name ?? null,
        price: round(t.price, 4),
        marketCap: round(t.market_cap, 0),
        volume24h: round(t.volume_24h, 0),
      })),
    tradfiListings: (r.tradfi_markets ?? [])
      .slice(0, 3)
      .map((m) => `${m.exchange?.name ?? '?'}:${m.ticker ?? '?'}`),
  }));
}

export async function getRwaIssuers(cmc: CmcClient, limit = 20) {
  const res = await cmc.get<
    Envelope<{
      total_size?: number;
      issuers: { name: string; website?: string; issuer_id: string; num_tokens?: number }[];
    }>
  >(ENDPOINTS.rwaIssuers, { active: true, start: 1, limit });
  return {
    totalIssuers: res.data.total_size ?? null,
    issuers: res.data.issuers
      .map((i) => ({ name: i.name, tokens: i.num_tokens ?? 0, website: i.website ?? null }))
      .sort((a, b) => b.tokens - a.tokens),
  };
}
