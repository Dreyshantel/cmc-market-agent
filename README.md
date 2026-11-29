# CMC Market Agent

An AI market analyst that answers questions with **live CoinMarketCap data**: crypto prices, market-wide metrics, sentiment and tokenized real-world assets (RWA). Use it as a **web chat**, from the **CLI**, or plug it into any **MCP client** (Claude Desktop, Cursor, ...). Every answer lists the exact CMC API calls it was built from.

Track: **AI Agents and Automation** (#BuildwithCMC)

## Setup

```bash
npm install
cp .env.example .env   # then set CMC_API_KEY and AI_API_KEY
npm run probe          # calls every endpoint once and shows what your plan allows
npm run dev            # web chat on http://localhost:3100
npm run ask -- "How is the market doing today?"
npm test
```

## How it works

1. You ask a question in plain English.
2. The LLM (any OpenAI-compatible API; Groq by default) chooses which CMC tools to call.
3. The server calls the CoinMarketCap Pro API, trims each response to the fields an analyst needs, and hands it back to the model.
4. The model answers **only from that data**. The UI shows every tool call and HTTP request under the answer.

Repeated requests are cached for 60 s to save credits. `/api/ask` is rate-limited per IP so a public deploy can't drain the keys.

## Deploy (Render, free)

1. Push this repo to GitHub.
2. On [render.com](https://render.com): **New > Blueprint**, then pick the repo. It reads [`render.yaml`](render.yaml).
3. Paste `CMC_API_KEY` and `AI_API_KEY` when asked. The keys live only in Render's env settings, never in the repo.

## CMC endpoints used

| Tool | Endpoint |
|---|---|
| get_market_overview | `GET /v1/global-metrics/quotes/latest` |
| get_fear_and_greed | `GET /v3/fear-and-greed/latest` |
| get_quotes | `GET /v2/cryptocurrency/quotes/latest` |
| get_top_coins | `GET /v1/cryptocurrency/listings/latest` |
| get_trending_gainers_losers | `GET /v1/cryptocurrency/trending/gainers-losers` (Startup plan+) |
| get_coin_info | `GET /v2/cryptocurrency/info` |
| get_rwa_assets | `GET /v5/real-world-assets/assets/list` |
| get_rwa_quotes | `GET /v5/real-world-assets/quotes/latest` |
| get_rwa_issuers | `GET /v5/real-world-assets/issuers/list` |

Real request/response pairs from these calls are saved in [`samples/`](samples/) (the API key is redacted).

## Web API

| Route | What it does |
|---|---|
| `GET /api/snapshot` | Market cap, volume, BTC dominance, Fear & Greed, top 10 coins, top tokenized RWAs |
| `POST /api/ask` | `{ "question": "..." }` returns `{ answer, steps, sources, creditsUsed, model }` |
| `GET /api/health` | Health check |

## MCP server

```json
{ "mcpServers": { "cmc": { "command": "npx", "args": ["tsx", "--env-file=.env", "src/mcp.ts"], "cwd": "<path to this repo>" } } }
```
