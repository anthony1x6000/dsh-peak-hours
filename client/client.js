/**
 * dsh-peak-hours client half.
 *
 * Two seats share one configuration surface:
 * - the Plugins-page row edits the per-provider/model UTC peak and off-peak
 *   table through the host config form;
 * - a sidebar footer button reads `/api/peak-hours/status` and posts
 *   `/api/peak-hours/toggle`, so the schedule can be switched without opening
 *   the Plugins page.
 *
 * Plain JS on purpose: the host module table already provides React and the
 * theme tokens; no client build step or primitive import is required.
 */
window.__ModuleLoader__.load({
	id: "dsh-peak-hours",
	factory: (require) => {
		var module = { exports: {} };
		const React = require("react");
		const h = React.createElement;

		/** Dictionary namespace owned by this plugin. */
		const NS = "peak-hours";
		/** `plugins.row.config` key: `<package name>#<row id>` from cordis.patch.yml. */
		const KEY = "dsh-peak-hours#peak-hours";
		const STATUS_URL = "/api/peak-hours/status";
		const TOGGLE_URL = "/api/peak-hours/toggle";

		const en = {
			summary: "Hold matching model calls during their UTC peak hours and resume conversations off-peak.",
			hint: "Times are UTC, 24-hour HH:MM. Peak is [start, end), and overnight windows are allowed. Off-peak is the exact complement of peak: leave both off-peak fields blank to derive it, or enter the exact complement. The most specific rule wins: provider + model, then model, then provider. At least one of provider or model is required. A rule with both peak times blank is inactive.",
			loading: "Loading configuration…",
			ruleLabel: "Rule {index}",
			configNow: "Current UTC time: {time}. Scheduling is {state}.",
			provider: "Provider",
			model: "Model",
			peakStart: "Peak start (UTC)",
			peakEnd: "Peak end (UTC)",
			offPeakStart: "Off-peak start (UTC)",
			offPeakEnd: "Off-peak end (UTC)",
			anyProvider: "Any provider",
			anyModel: "Any model",
			empty: "No rules yet, so no model calls are held.",
			add: "Add rule",
			remove: "Remove",
			save: "Save",
			saving: "Saving…",
			saveFailed: "The deployment did not accept these rules; they were left for you to correct.",
			readOnly: "This deployment stores settings read-only.",
			unavailable: "This plugin is not loaded, so it cannot be configured right now.",
			unavailableOption: "unavailable",
			catalogLoading: "Loading available models…",
			catalogFailed: "Could not load the available models.",
			catalogEmpty: "No models are currently available.",
			retry: "Retry",
			buttonLabel: "Peak hours",
			buttonOn: "On",
			buttonOff: "Off",
			buttonAria: "Toggle peak-hours scheduling",
			buttonHintOn: "Peak hours are on. Matching model calls wait until their off-peak window.",
			buttonHintOff: "Peak hours are off. Model calls are not held.",
			buttonConfigureHint: "Configure rules under Plugins → dsh-peak-hours → peak-hours.",
			buttonLoading: "Loading…",
			buttonSaving: "Saving…",
			buttonRetry: "Retry",
			buttonError: "Could not read peak-hours status.",
			buttonToggleError: "Could not toggle peak-hours scheduling.",
			buttonNextChange: "Next schedule change at {time} UTC.",
		};
		const zh = {
			summary: "在匹配模型的高峰时段（UTC）暂停模型调用，并在高峰结束后自动恢复对话。",
			hint: "时间使用 UTC，24 小时制 HH:MM。高峰区间为 [开始, 结束)，允许跨午夜。低谷时段是高峰的精确补集：两项低谷字段同时留空即可自动推导，或填写精确补集。优先级：提供方 + 模型，其次模型，再次提供方。提供方和模型至少填写一项。高峰开始与结束都留空的规则视为未启用。",
			loading: "正在加载配置…",
			ruleLabel: "规则 {index}",
			configNow: "当前 UTC 时间：{time}。调度状态：{state}。",
			provider: "提供方",
			model: "模型",
			peakStart: "高峰开始（UTC）",
			peakEnd: "高峰结束（UTC）",
			offPeakStart: "低谷开始（UTC）",
			offPeakEnd: "低谷结束（UTC）",
			anyProvider: "任意提供方",
			anyModel: "任意模型",
			empty: "还没有规则，因此不会暂停任何模型调用。",
			add: "添加规则",
			remove: "移除",
			save: "保存",
			saving: "保存中…",
			saveFailed: "本部署没有接受这些规则，已保留供你修改。",
			readOnly: "本部署的设置为只读。",
			unavailable: "该插件当前未加载，暂时无法配置。",
			unavailableOption: "不可用",
			catalogLoading: "正在加载可用模型…",
			catalogFailed: "无法加载可用模型。",
			catalogEmpty: "当前没有可用模型。",
			retry: "重试",
			buttonLabel: "高峰时段",
			buttonOn: "开启",
			buttonOff: "关闭",
			buttonAria: "切换模型高峰时段调度",
			buttonHintOn: "高峰时段已开启：匹配的模型调用会暂停到低谷时段。",
			buttonHintOff: "高峰时段已关闭：不会暂停模型调用。",
			buttonConfigureHint: "可在「插件 → dsh-peak-hours → peak-hours」中配置规则。",
			buttonLoading: "加载中…",
			buttonSaving: "保存中…",
			buttonRetry: "重试",
			buttonError: "无法读取高峰时段状态。",
			buttonToggleError: "无法切换高峰时段调度。",
			buttonNextChange: "下一次调度变更：{time} UTC。",
		};

		/**
		 * Editable text rows from the saved config section.
		 * @param value - the schema-resolved section the form reports.
		 */
		function draftFrom(value) {
			const rules = value && Array.isArray(value.rules) ? value.rules : [];
			return rules.map((rule) => ({
				provider: rule.provider ?? "",
				model: rule.model ?? "",
				peakStart: rule.peakStart ?? "",
				peakEnd: rule.peakEnd ?? "",
				offPeakStart: rule.offPeakStart ?? "",
				offPeakEnd: rule.offPeakEnd ?? "",
			}));
		}

		/** Parse HH:MM into UTC minutes; 24:00 is allowed only as an end bound. */
		function parseTime(value) {
			const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
			if (!match) return undefined;
			const hours = Number(match[1]);
			const minutes = Number(match[2]);
			if (minutes > 59) return undefined;
			if (hours === 24 && minutes === 0) return 1440;
			if (hours > 23) return undefined;
			return hours * 60 + minutes;
		}

		/** Render an ISO instant as HH:MM UTC, or empty text when it is not a date. */
		function utcClock(value) {
			if (typeof value !== "string" && typeof value !== "number") return "";
			const date = new Date(value);
			if (Number.isNaN(date.getTime())) return "";
			return String(date.getUTCHours()).padStart(2, "0") + ":" + String(date.getUTCMinutes()).padStart(2, "0");
		}

		/** Terminate a composed error message so the next sentence does not run into it. */
		function endSentence(message) {
			const text = String(message).trim();
			if (!text) return "";
			return /[.!?。！？]$/.test(text) ? text : text + ".";
		}

		function windowDuration(start, end) {
			if (start === end) return 0;
			return end > start ? end - start : 1440 - start + end;
		}

		/**
		 * Problems that would make the host refuse the table; empty when valid.
		 * Mirrors lib/schedule.js validation so the form catches mistakes first.
		 * @param rows - editable text rows.
		 */
		function draftErrors(rows) {
			const errors = [];
			const seen = new Set();
			rows.forEach((row, index) => {
				const label = "Rule " + (index + 1);
				const provider = (row.provider ?? "").trim();
				const model = (row.model ?? "").trim();
				if (!provider && !model) errors.push(label + ": needs a provider or model");
				const key = (provider || "*") + "/" + (model || "*");
				if ((provider || model) && seen.has(key)) errors.push(label + ": duplicate of another rule (" + key + ")");
				seen.add(key);

				const peakStartText = (row.peakStart ?? "").trim();
				const peakEndText = (row.peakEnd ?? "").trim();
				if (peakStartText === "" && peakEndText === "") {
					const offStartText = (row.offPeakStart ?? "").trim();
					const offEndText = (row.offPeakEnd ?? "").trim();
					if (offStartText !== "" || offEndText !== "") {
						errors.push(label + ": off-peak fields need a peak window");
					}
					return;
				}
				if (peakStartText === "" || peakEndText === "") {
					errors.push(label + ": peak start and peak end must be set together");
					return;
				}
				const peakStart = parseTime(peakStartText);
				const peakEnd = parseTime(peakEndText);
				if (peakStart === undefined || peakStart >= 1440) {
					errors.push(label + ": peak start must be HH:MM between 00:00 and 23:59");
				}
				if (peakEnd === undefined) errors.push(label + ": peak end must be HH:MM between 00:00 and 24:00");
				if (peakStart === undefined || peakEnd === undefined || peakStart >= 1440) return;
				if (peakStart === peakEnd) {
					errors.push(label + ": peak start and peak end must differ");
					return;
				}

				const offStartText = (row.offPeakStart ?? "").trim();
				const offEndText = (row.offPeakEnd ?? "").trim();
				if ((offStartText === "") !== (offEndText === "")) {
					errors.push(label + ": off-peak start and off-peak end must be set together");
					return;
				}
				if (offStartText === "") return;
				const duration = windowDuration(peakStart, peakEnd);
				if (duration >= 1440) {
					errors.push(label + ": off-peak fields must be blank when peak covers the whole day");
					return;
				}
				const offStart = parseTime(offStartText);
				const offEnd = parseTime(offEndText);
				if (offStart === undefined) errors.push(label + ": off-peak start must be HH:MM between 00:00 and 23:59");
				if (offEnd === undefined) errors.push(label + ": off-peak end must be HH:MM between 00:00 and 24:00");
				if (offStart === undefined || offEnd === undefined) return;
				const expectedStart = peakEnd % 1440;
				const expectedEnd = peakStart;
				if (offStart % 1440 !== expectedStart || offEnd % 1440 !== expectedEnd) {
					const pad = (value) => String(Math.floor(value / 60)).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");
					errors.push(label + ": off-peak must be the exact complement of peak ("
						+ pad(expectedStart) + "–" + pad(expectedEnd) + ")");
				}
			});
			return errors;
		}

		/**
		 * Provider choices: every catalog provider, then a saved provider the
		 * catalog no longer offers so a stale rule is never silently rewritten.
		 */
		function providerChoices(groups, current) {
			const choices = [];
			const seen = new Set();
			for (const group of groups) {
				if (seen.has(group.id)) continue;
				seen.add(group.id);
				choices.push({ value: group.id, label: group.name || group.id, unavailable: false });
			}
			const saved = current.trim();
			if (saved && !seen.has(saved)) choices.push({ value: saved, label: saved, unavailable: true });
			return choices;
		}

		/**
		 * Model choices: one provider's models, the union across providers for
		 * "any provider", then a saved model the catalog no longer offers.
		 */
		function modelChoices(groups, provider, current) {
			const selected = provider.trim();
			const choices = [];
			const seen = new Set();
			for (const group of groups) {
				if (selected && group.id !== selected) continue;
				for (const model of group.models) {
					if (seen.has(model.id)) continue;
					seen.add(model.id);
					choices.push({ value: model.id, label: model.name || model.id, unavailable: false });
				}
			}
			const saved = current.trim();
			if (saved && !seen.has(saved)) choices.push({ value: saved, label: saved, unavailable: true });
			return choices;
		}

		/** Load the host model catalog into a small render state. */
		async function loadCatalog(remote) {
			try {
				const response = await remote.models.catalog();
				if (!response.ok) return { status: "error", error: response.error.code + ": " + response.error.message };
				return { status: "ready", groups: response.value.groups };
			} catch (error) {
				return { status: "error", error: error instanceof Error ? error.message : String(error) };
			}
		}

		/** Fetch the catalog once and expose a retry trigger. */
		function useCatalog(remote) {
			const [catalog, setCatalog] = React.useState({ status: "loading" });
			const [attempt, setAttempt] = React.useState(0);
			React.useEffect(() => {
				let cancelled = false;
				setCatalog({ status: "loading" });
				loadCatalog(remote).then((next) => {
					if (!cancelled) setCatalog(next);
				});
				return () => { cancelled = true; };
			}, [attempt]);
			return [catalog, () => setAttempt((value) => value + 1)];
		}

		/** One atomic write replacing the whole table. */
		function rulesToOps(rows) {
			const value = rows.map((row) => {
				const provider = row.provider.trim();
				const model = row.model.trim();
				const peakStart = (row.peakStart ?? "").trim();
				const peakEnd = (row.peakEnd ?? "").trim();
				const offPeakStart = (row.offPeakStart ?? "").trim();
				const offPeakEnd = (row.offPeakEnd ?? "").trim();
				return {
					...(provider ? { provider } : {}),
					...(model ? { model } : {}),
					...(peakStart ? { peakStart } : {}),
					...(peakEnd ? { peakEnd } : {}),
					...(offPeakStart ? { offPeakStart } : {}),
					...(offPeakEnd ? { offPeakEnd } : {}),
				};
			});
			return [{ op: "set", path: ["rules"], value }];
		}

		/** Keep a host mutation rejection as a renderable result instead of an unhandled rejection. */
		async function saveRules(form, rows, revision) {
			try {
				const accepted = await form.mutate(rulesToOps(rows), revision);
				return { accepted: Boolean(accepted), error: "" };
			} catch (error) {
				return { accepted: false, error: error instanceof Error ? error.message : String(error) };
			}
		}

		const inputStyle = {
			boxSizing: "border-box",
			height: 32,
			minWidth: 0,
			padding: "0 10px",
			font: "inherit",
			fontSize: 13,
			color: "var(--dsw-alias-label-primary)",
			background: "var(--dsw-alias-bg-layer-3)",
			border: ".5px solid var(--dsw-alias-border-l4)",
			borderRadius: "var(--dsw-radius-md)",
		};
		const selectStyle = { ...inputStyle, appearance: "auto" };
		const rowStyle = {
			display: "grid",
			gridTemplateColumns: "minmax(110px, 1fr) minmax(110px, 1fr) 76px 76px 76px 76px auto",
			gap: 8,
			alignItems: "center",
			minWidth: 760,
		};
		const noteStyle = { margin: 0, fontSize: 12, lineHeight: "18px", color: "var(--dsw-alias-label-tertiary)" };
		const errorStyle = { ...noteStyle, color: "var(--dsw-alias-state-error-primary)" };
		const buttonBaseStyle = {
			boxSizing: "border-box",
			height: 30,
			padding: "0 10px",
			font: "inherit",
			fontSize: 12,
			borderRadius: "var(--dsw-radius-md)",
			cursor: "pointer",
			border: ".5px solid var(--dsw-alias-border-l4)",
			background: "transparent",
			color: "var(--dsw-alias-label-primary)",
		};
		const buttonPrimaryStyle = {
			...buttonBaseStyle,
			border: "none",
			background: "var(--dsw-alias-brand-primary)",
			color: "var(--dsw-alias-label-on-color)",
		};

		/**
		 * The row's page: its one-liner, or the editable rules table whose
		 * provider and model cells only offer values from the host catalog.
		 */
		function RulesPage(props) {
			const { t, view, form, remote } = props;
			const translate = typeof t === "function" ? t : (key) => en[key] ?? key;
			const [draft, setDraft] = React.useState(null);
			const [saving, setSaving] = React.useState(false);
			const [failed, setFailed] = React.useState(false);
			const [saveError, setSaveError] = React.useState("");
			const [catalog, retry] = useCatalog(remote);
			if (view === "summary") return translate("summary");
			const state = form && form.state;
			if (!state) return h("p", { style: noteStyle }, translate("unavailable"));
			if (state.status === "loading") return h("p", { style: noteStyle }, translate("loading"));
			if (state.status !== "ready") return h("p", { style: noteStyle }, translate("unavailable"));
			if (catalog.status === "loading") return h("p", { style: noteStyle }, translate("catalogLoading"));
			if (catalog.status === "error") {
				return h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } },
					h("p", { style: errorStyle, role: "alert" }, translate("catalogFailed") + " " + catalog.error),
					h("button", { type: "button", style: buttonBaseStyle, onClick: retry }, translate("retry")));
			}

			const groups = catalog.groups;
			const rows = draft ?? draftFrom(state.value);
			const errors = draft ? draftErrors(draft) : [];
			const locked = !state.writable;
			const lockedStyle = { opacity: 0.5, cursor: "not-allowed" };
			const saveDisabled = locked || !draft || errors.length > 0 || saving;
			const change = (next) => {
				setFailed(false);
				setSaveError("");
				setDraft(next);
			};
			const edit = (index, field, value) => change(rows.map((row, i) => {
				if (i !== index) return row;
				if (field !== "provider") return { ...row, [field]: value };
				const keepModel = modelChoices(groups, value, "").some((choice) => choice.value === row.model.trim());
				return { ...row, provider: value, ...(keepModel ? {} : { model: "" }) };
			}));
			const save = async () => {
				if (!draft) return;
				setSaving(true);
				setSaveError("");
				try {
					const result = await saveRules(form, draft, state.revision);
					if (result.accepted) {
						setFailed(false);
						setDraft(null);
					} else {
						setFailed(true);
						setSaveError(result.error);
					}
				} finally {
					setSaving(false);
				}
			};
			const ruleLabel = (index) => translate("ruleLabel", { index: index + 1 });
			const fieldLabel = (index, name) => ruleLabel(index) + " " + translate(name);
			const options = (choices) => choices.map((choice) => h("option", { key: choice.value, value: choice.value },
				choice.unavailable ? choice.label + " (" + translate("unavailableOption") + ")" : choice.label));
			const select = (index, name, choices, anyLabel) => h("select", {
				value: rows[index][name].trim(),
				"aria-label": fieldLabel(index, name),
				disabled: locked,
				style: selectStyle,
				onChange: (event) => edit(index, name, event.target.value),
			},
				h("option", { value: "" }, anyLabel),
				options(choices));
			const timeInput = (index, name) => h("input", {
				value: rows[index][name],
				type: "text",
				inputMode: "text",
				placeholder: "HH:MM",
				maxLength: 5,
				spellCheck: false,
				autoComplete: "off",
				"aria-label": fieldLabel(index, name),
				disabled: locked,
				style: inputStyle,
				onChange: (event) => edit(index, name, event.target.value),
			});
			const enabledNow = !(state.value && state.value.enabled === false);
			const statusSummary = translate("configNow", {
				time: new Date().toISOString().slice(11, 16),
				state: enabledNow ? translate("buttonOn") : translate("buttonOff"),
			});

			return h("div", { style: { display: "flex", flexDirection: "column", gap: 12 } },
				h("p", { style: noteStyle }, statusSummary),
				h("p", { style: noteStyle }, translate("hint")),
				h("div", { style: { overflowX: "auto" } },
					groups.length === 0 ? h("p", { style: noteStyle }, translate("catalogEmpty")) : null,
					rows.length === 0
						? h("p", { style: noteStyle }, translate("empty"))
						: h("div", { style: rowStyle },
							h("span", { style: noteStyle }, translate("provider")),
							h("span", { style: noteStyle }, translate("model")),
							h("span", { style: noteStyle }, translate("peakStart")),
							h("span", { style: noteStyle }, translate("peakEnd")),
							h("span", { style: noteStyle }, translate("offPeakStart")),
							h("span", { style: noteStyle }, translate("offPeakEnd")),
							h("span")),
					rows.map((row, index) => h("div", {
						key: index,
						style: rowStyle,
						role: "group",
						"aria-label": ruleLabel(index),
					},
						select(index, "provider", providerChoices(groups, row.provider), translate("anyProvider")),
						select(index, "model", modelChoices(groups, row.provider, row.model), translate("anyModel")),
						timeInput(index, "peakStart"),
						timeInput(index, "peakEnd"),
						timeInput(index, "offPeakStart"),
						timeInput(index, "offPeakEnd"),
						h("button", {
							type: "button",
							style: locked ? { ...buttonBaseStyle, ...lockedStyle } : buttonBaseStyle,
							disabled: locked,
							"aria-label": ruleLabel(index) + " " + translate("remove"),
							onClick: () => change(rows.filter((__, i) => i !== index)),
						}, translate("remove"))))),
				errors.map((message) => h("p", { key: message, style: errorStyle, role: "alert" }, message)),
				(failed || saveError)
					? h("p", { style: errorStyle, role: "alert" }, translate("saveFailed") + (saveError ? " " + endSentence(saveError) : ""))
					: null,
				locked ? h("p", { style: noteStyle }, translate("readOnly")) : null,
				h("div", { style: { display: "flex", gap: 8 } },
					h("button", {
						type: "button",
						style: locked ? { ...buttonBaseStyle, ...lockedStyle } : buttonBaseStyle,
						disabled: locked,
						onClick: () => change([...rows, {
							provider: "",
							model: "",
							peakStart: "09:00",
							peakEnd: "17:00",
							offPeakStart: "17:00",
							offPeakEnd: "09:00",
						}]),
					}, translate("add")),
					h("button", {
						type: "button",
						style: saveDisabled ? { ...buttonPrimaryStyle, ...lockedStyle } : buttonPrimaryStyle,
						disabled: saveDisabled,
						onClick: save,
					}, saving ? translate("saving") : translate("save"))));
		}

		const initialStatus = {
			status: "loading",
			enabled: false,
			held: 0,
			pendingResumes: 0,
			utcTime: "",
			nextChange: null,
			error: "",
			errorKind: null,
			busy: false,
		};

		function statusFields(body, previous) {
			return {
				status: "ready",
				enabled: body.enabled === true,
				held: typeof body.held === "number" ? body.held : 0,
				pendingResumes: typeof body.pendingResumes === "number" ? body.pendingResumes : 0,
				utcTime: typeof body.utcTime === "string" ? body.utcTime : "",
				nextChange: typeof body.nextChange === "string" ? body.nextChange : null,
				error: "",
				errorKind: null,
				busy: typeof previous.busy === "boolean" ? previous.busy : false,
			};
		}

		function errorMessage(error) {
			return error instanceof Error ? error.message : String(error);
		}

		/**
		 * Tiny observable for the sidebar button. A plain store keeps the button
		 * component testable with an injected fetch and event binding.
		 * @param options - `{ fetch?: typeof fetch }`.
		 */
		function createStatusStore(options = {}) {
			const fetchImpl = options.fetch ?? ((...args) => globalThis.fetch(...args));
			let state = { ...initialStatus };
			let disposed = false;
			let sequence = 0;
			const listeners = new Set();
			const snapshot = () => ({ ...state });
			const publish = (patch) => {
				state = { ...state, ...patch };
				if (disposed) return;
				for (const listener of [...listeners]) listener();
			};
			const fetchStatus = async () => {
				const response = await fetchImpl(STATUS_URL, { headers: { accept: "application/json" } });
				const body = await response.json();
				if (!response.ok || body.ok === false) {
					throw new Error(body && body.error ? body.error : "HTTP " + response.status);
				}
				return body;
			};
			const refresh = async () => {
				if (state.busy) return;
				const id = ++sequence;
				if (state.status === "error") publish({ status: "loading", error: "", errorKind: null });
				try {
					const body = await fetchStatus();
					if (disposed || id !== sequence) return;
					publish(statusFields(body, state));
				} catch (error) {
					if (disposed || id !== sequence) return;
					publish({
						status: state.status === "ready" ? "ready" : "error",
						error: errorMessage(error),
						errorKind: "read",
					});
				}
			};
			const toggle = async () => {
				if (state.busy || disposed) return;
				const id = ++sequence;
				publish({ busy: true, error: "", errorKind: null });
				try {
					const response = await fetchImpl(TOGGLE_URL, {
						method: "POST",
						headers: { accept: "application/json", "content-type": "application/json" },
						body: "{}",
					});
					const body = await response.json();
					if (!response.ok || body.ok === false) {
						throw new Error(body && body.error ? body.error : "HTTP " + response.status);
					}
					if (disposed || id !== sequence) return;
					publish({ ...statusFields(body, state), busy: false });
				} catch (error) {
					if (disposed || id !== sequence) return;
					const message = errorMessage(error);
					const reconcileId = ++sequence;
					try {
						const body = await fetchStatus();
						if (disposed || reconcileId !== sequence) return;
						publish({
							...statusFields(body, state),
							busy: false,
							error: message,
							errorKind: "toggle",
						});
					} catch {
						if (disposed || reconcileId !== sequence) return;
						publish({ busy: false, error: message, errorKind: "toggle" });
					}
				}
			};
			const subscribe = (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			};
			const dispose = () => {
				disposed = true;
				listeners.clear();
			};
			return { snapshot, subscribe, refresh, toggle, dispose };
		}

		function statusIcon(color, enabled) {
			return h("svg", {
				viewBox: "0 0 20 20",
				width: 18,
				height: 18,
				"aria-hidden": "true",
				focusable: "false",
				style: { flex: "0 0 auto", color },
			},
				h("circle", { cx: 9, cy: 10, r: 6.5, fill: "none", stroke: "currentColor", strokeWidth: 1.6 }),
				h("path", { d: "M9 6.2v3.8l2.6 1.7", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }),
				enabled
					? h("path", { d: "M15.4 13.1a3.2 3.2 0 1 1-3.2-4.6 3.7 3.7 0 0 0 3.2 4.6Z", fill: "currentColor" })
					: h("path", { d: "M4.4 4.4l11.2 11.2", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" }));
		}

		/** Keyboard-initiated focus gets the visible ring; pointer focus does not. */
		function focusVisible(event) {
			const target = event && event.currentTarget;
			if (!target || typeof target.matches !== "function") return true;
			try {
				return target.matches(":focus-visible");
			} catch {
				return true;
			}
		}

		/**
		 * Sidebar footer action. The host hands it only `wide`; `t` comes from the
		 * registration's locale namespace and `store` is bound by apply().
		 */
		function PeakHoursButton(props) {
			const { t, wide, store } = props;
			const translate = typeof t === "function" ? t : (key) => en[key] ?? key;
			const isWide = wide !== false;
			const [snapshot, setSnapshot] = React.useState(store ? store.snapshot() : { ...initialStatus });
			const [hover, setHover] = React.useState(false);
			const [focused, setFocused] = React.useState(false);
			React.useEffect(() => {
				if (!store) return undefined;
				let mounted = true;
				const update = () => {
					if (mounted) setSnapshot(store.snapshot());
				};
				const off = store.subscribe(update);
				update();
				void store.refresh();
				const focus = () => {
					if (!store.snapshot().busy) void store.refresh();
				};
				if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
					window.addEventListener("focus", focus);
				}
				return () => {
					mounted = false;
					off();
					if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
						window.removeEventListener("focus", focus);
					}
				};
			}, [store]);
			const ready = snapshot.status === "ready";
			const errored = Boolean(snapshot.error) || snapshot.status === "error";
			let stateLabel;
			if (snapshot.busy) stateLabel = translate("buttonSaving");
			else if (errored) stateLabel = translate("buttonRetry");
			else if (!ready) stateLabel = translate("buttonLoading");
			else stateLabel = snapshot.enabled ? translate("buttonOn") : translate("buttonOff");
			const nextTime = utcClock(snapshot.nextChange);
			let statusHint;
			if (snapshot.busy) {
				statusHint = translate("buttonSaving");
			} else if (snapshot.error) {
				statusHint = (snapshot.errorKind === "toggle" ? translate("buttonToggleError") : translate("buttonError"))
					+ " " + endSentence(snapshot.error);
			} else if (snapshot.status === "error") {
				statusHint = translate("buttonError");
			} else if (!ready) {
				statusHint = translate("buttonLoading");
			} else {
				statusHint = snapshot.enabled ? translate("buttonHintOn") : translate("buttonHintOff");
				if (snapshot.enabled && nextTime) statusHint += " " + translate("buttonNextChange", { time: nextTime });
			}
			const hint = statusHint + " " + translate("buttonConfigureHint");
			const disabled = snapshot.busy || !store || snapshot.status === "loading";
			const errorColor = "var(--dsw-alias-state-error-primary)";
			const iconColor = errored ? errorColor : snapshot.enabled ? "var(--dsw-alias-brand-primary)" : "currentColor";
			const labelColor = errored ? errorColor : snapshot.enabled ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-label-tertiary)";
			const style = {
				boxSizing: "border-box",
				position: "relative",
				display: "flex",
				alignItems: "center",
				justifyContent: isWide ? "flex-start" : "center",
				gap: 8,
				flex: "0 0 auto",
				width: isWide ? "100%" : 36,
				minWidth: 0,
				maxWidth: "100%",
				height: isWide ? 42 : 36,
				margin: "4px 0",
				padding: isWide ? "0 10px" : 0,
				border: "none",
				borderRadius: isWide ? "var(--dsw-radius-md)" : "50%",
				background: hover && !disabled ? "var(--dsw-alias-interactive-bg-hover)" : "transparent",
				color: snapshot.enabled ? "var(--dsw-alias-label-primary)" : "var(--dsw-alias-label-tertiary)",
				font: "inherit",
				fontSize: 14,
				lineHeight: "22px",
				cursor: snapshot.busy ? "progress" : (disabled ? "default" : "pointer"),
				opacity: snapshot.busy ? 0.6 : (snapshot.status === "loading" ? 0.75 : 1),
				outline: focused ? "2px solid var(--dsw-alias-brand-primary)" : "none",
				outlineOffset: -2,
				overflow: "hidden",
			};
			return h("button", {
				type: "button",
				style,
				"aria-label": translate("buttonAria") + ": " + stateLabel,
				"aria-pressed": ready ? snapshot.enabled : undefined,
				"aria-busy": snapshot.busy,
				title: hint,
				"data-peak-hours-toggle": "true",
				disabled,
				onMouseEnter: () => setHover(true),
				onMouseLeave: () => setHover(false),
				onFocus: (event) => setFocused(focusVisible(event)),
				onBlur: () => setFocused(false),
				onClick: () => {
					if (!store || disabled) return;
					if (errored || !ready) void store.refresh();
					else void store.toggle();
				},
			},
				statusIcon(iconColor, snapshot.enabled),
				isWide
					? h("span", {
						style: {
							display: "flex",
							alignItems: "center",
							gap: 8,
							flex: "1 1 auto",
							minWidth: 0,
							overflow: "hidden",
						},
					},
						h("span", { style: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, translate("buttonLabel")),
						h("span", {
							style: {
								flex: "none",
								marginLeft: "auto",
								fontSize: 12,
								lineHeight: "16px",
								fontWeight: 600,
								color: labelColor,
							},
						}, stateLabel))
					: null,
				errored && !isWide
					? h("span", {
						"aria-hidden": "true",
						style: {
							position: "absolute",
							top: isWide ? 8 : 4,
							right: isWide ? 10 : 4,
							width: 6,
							height: 6,
							borderRadius: "50%",
							background: errorColor,
						},
					})
					: null);
		}

		/** Required services (Cordis fiber inject); `remote.models` carries the catalog. */
		const inject = ["slots", "locale", "remote", "remote.models"];

		/**
		 * Register dictionaries, the Plugins-row page, and the sidebar toggle.
		 * @param ctx - the browser plugin context.
		 */
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-peak-hours: dictionaries");
			const store = createStatusStore();
			let offEvent;
			if (typeof ctx.remote?.$on === "function") {
				offEvent = ctx.remote.$on("settings/document-updated", () => {
					if (!store.snapshot().busy) void store.refresh();
				});
			}
			ctx.effect(() => () => {
				if (typeof offEvent === "function") offEvent();
				store.dispose();
			}, "dsh-peak-hours: button status");
			ctx.slots.inject("plugins.row.config", () => ctx.slots.register({
				name: "plugins.row.config",
				key: KEY,
				locale: NS,
			}, (props) => h(RulesPage, { ...props, remote: ctx.remote })));
			const label = typeof ctx.locale.bind === "function"
				? () => ctx.locale.bind(NS)("buttonLabel")
				: () => en.buttonLabel;
			ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
				name: "sidebar.footer.action",
				id: "peak-hours-toggle",
				order: 5,
				label,
				locale: NS,
			}, (props) => h(PeakHoursButton, { ...props, store })));
		}

		module.exports.name = "dsh-peak-hours-client";
		module.exports.NS = NS;
		module.exports.KEY = KEY;
		module.exports.STATUS_URL = STATUS_URL;
		module.exports.TOGGLE_URL = TOGGLE_URL;
		module.exports.inject = inject;
		module.exports.apply = apply;
		module.exports.draftFrom = draftFrom;
		module.exports.draftErrors = draftErrors;
		module.exports.providerChoices = providerChoices;
		module.exports.modelChoices = modelChoices;
		module.exports.loadCatalog = loadCatalog;
		module.exports.rulesToOps = rulesToOps;
		module.exports.saveRules = saveRules;
		module.exports.utcClock = utcClock;
		module.exports.createStatusStore = createStatusStore;
		module.exports.RulesPage = RulesPage;
		module.exports.PeakHoursButton = PeakHoursButton;
		return module.exports;
	},
});
