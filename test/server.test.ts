import { describe, expect, it } from 'vitest';
import { MarketAgent } from '../src/agent/agent.ts';
import { CmcClient } from '../src/cmc/client.ts';
import { buildApp } from '../src/server/app.ts';

const envelope = (data: unknown) =>
  new Response(JSON.stringify({ status: { error_code: 0, error_message: null, credit_count: 1 }, data }), {
    status: 200,
  });

/** Fake CMC: answers by endpoint; Fear & Greed is "down" to test partial snapshots. */
const cmcFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  switch (url.pathname) {
    case '/v1/global-metrics/quotes/latest':
      return envelope({ btc_dominance: 58.6, quote: { USD: { total_market_cap: 2.03e12 } } });
    case '/v1/cryptocurrency/listings/latest':
      return envelope([{ id: 1, name: 'Bitcoin', symbol: 'BTC', cmc_rank: 1, quote: { USD: { price: 59000 } } }]);
    case '/v5/real-world-assets/assets/list':
      return envelope({ total_size: 1, rwa_assets: [{ name: 'Gold', symbol: 'GOLD', rwa_id: 1, asset_type: 'commodity' }] });
    default:
      return new Response(JSON.stringify({ status: { error_code: 500, error_message: 'down' } }), { status: 500 });
  }
};

const answerOnly: typeof fetch = async () =>
  new Response(JSON.stringify({ choices: [{ message: { content: 'Market is flat.' } }] }), { status: 200 });

async function app(llm: typeof fetch = answerOnly, askPerMinute = 8) {
  const cmc = new CmcClient({ apiKey: 'k', fetchFn: cmcFetch });
  return buildApp({
    cmc,
    askPerMinute,
    makeAgent: (scoped) => new MarketAgent(scoped, { baseUrl: 'http://llm', apiKey: 'x', model: 'm', fetchFn: llm }),
  });
}

describe('web API', () => {
  it('serves a snapshot and reports failed sections without failing the page', async () => {
    const res = await (await app()).inject({ method: 'GET', url: '/api/snapshot' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.global.btcDominancePct).toBe(58.6);
    expect(body.top[0].symbol).toBe('BTC');
    expect(body.rwa[0].symbol).toBe('GOLD');
    expect(body.fearGreed).toBeNull();
    expect(Object.keys(body.errors)).toEqual(['fearGreed']);
  });

  it('answers questions and validates input', async () => {
    const server = await app();
    const ok = await server.inject({ method: 'POST', url: '/api/ask', payload: { question: 'How is the market?' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().answer).toBe('Market is flat.');
    const bad = await server.inject({ method: 'POST', url: '/api/ask', payload: { question: 'x'.repeat(501) } });
    expect(bad.statusCode).toBe(400);
  });

  it('rate-limits /api/ask per client', async () => {
    const server = await app(answerOnly, 2);
    const codes = [];
    for (let i = 0; i < 3; i++) {
      codes.push((await server.inject({ method: 'POST', url: '/api/ask', payload: { question: 'hi there' } })).statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
  });

  it('maps an LLM rate limit to a friendly 503', async () => {
    const busy: typeof fetch = async () => new Response('slow down', { status: 429 });
    const res = await (await app(busy)).inject({ method: 'POST', url: '/api/ask', payload: { question: 'BTC?' } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/busy/);
  });
});
