# dsh-peak-hours

DeepSeek Harness plugin: per-provider and per-model peak and off-peak hours
(UTC, 24-hour clock), edited from a sidebar dropdown, with automatic
conversation resume when peak hours end.

## Behavior

- Each rule selects a `provider`, a `model`, or both, and a UTC peak window
  `[peakStart, peakEnd)`. Windows may cross midnight; `24:00` is accepted as an
  end time.
- While a matching model call is inside its peak window, the plugin holds the
  call at the shared `llm/stream` step. When the window ends (or the plugin is
  disabled or the rule changes), the same turn continues automatically.
- Most specific rule wins: `provider+model` > `model` > `provider`. Unmatched
  routes are untouched. A rule with both peak times blank is inactive.
- Off-peak is the exact complement of peak. Leave both off-peak fields blank to
  derive it, or enter the exact complement explicitly.
- At startup the plugin scans stored conversations that were left open during
  peak hours and queues them for resumption at the next off-peak boundary. It
  skips running sessions, one-shot subagents, and sessions that do not match a
  rule. In-progress goals are re-armed. This follows the recovery concepts of
  `dsh-continue` without requiring that plugin.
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

The dropdown writes rules through `POST /api/peak-hours/schedule` with a JSON
body such as
`{"action":"set","provider":"claude","model":"","peakStart":"09:00","peakEnd":"17:00"}`
or `{"action":"remove","provider":"claude","model":"claude-opus"}`. The same
endpoint serves the model-wide selector when `provider` is blank and `model`
is set.

## Development

```sh
npm install
npm test
```

The plugin is plain ESM; its host half has one runtime dependency
(`@deepseek-ai/schemastery`) and its client half uses the React and theme
tokens already present in the Web GUI.
