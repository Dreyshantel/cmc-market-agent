# CMC Market Agent

**An AI market analyst that answers in plain English from live CoinMarketCap data, and shows you every API call behind each answer.**

Ask "How is the market doing?", "Compare BTC, ETH and SOL this week", "Who issues tokenized gold?" or "Are tokenized NVDA tokens on peg?". The agent decides which CoinMarketCap endpoints to call, fetches live data and explains it. It covers crypto prices, market-wide metrics, sentiment and the new **tokenized real-world asset (RWA)** endpoints. Use it as a **web chat**, from the **CLI**, or plug the same tools into any **MCP client** (Claude Desktop, Cursor, ...).

- **Live demo:** https://cmc-market-agent.onrender.com (free tier: the first load after idle can take ~40 s to wake up)
- **Track:** AI Agents and Automation · #BuildwithCMC

![CMC Market Agent answering "How is tokenized gold doing, and who issues it?" with live data and its CMC sources](docs/screenshot.jpg)

## Why it's useful

Market data is everywhere, but answering a simple question ("is this move real, or just thin volume?") still means opening five tabs. The agent does the lookups for you and answers in seconds. It never invents a number: every figure comes from a CoinMarketCap response made for that question, and the **"CoinMarketCap calls"** list under each answer shows the exact endpoint, parameters, HTTP status, latency and credits used. You can check its work.

### Peg checker for tokenized assets

One real-world asset is issued as many tokens: gold as Tether's XAUt, Paxos's PAXG, Matrixdock's XAUM; NVIDIA stock as bStocks' NVDAB, Backed's NVDAX, Ondo's NVDAon, Robinhood, Coinbase... Each should trade at the asset's price. If you hold or buy one, you want to know whether it's **on peg**, which one is **cheapest**, and which are **too illiquid to trust**.

`check_rwa_peg` answers that from a single `GET /v5/real-world-assets/quotes/latest` call:
- Each token's **premium/discount** against CoinMarketCap's average tokenized price: on peg (within 0.5%), premium/discount, or large (over 2%).
- The **spread** between the cheapest and priciest token, and which issuer each is.
- **Liquidity**: tokens trading under $50k a day are flagged as thin, because their price may be stale.
- **No false alarms**: gold tokens priced **per gram** (CGO, VNXAU) are converted to per-ounce instead of showing as a 97% "depeg". Derivatives markets, tokens with no price or market cap, and outliers over 15% are listed as excluded, with the reason.

The logic is a pure function ([`src/cmc/peg.ts`](src/cmc/peg.ts)) with unit tests built from a real response.

## How it works

```
question ─▶ LLM (tool calling) ─▶ picks tools ─▶ CMC Pro API ─▶ trimmed data ─▶ LLM ─▶ answer + sources
```

1. You ask a question in plain English.
2. The LLM (any OpenAI-compatible API; Groq `openai/gpt-oss-120b` by default) chooses which of 10 CMC tools to call, and with what arguments.
3. The server calls the CoinMarketCap Pro API and trims each response to the fields an analyst needs. That keeps prompts small, while the full raw response is still saved as evidence.
4. The model answers **only from that data**, with time frames on every figure, and no financial advice.

Engineering details:
- The key is sent only in the `X-CMC_PRO_API_KEY` header, never in a URL, log or sample file.
- Identical requests are cached for 60 s, so repeated questions cost 0 credits.
- Network drops get one automatic retry. Plan-limit errors (403 / codes 1006, 1014) are passed back to the model as data, so it switches to another tool instead of failing.
- `/api/ask` is rate-limited per IP, so a public demo can't drain the keys.
- Each web request gets its own scoped client, so concurrent users never see each other's sources.

## CMC endpoints used

| Tool (what the agent calls) | CMC endpoint | Used for |
|---|---|---|
| `get_market_overview` | `GET /v1/global-metrics/quotes/latest` | Total market cap, volume, BTC/ETH dominance, DeFi and stablecoin caps |
| `get_fear_and_greed` | `GET /v3/fear-and-greed/latest` | Sentiment index (0-100) |
| `get_quotes` | `GET /v2/cryptocurrency/quotes/latest` | Price, 1h/24h/7d change, volume, market cap by symbol |
| `get_top_coins` | `GET /v1/cryptocurrency/listings/latest` | Rankings and screening by market cap, volume or % change |
| `get_trending_gainers_losers` | `GET /v1/cryptocurrency/trending/gainers-losers` | Market-wide top movers (Startup plan+; falls back to listings) |
| `get_coin_info` | `GET /v2/cryptocurrency/info` | What a coin is: description, category, tags, chain |
| `get_rwa_assets` | `GET /v5/real-world-assets/assets/list` | Tokenized stocks, commodities, treasuries, ETFs ranked by tokenized market cap or volume |
| `get_rwa_quotes` | `GET /v5/real-world-assets/quotes/latest` | One asset in depth: the tokens that represent it and who issues each |
| `check_rwa_peg` | `GET /v5/real-world-assets/quotes/latest` | Peg check: each token's premium/discount, spread, liquidity |
| `get_rwa_issuers` | `GET /v5/real-world-assets/issuers/list` | Issuers across the RWA market |

The web page's market strip also uses global metrics, Fear & Greed, listings and the RWA list (`GET /api/snapshot`).

## Evidence of real API calls

**Code:** every request goes through [`src/cmc/client.ts`](src/cmc/client.ts), which calls the API and records each call. The endpoint wrappers are in [`src/cmc/endpoints.ts`](src/cmc/endpoints.ts).

```ts
response = await this.fetchFn(url, {
  headers: { 'X-CMC_PRO_API_KEY': this.options.apiKey, accept: 'application/json' },
  signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
});
```

**Responses:** [`samples/`](samples/) holds a real request/response pair for every endpoint, with the key redacted. They're regenerated with `npm run probe`. For example, [`samples/v3_fear_and_greed_latest.json`](samples/v3_fear_and_greed_latest.json):

```json
{
  "request": { "method": "GET", "url": "https://pro-api.coinmarketcap.com/v3/fear-and-greed/latest",
               "headers": { "X-CMC_PRO_API_KEY": "<redacted>" } },
  "response": {
    "httpStatus": 200,
    "body": {
      "data": { "value": 10, "update_time": "2026-11-30T02:08:10.023Z", "value_classification": "Extreme fear" },
      "status": { "timestamp": "2026-11-30T02:09:51.917Z", "error_code": "0", "error_message": "", "elapsed": 4, "credit_count": 1 }
    }
  }
}
```

**In the app:** every answer lists its calls, for example `200 GET /v5/real-world-assets/quotes/latest?symbol=GOLD 851 ms`. The CLI prints the same:

```
--- Sources (live CoinMarketCap calls) ---
GET /v5/real-world-assets/assets/list?asset_type=commodity&sort=tokenized_market_cap&sort_dir=desc&start=1&limit=5  ->  HTTP 200, 1 credit(s), 974 ms
GET /v1/global-metrics/quotes/latest?convert=USD  ->  HTTP 200, 1 credit(s), 288 ms
Model: openai/gpt-oss-120b | Credits used: 2
```

## API feedback: what the CMC API made possible, and where it got in the way

**What it made possible**
- **One API for both worlds.** Crypto and tokenized real-world assets come from one key, one auth scheme and one response envelope. That's why a single agent can answer "how is BTC doing" and "who issues tokenized gold" side by side.
- **The v5 RWA endpoints are excellent.** They're available from the free Basic plan. `quotes/latest` returns, in one call, the asset, every token that represents it (PAXG, XAUt, ...) and each token's issuer, price, market cap and volume. That turns "who issues tokenized gold?" into a single 1-credit request.
- **`status.credit_count` on every response.** Exact cost per call made it easy to show credits in the UI and to tune caching.
- **Batching by symbol** (`symbol=BTC,ETH,SOL`) means a three-coin comparison costs 1 credit.
- **Fast:** most calls took 250-900 ms end to end, quick enough for an interactive agent making 2-3 calls per question.

**Where it got in the way**
- **Tickers collide across crypto and RWA.** `GOLD` and `NVDA` are both real-world assets and unrelated crypto tokens. Early on, the agent quoted a $0.0018 "GOLD" meme token as gold's price. An `asset_class` hint, or a cross-reference from RWA tokens to crypto IDs in the crypto endpoints, would prevent this. We fixed it with tool descriptions that keep the two universes apart.
- **RWA symbols aren't the market convention.** Gold is `GOLD`, not `XAU`, and `XAU` returns a bare "Invalid parameter". An error naming the bad symbol, or a suggestion, would save a round-trip to `/map`.
- **The status envelope differs between versions.** `error_code` is the number `0` with `error_message: null` on v1/v2, but the string `"0"` with `""` on v3. Clients have to normalise both.
- **Ambiguous symbols return arrays.** `quotes/latest?symbol=X` returns a list per symbol, because tickers aren't unique, so every client has to pick the right one. We sort by `cmc_rank`. A documented "best match" option would help.
- **Plan-gated endpoints aren't obvious until you call them.** Gainers/losers returned "Your API Key subscription plan doesn't support this endpoint" even after hackathon registration. A machine-readable plan/endpoint matrix, or an `/v1/key/info` field listing allowed endpoints, would let apps adapt up front.

## Run it yourself

```bash
npm install
cp .env.example .env   # set CMC_API_KEY (coinmarketcap.com/api) and AI_API_KEY (console.groq.com)
npm run probe          # calls every endpoint once, shows what your plan allows, saves samples/
npm run dev            # web chat on http://localhost:3100
npm run ask -- "How is the market doing today?"   # CLI
npm test               # 15 tests, no network needed
```

### Use the tools from Claude Desktop / Cursor (MCP)

```json
{ "mcpServers": { "cmc": { "command": "npx", "args": ["tsx", "--env-file=.env", "src/mcp.ts"], "cwd": "<path to this repo>" } } }
```

All 10 tools appear in the client, so your own assistant can query live CMC data.

### Deploy (Render, free)

1. Fork or push this repo to GitHub.
2. On [render.com](https://render.com): **New > Blueprint**, then pick the repo. It reads [`render.yaml`](render.yaml).
3. Paste `CMC_API_KEY` and `AI_API_KEY` when asked. Keys live only in Render's environment settings, never in the repo.

### Web API

| Route | What it does |
|---|---|
| `GET /api/snapshot` | Market cap, volume, BTC dominance, Fear & Greed, top 10 coins, top tokenized RWAs |
| `POST /api/ask` | `{ "question": "..." }` returns `{ answer, steps, sources, creditsUsed, model }` |
| `GET /api/health` | Health check |

## Project layout

```
src/cmc/client.ts      CMC client: auth header, cache, retry, credit log, samples
src/cmc/endpoints.ts   One function per endpoint, returning compact shapes
src/cmc/peg.ts         Peg analysis for tokenized RWAs (pure, unit-tested)
src/tools.ts           The 10 agent tools (shared by the web agent and the MCP server)
src/agent/agent.ts     Tool-calling loop and analyst prompt
src/server/app.ts      Fastify API + rate limit
public/                Chat UI (vanilla HTML/CSS/JS)
src/mcp.ts             MCP stdio server
scripts/probe.ts       Live check of every endpoint
test/                  Unit + API tests (mocked network)
```

Not financial advice. Data © CoinMarketCap.

## License

MIT
