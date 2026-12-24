# dsh-peak-hours

DeepSeek Harness plugin: per-provider and per-model peak and off-peak hours
(UTC, 24-hour clock), edited from a sidebar dropdown, with automatic
conversation resume when peak hours end.

## Behavior

- Each rule selects a `provider`, a `model`, or both, and one or more UTC peak
  windows `[peakStart, peakEnd)` (`windows: [{start, end}, ...]`). Windows may
  cross midnight; `24:00` is accepted as an end time. Rules may limit peak days
  with `weekdays` (ISO `1`=Monday … `7`=Sunday, blank means every day) and
  exclude full UTC dates with `holidays` (`YYYY-MM-DD`). A single-window rule can
  still use the legacy `peakStart`/`peakEnd` fields.
- While a matching model call is inside its peak window, the plugin holds the
  call at the shared `llm/stream` step. When the window ends (or the plugin is
  disabled or the rule changes), the same turn continues automatically.
- Most specific rule wins: `provider+model` > `model` > `provider`. Unmatched
  routes are untouched. A rule with both peak times blank is inactive.
- Off-peak is every instant outside the peak windows (weekends and holidays
  included in full). For a legacy single-window rule, leave both off-peak fields
  blank to derive the exact complement, or enter the exact complement
  explicitly; multi-window rules derive off-peak and reject explicit off-peak
  fields.
- The dropdown editor includes a one-click **Apply DeepSeek preset** action:
  01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, excluding Chinese public
  holidays from 2025 through 2027.
- Stored-session recovery is delegated to `dsh-continue`'s `continueRecovery`
  service: the plugin registers a `peak-hours` policy that defers sessions
  whose last recorded route matches a rule while that rule is in peak hours,
  resumes them at the next off-peak boundary, and drops sessions it previously
  deferred when the rule is removed or the plugin is disabled. Install and
  enable `dsh-continue` for this; without its service, live call gating,
  status, and schedule editing still work and `pendingResumes` reports 0.
- The sidebar footer button opens a dropdown panel for every provider in the
  model catalog. Expand a provider to configure individual models, click a
  time chip to set or remove its peak window, or use the panel's switch to turn
  scheduling on or off. The Plugins page row still offers the full rules table
  for advanced use. All changes apply live without restarting the plugin.

## Install

Install the bundle through the Plugins page (a GitHub source spec such as
`github:anthony1x6000/dsh-peak-hours`, or a local checkout/package spec). The
bundle row appears as `peak-hours` under `dsh-peak-hours`.

## Configuration

Click **Peak hours** in the sidebar footer to open the dropdown panel. It
lists every provider from the host model catalog, including providers such as
Claude, and any provider or model that already has a saved rule. Click a
provider's time chip to set its schedule, or expand the provider to set hours
for one of its models. The time editor accepts a UTC peak window
(`HH:MM`–`HH:MM`, overnight allowed), previews the schedule, and can remove the
exact provider or model rule. The switch at the top of the panel toggles
`enabled` without deleting rules.

For direct table editing, open **Plugins → dsh-peak-hours → peak-hours** or
edit the profile patch directly:

```yaml
- insert:
    - id: peak-hours
      name: 'dsh-peak-hours'
      config:
        enabled: true
        rules:
          - provider: deepseek
            model: deepseek-v4.1-flash
            peakStart: '09:00'
            peakEnd: '17:00'
            offPeakStart: '17:00'
            offPeakEnd: '09:00'
```

Times are UTC. `offPeakStart` and `offPeakEnd` may be omitted; the plugin
derives the complement. Rules are matched in provider+model, model, provider
order, and duplicate selectors are rejected.

For multiple windows, repeatable peak days, and holidays, use `windows`,
`weekdays` (ISO weekday numbers with `1` = Monday), and `holidays`:

```yaml
- provider: deepseek
  windows:
    - { start: '01:00', end: '04:00' }
    - { start: '06:00', end: '10:00' }
  weekdays: [1, 2, 3, 4, 5]
  holidays: ['2026-01-01', '2026-02-16']
```

Mixing `windows` with `peakStart`/`peakEnd` is rejected. The weekday and
holiday masks apply to the UTC calendar day of each instant, so an overnight
window active on Friday covers Friday 00:00–06:00 and Friday 22:00–23:59, but
not Saturday morning.

The dropdown writes rules through `POST /api/peak-hours/schedule` with a JSON
body such as
`{"action":"set","provider":"claude","model":"","peakStart":"09:00","peakEnd":"17:00"}`,
`{"action":"set","provider":"deepseek","windows":[{"start":"01:00","end":"04:00"}],"weekdays":[1,2,3,4,5],"holidays":["2026-01-01"]}`,
`{"action":"set","provider":"deepseek","model":"deepseek-v4.1-flash","preset":"deepseek"}`,
or `{"action":"remove","provider":"claude","model":"claude-opus"}`. The same
endpoint serves the model-wide selector when `provider` is blank and `model`
is set. The `deepseek` preset expands to both windows, the Monday–Friday mask,
and the Chinese public holiday dates on the host.

## Development

```sh
npm install
npm test
```

The plugin is plain ESM; its host half has one runtime dependency
(`@deepseek-ai/schemastery`) and its client half uses the React and theme
tokens already present in the Web GUI.
