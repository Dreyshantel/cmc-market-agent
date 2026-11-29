import path from 'node:path';
import { buildApp } from './server/app.ts';
import { ROOT, createAgent, createCmc } from './setup.ts';

/** Web app: chat UI on / and the JSON API on /api. PORT is set by hosts like Render. */
const app = await buildApp({
  cmc: createCmc(),
  makeAgent: (cmc) => createAgent(cmc),
  publicDir: path.join(ROOT, 'public'),
  logger: true,
});

const port = Number(process.env.PORT ?? 3100);
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
