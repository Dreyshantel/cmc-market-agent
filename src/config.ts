import { z } from 'zod';

const EnvSchema = z.object({
  CMC_API_KEY: z.string().trim().min(1).optional(),
  CMC_BASE_URL: z.url().default('https://pro-api.coinmarketcap.com'),
  CMC_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).default(60),
  CMC_SAVE_SAMPLES: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  AI_BASE_URL: z.url().default('https://api.groq.com/openai/v1'),
  AI_MODEL: z.string().default('openai/gpt-oss-120b'),
  AI_API_KEY: z.string().trim().min(1).optional(),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Treat empty strings in .env as "not set".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  return EnvSchema.parse(cleaned);
}

export function requireKey(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}
