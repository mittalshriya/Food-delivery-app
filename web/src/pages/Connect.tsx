import { useState, type FormEvent } from 'react';
import { ConfirmButton, CopyButton, LoadError, Loading, Notice } from '../components/ui';
import { api } from '../lib/api';
import { day } from '../lib/format';
import { messageOf, useLoad } from '../lib/hooks';
import type { NewToken } from '../lib/types';

const loadTokens = () => api.tokens();

function Snippet({ code, what }: { code: string; what: string }) {
  return (
    <div className="snippet">
      {/* Long commands scroll sideways, so the block must take keyboard focus. */}
      <div className="snippet-code" role="region" aria-label={what} tabIndex={0}><pre><code>{code}</code></pre></div>
      <CopyButton value={code} what={what} />
    </div>
  );
}

export function Connect() {
  const { data: tokens, error, reload, setData } = useLoad(loadTokens);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<NewToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const url = `${window.location.origin}/mcp`;
  const shown = created?.token ?? 'YOUR_TOKEN';

  const act = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await work();
    } catch (cause) {
      setActionError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      const token = await api.createToken(name.trim());
      setCreated(token);
      setData([token, ...(tokens ?? [])]);
      setName('');
    });
  };
  const revoke = (id: string) => void act(async () => {
    await api.revokeToken(id);
    setData((tokens ?? []).filter((t) => t.id !== id));
    if (created?.id === id) setCreated(null);
    document.getElementById('your-tokens')?.focus(); // The button that had focus is gone.
  });

  return (
    <main className="page" id="main" tabIndex={-1}>
      <h1>Connect an assistant</h1>
      <p className="page-intro">
        Order from Claude Code, Cursor or another assistant that supports MCP. Your diet, allergens and address still apply.
      </p>

      <section>
        <h2>Create a token</h2>
        <p>A token lets an assistant see and place orders as you. Make one for each assistant.</p>
        <form className="token-form" onSubmit={create}>
          <div className="field">
            <label htmlFor="token-name">Token name</label>
            <input id="token-name" type="text" required maxLength={60} placeholder="Cursor on my laptop" value={name}
              onChange={(e) => setName(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>Create token</button>
        </form>
        {actionError && <Notice tone="error">{actionError}</Notice>}
        <div role="status">
          {created && (
            <div className="new-token">
              <p><strong>Copy the token for {created.name} now.</strong> It is shown only this once.</p>
              <Snippet code={created.token} what="token" />
            </div>
          )}
        </div>
      </section>

      <section>
        <h2>Add Twiggy to your assistant</h2>
        <h3>Server address</h3>
        <Snippet code={url} what="server address" />
        <h3>Claude Code</h3>
        <p>Run this in a terminal.</p>
        <Snippet what="Claude Code command"
          code={`claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${shown}"`} />
        <h3>Cursor</h3>
        <p>Add this to <code>.cursor/mcp.json</code>.</p>
        <Snippet what="Cursor settings"
          code={JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2)} />
        <h3>MCP Inspector</h3>
        <p>
          Run <code>npx @modelcontextprotocol/inspector</code>, choose Streamable HTTP and paste the server address. Then add
          an <code>Authorization</code> header with the value <code>Bearer</code>, a space and your token.
        </p>
      </section>

      <section>
        <h2 id="your-tokens" tabIndex={-1}>Your tokens</h2>
        {error && <LoadError message={error} onRetry={reload} />}
        {!tokens && !error && <Loading>Loading your tokens</Loading>}
        {tokens?.length === 0 && <p>No tokens yet, so no other assistant can order for you.</p>}
        {tokens && tokens.length > 0 && (
          <ul className="token-list">
            {tokens.map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.name}</strong>
                  <p>
                    Created {day(t.created_at)}{t.expires_at && `, expires ${day(t.expires_at)}`}
                    {t.last_used_at && `, last used ${day(t.last_used_at)}`}
                  </p>
                </div>
                <ConfirmButton label={<>Revoke<span className="sr-only"> {t.name}</span></>} question="Revoke this token?"
                  confirm="Yes, revoke it" keep="Keep token" busy={busy} onConfirm={() => revoke(t.id)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
