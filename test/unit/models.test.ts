import { describe, expect, it } from "vitest";
import { createChatModel } from "../../src/adapters/models.ts";
import { BadOutput, ModelGone, QuotaExceeded, Timeout } from "../../src/errors.ts";
import type { ChatRequest } from "../../src/ports/model.ts";

const tools = [{ name: "get_order", description: "Looks up an order", input: { type: "object", properties: { order_id: { type: "string" } } } }];
const REQ: ChatRequest = { system: "S", maxOutputTokens: 100, tools, messages: [
  { role: "user", content: "Handle T-1" },
  { role: "assistant", content: "", toolCalls: [{ id: "a1", name: "get_order", arguments: { order_id: "O1" } }, { id: "a2", name: "get_order", arguments: { order_id: "O2" } }] },
  { role: "tool", toolCallId: "a1", content: "one" }, { role: "tool", toolCallId: "a2", content: "no", isError: true },
] };
const openAi = (message: object, usage = { prompt_tokens: 50, completion_tokens: 9 }) => ({ choices: [{ message }], usage });
const fakeFetch = (body: unknown, status = 200) => { const seen: { url: string; headers: Record<string, string>; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { seen, fetcher: (async (url: string, init: RequestInit) => { seen.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) }); return new Response(typeof body === "string" ? body : JSON.stringify(body), { status }); }) as unknown as typeof fetch }; };
const cf = (out: unknown) => { const seen: { model: string; input: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { seen, model: createChatModel({ CHAT_PROVIDER: "workers-ai", CHAT_MODEL: "@cf/google/gemma-4-26b-a4b-it", AI: { run: async (model: string, input: unknown) => { seen.push({ model, input }); if (out instanceof Error) throw out; return out; } } }) }; };

describe("Workers AI", () => {
  it("sends tools and results in the shape Cloudflare's schema gives, with thinking off", async () => {
    const { seen, model } = cf(openAi({ content: null, tool_calls: [{ id: "b1", type: "function", function: { name: "get_order", arguments: '{"order_id":"O3"}' } }] }));
    expect(await model.chat(REQ)).toMatchObject({ text: "", toolCalls: [{ id: "b1", name: "get_order", arguments: { order_id: "O3" } }], usage: { inputTokens: 50, outputTokens: 9 } });
    const { input } = seen[0]!;
    expect(input.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(input.tools[0]).toEqual({ type: "function", function: { name: "get_order", description: "Looks up an order", parameters: tools[0]!.input } });
    expect(input.messages.slice(1)).toEqual([{ role: "user", content: "Handle T-1" }, { role: "assistant", content: "", tool_calls: [{ id: "a1", type: "function", function: { name: "get_order", arguments: '{"order_id":"O1"}' } }, { id: "a2", type: "function", function: { name: "get_order", arguments: '{"order_id":"O2"}' } }] }, { role: "tool", tool_call_id: "a1", content: "one" }, { role: "tool", tool_call_id: "a2", content: "no" }]);
  });
  it("also reads the older flat shape", async () => expect((await cf({ response: null, tool_calls: [{ name: "get_order", arguments: { order_id: "O4" } }], usage: {} }).model.chat(REQ)).toolCalls).toMatchObject([{ name: "get_order", arguments: { order_id: "O4" } }]));
  it("hands on arguments that aren't JSON as they are, for the registry to refuse", async () => expect((await cf(openAi({ tool_calls: [{ id: "x", function: { name: "get_order", arguments: "{oops" } }] })).model.chat(REQ)).toolCalls![0]!.arguments).toBe("{oops"));
  it("names each failure", async () => {
    await expect(cf(new Error("5028: this model has been deprecated")).model.chat(REQ)).rejects.toBeInstanceOf(ModelGone);
    await expect(cf(new Error("4006: you have used up your daily free allocation")).model.chat(REQ)).rejects.toBeInstanceOf(QuotaExceeded);
    const e = await cf(openAi({ content: " " })).model.chat(REQ).catch((x) => x);
    expect(e).toBeInstanceOf(BadOutput); expect(e.usage).toEqual({ inputTokens: 50, outputTokens: 9 });
    await expect(createChatModel({ CHAT_PROVIDER: "workers-ai", CHAT_TIMEOUT_MS: "5", AI: { run: () => new Promise(() => {}) } }).chat(REQ)).rejects.toBeInstanceOf(Timeout);
  });
});
describe("an OpenAI-style server", () => {
  it("sends the same shape, with the key only in the header", async () => {
    const f = fakeFetch(openAi({ content: "Hi" }));
    expect((await createChatModel({ CHAT_PROVIDER: "openai-compatible", CHAT_BASE_URL: "http://x/v1", CHAT_API_KEY: "k", CHAT_MODEL: "m", CHAT_EXTRA: '{"reasoning_effort":"none"}', fetcher: f.fetcher }).chat(REQ)).text).toBe("Hi");
    expect(f.seen[0]).toMatchObject({ url: "http://x/v1/chat/completions", headers: { authorization: "Bearer k" }, body: { model: "m", reasoning_effort: "none" } });
    expect(f.seen[0]!.body.messages).toHaveLength(5);
  });
});
describe("Claude", () => {
  const reply = { content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Looking." }, { type: "tool_use", id: "t1", name: "get_order", input: { order_id: "O5" } }], usage: { input_tokens: 70, output_tokens: 12, cache_read_input_tokens: 5 } };
  const make = (f: ReturnType<typeof fakeFetch>) => createChatModel({ CHAT_PROVIDER: "anthropic", CHAT_API_KEY: "k", CHAT_MODEL: "claude-sonnet-5-6", fetcher: f.fetcher });
  it("sends no temperature, which current models refuse, and puts all results of one turn in one message", async () => {
    const f = fakeFetch(reply); const r = await make(f).chat({ ...REQ, temperature: 0 });
    expect(r).toMatchObject({ text: "Looking.", toolCalls: [{ id: "t1", name: "get_order", arguments: { order_id: "O5" } }], usage: { inputTokens: 75, outputTokens: 12 } });
    const b = f.seen[0]!.body;
    expect(b).not.toHaveProperty("temperature");
    expect(b.tools[0]).toEqual({ name: "get_order", description: "Looks up an order", input_schema: tools[0]!.input });
    expect(b.messages).toHaveLength(3);
    expect(b.messages[2]).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "a1", content: "one" }, { type: "tool_result", tool_use_id: "a2", content: "no", is_error: true }] });
  });
  it("sends its earlier replies back unchanged, thinking included", async () => {
    const f = fakeFetch(reply), m = make(f), r = await m.chat({ ...REQ, messages: [{ role: "user", content: "Go" }] });
    await m.chat({ ...REQ, messages: [{ role: "user", content: "Go" }, { role: "assistant", content: r.text, toolCalls: r.toolCalls, raw: r.raw }, { role: "tool", toolCallId: "t1", content: "x" }, { role: "user", content: "And then?" }] });
    expect(f.seen[1]!.body.messages[1]).toEqual({ role: "assistant", content: reply.content });
    expect(f.seen[1]!.body.messages[2].content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "x" }, { type: "text", text: "And then?" }]);
  });
});
it("refuses an unknown provider", () => expect(() => createChatModel({ CHAT_PROVIDER: "magic" })).toThrow(/unknown CHAT_PROVIDER/));
