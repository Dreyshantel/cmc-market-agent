import type { CmcClient } from './client.ts';
import { ENDPOINTS, round } from './endpoints.ts';

/**
 * Peg check for tokenized real-world assets.
 *
 * One asset (gold, NVDA, QQQ...) is issued as many tokens by different issuers. Each
 * should trade near the asset's price. CMC's RWA quotes endpoint returns every token's
 * price next to the asset's average tokenized price, so we can measure each token's
 * premium/discount, spot thin liquidity, and leave out entries that would be false
 * alarms (derivatives, no price, no market cap, different units).
 */

export const TROY_OUNCE_GRAMS = 31.1035;

/** |deviation| at or below this is "on peg". Real issuer tokens sit within ~0.3%. */
export const ON_PEG_PCT = 0.5;
/** Above this, a premium/discount is "large". */
export const LARGE_PCT = 2;
/** Further off than this (after unit fixes) is treated as a bad or mismatched price, not a depeg. */
export const OUTLIER_PCT = 15;
/** Below this 24h volume, a token's price may be stale. */
export const THIN_VOLUME_USD = 50_000;

export type RawToken = {
  symbol?: string | null;
  name?: string | null;
  issuer_name?: string | null;
  price?: number | null;
  market_cap?: number | null;
  volume_24h?: number | null;
};

export type RawRwaAsset = {
  name: string;
  symbol: string;
  asset_type: string;
  average_tokenized_price?: number | null;
  tokenized_market_cap?: number | null;
  tokens?: RawToken[];
};

export type PegStatus = 'on_peg' | 'premium' | 'discount' | 'large_premium' | 'large_discount';

export type PegToken = {
  symbol: string;
  issuer: string | null;
  price: number | null;
  unit: 'per gram (converted to per ounce)' | null;
  deviationPct: number | null;
  status: PegStatus;
  marketCap: number | null;
  volume24h: number | null;
  liquidity: 'deep' | 'ok' | 'thin';
};

export type PegReport = {
  asset: string;
  symbol: string;
  assetType: string;
  referencePrice: number | null;
  referenceNote: string;
  tokensChecked: number;
  counts: Record<PegStatus, number>;
  /** Spread between the most expensive and cheapest checked token, in %. */
  spreadPct: number | null;
  cheapest: string | null;
  priciest: string | null;
  tokens: PegToken[];
  excluded: { symbol: string; issuer: string | null; reason: string }[];
};

function status(dev: number): PegStatus {
  const abs = Math.abs(dev);
  if (abs <= ON_PEG_PCT) return 'on_peg';
  if (dev > 0) return abs > LARGE_PCT ? 'large_premium' : 'premium';
  return abs > LARGE_PCT ? 'large_discount' : 'discount';
}

function liquidity(volume: number, marketCap: number): PegToken['liquidity'] {
  if (volume < THIN_VOLUME_USD) return 'thin';
  // Turning over 5%+ of supply a day is deep for a tokenized asset.
  return marketCap > 0 && volume / marketCap >= 0.05 ? 'deep' : 'ok';
}

/** Pure analysis of one RWA quote (unit-tested without the network). */
export function analyzePeg(asset: RawRwaAsset): PegReport {
  const ref = asset.average_tokenized_price ?? null;
  const tokens: PegToken[] = [];
  const excluded: PegReport['excluded'] = [];

  for (const t of asset.tokens ?? []) {
    const symbol = t.symbol ?? '?';
    const issuer = t.issuer_name ?? null;
    const skip = (reason: string) => excluded.push({ symbol, issuer, reason });

    if (issuer && /derivative/i.test(issuer)) {
      skip('derivatives market (perpetual), not an issued token');
      continue;
    }
    if (t.price == null || !Number.isFinite(t.price) || t.price <= 0) {
      skip('no price reported');
      continue;
    }
    if (!t.market_cap) {
      skip('no market cap or circulating supply, so the price is not reliable');
      continue;
    }
    if (!ref) {
      skip('asset has no reference price');
      continue;
    }

    let price = t.price;
    let unit: PegToken['unit'] = null;
    let dev = (price / ref - 1) * 100;
    // Precious metals: some tokens are 1 gram, not 1 troy ounce.
    if (asset.asset_type === 'commodity' && Math.abs(dev) > OUTLIER_PCT) {
      const perOunce = price * TROY_OUNCE_GRAMS;
      const devOunce = (perOunce / ref - 1) * 100;
      if (Math.abs(devOunce) <= OUTLIER_PCT) {
        price = perOunce;
        unit = 'per gram (converted to per ounce)';
        dev = devOunce;
      }
    }
    if (Math.abs(dev) > OUTLIER_PCT) {
      skip(`price ${round(t.price, 4)} is ${round(dev, 1)}% from the reference: likely a different unit or a stale quote`);
      continue;
    }

    const volume = t.volume_24h ?? 0;
    tokens.push({
      symbol,
      issuer,
      price: round(price, 4),
      unit,
      deviationPct: round(dev, 3),
      status: status(dev),
      marketCap: round(t.market_cap, 0),
      volume24h: round(volume, 0),
      liquidity: liquidity(volume, t.market_cap),
    });
  }

  tokens.sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0));
  const counts: Record<PegStatus, number> = {
    on_peg: 0,
    premium: 0,
    discount: 0,
    large_premium: 0,
    large_discount: 0,
  };
  for (const t of tokens) counts[t.status]++;

  const priced = tokens.filter((t) => t.price !== null);
  const byPrice = [...priced].sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
  const lo = byPrice[0];
  const hi = byPrice[byPrice.length - 1];

  return {
    asset: asset.name,
    symbol: asset.symbol,
    assetType: asset.asset_type,
    referencePrice: round(ref, 4),
    referenceNote: "CoinMarketCap's average tokenized price for this asset",
    tokensChecked: tokens.length,
    counts,
    spreadPct: lo?.price && hi?.price && byPrice.length > 1 ? round((hi.price / lo.price - 1) * 100, 3) : null,
    cheapest: lo && byPrice.length > 1 ? `${lo.symbol} (${lo.issuer ?? 'unknown issuer'})` : null,
    priciest: hi && byPrice.length > 1 ? `${hi.symbol} (${hi.issuer ?? 'unknown issuer'})` : null,
    tokens: tokens.slice(0, 12),
    excluded,
  };
}

export async function getRwaPegCheck(cmc: CmcClient, symbols: string[]): Promise<PegReport[]> {
  const wanted = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const res = await cmc.get<{ data: { rwa_assets: RawRwaAsset[] } }>(ENDPOINTS.rwaQuotes, {
    symbol: wanted.join(','),
    skip_invalid: 'true',
  });
  return res.data.rwa_assets.map(analyzePeg);
}
