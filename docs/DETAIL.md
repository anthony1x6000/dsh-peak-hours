# Model peak hours

`dsh-peak-hours` adds a UTC schedule to every model route in DeepSeek Harness.
Rules select a provider, a model, or both; while the selected route is in its
peak window, new model calls wait. When peak hours are over, held calls resume
in the same conversation and conversations that were interrupted during peak
hours are resumed at startup. A sidebar footer button toggles the whole
schedule; the Plugins page row edits the rule table.

## What a rule contains

| Field | Meaning |
| --- | --- |
| `provider` | Provider id; leave blank to match any provider. |
| `model` | Model id; leave blank to match any model. |
| `peakStart` | Peak start in UTC, `HH:MM` (24-hour clock). |
| `peakEnd` | Peak end in UTC, `HH:MM`; `24:00` is allowed. |
| `offPeakStart` | Optional off-peak start; blank with the next field derives the complement. |
| `offPeakEnd` | Optional off-peak end; must form the exact complement of peak. |

At least one of `provider` or `model` is required. Both peak fields must be set
together, or both left blank for an inactive rule. Peak is half-open:
`[peakStart, peakEnd)`. A window whose start is later than its end wraps past
midnight. Off-peak is the exact complement, so an explicit off-peak window must
be the mirror of the peak window; blank off-peak fields derive it.

## Matching

The most specific matching rule wins:

1. provider + model
2. model only
3. provider only

An unmatched route is never held. Duplicate selector keys (for example two
`provider: deepseek` rows) are rejected. A more specific rule does not inherit
any field from a broader rule.

## Peak holding

Held calls wait at the host's `llm/stream` waterfall, after the request header
and user message have been persisted. The wait is implemented as one shared
gate: a single UTC boundary timer wakes all held calls, and each call keeps its
own abort signal so stopping the turn or closing the session cancels the wait
immediately. Releases also happen when the plugin is disabled or the matching
rule changes, without waiting for the boundary. Each matching call is held;
changing provider or model mid-turn uses the route of the new request.

The gate does not alter prompts or responses, and it does not hold routes that
have no matching active rule.

## Off-peak resume

While held calls resume themselves, the host also scans stored sessions once
after startup. A session is queued when:

- its last recorded route matches an active rule, and
- its durable log ends with an open turn, a shutdown-aborted turn, a
  no-response turn, or an in-progress goal.

Queued sessions wait for the next off-peak boundary and are then prompted with
one ordinary `continue` message (or delivered through the subagent runtime for
subagent sessions). Running sessions are skipped. One-shot subagents are skipped
because the host refuses to cold-resume them. A subagent child is loaded under
its live tree root first. An active goal on a loaded idle session is re-armed
without an extra prompt. No-response retries use exponential backoff with
jitter and check runtime state before each retry.

The scan is a recovery layer; it is not a scheduler for arbitrary new work.
Sessions with a normal closed turn and no active goal stay idle.

## Toggle and configuration surfaces

- **Sidebar footer button**: reads `/api/peak-hours/status` and posts to
  `/api/peak-hours/toggle`. The toggle writes the volatile `enabled` field
  through the settings service (or the config editor fallback), so the change
  applies live. The button shows On/Off when the sidebar is wide and an icon
  when collapsed; `aria-pressed` is exposed once the state is known. Failed
  reads or toggles surface a visible Retry state, a compact error indicator in
  the collapsed rail, and a tooltip with the failure and the configuration
  path. The tooltip also shows the next schedule change when one is pending.
- **Plugins page row**: `dsh-peak-hours#peak-hours` renders the rules table,
  loading provider and model choices from the host model catalog. It uses one
  atomic `rules` set operation, shows the current UTC time and enabled state,
  labels each field and row by rule number, and reports rejected or failed
  saves inline.
- **Host config**: `enabled` and `rules` are volatile. Malformed runtime rule
  updates are logged and ignored (the plugin falls back to no rules) until a
  valid update arrives.

## Limitations

- All times are UTC by design; the schedule does not convert to local time.
- Only calls that pass through the host `llm/stream` step are held.
- Held calls occupy a turn and the conversation stays open while waiting.
  Stopping the turn aborts the wait.
- The resume scan depends on the profile providing the session query,
  persistence, controller, agent, and (when applicable) subagent/goal services.
  Missing optional services are skipped rather than preventing the plugin from
  mounting.
- If another recovery plugin (for example `dsh-continue`) is enabled at the same
  time, an already-running session is skipped by whichever scan starts later;
  no duplicate prompt is sent to a running session.
