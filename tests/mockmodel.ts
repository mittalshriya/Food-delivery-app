import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

export type Step =
  | { text: string }
  | { text?: string; calls: { name: string; args?: Record<string, unknown> }[] };

const usage = (i: number, o: number) => ({
  inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: o, text: o, reasoning: undefined },
});

export type Script = Step | Step[] | ((ctx: { call: number; prompt: unknown; tools: string[] }) => Step | Promise<Step>);

/**
 * A scripted language model. Each model call (one per agent step) plays the next Step.
 * `seen` records every prompt and the tool names offered, so tests can inspect what the model could see.
 */
export function scriptedModel(rawScript: Script, modelId = 'gemini-3.8-flash') {
  const norm = (r: Script) => (typeof r === 'function' || Array.isArray(r) ? r : [r]);
  let script = norm(rawScript);
  let seen: { prompt: unknown; tools: string[] }[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    modelId,
    doStream: async (options: any) => {
      const tools = (options.tools ?? []).map((t: any) => t.name);
      seen.push({ prompt: options.prompt, tools });
      const step: Step = typeof script === 'function' ? await script({ call: n, prompt: options.prompt, tools }) : (script[Math.min(n, script.length - 1)] ?? { text: '' });
      n += 1;
      const chunks: any[] = [];
      const text = 'text' in step ? step.text : undefined;
      if (text) {
        chunks.push({ type: 'text-start', id: `t${n}` });
        // split into small deltas so sentence gating is exercised
        for (const part of text.match(/.{1,12}/gs) ?? []) chunks.push({ type: 'text-delta', id: `t${n}`, delta: part });
        chunks.push({ type: 'text-end', id: `t${n}` });
      }
      const calls = 'calls' in step ? step.calls : [];
      calls.forEach((c, i) => chunks.push({ type: 'tool-call', toolCallId: `call_${n}_${i}`, toolName: c.name, input: JSON.stringify(c.args ?? {}) }));
      chunks.push({ type: 'finish', finishReason: { unified: calls.length ? 'tool-calls' : 'stop', raw: undefined }, usage: usage(100, 20) });
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
  return {
    model,
    get seen() { return seen; },
    get calls() { return n; },
    /** Switches to a new script and clears what was seen. Lets one booted app serve many tests. */
    use(next: Script) { script = norm(next); seen = []; n = 0; return this; },
  };
}
