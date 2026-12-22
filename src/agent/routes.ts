import type { Router } from 'express';
import type { Ctx } from '../ctx.js';
import { AppError, validation } from '../domain/errors.js';
import { runTurn, type ChatEvent } from './genie.js';
import { acquire, allMessages, clearPendingForUser, createConversation, latestConversation, loadConversation, pendingUsable, release, takeChatSlot } from './store.js';

/** Adds POST /api/chat and GET /api/conversations/latest to the authenticated API router. */
export function registerAgentRoutes(api: Router, ctx: Ctx): void {
  ctx.events.on('cart', (e) => clearPendingForUser(ctx, e.userId));

  api.post('/chat', async (req, res) => {
    const userId = req.userId!;
    if (!ctx.model) throw new AppError('AGENT_NOT_CONFIGURED', 'Genie is not configured on this server (no model key). The rest of Twiggy works.');
    const b = (req.body ?? {}) as { conversation_id?: unknown; message?: unknown };
    const message = typeof b.message === 'string' ? b.message.trim() : '';
    if (!message) throw validation('Send a non-empty message.', { field: 'message' });
    if (message.length > 2000) throw validation('Message is too long (2000 characters at most).', { field: 'message' });
    if (b.conversation_id !== undefined && b.conversation_id !== null && typeof b.conversation_id !== 'string') throw validation('conversation_id must be text.', { field: 'conversation_id' });

    const conv = typeof b.conversation_id === 'string' && b.conversation_id ? await loadConversation(ctx, userId, b.conversation_id) : null;
    if (conv) acquire(conv.id);
    let current = conv;
    try {
      await takeChatSlot(ctx, userId);
      if (!current) { current = await createConversation(ctx, userId); acquire(current.id); }
    } catch (e) {
      if (conv) release(conv.id);
      throw e;
    }

    const active = current;
    const ac = new AbortController();
    const timeout = AbortSignal.timeout(120_000);
    const signal = AbortSignal.any([ac.signal, timeout]);
    let finished = false;
    res.on('close', () => { if (!finished) ac.abort(); });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const emit = (e: ChatEvent) => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    emit({ type: 'start', conversation_id: active.id });
    try {
      await runTurn({ ctx, conv: active, message, loopbackUrl: `http://127.0.0.1:${req.socket.localPort}/mcp`, emit, signal });
    } finally {
      finished = true;
      release(active.id);
      res.end();
    }
  });

  api.get('/conversations/latest', async (req, res) => {
    const conv = await latestConversation(ctx, req.userId!);
    if (!conv) { res.json({ conversation_id: null, messages: [], preview: null }); return; }
    const p = pendingUsable({ ...conv, turn: conv.turn + 1 }, ctx.now());
    res.json({ conversation_id: conv.id, messages: await allMessages(ctx, conv.id), preview: p ? p.preview : null });
  });
}
