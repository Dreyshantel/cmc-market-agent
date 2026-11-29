import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { z } from 'zod';
import type { MarketAgent } from '../agent/agent.ts';
import type { CmcClient } from '../cmc/client.ts';
import { getFearAndGreed, getGlobalMetrics, getListings, getRwaList } from '../cmc/endpoints.ts';

export type AppDeps = {
  cmc: CmcClient;
  /** Builds an agent for one request, over a client scoped to that request. */
  makeAgent: (cmc: CmcClient) => MarketAgent;
  publicDir?: string;
  askPerMinute?: number;
  logger?: boolean;
};

const AskBody = z.object({
  question: z.string().trim().min(2).max(500),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .max(10)
    .default([]),
});

/** Runs a section of the snapshot; one failing CMC endpoint must not blank the page. */
async function section<T>(errors: Record<string, string>, name: string, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (error) {
    errors[name] = error instanceof Error ? error.message : String(error);
    return null;
  }
}

export async function buildApp(deps: AppDeps) {
  // trustProxy: hosted behind a proxy (Render), so rate limits key on the real client IP.
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: true, bodyLimit: 64 * 1024 });

  await app.register(rateLimit, { global: false });

  app.get('/api/health', async () => ({ ok: true }));

  /** Market strip for the page header: one CMC round-trip per section, cached by the client. */
  app.get('/api/snapshot', async () => {
    const cmc = deps.cmc.scoped();
    const errors: Record<string, string> = {};
    const [global, fearGreed, top, rwa] = await Promise.all([
      section(errors, 'global', () => getGlobalMetrics(cmc)),
      section(errors, 'fearGreed', () => getFearAndGreed(cmc)),
      section(errors, 'top', () => getListings(cmc, { limit: 10 })),
      section(errors, 'rwa', () => getRwaList(cmc, { limit: 6 })),
    ]);
    return {
      global,
      fearGreed,
      top,
      rwa: rwa?.assets ?? null,
      errors,
      sources: cmc.calls,
      fetchedAt: new Date().toISOString(),
    };
  });

  app.post(
    '/api/ask',
    { config: { rateLimit: { max: deps.askPerMinute ?? 8, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = AskBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Ask a question between 2 and 500 characters.' });
      }
      try {
        const agent = deps.makeAgent(deps.cmc.scoped());
        return await agent.ask(parsed.data.question, parsed.data.history);
      } catch (error) {
        request.log.error(error);
        const message = error instanceof Error ? error.message : String(error);
        const busy = /HTTP 429/.test(message);
        return reply.code(busy ? 503 : 502).send({
          error: busy
            ? 'The AI model is busy (rate limited). Try again in a few seconds.'
            : 'The AI model could not answer right now. Try again.',
        });
      }
    },
  );

  if (deps.publicDir) {
    await app.register(fastifyStatic, { root: deps.publicDir });
  }

  return app;
}
