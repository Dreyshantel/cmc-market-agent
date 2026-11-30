import { describe, expect, it } from 'vitest';
import { analyzePeg, type RawRwaAsset } from '../src/cmc/peg.ts';

// Shaped after a real /v5/real-world-assets/quotes/latest response for GOLD.
const gold: RawRwaAsset = {
  name: 'Gold',
  symbol: 'GOLD',
  asset_type: 'commodity',
  average_tokenized_price: 3653.13,
  tokens: [
    { symbol: 'XAUt', issuer_name: 'Tether Holdings', price: 3654.63, market_cap: 2.74e9, volume_24h: 117e6 },
    { symbol: 'PAXG', issuer_name: 'Paxos', price: 3654.93, market_cap: 1.63e9, volume_24h: 61e6 },
    { symbol: 'XAUM', issuer_name: 'Matrixdock', price: 3730.0, market_cap: 63e6, volume_24h: 382e3 },
    { symbol: 'CGO', issuer_name: 'Comtech Gold', price: 117.78, market_cap: 16.6e6, volume_24h: 744e3 },
    { symbol: 'VNXAU', issuer_name: 'VNX', price: 116.36, market_cap: 4.9e6, volume_24h: 3e3 },
    { symbol: 'XAU', issuer_name: 'NA (Derivatives)', price: 3670.67, market_cap: 0, volume_24h: 0 },
    { symbol: 'NOPX', issuer_name: 'Someone', price: null, market_cap: 1e6, volume_24h: 1e3 },
    { symbol: 'ODD', issuer_name: 'Other', price: 6100, market_cap: 1e6, volume_24h: 1e6 },
  ],
};

describe('analyzePeg', () => {
  const report = analyzePeg(gold);
  const bySymbol = Object.fromEntries(report.tokens.map((t) => [t.symbol, t]));

  it('classifies on-peg tokens and premiums against the reference price', () => {
    expect(bySymbol.XAUt?.status).toBe('on_peg');
    expect(bySymbol.PAXG?.status).toBe('on_peg');
    expect(bySymbol.XAUM?.status).toBe('large_premium');
    expect(bySymbol.XAUM?.deviationPct).toBeCloseTo(2.104, 2);
  });

  it('converts per-gram gold tokens instead of calling them a 97% depeg', () => {
    expect(bySymbol.CGO?.unit).toMatch(/per gram/);
    expect(bySymbol.CGO?.price).toBeCloseTo(117.78 * 31.1035, 0);
    expect(bySymbol.CGO?.status).toBe('on_peg');
    expect(bySymbol.VNXAU?.status).toBe('discount');
  });

  it('flags thin liquidity', () => {
    expect(bySymbol.VNXAU?.liquidity).toBe('thin');
    expect(bySymbol.XAUt?.liquidity).toBe('ok'); // 4.3% daily turnover
    expect(analyzePeg({ ...gold, tokens: [{ symbol: 'A', price: 3653, market_cap: 1e6, volume_24h: 2e5 }] }).tokens[0]?.liquidity).toBe('deep');
  });

  it('excludes derivatives, missing prices and outliers with a reason', () => {
    const reasons = Object.fromEntries(report.excluded.map((e) => [e.symbol, e.reason]));
    expect(reasons.XAU).toMatch(/derivatives/);
    expect(reasons.NOPX).toMatch(/no price/);
    expect(reasons.ODD).toMatch(/different unit or a stale quote/);
    expect(report.tokensChecked).toBe(5);
  });

  it('reports the spread between the cheapest and priciest token', () => {
    expect(report.cheapest).toMatch(/^VNXAU/);
    expect(report.priciest).toMatch(/^XAUM/);
    expect(report.spreadPct).toBeGreaterThan(2);
    expect(report.counts.on_peg).toBe(3);
  });
});
