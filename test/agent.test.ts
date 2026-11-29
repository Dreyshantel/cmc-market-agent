import { describe, expect, it } from 'vitest';
import { MarketAgent } from '../src/agent/agent.ts';
import { CmcClient, CmcError } from '../src/cmc/client.ts';
import { getQuotes, round } from '../src/cmc/endpoints.ts';
import { runTool } from '../src/tools.ts';

const ok = (data: unknown, credit = 1) =>
  new Response(JSON.stringify({ status: { error_code: 0, error_message: null, credit_count: credit }, data }), {
    status: 200,
  });

const btcRow = (rank: number, price: number) => ({
  id: rank,
  name: 'Bitcoin',
  symbol: 'BTC',
  cmc_rank: rank,
  quote: { USD: { price, percent_change_24h: 2.345, volume_24h: 1e10, market_cap: 1.9e12 } },
});

describe('CmcClient', () => {
  it('sends the key as a header, never in the URL, and caches repeats', async () => {
    const seen: { url: string; key: string | null }[] = [];
    const cmc = new CmcClient({
      apiKey: 'secret',
      fetchFn: async (input, init) => {
        seen.push({ url: String(input), key: new Headers(init?.headers).get('X-CMC_PRO_API_KEY') });
        return ok({ value: 40, value_classification: 'Fear', update_time: 'x' });
      },
    });
    await cmc.get('/v3/fear-and-greed/latest');
    await cmc.get('/v3/fear-and-greed/latest');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).not.toContain('secret');
    expect(seen[0]!.key).toBe('secret');
    expect(cmc.calls.map((c) => c.cached)).toEqual([false, true]);
    expect(cmc.creditsUsed).toBe(1);
  });

  it('turns CMC error envelopes into CmcError with plan-limit detection', async () => {
    const cmc = new CmcClient({
      apiKey: 'k',
      fetchFn: async () =>
        new Response(
          JSON.stringify({ status: { error_code: 1006, error_message: 'Your plan is not authorized' }, data: null }),
          { status: 403 },
        ),
    });
    const error = (await cmc.get('/v1/cryptocurrency/trending/gainers-losers').catch((e) => e)) as CmcError;
    expect(error).toBeInstanceOf(CmcError);
    expect(error.isPlanLimit).toBe(true);
    const result = await runTool(cmc, 'get_trending_gainers_losers', {});
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toContain('not available on the current CMC plan');
  });
});

describe('endpoints', () => {
  it('picks the best-ranked coin when a symbol is ambiguous and reports unknowns', async () => {
    const cmc = new CmcClient({
      apiKey: 'k',
      fetchFn: async () => ok({ BTC: [btcRow(900, 0.01), btcRow(1, 91234.5678)], NOPE: [] }),
    });
    const { quotes, notFound } = await getQuotes(cmc, ['btc', 'nope']);
    expect(quotes[0]).toMatchObject({ rank: 1, price: 91234.5678, change24hPct: 2.35 });
    expect(notFound).toEqual(['NOPE']);
  });

  it('rounds small values to significant digits', () => {
    expect(round(0.000012345678)).toBe(0.00001235);
    expect(round(1234.5678)).toBe(1234.57);
    expect(round(null)).toBeNull();
  });

  it('rejects invalid tool arguments without calling CMC', async () => {
    let called = false;
    const cmc = new CmcClient({ apiKey: 'k', fetchFn: async () => ((called = true), ok({})) });
    const result = await runTool(cmc, 'get_quotes', { symbols: [] });
    expect(result.ok).toBe(false);
    expect(called).toBe(false);
  });
});

describe('MarketAgent', () => {
  it('runs the tool the model asks for and returns the answer with sources', async () => {
    const cmc = new CmcClient({ apiKey: 'k', fetchFn: async () => ok({ BTC: [btcRow(1, 90000)] }) });
    const bodies: { tools?: unknown[]; messages: { role: string; content: string }[] }[] = [];
    const llm: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      const message =
        bodies.length === 1
          ? {
              content: null,
              tool_calls: [
                { id: 'c1', type: 'function', function: { name: 'get_quotes', arguments: '{"symbols":["BTC"]}' } },
              ],
            }
          : { content: 'BTC is $90,000, +2.35% in 24h.' };
      return new Response(JSON.stringify({ choices: [{ message }] }), { status: 200 });
    };
    const agent = new MarketAgent(cmc, { baseUrl: 'http://llm', apiKey: 'x', model: 'm', fetchFn: llm });
    const result = await agent.ask('Price of BTC?');

    expect(result.answer).toContain('$90,000');
    expect(result.steps).toEqual([{ tool: 'get_quotes', args: { symbols: ['BTC'] }, ok: true }]);
    expect(result.sources[0]?.endpoint).toBe('/v2/cryptocurrency/quotes/latest');
    expect(bodies[0]?.tools?.length).toBeGreaterThan(5);
    const toolMessage = bodies[1]?.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.content).toContain('90000');
  });
});
