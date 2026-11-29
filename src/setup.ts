import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MarketAgent } from './agent/agent.ts';
import { CmcClient } from './cmc/client.ts';
import { loadConfig, requireKey } from './config.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createCmc() {
  const config = loadConfig();
  return new CmcClient({
    apiKey: requireKey(config.CMC_API_KEY, 'CMC_API_KEY'),
    baseUrl: config.CMC_BASE_URL,
    cacheTtlMs: config.CMC_CACHE_TTL_SECONDS * 1000,
    samplesDir: config.CMC_SAVE_SAMPLES ? path.join(ROOT, 'samples') : undefined,
  });
}

export function createAgent(cmc = createCmc()) {
  const config = loadConfig();
  return new MarketAgent(cmc, {
    baseUrl: config.AI_BASE_URL,
    apiKey: requireKey(config.AI_API_KEY, 'AI_API_KEY'),
    model: config.AI_MODEL,
  });
}
