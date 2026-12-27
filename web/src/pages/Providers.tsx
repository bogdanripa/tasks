import { useState } from 'react';
import { api } from '../api';
import { ErrorNote, Time, useFetch } from '../ui';

const KINDS: [string, string][] = [
  ['anthropic', 'Anthropic'],
  ['openai', 'OpenAI'],
  ['google', 'Google Gemini'],
  ['xai', 'xAI Grok'],
  ['openai-compatible', 'OpenAI-compatible (OpenRouter, local…)'],
];

/** Org settings tab: LLM provider keys for agents that Mustered runs itself. */
export function ProvidersSection({ org }: { org: string }) {
  const { data, reload } = useFetch<any[]>(`/api/orgs/${org}/ai-providers`);
  const [provider, setProvider] = useState('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<Record<string, string[] | string>>({});

  return (
    <div className="stack">
      <p className="muted small">
        API keys for the models your agents can run on when <b>Mustered runs them</b> (an agent’s Connection tab → Run in Mustered). Keys are checked
        with the provider, stored encrypted, and never shown again.
      </p>
      {data?.length === 0 && <p className="muted">No providers yet.</p>}
      <ul className="rows">
        {data?.map((p) => (
          <li key={p.id} style={{ flexWrap: 'wrap' }}>
            <b>{p.label}</b>
            <span className="muted small">{KINDS.find(([k]) => k === p.provider)?.[1] ?? p.provider}{p.baseUrl && ` · ${p.baseUrl}`}</span>
            <span className="muted small grow">
              {p.agents ? `${p.agents} agent${p.agents > 1 ? 's' : ''}` : 'unused'} · added <Time iso={p.createdAt} />
            </span>
            <button
              className="ghost small"
              onClick={async () => {
                try {
                  setModels({ ...models, [p.id]: await api('GET', `/api/orgs/${org}/ai-providers/${p.id}/models`) });
                } catch (e) {
                  setModels({ ...models, [p.id]: (e as Error).message });
                }
              }}
            >
              Test
            </button>
            <button
              className="ghost small danger"
              onClick={async () => {
                if (!confirm(`Remove ${p.label}? Agents using it stop until you choose another provider.`)) return;
                await api('DELETE', `/api/orgs/${org}/ai-providers/${p.id}`);
                reload();
              }}
            >
              Remove
            </button>
            <Prices org={org} provider={p} onSaved={reload} />
            {models[p.id] && (
              <div className="small" style={{ flexBasis: '100%' }}>
                {typeof models[p.id] === 'string' ? (
                  <span className="error">{models[p.id] as string}</span>
                ) : (
                  <span className="muted">Works. {(models[p.id] as string[]).length} models, e.g. {(models[p.id] as string[]).slice(0, 6).join(', ')}</span>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <form
        className="stack provider-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api('POST', `/api/orgs/${org}/ai-providers`, {
              provider, apiKey, label: label || undefined, baseUrl: provider === 'openai-compatible' ? baseUrl : undefined,
            });
            setApiKey('');
            setLabel('');
            setBaseUrl('');
            setError(null);
            reload();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h3>Add a provider</h3>
        <div className="two-col" style={{ gap: 12 }}>
          <label>
            Provider
            <select value={provider} onChange={(e) => setProvider(e.target.value)}>
              {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label>
            <span>Name<span className="muted"> (optional)</span></span>
            <input value={label} placeholder={KINDS.find(([k]) => k === provider)?.[1]} onChange={(e) => setLabel(e.target.value)} />
          </label>
        </div>
        {provider === 'openai-compatible' && (
          <label>
            Base URL
            <input required value={baseUrl} placeholder="https://openrouter.ai/api/v1" onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
        )}
        <label>
          API key
          <input required type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        </label>
        <ErrorNote error={error} />
        <div className="actions">
          <button className="primary" disabled={busy}>{busy ? 'Checking…' : 'Add provider'}</button>
        </div>
      </form>
    </div>
  );
}

type PriceRow = { model: string; input: string; cachedInput: string; output: string };

/** What each model costs ($ per 1M tokens), so in-house runs can log their cost. Admins edit it. */
function Prices({ org, provider, onSaved }: { org: string; provider: any; onSaved: () => void }) {
  const fromServer = (): PriceRow[] => {
    const prices: Record<string, { input: number; cachedInput?: number; output: number }> = provider.prices ?? {};
    const models: string[] = [...new Set([...(provider.modelsInUse ?? []), ...Object.keys(prices)])];
    return models.map((model) => ({
      model,
      input: prices[model]?.input?.toString() ?? '',
      cachedInput: prices[model]?.cachedInput?.toString() ?? '',
      output: prices[model]?.output?.toString() ?? '',
    }));
  };
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<PriceRow[]>(fromServer);
  const [error, setError] = useState<string | null>(null);
  const priced = Object.keys(provider.prices ?? {}).length;
  const set = (i: number, k: keyof PriceRow, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  if (!open) {
    return (
      <button className="ghost small" onClick={() => { setRows(fromServer()); setOpen(true); }}>
        Prices{priced ? ` (${priced})` : ''}
      </button>
    );
  }
  return (
    <form
      className="prices small"
      style={{ flexBasis: '100%' }}
      onSubmit={async (e) => {
        e.preventDefault();
        const prices: Record<string, { input: number; cachedInput?: number; output: number }> = {};
        for (const r of rows) {
          if (!r.model.trim() || r.input === '' || r.output === '') continue;
          prices[r.model.trim()] = {
            input: Number(r.input),
            output: Number(r.output),
            ...(r.cachedInput !== '' ? { cachedInput: Number(r.cachedInput) } : {}),
          };
        }
        try {
          await api('PUT', `/api/orgs/${org}/ai-providers/${provider.id}/prices`, { prices });
          setError(null);
          setOpen(false);
          onSaved();
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <p className="muted">$ per 1M tokens, from the provider’s pricing page. Runs on a model with a price log what each call cost; leave a model empty to count tokens only.</p>
      <table>
        <thead><tr><th>Model</th><th>Input</th><th>Cached input</th><th>Output</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td><input value={r.model} placeholder="model name" onChange={(e) => set(i, 'model', e.target.value)} /></td>
              <td><input type="number" step="any" min="0" value={r.input} onChange={(e) => set(i, 'input', e.target.value)} /></td>
              <td><input type="number" step="any" min="0" value={r.cachedInput} placeholder="= input" onChange={(e) => set(i, 'cachedInput', e.target.value)} /></td>
              <td><input type="number" step="any" min="0" value={r.output} onChange={(e) => set(i, 'output', e.target.value)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorNote error={error} />
      <div className="actions">
        <button type="button" className="ghost small" onClick={() => setRows([...rows, { model: '', input: '', cachedInput: '', output: '' }])}>+ Model</button>
        <button className="primary small">Save prices</button>
        <button type="button" className="ghost small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
