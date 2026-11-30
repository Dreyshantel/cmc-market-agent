import { z } from 'zod';
import type { CmcCall, CmcClient } from '../cmc/client.ts';
import { TOOLS, runTool } from '../tools.ts';

/**
 * A tool-calling market analyst over any OpenAI-compatible chat API (Groq by default).
 * The model decides which CMC tools to call; code runs them, so every number in the
 * answer comes from a real CoinMarketCap response recorded in `sources`.
 */

type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export type AgentStep = { tool: string; args: unknown; ok: boolean; error?: string };

export type AgentAnswer = {
  answer: string;
  steps: AgentStep[];
  sources: CmcCall[];
  creditsUsed: number;
  model: string;
};

export type AgentOptions = {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxSteps?: number;
  fetchFn?: typeof fetch;
  now?: () => Date;
};

export const SYSTEM_PROMPT = `You are a crypto market analyst. You answer with live CoinMarketCap data only.
Rules:
- Always call tools to get data before answering. Never invent or recall prices, percentages or rankings.
- Use as few tool calls as answer the question well; combine symbols into one call.
- Cite figures with their time frame (e.g. "+4.2% in 24h"). Format large numbers as $1.23B / $456.7M.
- If a tool fails because of the plan or rate limits, say so briefly and use another tool if one fits.
- Explain what the numbers suggest (momentum, volume confirming a move, sentiment, dominance shifts) in plain language.
- Be precise about what the data can and cannot show: volume measures activity, not direction (never call it "buying" or "selling" pressure on its own); a price move with rising volume is a stronger move. Don't state causes (news, events) the data doesn't contain.
- Crypto and real-world assets are different universes. Gold, stocks, ETFs and treasuries come only from the get_rwa_* and check_rwa_peg tools; never mix in a crypto quote that happens to share the ticker.
- For peg checks: say how many tokens are on peg, name any premium/discount with its % and issuer, give the spread between cheapest and priciest, flag thin liquidity (its price may be stale), and briefly say what was excluded and why (e.g. derivatives). A premium means paying more than the asset's average; it is not by itself a sign of risk.
- Use Markdown: **bold** key figures, "-" bullets. No tables, no headings above level 3.
- You do not give financial advice. If asked what to buy or sell, describe the data and say the decision is theirs.
- Keep answers short: a headline sentence, then 3-6 bullets, then one line on what to watch.`;

function toolSpecs() {
  return TOOLS.map((t) => {
    const { $schema: _ignored, ...parameters } = z.toJSONSchema(z.object(t.shape), {
      io: 'input',
    }) as Record<string, unknown>;
    return { type: 'function' as const, function: { name: t.name, description: t.description, parameters } };
  });
}

export class MarketAgent {
  private readonly endpoint: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly cmc: CmcClient,
    private readonly options: AgentOptions,
  ) {
    this.endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async ask(question: string, history: { role: 'user' | 'assistant'; content: string }[] = []): Promise<AgentAnswer> {
    const callsBefore = this.cmc.calls.length;
    const creditsBefore = this.cmc.creditsUsed;
    const now = (this.options.now ?? (() => new Date()))();
    const messages: Message[] = [
      { role: 'system', content: `${SYSTEM_PROMPT}\nCurrent time (UTC): ${now.toISOString()}` },
      ...history.slice(-10),
      { role: 'user', content: question },
    ];
    const steps: AgentStep[] = [];
    const maxSteps = this.options.maxSteps ?? 6;

    for (let round = 0; round <= maxSteps; round++) {
      // On the last round, withhold tools so the model must answer with what it has.
      const reply = await this.complete(messages, round < maxSteps);
      const calls = reply.tool_calls ?? [];
      if (calls.length === 0) {
        return {
          // Some models add citation markers like 【check_rwa_peg】; sources are shown separately.
          answer: (reply.content ?? '').replace(/\s*【[^】]*】/g, '').trim() || 'No answer was produced.',
          steps,
          sources: this.cmc.calls.slice(callsBefore),
          creditsUsed: this.cmc.creditsUsed - creditsBefore,
          model: this.options.model,
        };
      }
      messages.push({ role: 'assistant', content: reply.content ?? null, tool_calls: calls });
      for (const call of calls) {
        let args: unknown = {};
        try {
          args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          args = undefined;
        }
        const result =
          args === undefined
            ? ({ ok: false, error: 'Arguments were not valid JSON' } as const)
            : await runTool(this.cmc, call.function.name, args);
        steps.push({
          tool: call.function.name,
          args,
          ok: result.ok,
          ...(result.ok ? {} : { error: result.error }),
        });
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error('Agent did not finish within the step limit');
  }

  private async complete(messages: Message[], allowTools: boolean) {
    const response = await this.fetchFn(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.apiKey}` },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model: this.options.model,
        temperature: 0.2,
        messages,
        ...(allowTools ? { tools: toolSpecs(), tool_choice: 'auto' } : {}),
      }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`LLM API answered HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    const body = (await response.json()) as {
      choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
    };
    const message = body.choices?.[0]?.message;
    if (!message) throw new Error('LLM API returned no message');
    return message;
  }
}
