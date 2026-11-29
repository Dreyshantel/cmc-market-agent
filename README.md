# CMC Market Agent

An AI market analyst that answers questions with **live CoinMarketCap data**: crypto prices, market-wide metrics, sentiment and tokenized real-world assets (RWA). Use it from the CLI, or plug it into any MCP client (Claude Desktop, Cursor, ...). A web chat is coming next.

Track: **AI Agents and Automation** (#BuildwithCMC)

## Setup

```bash
npm install
cp .env.example .env   # then set CMC_API_KEY and AI_API_KEY
npm run probe          # calls every endpoint once and shows what your plan allows
npm run ask -- "How is the market doing today?"
```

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

## MCP server

```json
{ "mcpServers": { "cmc": { "command": "npx", "args": ["tsx", "--env-file=.env", "src/mcp.ts"], "cwd": "<path to this repo>" } } }
```
