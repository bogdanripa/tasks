-- What in-house runs cost. Prices are per provider and model ($ per 1M tokens), set by admins, because models and
-- prices change faster than any list in code: {"gpt-5.6-luna": {"input": 0.4, "cachedInput": 0.1, "output": 1.6}}.
alter table ai_providers add column prices jsonb not null default '{}';
alter table agent_runs add column cached_tokens int not null default 0;
-- null when the model has no price set: tokens are still counted, the cost isn't guessed.
alter table agent_runs add column cost_usd numeric(12, 6);
-- One transcript line per model call with its tokens and cost.
alter table run_steps drop constraint run_steps_kind_check;
alter table run_steps add constraint run_steps_kind_check
  check (kind in ('system', 'prompt', 'text', 'tool_call', 'tool_result', 'error', 'note', 'usage'));
