import { createAgent } from './setup.ts';

/** Usage: npm run ask -- "How is the market doing today?" */
const question = process.argv.slice(2).join(' ').trim();
if (!question) {
  console.error('Usage: npm run ask -- "your question about the crypto market"');
  process.exit(1);
}

try {
  const agent = createAgent();
  const result = await agent.ask(question);
  console.log(`\n${result.answer}\n`);
  console.log('--- Sources (live CoinMarketCap calls) ---');
  for (const s of result.sources) {
    const params = new URLSearchParams(s.params).toString();
    console.log(
      `GET ${s.endpoint}${params ? `?${params}` : ''}  ->  HTTP ${s.status}` +
        `${s.cached ? ' (cached)' : `, ${s.creditCount} credit(s), ${s.elapsedMs} ms`}`,
    );
  }
  const failed = result.steps.filter((s) => !s.ok);
  for (const f of failed) console.log(`! ${f.tool} failed: ${f.error}`);
  console.log(`Model: ${result.model} | Credits used: ${result.creditsUsed}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
