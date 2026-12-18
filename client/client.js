/**
 * dsh-peak-hours client half.
 *
 * Two configuration surfaces share the same rules:
 * - the sidebar footer button opens a dropdown panel that reads
 *   `/api/peak-hours/status`, toggles scheduling through
 *   `/api/peak-hours/toggle`, and edits each provider or model's UTC peak
 *   window through `/api/peak-hours/schedule`;
 * - the Plugins-page row still edits the full provider/model peak and
 *   off-peak table through the host config form for advanced configuration.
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
		const SCHEDULE_URL = "/api/peak-hours/schedule";
		const DEFAULT_PEAK_START = "09:00";
		const DEFAULT_PEAK_END = "17:00";
		const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
		const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
		const WEEKDAY_NAMES = {
			mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
			thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6, sun: 7, sunday: 7,
		};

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
			buttonAria: "Open peak-hours settings",
			buttonHintOn: "Peak hours are on. Matching model calls wait until their off-peak window.",
			buttonHintOff: "Peak hours are off. Model calls are not held.",
			buttonConfigureHint: "Open peak hours to choose a provider or model and set its UTC peak windows.",
			buttonLoading: "Loading…",
			buttonSaving: "Saving…",
			buttonRetry: "Retry",
			buttonError: "Could not read peak-hours status.",
			buttonToggleError: "Could not toggle peak-hours scheduling.",
			buttonNextChange: "Next schedule change at {time} UTC.",
			panelTitle: "Peak hours",
			panelSubtitle: "Pick a provider or model and set its UTC peak windows.",
			panelHint: "Click a time to edit that schedule. Expand a provider to set model-specific hours.",
			panelClose: "Close peak-hours settings",
			panelNow: "Current UTC time {time}.",
			globalToggleLabel: "Peak-hours scheduling",
			globalToggleHint: "Off pauses every schedule without removing rules.",
			providersHeading: "Providers",
			sharedHeading: "Model-wide schedules",
			sharedHeadingHint: "Applies to the model across providers unless a more specific rule overrides it.",
			providersLoading: "Loading providers and models…",
			providersEmpty: "No providers reported yet. Saved rules still appear below.",
			providerModelsShow: "Show models for {provider}",
			providerModelsHide: "Hide models for {provider}",
			providerModels: "Models from {provider}",
			scheduleSet: "Set peak hours",
			scheduleOff: "Off",
			scheduleInherited: "Inherited",
			scheduleShared: "Shared by model",
			scheduleEditProviderAria: "Edit peak hours for {provider}",
			scheduleEditModelAria: "Edit peak hours for {model} under {provider}",
			scheduleEditSharedAria: "Edit model-wide peak hours for {model}",
			editorBack: "Back",
			editorTargetProvider: "Provider schedule",
			editorProviderSubtitle: "Applies to every {provider} model unless a model-specific rule overrides it.",
			editorTargetModel: "Model schedule · {model}",
			editorModelSubtitle: "Applies only to {model} under {provider}.",
			editorTargetShared: "Model-wide schedule · {model}",
			editorSharedSubtitle: "Applies to {model} across providers unless a more specific rule overrides it.",
			editorHint: "UTC, 24-hour HH:MM. Overnight windows are allowed, for example 22:00 to 06:00.",
			editorPreview: "Model calls pause from {start} to {end} UTC every day; off-peak resumes the rest of the day.",
			editorPreviewOvernight: "Pauses from {start} to {end} UTC and ends the next day.",
			editorInheritedProvider: "Currently inherits {provider}: {start}–{end} UTC.",
			editorInheritedShared: "Currently inherits the model-wide schedule: {start}–{end} UTC.",
			editorInactiveHint: "This rule is currently off. Save at least one peak window to turn it on.",
			editorRemoveHint: "Removing the rule turns these peak hours off; any inherited schedule applies again.",
			editorSave: "Save schedule",
			editorRemove: "Remove schedule",
			editorErrorRequired: "Enter both peak start and peak end.",
			editorErrorStart: "Enter peak start as HH:MM between 00:00 and 23:59.",
			editorErrorEnd: "Enter peak end as HH:MM between 00:00 and 24:00.",
			editorErrorSame: "Peak start and peak end must differ.",
			editorSaveFailed: "Could not save the schedule.",
			editorRemoveFailed: "Could not remove the schedule.",
			windows: "Peak windows (UTC)",
			weekdays: "Weekdays (ISO 1-7)",
			holidays: "Excluded holidays (UTC)",
			windowColumnsHint: "Peak windows use commas: 01:00-04:00, 06:00-10:00. Weekdays use ISO numbers 1-7 (1=Monday); blank means every day. Holidays are comma-separated YYYY-MM-DD UTC dates, excluded all day.",
			editorWindowStart: "Peak start {index} (UTC)",
			editorWindowEnd: "Peak end {index} (UTC)",
			editorAddWindow: "Add window",
			editorRemoveWindow: "Remove window {index}",
			editorWeekdayAria: "Toggle {day}",
			editorHolidays: "Excluded holidays (UTC)",
			editorHolidaysPlaceholder: "YYYY-MM-DD, ...",
			editorPresetDeepSeek: "Apply DeepSeek preset",
			editorPresetHint: "DeepSeek: 01:00–04:00 and 06:00–10:00 UTC, Monday–Friday, excluding Chinese public holidays.",
			editorPreviewWindows: "Peak windows: {windows}; active on {days}.",
			editorPreviewHolidays: "Excluding {count} holidays.",
			everyDay: "every day",
			editorErrorHolidays: "Enter holidays as comma-separated UTC dates (YYYY-MM-DD).",
			editorErrorWeekdays: "Choose at least one weekday.",
			editorInheritedProviderWide: "Currently inherits {provider}: {windows}.",
			editorInheritedSharedWide: "Currently inherits the model-wide schedule: {windows}.",
			scheduleHolidays: "{count} holidays",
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
			buttonAria: "打开高峰时段设置",
			buttonHintOn: "高峰时段已开启：匹配的模型调用会暂停到低谷时段。",
			buttonHintOff: "高峰时段已关闭：不会暂停模型调用。",
			buttonConfigureHint: "打开高峰时段，选择提供方或模型并设置其 UTC 高峰区间。",
			buttonLoading: "加载中…",
			buttonSaving: "保存中…",
			buttonRetry: "重试",
			buttonError: "无法读取高峰时段状态。",
			buttonToggleError: "无法切换高峰时段调度。",
			buttonNextChange: "下一次调度变更：{time} UTC。",
			panelTitle: "高峰时段",
			panelSubtitle: "选择提供方或模型，设置其 UTC 高峰区间。",
			panelHint: "点击时间即可编辑对应日程。展开提供方可设置单个模型的高峰时段。",
			panelClose: "关闭高峰时段设置",
			panelNow: "当前 UTC 时间：{time}。",
			globalToggleLabel: "高峰时段调度",
			globalToggleHint: "关闭后暂停所有日程，但不会删除规则。",
			providersHeading: "提供方",
			sharedHeading: "模型级日程",
			sharedHeadingHint: "适用于该模型的各个提供方，除非有更具体的规则覆盖。",
			providersLoading: "正在加载提供方与模型…",
			providersEmpty: "尚未报告任何提供方。已保存的规则仍会显示。",
			providerModelsShow: "展开 {provider} 的模型",
			providerModelsHide: "收起 {provider} 的模型",
			providerModels: "{provider} 的模型",
			scheduleSet: "设置高峰时段",
			scheduleOff: "关闭",
			scheduleInherited: "继承",
			scheduleShared: "模型级共享",
			scheduleEditProviderAria: "编辑 {provider} 的高峰时段",
			scheduleEditModelAria: "编辑 {provider} 下 {model} 的高峰时段",
			scheduleEditSharedAria: "编辑 {model} 的模型级高峰时段",
			editorBack: "返回",
			editorTargetProvider: "提供方日程",
			editorProviderSubtitle: "适用于 {provider} 的所有模型，除非单个模型规则覆盖。",
			editorTargetModel: "模型日程 · {model}",
			editorModelSubtitle: "仅适用于 {provider} 下的 {model}。",
			editorTargetShared: "模型级日程 · {model}",
			editorSharedSubtitle: "适用于 {model} 的各个提供方，除非有更具体的规则覆盖。",
			editorHint: "使用 UTC，24 小时制 HH:MM，允许跨午夜，例如 22:00 到 06:00。",
			editorPreview: "每天 {start} 至 {end} UTC 暂停模型调用；其余时间恢复。",
			editorPreviewOvernight: "{start} 至次日 {end} UTC 暂停模型调用。",
			editorInheritedProvider: "当前继承 {provider}：{start}–{end} UTC。",
			editorInheritedShared: "当前继承模型级日程：{start}–{end} UTC。",
			editorInactiveHint: "该规则当前为关闭状态。保存高峰区间即可开启。",
			editorRemoveHint: "移除规则后，这里的高峰时段将关闭，并恢复适用的继承日程。",
			editorSave: "保存日程",
			editorRemove: "移除日程",
			editorErrorRequired: "请填写高峰开始和结束时间。",
			editorErrorStart: "高峰开始时间应为 00:00 到 23:59 的 HH:MM。",
			editorErrorEnd: "高峰结束时间应为 00:00 到 24:00 的 HH:MM。",
			editorErrorSame: "高峰开始和结束时间不能相同。",
			editorSaveFailed: "无法保存日程。",
			editorRemoveFailed: "无法移除日程。",
			windows: "高峰区间（UTC）",
			weekdays: "星期（ISO 1-7）",
			holidays: "排除节假日（UTC）",
			windowColumnsHint: "高峰区间用逗号分隔：01:00-04:00, 06:00-10:00。星期使用 ISO 数字 1-7（1=周一），留空表示每天。节假日为逗号分隔的 YYYY-MM-DD UTC 日期，全天排除。",
			editorWindowStart: "高峰开始 {index}（UTC）",
			editorWindowEnd: "高峰结束 {index}（UTC）",
			editorAddWindow: "添加区间",
			editorRemoveWindow: "移除区间 {index}",
			editorWeekdayAria: "切换 {day}",
			editorHolidays: "排除节假日（UTC）",
			editorHolidaysPlaceholder: "YYYY-MM-DD, ...",
			editorPresetDeepSeek: "应用 DeepSeek 预设",
			editorPresetHint: "DeepSeek：UTC 01:00–04:00 与 06:00–10:00，周一至周五，排除中国法定节假日。",
			editorPreviewWindows: "高峰区间：{windows}；生效日：{days}。",
			editorPreviewHolidays: "排除 {count} 个节假日。",
			everyDay: "每天",
			editorErrorHolidays: "节假日应为逗号分隔的 UTC 日期（YYYY-MM-DD）。",
			editorErrorWeekdays: "请至少选择一个星期。",
			editorInheritedProviderWide: "当前继承 {provider}：{windows}。",
			editorInheritedSharedWide: "当前继承模型级日程：{windows}。",
			scheduleHolidays: "{count} 个节假日",
		};

		/**
		 * Editable text rows from the saved config section.
		 * @param value - the schema-resolved section the form reports.
		 */
		function draftFrom(value) {
			const rules = value && Array.isArray(value.rules) ? value.rules : [];
			return rules.map((rule) => {
				const rawWindows = Array.isArray(rule.windows) ? rule.windows.filter((window) =>
					window && typeof window.start === "string" && typeof window.end === "string") : [];
				const hasWindows = rawWindows.length > 0;
				const weekdays = Array.isArray(rule.weekdays) && rule.weekdays.length > 0 && rule.weekdays.length < 7
					? rule.weekdays.join(", ")
					: "";
				const holidays = Array.isArray(rule.holidays) ? rule.holidays.join(", ") : "";
				return {
					provider: rule.provider ?? "",
					model: rule.model ?? "",
					peakStart: hasWindows ? "" : (rule.peakStart ?? ""),
					peakEnd: hasWindows ? "" : (rule.peakEnd ?? ""),
					offPeakStart: hasWindows ? "" : (rule.offPeakStart ?? ""),
					offPeakEnd: hasWindows ? "" : (rule.offPeakEnd ?? ""),
					windows: rawWindows.map((window) => window.start + "–" + window.end).join(", "),
					weekdays,
					holidays,
				};
			});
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

		function weekdayNumber(value) {
			const text = String(value ?? "").trim().toLowerCase();
			if (/^[1-7]$/.test(text)) return Number(text);
			return WEEKDAY_NAMES[text];
		}

		/** Parse a comma-separated window list such as "01:00-04:00, 06:00-10:00". */
		function parseWindowListText(value) {
			const text = typeof value === "string" ? value.trim() : "";
			if (text === "") return { valid: false, error: "editorErrorRequired", windows: [] };
			const windows = [];
			for (const part of text.split(",")) {
				const token = part.trim();
				if (token === "") return { valid: false, error: "editorErrorRequired", windows: [] };
				const match = /^(.+?)[-–](.+)$/.exec(token);
				if (!match) return { valid: false, error: "editorErrorStart", windows: [] };
				const parsed = parseScheduleWindow(match[1], match[2]);
				if (!parsed.valid) return { valid: false, error: parsed.error, windows: [] };
				windows.push({ start: parsed.startText, end: parsed.endText });
			}
			return { valid: true, error: "", windows };
		}

		/** Parse weekday text: ISO numbers or names, comma/space separated, ranges allowed. */
		function parseWeekdaysText(value) {
			const text = typeof value === "string" ? value.trim() : "";
			if (text === "") return { valid: true, days: [...ALL_WEEKDAYS] };
			const days = new Set();
			for (const token of text.split(/[,\s]+/)) {
				if (token === "") continue;
				const range = /^([^-–]+)[-–](.+)$/.exec(token);
				if (range) {
					const from = weekdayNumber(range[1]);
					const to = weekdayNumber(range[2]);
					if (from === undefined || to === undefined || from > to) {
						return { valid: false, days: [] };
					}
					for (let day = from; day <= to; day += 1) days.add(day);
					continue;
				}
				const day = weekdayNumber(token);
				if (day === undefined) return { valid: false, days: [] };
				days.add(day);
			}
			if (days.size === 0) return { valid: false, days: [] };
			return { valid: true, days: [...days].sort((a, b) => a - b) };
		}

		function isHolidayDate(value) {
			const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
			if (!match) return false;
			const year = Number(match[1]);
			const month = Number(match[2]);
			const day = Number(match[3]);
			const date = new Date(Date.UTC(year, month - 1, day));
			return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
		}

		/** Parse comma/space separated YYYY-MM-DD holiday dates into a sorted unique list. */
		function parseHolidaysText(value) {
			const text = typeof value === "string" ? value.trim() : "";
			if (text === "") return { valid: true, holidays: [] };
			const holidays = new Set();
			for (const token of text.split(/[,\s]+/)) {
				if (token === "") continue;
				if (!isHolidayDate(token)) return { valid: false, holidays: [] };
				holidays.add(token);
			}
			return { valid: true, holidays: [...holidays].sort() };
		}

		/** Concise weekday range label, e.g. "Mon-Fri", or "" for every day. */
		function weekdayMaskLabel(days) {
			const list = Array.isArray(days) && days.length > 0 ? [...days].sort((a, b) => a - b) : [...ALL_WEEKDAYS];
			if (list.length === 7) return "";
			const parts = [];
			let start;
			let previous;
			for (const day of list) {
				if (start === undefined) {
					start = day;
					previous = day;
					continue;
				}
				if (day === previous + 1) {
					previous = day;
					continue;
				}
				parts.push(start === previous ? WEEKDAY_LABELS[start - 1] : WEEKDAY_LABELS[start - 1] + "-" + WEEKDAY_LABELS[previous - 1]);
				start = day;
				previous = day;
			}
			if (start !== undefined) {
				parts.push(start === previous ? WEEKDAY_LABELS[start - 1] : WEEKDAY_LABELS[start - 1] + "-" + WEEKDAY_LABELS[previous - 1]);
			}
			return parts.join(", ");
		}

		function windowsText(windows) {
			return windows.map((window) => window.start + "–" + window.end).join(", ");
		}

		/** Active windows of a saved/status rule, falling back to legacy peak fields. */
		function windowsOfRule(rule) {
			if (!rule || rule.active !== true) return [];
			if (Array.isArray(rule.windows) && rule.windows.length > 0) {
				const windows = [];
				for (const window of rule.windows) {
					if (window && typeof window.start === "string" && typeof window.end === "string"
						&& window.start.trim() !== "" && window.end.trim() !== "") {
						windows.push({ start: window.start.trim(), end: window.end.trim() });
					}
				}
				if (windows.length > 0) return windows;
			}
			const legacy = activeWindowOf(rule);
			return legacy ? [legacy] : [];
		}

		function ruleWeekdays(rule) {
			return rule && Array.isArray(rule.weekdays) && rule.weekdays.length > 0 ? [...rule.weekdays] : [...ALL_WEEKDAYS];
		}

		function ruleHolidays(rule) {
			return rule && Array.isArray(rule.holidays) ? [...rule.holidays] : [];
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

				const windowsTextValue = (row.windows ?? "").trim();
				const weekdayText = (row.weekdays ?? "").trim();
				const holidayText = (row.holidays ?? "").trim();
				const weekdaysParsed = parseWeekdaysText(weekdayText);
				if (!weekdaysParsed.valid) errors.push(label + ": weekdays must use ISO numbers 1-7");
				const holidaysParsed = parseHolidaysText(holidayText);
				if (!holidaysParsed.valid) errors.push(label + ": holidays must be YYYY-MM-DD UTC dates");
				if (windowsTextValue !== "") {
					const peakStartText = (row.peakStart ?? "").trim();
					const peakEndText = (row.peakEnd ?? "").trim();
					if (peakStartText !== "" || peakEndText !== "") {
						errors.push(label + ": windows and peakStart/peakEnd cannot both be set");
						return;
					}
					const offStartText = (row.offPeakStart ?? "").trim();
					const offEndText = (row.offPeakEnd ?? "").trim();
					if (offStartText !== "" || offEndText !== "") {
						errors.push(label + ": off-peak fields are derived for windows rules");
						return;
					}
					const parsedWindows = parseWindowListText(windowsTextValue);
					if (!parsedWindows.valid) {
						errors.push(label + ": peak windows must be HH:MM–HH:MM pairs separated by commas");
					}
					return;
				}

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

		function selectorPart(value) {
			return typeof value === "string" ? value.trim() : "";
		}

		function selectorKey(provider, model) {
			return provider + "\u0000" + model;
		}

		function scheduleTimeText(minutes) {
			if (minutes === 1440) return "24:00";
			return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
		}

		/** Validate one edited peak window before posting it to the host. */
		function parseScheduleWindow(startText, endText) {
			const start = typeof startText === "string" ? startText.trim() : "";
			const end = typeof endText === "string" ? endText.trim() : "";
			if (start === "" || end === "") {
				return { valid: false, error: "editorErrorRequired", start, end };
			}
			const startMinutes = parseTime(start);
			const endMinutes = parseTime(end);
			if (startMinutes === undefined || startMinutes >= 1440) {
				return { valid: false, error: "editorErrorStart", start, end };
			}
			if (endMinutes === undefined) {
				return { valid: false, error: "editorErrorEnd", start, end };
			}
			if (startMinutes === endMinutes) {
				return { valid: false, error: "editorErrorSame", start, end };
			}
			return {
				valid: true,
				error: "",
				start,
				end,
				startText: scheduleTimeText(startMinutes),
				endText: scheduleTimeText(endMinutes),
				startMinutes,
				endMinutes,
				overnight: endMinutes < startMinutes,
			};
		}

		function activeWindowOf(rule) {
			if (!rule || rule.active !== true) return null;
			if (typeof rule.peakStart !== "string" || typeof rule.peakEnd !== "string") return null;
			const start = rule.peakStart.trim();
			const end = rule.peakEnd.trim();
			if (start === "" || end === "") return null;
			return { start, end };
		}

		/**
		 * Editable multi-window editor state from a saved exact/inherited rule.
		 * Legacy single-window rules become one window and the default weekday mask.
		 */
		function editorStateFrom(rule) {
			const windows = windowsOfRule(rule);
			const list = windows.length > 0 ? windows : [{ start: DEFAULT_PEAK_START, end: DEFAULT_PEAK_END }];
			return {
				windows: list.map((window) => ({ start: window.start, end: window.end })),
				weekdays: ruleWeekdays(rule || { active: true }),
				holidays: ruleHolidays(rule || {}),
			};
		}

		function findRule(rules, provider, model) {
			if (!Array.isArray(rules)) return null;
			const wantedProvider = selectorPart(provider);
			const wantedModel = selectorPart(model);
			for (const raw of rules) {
				if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
				if (selectorPart(raw.provider) === wantedProvider && selectorPart(raw.model) === wantedModel) return raw;
			}
			return null;
		}

		/**
		 * Provider/model rows for the dropdown panel: catalog entries first, then
		 * any provider or model that only exists in the saved rules. Each model
		 * resolves its exact rule, shared model-wide rule, provider rule, and the
		 * winning schedule (`model` > `shared` > `provider`).
		 */
		function buildProviderTree(groups, rules) {
			const groupList = Array.isArray(groups) ? groups : [];
			const ruleList = Array.isArray(rules) ? rules : [];
			const providerMap = new Map();
			const providerOrder = [];
			const modelNames = new Map();

			const ensureProvider = (id, name) => {
				let entry = providerMap.get(id);
				if (!entry) {
					entry = { id, name: name || id, label: name || id, rule: null, models: [], modelMap: new Map() };
					providerMap.set(id, entry);
					providerOrder.push(entry);
				} else if (name && entry.name === entry.id) {
					entry.name = name;
					entry.label = name;
				}
				return entry;
			};
			const ensureModel = (providerEntry, id, name) => {
				let model = providerEntry.modelMap.get(id);
				if (!model) {
					const label = name || modelNames.get(id) || id;
					model = {
						id,
						name: label,
						label,
						rule: null,
						sharedRule: null,
						providerRule: null,
						inheritedRule: null,
						inheritedSource: null,
						effectiveRule: null,
						effectiveSource: null,
					};
					providerEntry.modelMap.set(id, model);
					providerEntry.models.push(model);
				} else if (name && model.name === model.id) {
					model.name = name;
					model.label = name;
				}
				return model;
			};

			for (const group of groupList) {
				if (!group || typeof group.id !== "string" || group.id.trim() === "") continue;
				const id = group.id.trim();
				const name = typeof group.name === "string" ? group.name.trim() : "";
				const providerEntry = ensureProvider(id, name);
				const models = Array.isArray(group.models) ? group.models : [];
				for (const model of models) {
					if (!model || typeof model.id !== "string" || model.id.trim() === "") continue;
					const modelId = model.id.trim();
					const modelName = typeof model.name === "string" ? model.name.trim() : "";
					if (modelName && !modelNames.has(modelId)) modelNames.set(modelId, modelName);
					ensureModel(providerEntry, modelId, modelName);
				}
			}

			const bySelector = new Map();
			const sharedMap = new Map();
			const sharedOrder = [];
			for (const raw of ruleList) {
				if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
				const provider = selectorPart(raw.provider);
				const model = selectorPart(raw.model);
				if (provider === "" && model === "") continue;
				const key = selectorKey(provider, model);
				if (bySelector.has(key)) continue;
				bySelector.set(key, raw);
				if (provider !== "" && model !== "") {
					const providerEntry = ensureProvider(provider, "");
					ensureModel(providerEntry, model, "");
				} else if (provider !== "") {
					ensureProvider(provider, "");
				} else if (!sharedMap.has(model)) {
					sharedMap.set(model, raw);
					sharedOrder.push(model);
				}
			}

			for (const providerEntry of providerOrder) {
				for (const model of providerEntry.models) {
					if ((model.name === model.id || model.name === "") && modelNames.has(model.id)) {
						model.name = modelNames.get(model.id);
						model.label = model.name;
					}
				}
			}

			const shared = sharedOrder.map((model) => {
				const label = modelNames.get(model) || model;
				return { id: model, model, name: label, label, rule: sharedMap.get(model) };
			});

			for (const providerEntry of providerOrder) {
				providerEntry.rule = bySelector.get(selectorKey(providerEntry.id, "")) || null;
				for (const model of providerEntry.models) {
					model.rule = bySelector.get(selectorKey(providerEntry.id, model.id)) || null;
					model.sharedRule = sharedMap.get(model.id) || null;
					model.providerRule = providerEntry.rule;
					model.inheritedRule = model.sharedRule || model.providerRule || null;
					model.inheritedSource = model.sharedRule ? "shared" : (model.providerRule ? "provider" : null);
					model.effectiveRule = model.rule || model.inheritedRule;
					model.effectiveSource = model.rule ? "model" : model.inheritedSource;
				}
				delete providerEntry.modelMap;
			}

			return { providers: providerOrder, shared };
		}

		function panelGeometry(trigger, viewportWidth, viewportHeight) {
			const width = typeof viewportWidth === "number" && viewportWidth > 0 ? viewportWidth : 1280;
			const height = typeof viewportHeight === "number" && viewportHeight > 0 ? viewportHeight : 800;
			const panelWidth = Math.min(360, Math.max(240, width - 24));
			const rect = trigger && typeof trigger.getBoundingClientRect === "function"
				? trigger.getBoundingClientRect()
				: null;
			if (!rect) {
				return { left: 12, bottom: 12, width: panelWidth, maxHeight: Math.min(640, Math.max(200, height - 24)) };
			}
			const anchorLeft = rect.width < 80 ? rect.right + 8 : rect.left;
			const left = Math.max(12, Math.min(anchorLeft, width - panelWidth - 12));
			const bottom = Math.max(12, height - rect.top + 8);
			const maxHeight = Math.min(640, Math.max(160, rect.top - 24));
			return { left, bottom, width: panelWidth, maxHeight };
		}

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
				const windowsTextValue = (row.windows ?? "").trim();
				const weekdayText = (row.weekdays ?? "").trim();
				const holidayText = (row.holidays ?? "").trim();
				const weekdays = weekdayText === "" ? undefined : parseWeekdaysText(weekdayText);
				const holidays = holidayText === "" ? undefined : parseHolidaysText(holidayText);
				const base = {
					...(provider ? { provider } : {}),
					...(model ? { model } : {}),
				};
				if (windowsTextValue !== "") {
					const parsed = parseWindowListText(windowsTextValue);
					return {
						...base,
						windows: parsed.windows,
						...(weekdays && weekdays.valid && weekdayText !== "" ? { weekdays: weekdays.days } : {}),
						...(holidays && holidays.valid && holidayText !== "" ? { holidays: holidays.holidays } : {}),
					};
				}
				return {
					...base,
					...(peakStart ? { peakStart } : {}),
					...(peakEnd ? { peakEnd } : {}),
					...(offPeakStart ? { offPeakStart } : {}),
					...(offPeakEnd ? { offPeakEnd } : {}),
					...(weekdays && weekdays.valid && weekdayText !== "" ? { weekdays: weekdays.days } : {}),
					...(holidays && holidays.valid && holidayText !== "" ? { holidays: holidays.holidays } : {}),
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
			gridTemplateColumns: "minmax(110px, 1fr) minmax(110px, 1fr) 76px 76px 76px 76px minmax(150px, 1.4fr) 100px minmax(120px, 1fr) auto",
			gap: 8,
			alignItems: "center",
			minWidth: 1240,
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
		const PANEL_CSS = `
.ph-panel { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border: 1px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); box-shadow: var(--dsw-elevation-prominent); }
.ph-panel h2, .ph-panel p { margin: 0; }
.ph-btn { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 10px; border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 16px; cursor: pointer; white-space: nowrap; }
.ph-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.ph-btn:disabled, .ph-chip:disabled, .ph-icon-btn:disabled, .ph-switch:disabled { opacity: .55; cursor: default; }
.ph-btn-primary { border: none; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-on-color); font-weight: 500; }
.ph-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary); filter: brightness(1.06); }
.ph-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.ph-chip { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; max-width: 220px; height: 26px; padding: 0 8px; overflow: hidden; border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 16px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; flex: 0 0 auto; }
.ph-chip:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.ph-chip[data-kind="activeExact"] { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-brand-primary); font-weight: 600; }
.ph-chip[data-kind="set"] { border-style: dashed; }
.ph-icon-btn { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: none; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 1; cursor: pointer; flex: 0 0 auto; }
.ph-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.ph-switch { box-sizing: border-box; position: relative; width: 38px; height: 22px; padding: 2px; border: none; border-radius: 11px; background: var(--dsw-alias-border-l4); cursor: pointer; flex: 0 0 auto; transition: background-color 120ms ease; }
.ph-switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); }
.ph-switch-knob { display: block; width: 18px; height: 18px; border-radius: 50%; background: var(--dsw-alias-label-on-color); transition: transform 120ms ease; }
.ph-switch[aria-checked="true"] .ph-switch-knob { transform: translateX(16px); }
.ph-input { box-sizing: border-box; height: 32px; min-width: 0; width: 100%; padding: 0 10px; border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; }
.ph-input:focus { border-color: var(--dsw-alias-brand-primary); }
.ph-chip:focus-visible, .ph-btn:focus-visible, .ph-icon-btn:focus-visible, .ph-switch:focus-visible, .ph-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.ph-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.ph-provider-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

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
				h("p", { style: noteStyle }, translate("windowColumnsHint")),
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
							h("span", { style: noteStyle }, translate("windows")),
							h("span", { style: noteStyle }, translate("weekdays")),
							h("span", { style: noteStyle }, translate("holidays")),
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
						h("input", {
							value: rows[index].windows,
							type: "text",
							inputMode: "text",
							placeholder: "01:00-04:00, 06:00-10:00",
							spellCheck: false,
							autoComplete: "off",
							"aria-label": fieldLabel(index, "windows"),
							disabled: locked,
							style: inputStyle,
							onChange: (event) => edit(index, "windows", event.target.value),
						}),
						h("input", {
							value: rows[index].weekdays,
							type: "text",
							inputMode: "text",
							placeholder: "1-5",
							spellCheck: false,
							autoComplete: "off",
							"aria-label": fieldLabel(index, "weekdays"),
							disabled: locked,
							style: inputStyle,
							onChange: (event) => edit(index, "weekdays", event.target.value),
						}),
						h("input", {
							value: rows[index].holidays,
							type: "text",
							inputMode: "text",
							placeholder: "YYYY-MM-DD, ...",
							spellCheck: false,
							autoComplete: "off",
							"aria-label": fieldLabel(index, "holidays"),
							disabled: locked,
							style: inputStyle,
							onChange: (event) => edit(index, "holidays", event.target.value),
						}),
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
							windows: "",
							weekdays: "",
							holidays: "",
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
			rules: [],
			error: "",
			errorKind: null,
			busy: false,
		};

		function statusFields(body, previous) {
			const rules = Array.isArray(body.rules)
				? body.rules.map((rule) => (rule && typeof rule === "object" ? { ...rule } : rule))
				: (Array.isArray(previous.rules) ? previous.rules : []);
			return {
				status: "ready",
				enabled: body.enabled === true,
				held: typeof body.held === "number" ? body.held : 0,
				pendingResumes: typeof body.pendingResumes === "number" ? body.pendingResumes : 0,
				utcTime: typeof body.utcTime === "string" ? body.utcTime : "",
				nextChange: typeof body.nextChange === "string" ? body.nextChange : null,
				rules,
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
			const saveSchedule = async (payload) => {
				if (disposed) return { ok: false, error: "Peak-hours settings are unavailable." };
				if (state.busy) return { ok: false, error: "Another peak-hours change is already in progress." };
				const id = ++sequence;
				publish({ busy: true, error: "", errorKind: null });
				try {
					const response = await fetchImpl(SCHEDULE_URL, {
						method: "POST",
						headers: { accept: "application/json", "content-type": "application/json" },
						body: JSON.stringify(payload),
					});
					const body = await response.json();
					if (!response.ok || body.ok === false) {
						throw new Error(body && body.error ? body.error : "HTTP " + response.status);
					}
					if (disposed || id !== sequence) return { ok: false, error: "Peak-hours settings changed again." };
					publish({ ...statusFields(body, state), busy: false });
					return { ok: true, error: "" };
				} catch (error) {
					if (disposed || id !== sequence) return { ok: false, error: "Peak-hours settings changed again." };
					const message = errorMessage(error);
					const reconcileId = ++sequence;
					try {
						const body = await fetchStatus();
						if (disposed || reconcileId !== sequence) return { ok: false, error: message };
						publish({ ...statusFields(body, state), busy: false });
					} catch {
						if (!disposed && reconcileId === sequence) publish({ busy: false });
					}
					return { ok: false, error: message };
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
			return { snapshot, subscribe, refresh, toggle, saveSchedule, dispose };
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

		/** Build the schedule API payload for an editor state; returns validity and error key. */
		function editorSchedulePayload(editor) {
			const windows = editor.windows.map((entry) => parseScheduleWindow(entry.start, entry.end));
			const invalidWindow = windows.find((entry) => !entry.valid);
			if (invalidWindow) return { valid: false, error: invalidWindow.error, payload: null };
			const holidays = parseHolidaysText(editor.holidaysText);
			if (!holidays.valid) return { valid: false, error: "editorErrorHolidays", payload: null };
			return {
				valid: true,
				error: "",
				payload: {
					action: "set",
					provider: editor.kind === "shared" ? "" : editor.provider,
					model: editor.kind === "provider" ? "" : editor.model,
					windows: windows.map((entry) => ({ start: entry.startText, end: entry.endText })),
					weekdays: [...editor.weekdays],
					holidays: holidays.holidays,
				},
			};
		}

		/** Build the one-click DeepSeek preset payload for an editor state. */
		function editorPresetPayload(editor) {
			return {
				action: "set",
				provider: editor.kind === "shared" ? "" : editor.provider,
				model: editor.kind === "provider" ? "" : editor.model,
				preset: "deepseek",
			};
		}

		function ruleDisplay(rule, translate) {
			if (!rule) return { label: translate("scheduleSet"), active: false, configured: false };
			const windows = windowsOfRule(rule);
			if (windows.length === 0) return { label: translate("scheduleOff"), active: false, configured: true };
			const range = windowsText(windows);
			const days = weekdayMaskLabel(ruleWeekdays(rule));
			const holidays = ruleHolidays(rule);
			const extras = [];
			if (days !== "") extras.push(days);
			if (holidays.length > 0) extras.push(translate("scheduleHolidays", { count: holidays.length }));
			const label = range + " UTC" + (extras.length > 0 ? " · " + extras.join(" · ") : "");
			return { label, active: true, configured: true, start: windows[0].start, end: windows[0].end, windows, weekdays: ruleWeekdays(rule), holidays };
		}

		const scheduleRowStyle = {
			display: "flex",
			alignItems: "center",
			gap: 8,
			minHeight: 32,
			minWidth: 0,
			padding: "2px 6px",
			borderRadius: "var(--dsw-radius-md)",
		};
		const scheduleNameStyle = {
			flex: "1 1 auto",
			minWidth: 0,
			overflow: "hidden",
			textOverflow: "ellipsis",
			whiteSpace: "nowrap",
			fontSize: 13,
			lineHeight: "18px",
			fontWeight: 500,
			color: "var(--dsw-alias-label-primary)",
		};
		const sectionHeadingStyle = {
			fontSize: 12,
			lineHeight: "16px",
			fontWeight: 600,
			color: "var(--dsw-alias-label-secondary)",
		};

		/**
		 * Scrollable provider/model list inside the dropdown panel. Catalog
		 * loading or failure never hides providers that already have saved rules.
		 */
		function ScheduleList(props) {
			const {
				t,
				tree,
				catalog,
				expanded,
				onToggleExpand,
				onSelect,
				onRetryCatalog,
				disabled,
			} = props;
			const translate = typeof t === "function" ? t : (key) => en[key] ?? key;
			const providers = tree && Array.isArray(tree.providers) ? tree.providers : [];
			const shared = tree && Array.isArray(tree.shared) ? tree.shared : [];
			const catalogStatus = catalog && catalog.status ? catalog.status : "ready";
			const expandedMap = expanded || {};
			const sections = [];

			sections.push(h("p", { key: "hint", style: noteStyle }, translate("panelHint")));

			if (catalogStatus === "loading") {
				sections.push(h("p", { key: "catalog-loading", style: noteStyle, role: "status" }, translate("providersLoading")));
			} else if (catalogStatus === "error") {
				const detail = catalog && catalog.error ? " " + endSentence(catalog.error) : "";
				sections.push(h("div", {
					key: "catalog-error",
					role: "alert",
					style: { display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" },
				},
					h("p", { style: errorStyle }, translate("catalogFailed") + detail),
					h("button", {
						type: "button",
						className: "ph-btn",
						onClick: onRetryCatalog,
					}, translate("retry"))));
			}

			if (providers.length > 0) {
				sections.push(h("div", { key: "providers-heading", style: sectionHeadingStyle }, translate("providersHeading")));
				sections.push(h("div", {
					key: "providers",
					role: "list",
					style: { display: "flex", flexDirection: "column", gap: 2 },
				}, providers.map((provider) => {
					const hasModels = Array.isArray(provider.models) && provider.models.length > 0;
					const isOpen = Boolean(expandedMap[provider.id]);
					const providerDisplay = ruleDisplay(provider.rule, translate);
					const providerKind = !provider.rule ? "set" : (providerDisplay.active ? "activeExact" : "off");
					const providerAria = translate("scheduleEditProviderAria", { provider: provider.label });
					const toggleProvider = () => {
						if (hasModels && !disabled) onToggleExpand(provider.id);
					};
					return h("div", {
						key: provider.id,
						role: "listitem",
						style: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
					},
						h("div", { className: "ph-row", style: scheduleRowStyle },
							hasModels
								? h("button", {
									key: "caret",
									type: "button",
									className: "ph-icon-btn",
									"aria-expanded": isOpen,
									"aria-label": translate(isOpen ? "providerModelsHide" : "providerModelsShow", { provider: provider.label }),
									disabled,
									onClick: toggleProvider,
								}, isOpen ? "▾" : "▸")
								: h("span", { key: "caret", "aria-hidden": "true", style: { width: 22, flex: "0 0 auto" } }),
							h("span", { key: "name", className: "ph-provider-name", style: scheduleNameStyle, title: provider.label }, provider.label),
							h("button", {
								key: "chip",
								type: "button",
								className: "ph-chip",
								"data-kind": providerKind,
								"data-ph-schedule": "provider",
								"aria-label": providerAria,
								title: providerAria,
								disabled,
								onClick: () => {
									if (disabled) return;
									onSelect({
										kind: "provider",
										provider: provider.id,
										providerLabel: provider.label,
										model: "",
										modelLabel: "",
										exactRule: provider.rule,
									});
								},
							}, providerDisplay.label)),
						hasModels && isOpen
							? h("div", {
								role: "group",
								"aria-label": translate("providerModels", { provider: provider.label }),
								style: {
									display: "flex",
									flexDirection: "column",
									gap: 2,
									marginLeft: 16,
									paddingLeft: 10,
									borderLeft: ".5px solid var(--dsw-alias-border-l2)",
								},
							}, provider.models.map((model) => {
								let label;
								let kind;
								if (model.rule) {
									const exact = ruleDisplay(model.rule, translate);
									label = exact.label;
									kind = exact.active ? "activeExact" : "off";
								} else if (model.effectiveRule) {
									const inherited = ruleDisplay(model.effectiveRule, translate);
									const source = translate(model.effectiveSource === "shared" ? "scheduleShared" : "scheduleInherited");
									label = inherited.label + " · " + source;
									kind = inherited.active ? "activeInherited" : "off";
								} else {
									label = translate("scheduleSet");
									kind = "set";
								}
								const modelAria = translate("scheduleEditModelAria", { model: model.label, provider: provider.label });
								return h("div", {
									key: model.id,
									role: "listitem",
									className: "ph-row",
									style: scheduleRowStyle,
								},
									h("span", {
										style: { ...scheduleNameStyle, fontSize: 12, fontWeight: 400 },
										title: model.label,
									}, model.label),
									h("button", {
										type: "button",
										className: "ph-chip",
										"data-kind": kind,
										"data-ph-schedule": "model",
										"aria-label": modelAria,
										title: modelAria,
										disabled,
										onClick: () => {
											if (disabled) return;
											onSelect({
												kind: "model",
												provider: provider.id,
												providerLabel: provider.label,
												model: model.id,
												modelLabel: model.label,
												exactRule: model.rule,
											});
										},
									}, label));
							}))
							: null);
				})));
			}

			if (providers.length === 0 && shared.length === 0 && catalogStatus === "ready") {
				sections.push(h("p", { key: "empty", style: noteStyle }, translate("providersEmpty")));
			}

			if (shared.length > 0) {
				sections.push(h("div", { key: "shared-heading", style: sectionHeadingStyle }, translate("sharedHeading")));
				sections.push(h("p", { key: "shared-hint", style: noteStyle }, translate("sharedHeadingHint")));
				sections.push(h("div", {
					key: "shared",
					role: "list",
					style: { display: "flex", flexDirection: "column", gap: 2 },
				}, shared.map((item) => {
					const display = ruleDisplay(item.rule, translate);
					const kind = display.active ? "activeExact" : "off";
					const sharedAria = translate("scheduleEditSharedAria", { model: item.label });
					return h("div", {
						key: item.id,
						role: "listitem",
						className: "ph-row",
						style: scheduleRowStyle,
					},
						h("span", { style: scheduleNameStyle, title: item.label }, item.label),
						h("button", {
							type: "button",
							className: "ph-chip",
							"data-kind": kind,
							"data-ph-schedule": "shared",
							"aria-label": sharedAria,
							title: sharedAria,
							disabled,
							onClick: () => {
								if (disabled) return;
								onSelect({
									kind: "shared",
									provider: "",
									providerLabel: "",
									model: item.model,
									modelLabel: item.label,
									exactRule: item.rule,
								});
							},
						}, display.label));
				})));
			}

			return h("div", { style: { display: "flex", flexDirection: "column", gap: 10 } }, sections);
		}

		/** Peak-window editor shown inside the panel for one provider/model selector. */
		function ScheduleEditor(props) {
			const {
				t,
				target,
				start,
				end,
				window,
				windows: windowsProp,
				weekdays: weekdaysProp,
				holidays: holidaysProp,
				holidaysText: holidaysTextProp,
				saving,
				error,
				inheritedHint,
				inactiveHint,
				hasExactRule,
				disabled,
				onStartChange,
				onEndChange,
				onWindowChange,
				onAddWindow,
				onRemoveWindow,
				onWeekdayToggle,
				onHolidaysChange,
				onApplyPreset,
				onSave,
				onRemove,
				onBack,
			} = props;
			const translate = typeof t === "function" ? t : (key) => en[key] ?? key;
			const kind = target && target.kind ? target.kind : "provider";
			const modelLabel = target && (target.modelLabel || target.model) ? (target.modelLabel || target.model) : "";
			const providerLabel = target && (target.providerLabel || target.provider) ? (target.providerLabel || target.provider) : "";
			const multi = Array.isArray(windowsProp) || Array.isArray(weekdaysProp) || Array.isArray(holidaysProp);
			const windows = Array.isArray(windowsProp) && windowsProp.length > 0
				? windowsProp
				: [{ start: start ?? "", end: end ?? "" }];
			const parsedWindows = windows.map((entry) => parseScheduleWindow(entry.start, entry.end));
			const invalidWindow = parsedWindows.find((entry) => !entry.valid);
			const days = Array.isArray(weekdaysProp) && weekdaysProp.length > 0 ? weekdaysProp : [...ALL_WEEKDAYS];
			const holidayText = typeof holidaysTextProp === "string"
				? holidaysTextProp
				: (Array.isArray(holidaysProp) ? holidaysProp.join(", ") : "");
			const holidaysParsed = parseHolidaysText(holidayText);
			const holidayList = holidaysParsed.valid ? holidaysParsed.holidays : [];
			let titleKey;
			let subtitleKey;
			if (kind === "shared") {
				titleKey = "editorTargetShared";
				subtitleKey = "editorSharedSubtitle";
			} else if (kind === "model") {
				titleKey = "editorTargetModel";
				subtitleKey = "editorModelSubtitle";
			} else {
				titleKey = "editorTargetProvider";
				subtitleKey = "editorProviderSubtitle";
			}
			const title = translate(titleKey, { model: modelLabel, provider: providerLabel });
			const subtitle = translate(subtitleKey, { model: modelLabel, provider: providerLabel });
			const invalid = Boolean(invalidWindow) || !holidaysParsed.valid;
			const saveDisabled = Boolean(invalid || saving || disabled);
			const shownError = error
				|| (invalidWindow ? translate(invalidWindow.error) : "")
				|| (!holidaysParsed.valid ? translate("editorErrorHolidays") : "");
			const preview = invalid
				? ""
				: multi
					? translate("editorPreviewWindows", {
						windows: windowsText(parsedWindows.map((entry) => ({ start: entry.startText, end: entry.endText }))),
						days: weekdayMaskLabel(days) || translate("everyDay"),
					})
						+ (holidayList.length > 0 ? " " + translate("editorPreviewHolidays", { count: holidayList.length }) : "")
					: translate(window && window.overnight ? "editorPreviewOvernight" : "editorPreview", {
						start: window ? window.startText : "",
						end: window ? window.endText : "",
					});
			const field = (labelKey, value, change, key, extra = {}) => h("label", {
				key,
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 4,
					minWidth: 0,
					fontSize: 12,
					lineHeight: "16px",
					color: "var(--dsw-alias-label-secondary)",
				},
			},
				h("span", null, extra.label ?? translate(labelKey)),
				h("input", {
					type: "text",
					inputMode: "text",
					placeholder: "HH:MM",
					maxLength: 5,
					spellCheck: false,
					autoComplete: "off",
					className: "ph-input",
					value,
					"aria-label": extra.label ?? translate(labelKey),
					disabled: Boolean(saving || disabled),
					autoFocus: Boolean(extra.autoFocus),
					onChange: (event) => change(event.target.value),
				}));
			const changeWindow = (index, part) => (value) => {
				if (typeof onWindowChange === "function") onWindowChange(index, part, value);
				else if (index === 0) {
					if (part === "start" && typeof onStartChange === "function") onStartChange(value);
					if (part === "end" && typeof onEndChange === "function") onEndChange(value);
				}
			};
			const windowInputs = windows.map((entry, index) => {
				const startLabel = index === 0 && !multi ? undefined : translate("editorWindowStart", { index: index + 1 });
				const endLabel = index === 0 && !multi ? undefined : translate("editorWindowEnd", { index: index + 1 });
				return h("div", {
					key: "window-" + index,
					style: { display: "flex", alignItems: "flex-end", gap: 8, minWidth: 0 },
				},
					h("div", { style: { display: "grid", flex: "1 1 auto", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 8, minWidth: 0 } },
						field("peakStart", entry.start, changeWindow(index, "start"), "start-" + index, {
							label: startLabel,
							autoFocus: index === 0,
						}),
						field("peakEnd", entry.end, changeWindow(index, "end"), "end-" + index, {
							label: endLabel,
						})),
					multi && windows.length > 1
						? h("button", {
							type: "button",
							className: "ph-btn",
							"aria-label": translate("editorRemoveWindow", { index: index + 1 }),
							disabled: Boolean(saving || disabled),
							onClick: () => {
								if (typeof onRemoveWindow === "function") onRemoveWindow(index);
							},
						}, "×")
						: null);
			});
			const weekdayButtons = multi
				? h("div", { style: { display: "flex", flexDirection: "column", gap: 6 } },
					h("span", { style: { fontSize: 12, lineHeight: "16px", color: "var(--dsw-alias-label-secondary)" } }, translate("weekdays")),
					h("div", { style: { display: "flex", flexWrap: "wrap", gap: 4 } },
						ALL_WEEKDAYS.map((day) => h("button", {
							key: "weekday-" + day,
							type: "button",
							className: "ph-btn",
							"aria-pressed": days.includes(day),
							"aria-label": translate("editorWeekdayAria", { day: WEEKDAY_LABELS[day - 1] }),
							disabled: Boolean(saving || disabled),
							onClick: () => {
								if (typeof onWeekdayToggle === "function") onWeekdayToggle(day);
							},
						}, WEEKDAY_LABELS[day - 1]))),
					h("p", { style: noteStyle }, translate("windowColumnsHint")))
				: null;
			const holidayField = multi
				? h("label", {
					style: {
						display: "flex",
						flexDirection: "column",
						gap: 4,
						minWidth: 0,
						fontSize: 12,
						lineHeight: "16px",
						color: "var(--dsw-alias-label-secondary)",
					},
				},
					h("span", null, translate("editorHolidays")),
					h("input", {
						type: "text",
						inputMode: "text",
						placeholder: translate("editorHolidaysPlaceholder"),
						spellCheck: false,
						autoComplete: "off",
						className: "ph-input",
						value: holidayText,
						"aria-label": translate("editorHolidays"),
						disabled: Boolean(saving || disabled),
						onChange: (event) => {
							if (typeof onHolidaysChange === "function") onHolidaysChange(event.target.value);
						},
					}))
				: null;

			return h("div", { style: { display: "flex", flexDirection: "column", gap: 12, padding: "12px 14px 14px" } },
				h("div", { style: { display: "flex", alignItems: "flex-start", gap: 8 } },
					h("button", {
						type: "button",
						className: "ph-btn",
						disabled: Boolean(saving),
						onClick: onBack,
					}, translate("editorBack")),
					h("div", { style: { minWidth: 0, flex: "1 1 auto", display: "flex", flexDirection: "column", gap: 2 } },
						h("div", { style: { fontSize: 13, lineHeight: "18px", fontWeight: 600, color: "var(--dsw-alias-label-primary)" } }, title),
						h("p", { style: noteStyle }, subtitle))),
				inactiveHint ? h("p", { style: noteStyle }, inactiveHint) : null,
				inheritedHint ? h("p", { style: noteStyle }, inheritedHint) : null,
				h("div", { style: { display: "flex", flexDirection: "column", gap: 8 } }, windowInputs),
				multi
					? h("button", {
						type: "button",
						className: "ph-btn",
						disabled: Boolean(saving || disabled),
						onClick: () => {
							if (typeof onAddWindow === "function") onAddWindow();
						},
					}, translate("editorAddWindow"))
					: null,
				weekdayButtons,
				holidayField,
				h("p", { style: noteStyle }, translate("editorHint")),
				typeof onApplyPreset === "function"
					? h("div", { style: { display: "flex", flexDirection: "column", gap: 4 } },
						h("button", {
							type: "button",
							className: "ph-btn",
							disabled: Boolean(saving || disabled),
							onClick: () => onApplyPreset(),
						}, translate("editorPresetDeepSeek")),
						h("p", { style: noteStyle }, translate("editorPresetHint")))
					: null,
				preview
					? h("p", {
						style: { ...noteStyle, color: "var(--dsw-alias-label-secondary)" },
						"aria-live": "polite",
					}, preview)
					: null,
				shownError ? h("p", { style: errorStyle, role: "alert" }, shownError) : null,
				h("div", { style: { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" } },
					h("button", {
						type: "button",
						className: "ph-btn ph-btn-primary",
						disabled: saveDisabled,
						onClick: onSave,
					}, saving ? translate("saving") : translate("editorSave")),
					hasExactRule
						? h("button", {
							type: "button",
							className: "ph-btn ph-btn-danger",
							disabled: Boolean(saving || disabled),
							onClick: onRemove,
						}, translate("editorRemove"))
						: null),
				hasExactRule ? h("p", { style: noteStyle }, translate("editorRemoveHint")) : null);
		}

		/** Dropdown panel body: global switch, error recovery, provider list, or editor. */
		function PeakHoursPanel(props) {
			const { t, store, remote, snapshot, position, panelRef, onClose } = props;
			const translate = typeof t === "function" ? t : (key) => en[key] ?? key;
			const state = snapshot || initialStatus;
			const [catalog, retryCatalog] = useCatalog(remote);
			const [expanded, setExpanded] = React.useState({});
			const [editor, setEditor] = React.useState(null);
			const [saving, setSaving] = React.useState(false);
			const [editorError, setEditorError] = React.useState("");
			const aliveRef = React.useRef(true);
			React.useEffect(() => {
				aliveRef.current = true;
				return () => {
					aliveRef.current = false;
				};
			}, []);

			const rules = Array.isArray(state.rules) ? state.rules : [];
			const groups = catalog && catalog.status === "ready" && Array.isArray(catalog.groups) ? catalog.groups : [];
			const tree = buildProviderTree(groups, rules);
			const ready = state.status === "ready";
			const busy = Boolean(state.busy);
			const controlsDisabled = busy || !ready;
			const toggleDisabled = !store || busy || !ready;
			const nextTime = utcClock(state.nextChange);
			const errorText = state.error
				? (state.errorKind === "toggle" ? translate("buttonToggleError") : translate("buttonError"))
					+ " " + endSentence(state.error)
				: (state.status === "error" ? translate("buttonError") : "");
			const geometry = position || panelGeometry(null);

			const openEditor = (selection) => {
				const provider = selection.provider || "";
				const model = selection.model || "";
				const exact = findRule(rules, provider, model);
				let source = exact;
				if (!source && selection.kind === "model") {
					source = findRule(rules, "", model) || findRule(rules, provider, "");
				}
				const seed = editorStateFrom(source);
				setEditorError("");
				setSaving(false);
				setEditor({
					kind: selection.kind,
					provider: selection.provider,
					providerLabel: selection.providerLabel,
					model: selection.model,
					modelLabel: selection.modelLabel,
					windows: seed.windows,
					weekdays: seed.weekdays,
					holidaysText: seed.holidays.join(", "),
				});
			};
			const closeEditor = () => {
				if (saving) return;
				setEditor(null);
				setEditorError("");
			};
			const changeWindow = (index, part, value) => {
				setEditorError("");
				setEditor((current) => {
					if (!current) return current;
					const windows = current.windows.map((entry, i) => (i === index ? { ...entry, [part]: value } : entry));
					return { ...current, windows };
				});
			};
			const addWindow = () => {
				setEditorError("");
				setEditor((current) => (current
					? { ...current, windows: [...current.windows, { start: "", end: "" }] }
					: current));
			};
			const removeWindow = (index) => {
				setEditorError("");
				setEditor((current) => {
					if (!current || current.windows.length <= 1) return current;
					return { ...current, windows: current.windows.filter((entry, i) => i !== index) };
				});
			};
			const toggleWeekday = (day) => {
				setEditorError("");
				setEditor((current) => {
					if (!current) return current;
					const has = current.weekdays.includes(day);
					const next = has ? current.weekdays.filter((value) => value !== day) : [...current.weekdays, day];
					if (next.length === 0) return current;
					return { ...current, weekdays: next.sort((a, b) => a - b) };
				});
			};
			const changeHolidays = (value) => {
				setEditorError("");
				setEditor((current) => (current ? { ...current, holidaysText: value } : current));
			};
			const saveEditor = async () => {
				if (!editor || saving || !store) return;
				const built = editorSchedulePayload(editor);
				if (!built.valid) return;
				setSaving(true);
				setEditorError("");
				const result = await store.saveSchedule(built.payload);
				if (!aliveRef.current) return;
				setSaving(false);
				if (result.ok) {
					setEditor(null);
					setEditorError("");
				} else {
					setEditorError(translate("editorSaveFailed") + (result.error ? " " + endSentence(result.error) : ""));
				}
			};
			const applyPreset = async () => {
				if (!editor || saving || !store) return;
				setSaving(true);
				setEditorError("");
				const result = await store.saveSchedule(editorPresetPayload(editor));
				if (!aliveRef.current) return;
				setSaving(false);
				if (result.ok) {
					setEditor(null);
					setEditorError("");
				} else {
					setEditorError(translate("editorSaveFailed") + (result.error ? " " + endSentence(result.error) : ""));
				}
			};
			const removeRule = async () => {
				if (!editor || saving || !store) return;
				setSaving(true);
				setEditorError("");
				const result = await store.saveSchedule({
					action: "remove",
					provider: editor.kind === "shared" ? "" : editor.provider,
					model: editor.kind === "provider" ? "" : editor.model,
				});
				if (!aliveRef.current) return;
				setSaving(false);
				if (result.ok) {
					setEditor(null);
					setEditorError("");
				} else {
					setEditorError(translate("editorRemoveFailed") + (result.error ? " " + endSentence(result.error) : ""));
				}
			};
			const toggle = () => {
				if (!store || toggleDisabled) return;
				void store.toggle();
			};
			const retry = () => {
				if (!store || busy) return;
				void store.refresh();
			};

			let body;
			if (editor) {
				const parsedWindows = editor.windows.map((entry) => parseScheduleWindow(entry.start, entry.end));
				const exactRule = findRule(rules, editor.provider || "", editor.model || "");
				const hasExactRule = Boolean(exactRule);
				const holidayState = parseHolidaysText(editor.holidaysText);
				let inheritedHint = "";
				if (editor.kind === "model" && !exactRule) {
					const sharedRule = findRule(rules, "", editor.model || "");
					const providerRule = findRule(rules, editor.provider || "", "");
					const inheritedRule = sharedRule || providerRule;
					if (inheritedRule) {
						const inheritedWindows = windowsOfRule(inheritedRule);
						if (inheritedWindows.length > 0) {
							const label = windowsText(inheritedWindows);
							inheritedHint = sharedRule
								? translate("editorInheritedSharedWide", { windows: label })
								: translate("editorInheritedProviderWide", { provider: editor.providerLabel, windows: label });
						}
					}
				}
				const inactiveHint = exactRule && windowsOfRule(exactRule).length === 0 ? translate("editorInactiveHint") : "";
				const firstWindow = parsedWindows[0];
				const error = !holidayState.valid
					? translate("editorErrorHolidays")
					: (firstWindow && firstWindow.valid ? editorError : (firstWindow ? translate(firstWindow.error) : ""));
				body = h(ScheduleEditor, {
					key: "editor",
					t,
					target: {
						kind: editor.kind,
						provider: editor.provider,
						providerLabel: editor.providerLabel,
						model: editor.model,
						modelLabel: editor.modelLabel,
					},
					start: editor.windows[0] ? editor.windows[0].start : "",
					end: editor.windows[0] ? editor.windows[0].end : "",
					window: firstWindow || { valid: false, error: "editorErrorRequired", start: "", end: "" },
					windows: editor.windows,
					weekdays: editor.weekdays,
					holidaysText: editor.holidaysText,
					saving,
					error,
					inheritedHint,
					inactiveHint,
					hasExactRule,
					disabled: controlsDisabled,
					onWindowChange: changeWindow,
					onAddWindow: addWindow,
					onRemoveWindow: removeWindow,
					onWeekdayToggle: toggleWeekday,
					onHolidaysChange: changeHolidays,
					onApplyPreset: applyPreset,
					onSave: saveEditor,
					onRemove: removeRule,
					onBack: closeEditor,
				});
			} else {
				body = h(ScheduleList, {
					key: "list",
					t,
					tree,
					catalog,
					expanded,
					onToggleExpand: (id) => setExpanded((current) => ({ ...current, [id]: !current[id] })),
					onSelect: openEditor,
					onRetryCatalog: retryCatalog,
					disabled: controlsDisabled,
				});
			}

			return h("div", {
				ref: panelRef,
				id: "peak-hours-panel",
				role: "dialog",
				"aria-modal": "false",
				"aria-label": translate("panelTitle"),
				className: "ph-panel",
				style: {
					position: "fixed",
					left: geometry.left,
					bottom: geometry.bottom,
					width: geometry.width,
					maxHeight: geometry.maxHeight,
					zIndex: 1000,
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
				},
			},
				h("div", {
					style: {
						display: "flex",
						flexDirection: "column",
						gap: 10,
						padding: "12px 14px",
						borderBottom: "1px solid var(--dsw-alias-border-l2)",
						flex: "0 0 auto",
					},
				},
					h("div", { style: { display: "flex", alignItems: "flex-start", gap: 8 } },
						h("div", { style: { minWidth: 0, flex: "1 1 auto", display: "flex", flexDirection: "column", gap: 2 } },
							h("h2", { style: { fontSize: 14, lineHeight: "20px", fontWeight: 600, color: "var(--dsw-alias-label-primary)" } }, translate("panelTitle")),
							h("p", { style: noteStyle }, translate("panelSubtitle"))),
						h("button", {
							type: "button",
							className: "ph-btn",
							"aria-label": translate("panelClose"),
							title: translate("panelClose"),
							style: { width: 28, padding: 0, fontSize: 16, lineHeight: "1" },
							onClick: () => {
								if (typeof onClose === "function") onClose();
							},
						}, "×")),
					h("p", { style: noteStyle },
						translate("panelNow", { time: state.utcTime || "--:--" })
							+ (nextTime ? " " + translate("buttonNextChange", { time: nextTime }) : "")),
					h("div", {
						style: {
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							gap: 10,
							padding: "8px 10px",
							borderRadius: "var(--dsw-radius-md)",
							background: "var(--dsw-alias-bg-layer-3)",
							border: ".5px solid var(--dsw-alias-border-l2)",
						},
					},
						h("div", { style: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 } },
							h("span", {
								style: { fontSize: 12, lineHeight: "16px", fontWeight: 600, color: "var(--dsw-alias-label-primary)" },
							}, translate("globalToggleLabel")),
							h("span", { style: { ...noteStyle, fontSize: 11, lineHeight: "15px" } }, translate("globalToggleHint"))),
						h("button", {
							type: "button",
							className: "ph-switch",
							role: "switch",
							"aria-checked": state.enabled === true,
							"aria-label": translate("globalToggleLabel"),
							disabled: toggleDisabled,
							onClick: toggle,
						}, h("span", { className: "ph-switch-knob", "aria-hidden": "true" }))),
					errorText
						? h("div", {
							style: {
								display: "flex",
								alignItems: "flex-start",
								justifyContent: "space-between",
								gap: 8,
							},
						},
							h("p", { style: errorStyle, role: "alert" }, errorText),
							h("button", {
								type: "button",
								className: "ph-btn",
								disabled: busy,
								onClick: retry,
							}, translate("retry")))
						: null),
				h("div", {
					style: {
						flex: "1 1 auto",
						minHeight: 0,
						overflowY: "auto",
						padding: editor ? 0 : "10px 12px 12px",
					},
				}, body));
		}

		/**
		 * Sidebar footer action. The host hands it only `wide`; `t` comes from the
		 * registration's locale namespace and `store`/`remote` are bound by
		 * apply(). Clicking opens the dropdown panel instead of toggling directly.
		 */
		function PeakHoursButton(props) {
			const { t, wide, store, remote } = props;
			const translate = typeof t === "function" ? t : (key) => en[key] ?? key;
			const isWide = wide !== false;
			const [snapshot, setSnapshot] = React.useState(store ? store.snapshot() : { ...initialStatus });
			const [hover, setHover] = React.useState(false);
			const [focused, setFocused] = React.useState(false);
			const [open, setOpen] = React.useState(false);
			const [viewport, setViewport] = React.useState(null);
			const triggerRef = React.useRef(null);
			const panelRef = React.useRef(null);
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
			React.useEffect(() => {
				if (!open) return undefined;
				if (typeof document === "undefined") return undefined;
				const onPointerDown = (event) => {
					const target = event.target;
					const trigger = triggerRef.current;
					const panel = panelRef.current;
					if (trigger && typeof trigger.contains === "function" && trigger.contains(target)) return;
					if (panel && typeof panel.contains === "function" && panel.contains(target)) return;
					setOpen(false);
				};
				const onKeyDown = (event) => {
					if (!event || event.key !== "Escape") return;
					if (typeof event.preventDefault === "function") event.preventDefault();
					setOpen(false);
					const trigger = triggerRef.current;
					if (trigger && typeof trigger.focus === "function") trigger.focus();
				};
				const onResize = () => {
					if (typeof window === "undefined") return;
					setViewport({ width: window.innerWidth, height: window.innerHeight });
				};
				document.addEventListener("pointerdown", onPointerDown);
				document.addEventListener("keydown", onKeyDown);
				if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
					window.addEventListener("resize", onResize);
				}
				return () => {
					document.removeEventListener("pointerdown", onPointerDown);
					document.removeEventListener("keydown", onKeyDown);
					if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
						window.removeEventListener("resize", onResize);
					}
				};
			}, [open]);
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
				background: (hover || open) && !disabled ? "var(--dsw-alias-interactive-bg-hover)" : "transparent",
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
			const trigger = h("button", {
				ref: triggerRef,
				type: "button",
				style,
				"aria-label": translate("buttonAria") + ": " + stateLabel,
				"aria-haspopup": "dialog",
				"aria-expanded": open,
				"aria-controls": "peak-hours-panel",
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
					setOpen((current) => !current);
					if (!snapshot.busy) void store.refresh();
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
					}, stateLabel),
						h("span", {
							"aria-hidden": "true",
							style: {
								flex: "0 0 auto",
								display: "inline-flex",
								alignItems: "center",
								justifyContent: "center",
								width: 16,
								height: 16,
								color: labelColor,
								transform: open ? "rotate(180deg)" : "none",
								transition: "transform 120ms ease",
							},
						}, h("svg", {
							viewBox: "0 0 12 12",
							width: 12,
							height: 12,
							"aria-hidden": "true",
							focusable: "false",
						}, h("path", {
							d: "M2.5 4.5 6 8l3.5-3.5",
							fill: "none",
							stroke: "currentColor",
							strokeWidth: 1.4,
							strokeLinecap: "round",
							strokeLinejoin: "round",
						}))))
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
			const geometry = open
				? panelGeometry(
					triggerRef.current,
					viewport ? viewport.width : (typeof window !== "undefined" ? window.innerWidth : undefined),
					viewport ? viewport.height : (typeof window !== "undefined" ? window.innerHeight : undefined),
				)
				: null;
			return h(React.Fragment, null,
				h("style", null, PANEL_CSS),
				trigger,
				open && store
					? h(PeakHoursPanel, {
						key: "panel",
						t: translate,
						store,
						remote,
						snapshot,
						position: geometry,
						panelRef,
						onClose: () => {
							setOpen(false);
							const element = triggerRef.current;
							if (element && typeof element.focus === "function") element.focus();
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
			}, (props) => h(PeakHoursButton, { ...props, store, remote: ctx.remote })));
		}

		module.exports.name = "dsh-peak-hours-client";
		module.exports.NS = NS;
		module.exports.KEY = KEY;
		module.exports.STATUS_URL = STATUS_URL;
		module.exports.TOGGLE_URL = TOGGLE_URL;
		module.exports.SCHEDULE_URL = SCHEDULE_URL;
		module.exports.inject = inject;
		module.exports.apply = apply;
		module.exports.draftFrom = draftFrom;
		module.exports.draftErrors = draftErrors;
		module.exports.parseScheduleWindow = parseScheduleWindow;
		module.exports.parseWindowListText = parseWindowListText;
		module.exports.parseWeekdaysText = parseWeekdaysText;
		module.exports.parseHolidaysText = parseHolidaysText;
		module.exports.weekdayMaskLabel = weekdayMaskLabel;
		module.exports.editorStateFrom = editorStateFrom;
		module.exports.editorSchedulePayload = editorSchedulePayload;
		module.exports.editorPresetPayload = editorPresetPayload;
		module.exports.windowsOfRule = windowsOfRule;
		module.exports.buildProviderTree = buildProviderTree;
		module.exports.panelGeometry = panelGeometry;
		module.exports.providerChoices = providerChoices;
		module.exports.modelChoices = modelChoices;
		module.exports.loadCatalog = loadCatalog;
		module.exports.rulesToOps = rulesToOps;
		module.exports.saveRules = saveRules;
		module.exports.utcClock = utcClock;
		module.exports.createStatusStore = createStatusStore;
		module.exports.RulesPage = RulesPage;
		module.exports.ScheduleList = ScheduleList;
		module.exports.ScheduleEditor = ScheduleEditor;
		module.exports.PeakHoursPanel = PeakHoursPanel;
		module.exports.PeakHoursButton = PeakHoursButton;
		return module.exports;
	},
});
