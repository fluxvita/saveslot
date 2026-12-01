// Zero-dependency direct model API client for the unprompted read/write eval
// (docs/zh-CN/spec/10-evals.md). Supports OpenAI Chat Completions compatible APIs (OpenAI,
// DeepSeek, Moonshot, OpenRouter, local gateways) and Anthropic Messages API.

import type { ToolExecutor } from "./unprompted-harness.ts";
import type { RecordedToolCall } from "./unprompted-metrics.ts";
import type { ModelToolDef } from "./unprompted-presentations.ts";

export type ApiProvider = "openai" | "anthropic";

export interface ModelTurnInput {
  readonly system: string;
  readonly user: string;
  readonly tools: readonly ModelToolDef[];
  readonly executor: ToolExecutor;
  readonly maxTurns: number;
}

export interface ModelTurnResult {
  readonly reply: string;
  readonly calls: readonly RecordedToolCall[];
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface ModelClient {
  run(input: ModelTurnInput): Promise<ModelTurnResult>;
}

export interface HttpClientOptions {
  readonly provider: ApiProvider;
  readonly model: string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly temperature?: number;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJsonWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxRetries: number,
): Promise<Record<string, unknown>> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      lastErr = e;
      if (attempt === maxRetries) throw e;
      await sleep(Math.min(1000 * 2 ** attempt, 10_000));
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      return JSON.parse(text) as Record<string, unknown>;
    }
    const retryable = res.status === 429 || res.status >= 500;
    lastErr = new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
    if (!retryable || attempt === maxRetries) throw lastErr;
    const retryAfter = Number(res.headers.get("retry-after"));
    const delay =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(1000 * 2 ** attempt, 10_000);
    await sleep(delay);
  }
  throw lastErr;
}

function parseJsonArgs(raw: unknown): Record<string, unknown> {
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string" || raw.trim() === "") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** OpenAI Chat Completions compatible client (works with OpenAI, DeepSeek, Moonshot, etc.). */
function createOpenAiClient(o: HttpClientOptions): ModelClient {
  const endpoint = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = o.maxRetries ?? DEFAULT_MAX_RETRIES;

  return {
    async run(input) {
      const messages: Record<string, unknown>[] = [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ];
      const tools = input.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));

      const recorded: RecordedToolCall[] = [];
      let inputTokens = 0;
      let outputTokens = 0;
      let hasUsage = false;
      let reply = "";

      for (let turn = 0; turn < input.maxTurns; turn++) {
        const body: Record<string, unknown> = {
          model: o.model,
          messages,
          tools,
          tool_choice: "auto",
          ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
        };
        const data = await fetchJsonWithRetry(
          endpoint,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${o.apiKey}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          },
          timeoutMs,
          maxRetries,
        );

        const usage = data["usage"] as
          | { prompt_tokens?: number; completion_tokens?: number }
          | undefined;
        if (usage !== undefined) {
          hasUsage = true;
          inputTokens += usage.prompt_tokens ?? 0;
          outputTokens += usage.completion_tokens ?? 0;
        }

        const choices = Array.isArray(data["choices"]) ? data["choices"] : [];
        const first = choices[0] as { message?: Record<string, unknown> } | undefined;
        const msg = first?.message;
        if (msg === undefined) {
          throw new Error(
            `model response missing choices[0].message: ${JSON.stringify(data).slice(0, 300)}`,
          );
        }

        const content = typeof msg["content"] === "string" ? msg["content"] : "";
        const toolCalls = Array.isArray(msg["tool_calls"])
          ? (msg["tool_calls"] as {
              id?: string;
              function?: { name?: string; arguments?: unknown };
            }[])
          : [];

        if (toolCalls.length === 0) {
          reply = content;
          break;
        }

        messages.push({
          role: "assistant",
          content: content || null,
          tool_calls: toolCalls,
        });

        for (const tc of toolCalls) {
          const id = tc.id ?? `call_${recorded.length + 1}`;
          const name = tc.function?.name ?? "";
          const args = parseJsonArgs(tc.function?.arguments);
          const result = await input.executor.callTool(name, args);
          recorded.push(result);
          messages.push({
            role: "tool",
            tool_call_id: id,
            content: result.text,
          });
        }
        reply = content;
      }

      return {
        reply,
        calls: recorded,
        ...(hasUsage ? { inputTokens, outputTokens } : {}),
      };
    },
  };
}

/** Anthropic Messages API client (`/v1/messages`). */
function createAnthropicClient(o: HttpClientOptions): ModelClient {
  const endpoint = `${o.baseUrl.replace(/\/+$/, "")}/v1/messages`;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = o.maxRetries ?? DEFAULT_MAX_RETRIES;

  return {
    async run(input) {
      const messages: Record<string, unknown>[] = [{ role: "user", content: input.user }];
      const tools = input.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      }));

      const recorded: RecordedToolCall[] = [];
      let inputTokens = 0;
      let outputTokens = 0;
      let hasUsage = false;
      let reply = "";

      for (let turn = 0; turn < input.maxTurns; turn++) {
        const body: Record<string, unknown> = {
          model: o.model,
          max_tokens: 1024,
          system: input.system,
          messages,
          tools,
          ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
        };
        const data = await fetchJsonWithRetry(
          endpoint,
          {
            method: "POST",
            headers: {
              "x-api-key": o.apiKey,
              "anthropic-version": "2023-06-01",
              "content-type": "application/json",
            },
            body: JSON.stringify(body),
          },
          timeoutMs,
          maxRetries,
        );

        const usage = data["usage"] as
          | { input_tokens?: number; output_tokens?: number }
          | undefined;
        if (usage !== undefined) {
          hasUsage = true;
          inputTokens += usage.input_tokens ?? 0;
          outputTokens += usage.output_tokens ?? 0;
        }

        const blocks = Array.isArray(data["content"])
          ? (data["content"] as Record<string, unknown>[])
          : [];
        const textParts = blocks
          .filter((b) => b["type"] === "text" && typeof b["text"] === "string")
          .map((b) => b["text"] as string);
        const toolUses = blocks.filter((b) => b["type"] === "tool_use");

        reply = textParts.join("\n");
        if (toolUses.length === 0) break;

        messages.push({ role: "assistant", content: blocks });
        const toolResults: Record<string, unknown>[] = [];
        for (const tu of toolUses) {
          const id = String(tu["id"] ?? `toolu_${recorded.length + 1}`);
          const name = String(tu["name"] ?? "");
          const args = parseJsonArgs(tu["input"]);
          const result = await input.executor.callTool(name, args);
          recorded.push(result);
          toolResults.push({
            type: "tool_result",
            tool_use_id: id,
            content: result.text,
            ...(result.isError ? { is_error: true } : {}),
          });
        }
        messages.push({ role: "user", content: toolResults });
      }

      return {
        reply,
        calls: recorded,
        ...(hasUsage ? { inputTokens, outputTokens } : {}),
      };
    },
  };
}

export function createModelClient(o: HttpClientOptions): ModelClient {
  return o.provider === "anthropic" ? createAnthropicClient(o) : createOpenAiClient(o);
}
