# Model peak hours

`dsh-peak-hours` adds a UTC schedule to every model route in DeepSeek Harness.
Rules select a provider, a model, or both; while the selected route is in its
peak window, new model calls wait. When peak hours are over, held calls resume
in the same conversation and conversations that were interrupted during peak
hours are resumed at startup. A sidebar footer dropdown lists the model
catalog's providers and models, lets each provider or model peak window be
edited or removed, and includes a global scheduling switch. The Plugins page
row remains an advanced rule-table editor.

## What a rule contains

| Field | Meaning |
| --- | --- |
| `provider` | Provider id; leave blank to match any provider. |
| `model` | Model id; leave blank to match any model. |
| `windows` | One or more `{start, end}` UTC windows; alternative to the legacy peak fields. |
| `weekdays` | ISO weekday numbers `1`=Monday … `7`=Sunday; blank means all seven days. |
| `holidays` | Full UTC dates (`YYYY-MM-DD`) excluded from peak. |
| `peakStart` | Legacy single peak start in UTC, `HH:MM` (24-hour clock). |
| `peakEnd` | Legacy single peak end in UTC, `HH:MM`; `24:00` is allowed. |
| `offPeakStart` | Optional legacy off-peak start; blank with the next field derives the complement. |
| `offPeakEnd` | Optional legacy off-peak end; must form the exact complement of peak. |

At least one of `provider` or `model` is required. A rule with neither `windows`
nor legacy peak fields is inactive. `windows` and `peakStart`/`peakEnd` cannot be
combined, and explicit off-peak fields are rejected for `windows` rules because
off-peak is derived. Each window is half-open: `[peakStart, peakEnd)`. A window
whose start is later than its end wraps past midnight.

Weekday and holiday masks are evaluated on the UTC calendar day of each instant.
A rule with `weekdays: [1, 2, 3, 4, 5]` and a `22:00–06:00` window peaks on
Friday 00:00–06:00 and Friday 22:00–23:59, but not on Saturday morning; a holiday
date is off-peak for that whole UTC day, including both sides of an overnight
window. For a legacy single window, off-peak is the exact complement, so an
explicit off-peak window must be the mirror of the peak window; blank off-peak
fields derive it. Multiple windows always derive off-peak as the complement of
the union of their windows on active days.

### DeepSeek preset

The dropdown editor offers **Apply DeepSeek preset** (and the schedule API accepts
`{"preset":"deepseek"}`). It expands to `windows: 01:00–04:00, 06:00–10:00 UTC`,
`weekdays: [1, 2, 3, 4, 5]` (Monday–Friday), and the explicit Chinese public
holiday dates for 2025–2027, matching DeepSeek's published API peak hours. The
holiday list excludes weekend days inside holiday blocks; adjusted weekend
workdays are omitted because weekends are already off-peak.

## Matching

Peak requires the UTC day's weekday to be allowed, the UTC date not to be a
listed holiday, and the UTC minute of day to fall inside any of the rule's
windows. A rule matches whenever its stated selector fields match. The most
specific matching rule wins:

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

- **Sidebar footer dropdown**: the button reads `/api/peak-hours/status` and
  opens an anchored panel instead of toggling directly. It shows the current
  UTC time and next change, a `role="switch"` control that posts
  `/api/peak-hours/toggle`, and the provider list built from the host model
  catalog plus any saved rule-only provider or model. Expand a provider with
  its caret to see its models; each provider and model row has a schedule chip
  showing its exact windows, weekday mask and holiday count, inherited/shared
  schedule, off state, or a prompt to set hours. Clicking a chip switches the
  panel to a peak-window editor with repeatable `HH:MM` window rows, weekday
  toggles, comma-separated holiday dates, validation, previews, the one-click
  DeepSeek preset, save, and remove (only when that exact selector has a saved
  rule). Model tables also surface model-wide rules separately so shared rules
  stay editable. The panel closes on outside click or Escape, restores focus to
  the trigger, and stays usable beside a collapsed icon-only sidebar. Catalog
  loading or failure is reported inline without hiding saved-rule providers;
  failed status reads or toggles show a Retry action. The trigger label
  reflects On/Off, loading, saving, or retry, and its tooltip includes the
  next schedule change and a pointer to the panel.
- **Schedule API**: `POST /api/peak-hours/schedule` accepts a JSON object up to
  4 KB with the same-origin fence. It accepts the legacy single window
  `{ "action": "set", "provider": "...", "model": "...", "peakStart": "HH:MM",
  "peakEnd": "HH:MM" }`, multi-window fields
  `{ "action": "set", "provider": "...", "windows": [{"start": "...", "end":
  "..."}], "weekdays": [1,2,3,4,5], "holidays": ["YYYY-MM-DD"] }`, or a preset
  `{ "action": "set", "provider": "...", "model": "...", "preset": "deepseek" }`.
  `action` defaults to `set`; at least one of provider or model is required.
  Set replaces the exact selector's rule (preserving other rules and explicit
  off-peak fields elsewhere), validates the resulting table with the same
  normalizer, and persists `rules` through the settings service or config
  editor fallback. Remove deletes only that exact selector. Invalid windows,
  masks, holidays, presets, bodies, or selectors return 400 JSON; persistence
  failures return 500. The client's schedule writes reconcile status silently
  on failure and return the error to the inline editor. Toggle and schedule
  writes are serialized on the host so concurrent changes cannot overwrite
  each other.
- **Plugins page row**: `dsh-peak-hours#peak-hours` renders the rules table,
  loading provider and model choices from the host model catalog. It includes
  fields for `windows`, `weekdays`, and `holidays` alongside the legacy peak
  fields, carries them through its one atomic `rules` set operation, shows the
  current UTC time and enabled state, labels each field and row by rule number,
  and reports rejected or failed saves inline.
- **Host config**: `enabled` and `rules` are volatile. Malformed runtime rule
  updates are logged and ignored (the plugin falls back to no rules) until a
  valid update arrives.
- **Plugins page row and direct config**: still supported for bulk or advanced
  editing, including explicit off-peak fields and arbitrary stored rules that
  are not currently in the catalog.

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
