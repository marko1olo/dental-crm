import { AlertTriangle, BellRing, Check, Clock, RefreshCw } from "lucide-react";
import React, { useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { DenteButton, DenteCard, DenteInput, DenteSegmented, DenteSelect } from "../../../../components/ui";
import { build24hTimeOptions } from "../../../../components/ui/timeOptions";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../../../lib/safeLocalStorage";
import { clientLogger } from "../../../../services/logging/clientLogger";

export interface ReminderCadenceSettings {
	readonly reminder24hEnabled: boolean;
	readonly reminder2hEnabled: boolean;
	readonly preferredChannel: "telegram" | "whatsapp" | "sms";
	readonly quietHoursStart: string;
	readonly quietHoursEnd: string;
	readonly recallDaysAfterHygiene: number;
	readonly postOpCheckupHours: number;
}

export const DEFAULT_REMINDER_CADENCE: ReminderCadenceSettings = {
	reminder24hEnabled: true,
	reminder2hEnabled: true,
	preferredChannel: "telegram",
	quietHoursStart: "21:00",
	quietHoursEnd: "09:00",
	recallDaysAfterHygiene: 180,
	postOpCheckupHours: 24,
};

const STORAGE_KEY = "dente_reminder_cadence_v1";

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseMinutesOfDay(hhmm: string): number | null {
	const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
	if (!match) return null;
	const h = Number(match[1]);
	const m = Number(match[2]);
	if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
	return h * 60 + m;
}

/**
 * Correctly evaluates whether a 24-hour time `HH:MM` falls inside quiet hours,
 * including overnight windows that cross midnight (e.g. `21:00` – `09:00`: `03:00` is quiet, `14:00` is active).
 */
export function isTimeInsideQuietHours(
	timeHHMM: string,
	quietHoursStart: string,
	quietHoursEnd: string,
): boolean {
	const current = parseMinutesOfDay(timeHHMM);
	const start = parseMinutesOfDay(quietHoursStart);
	const end = parseMinutesOfDay(quietHoursEnd);
	if (current === null || start === null || end === null || start === end) {
		return false;
	}
	if (start < end) {
		return current >= start && current < end;
	}
	// Overnight window crossing midnight (e.g. 21:00 -> 09:00)
	return current >= start || current < end;
}

function parseReminderChannel(
	value: unknown,
): ReminderCadenceSettings["preferredChannel"] {
	return value === "telegram" || value === "whatsapp" || value === "sms"
		? value
		: DEFAULT_REMINDER_CADENCE.preferredChannel;
}

const MAX_RECALL_DAYS = 730;
const MAX_POST_OP_HOURS = 720;
const MIN_RECALL_DAYS = 1;
const MIN_POST_OP_HOURS = 1;

export const QUIET_HOURS_EQUAL_WARNING =
	"Время начала и конца совпадает — укажите интервал, например 21:00–09:00.";

export interface ReminderCadenceLoadResult {
	readonly settings: ReminderCadenceSettings;
	readonly warnings: readonly string[];
}

function parseBoundedIntWithWarning(
	value: unknown,
	fallback: number,
	min: number,
	max: number,
	fieldLabel: string,
	unit: string,
): { readonly value: number; readonly warning: string | null } {
	if (value === undefined) {
		return { value: fallback, warning: null };
	}
	if (
		typeof value === "number" &&
		Number.isFinite(value) &&
		Number.isInteger(value) &&
		value >= min &&
		value <= max
	) {
		return { value, warning: null };
	}
	return {
		value: fallback,
		warning: `${fieldLabel} должно быть целым числом от ${min} до ${max} ${unit} — восстановлено ${fallback} ${unit}.`,
	};
}

function parseBoundedIntInput(
	raw: string,
	min: number,
	max: number,
	unit: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: string } {
	const trimmed = raw.trim();
	if (trimmed === "") {
		return { ok: false, error: `Укажите целое число от ${min} до ${max} ${unit}.` };
	}
	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < min || parsed > max) {
		return { ok: false, error: `Укажите целое число от ${min} до ${max} ${unit}.` };
	}
	return { ok: true, value: parsed };
}

export function loadInitialCadenceWithWarnings(): ReminderCadenceLoadResult {
	try {
		const raw = safeLocalStorageGetItem(STORAGE_KEY);
		if (!raw) {
			return { settings: DEFAULT_REMINDER_CADENCE, warnings: [] };
		}
		const parsed: unknown = JSON.parse(raw);
		if (!isPlainRecord(parsed)) {
			clientLogger.warn("[ReminderCadencePanel] Saved reminder cadence has unexpected format", {
				reason: "not_plain_object",
			});
			return {
				settings: DEFAULT_REMINDER_CADENCE,
				warnings: [
					"Сохранённые настройки напоминаний имеют неверный формат — показаны стандартные значения.",
				],
			};
		}

		const warnings: string[] = [];
		const invalidFields: string[] = [];

		let reminder24hEnabled = DEFAULT_REMINDER_CADENCE.reminder24hEnabled;
		if (parsed.reminder24hEnabled !== undefined) {
			if (typeof parsed.reminder24hEnabled === "boolean") {
				reminder24hEnabled = parsed.reminder24hEnabled;
			} else {
				invalidFields.push("reminder24hEnabled");
				warnings.push(
					"Параметр «За 24 часа до приёма» имел неверный формат — восстановлено стандартное значение.",
				);
			}
		}

		let reminder2hEnabled = DEFAULT_REMINDER_CADENCE.reminder2hEnabled;
		if (parsed.reminder2hEnabled !== undefined) {
			if (typeof parsed.reminder2hEnabled === "boolean") {
				reminder2hEnabled = parsed.reminder2hEnabled;
			} else {
				invalidFields.push("reminder2hEnabled");
				warnings.push(
					"Параметр «За 2 часа до приёма» имел неверный формат — восстановлено стандартное значение.",
				);
			}
		}

		let preferredChannel = DEFAULT_REMINDER_CADENCE.preferredChannel;
		if (parsed.preferredChannel !== undefined) {
			if (
				parsed.preferredChannel === "telegram" ||
				parsed.preferredChannel === "whatsapp" ||
				parsed.preferredChannel === "sms"
			) {
				preferredChannel = parseReminderChannel(parsed.preferredChannel);
			} else {
				invalidFields.push("preferredChannel");
				warnings.push("Неизвестный канал отправки — восстановлен Telegram.");
			}
		}

		let quietHoursStart = DEFAULT_REMINDER_CADENCE.quietHoursStart;
		if (parsed.quietHoursStart !== undefined) {
			if (typeof parsed.quietHoursStart === "string" && TIME_HHMM_RE.test(parsed.quietHoursStart)) {
				quietHoursStart = parsed.quietHoursStart;
			} else {
				invalidFields.push("quietHoursStart");
				warnings.push(
					`Некорректное время начала тихих часов — восстановлено ${DEFAULT_REMINDER_CADENCE.quietHoursStart}.`,
				);
			}
		}

		let quietHoursEnd = DEFAULT_REMINDER_CADENCE.quietHoursEnd;
		if (parsed.quietHoursEnd !== undefined) {
			if (typeof parsed.quietHoursEnd === "string" && TIME_HHMM_RE.test(parsed.quietHoursEnd)) {
				quietHoursEnd = parsed.quietHoursEnd;
			} else {
				invalidFields.push("quietHoursEnd");
				warnings.push(
					`Некорректное время окончания тихих часов — восстановлено ${DEFAULT_REMINDER_CADENCE.quietHoursEnd}.`,
				);
			}
		}

		// Совпавшие границы тихих часов (напр. 22:00–22:00) не сбрасываем молча после F5,
		// а сохраняем и показываем явное inline-предупреждение, чтобы не терять выбор администратора.
		if (quietHoursStart === quietHoursEnd) {
			warnings.push(QUIET_HOURS_EQUAL_WARNING);
		}

		const recallResult = parseBoundedIntWithWarning(
			parsed.recallDaysAfterHygiene,
			DEFAULT_REMINDER_CADENCE.recallDaysAfterHygiene,
			MIN_RECALL_DAYS,
			MAX_RECALL_DAYS,
			"Значение интервала профосмотра",
			"дн.",
		);
		if (recallResult.warning) {
			invalidFields.push("recallDaysAfterHygiene");
			warnings.push(recallResult.warning);
		}

		const postOpResult = parseBoundedIntWithWarning(
			parsed.postOpCheckupHours,
			DEFAULT_REMINDER_CADENCE.postOpCheckupHours,
			MIN_POST_OP_HOURS,
			MAX_POST_OP_HOURS,
			"Значение интервала контроля после лечения",
			"ч",
		);
		if (postOpResult.warning) {
			invalidFields.push("postOpCheckupHours");
			warnings.push(postOpResult.warning);
		}

		if (invalidFields.length > 0) {
			clientLogger.warn("[ReminderCadencePanel] Sanitized invalid saved reminder cadence fields", {
				invalidFields,
				warningCount: invalidFields.length,
			});
		}

		return {
			settings: {
				reminder24hEnabled,
				reminder2hEnabled,
				preferredChannel,
				quietHoursStart,
				quietHoursEnd,
				recallDaysAfterHygiene: recallResult.value,
				postOpCheckupHours: postOpResult.value,
			},
			warnings,
		};
	} catch (err: unknown) {
		clientLogger.warn("[ReminderCadencePanel] Failed to parse saved reminder cadence", {
			errorName: err instanceof Error ? err.name : typeof err,
		});
		return {
			settings: DEFAULT_REMINDER_CADENCE,
			warnings: [
				"Не удалось прочитать сохранённые настройки напоминаний — показаны стандартные значения.",
			],
		};
	}
}

export function loadInitialCadence(): ReminderCadenceSettings {
	return loadInitialCadenceWithWarnings().settings;
}

export function mapCadenceKeyToRegistryUpdate<K extends keyof ReminderCadenceSettings>(
	key: K,
	value: ReminderCadenceSettings[K],
): { readonly registryKey: string; readonly value: unknown } | null {
	if (key === "reminder24hEnabled") {
		return { registryKey: "integrations.reminders.pre_visit_24h_enabled", value };
	}
	if (key === "reminder2hEnabled") {
		return { registryKey: "integrations.reminders.pre_visit_2h_enabled", value };
	}
	if (key === "quietHoursStart" && typeof value === "string" && TIME_HHMM_RE.test(value)) {
		return { registryKey: "integrations.reminders.quiet_hours_start", value };
	}
	if (key === "quietHoursEnd" && typeof value === "string" && TIME_HHMM_RE.test(value)) {
		return { registryKey: "integrations.reminders.quiet_hours_end", value };
	}
	return null;
}

export interface ReminderCadencePanelProps {
	readonly onChangeRegistryValue?: ((key: string, value: unknown) => void) | undefined;
}

export const ReminderCadencePanel: React.FC<ReminderCadencePanelProps> = ({
	onChangeRegistryValue,
}) => {
	const [initialLoad] = useState<ReminderCadenceLoadResult>(loadInitialCadenceWithWarnings);
	const [cadence, setCadence] = useState<ReminderCadenceSettings>(initialLoad.settings);
	const [storageWarnings, setStorageWarnings] = useState<readonly string[]>(() =>
		initialLoad.warnings.filter((warning) => warning !== QUIET_HOURS_EQUAL_WARNING),
	);
	const [recallInput, setRecallInput] = useState<string>(() =>
		String(initialLoad.settings.recallDaysAfterHygiene),
	);
	const [postOpInput, setPostOpInput] = useState<string>(() =>
		String(initialLoad.settings.postOpCheckupHours),
	);
	const [recallError, setRecallError] = useState<string | null>(null);
	const [postOpError, setPostOpError] = useState<string | null>(null);
	const [justSaved, setJustSaved] = useState(false);

	const hasEmptyQuietTime =
		cadence.quietHoursStart.trim() === "" || cadence.quietHoursEnd.trim() === "";
	const isQuietWindowEqual =
		!hasEmptyQuietTime && cadence.quietHoursStart === cadence.quietHoursEnd;

	useEffect(() => {
		if (!justSaved) return;
		const timer = setTimeout(() => setJustSaved(false), 1800);
		return () => clearTimeout(timer);
	}, [justSaved]);

	const patchCadence = <K extends keyof ReminderCadenceSettings>(
		key: K,
		value: ReminderCadenceSettings[K],
	) => {
		setCadence((prev) => {
			const next = { ...prev, [key]: value };
			safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(next));
			return next;
		});
		const registryUpdate = mapCadenceKeyToRegistryUpdate(key, value);
		if (registryUpdate) {
			onChangeRegistryValue?.(registryUpdate.registryKey, registryUpdate.value);
		}
		setJustSaved(true);
	};

	const handleReset = () => {
		setCadence(DEFAULT_REMINDER_CADENCE);
		setRecallInput(String(DEFAULT_REMINDER_CADENCE.recallDaysAfterHygiene));
		setPostOpInput(String(DEFAULT_REMINDER_CADENCE.postOpCheckupHours));
		setRecallError(null);
		setPostOpError(null);
		setStorageWarnings([]);
		safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(DEFAULT_REMINDER_CADENCE));
		showToast("Расписание уведомлений сброшено к стандартному", "info");
	};

	return (
		<div className="space-y-4" data-testid="reminder-cadence-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<BellRing className="w-5 h-5 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
						<div>
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Каденция автоматических напоминаний пациентам
							</h4>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Своевременные уведомления перед приёмом, забота после лечения и профилактические приглашения.
							</p>
						</div>
					</div>
					<div className="flex items-center gap-2 shrink-0">
						{justSaved ? (
							<span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary-text)]">
								<Check className="w-3.5 h-3.5" aria-hidden="true" />
								Сохранено
							</span>
						) : null}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleReset}
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Сбросить</span>
						</DenteButton>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteButton
						type="button"
						variant="secondary"
						multiline={true}
						aria-pressed={cadence.reminder24hEnabled}
						onClick={() => patchCadence("reminder24hEnabled", !cadence.reminder24hEnabled)}
						className={[
							"h-auto min-h-[44px] w-full p-3 rounded-xl text-left flex-col items-start",
							cadence.reminder24hEnabled
								? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
								: "bg-[var(--paper-soft)]",
						].join(" ")}
					>
						<span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							{cadence.reminder24hEnabled ? <Check className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" /> : null}
							<span>За 24 часа до приёма</span>
						</span>
						<span className="block text-xs font-normal text-[var(--ink-muted)] mt-0.5">
							Основное подтверждение визита с кнопками переноса или подтверждения.
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						multiline={true}
						aria-pressed={cadence.reminder2hEnabled}
						onClick={() => patchCadence("reminder2hEnabled", !cadence.reminder2hEnabled)}
						className={[
							"h-auto min-h-[44px] w-full p-3 rounded-xl text-left flex-col items-start",
							cadence.reminder2hEnabled
								? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
								: "bg-[var(--paper-soft)]",
						].join(" ")}
					>
						<span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							{cadence.reminder2hEnabled ? <Check className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" /> : null}
							<span>За 2 часа до приёма</span>
						</span>
						<span className="block text-xs font-normal text-[var(--ink-muted)] mt-0.5">
							Напоминание со схемой проезда и номером кабинета.
						</span>
					</DenteButton>
				</div>

				<div className="space-y-1.5" role="group" aria-label="Приоритетный канал отправки">
					<span className="block mb-1.5 text-xs font-medium text-[var(--ink-muted)]">
						Приоритетный канал отправки
					</span>
					<DenteSegmented
						ariaLabel="Приоритетный канал отправки"
						value={cadence.preferredChannel}
						onChange={(val) => {
							if (val === "telegram" || val === "whatsapp" || val === "sms") {
								patchCadence("preferredChannel", val);
							}
						}}
						options={[
							{ value: "telegram", label: "Telegram" },
							{ value: "whatsapp", label: "WhatsApp" },
							{ value: "sms", label: "SMS" },
						]}
					/>
				</div>

				{storageWarnings.length > 0 ? (
					<div
						role="status"
						data-testid="reminder-cadence-storage-warnings"
						className="flex items-start gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--ink)]"
					>
						<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
						<ul className="m-0 p-0 list-none space-y-1">
							{storageWarnings.map((warning) => (
								<li key={warning}>{warning}</li>
							))}
						</ul>
					</div>
				) : null}

				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
					<div className="space-y-1">
						<span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-muted)]">
							<Clock className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Тишина с (24ч)</span>
						</span>
						<input type="hidden" name="quietHoursStart" value={cadence.quietHoursStart} readOnly />
						<DenteSelect
							ariaLabel="Тишина с (24-часовой формат)"
							testId="cadence-quiet-hours-start"
							value={cadence.quietHoursStart}
							onChange={(val) => patchCadence("quietHoursStart", val)}
							options={build24hTimeOptions(cadence.quietHoursStart)}
						/>
					</div>
					<div className="space-y-1">
						<span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-muted)]">
							<Clock className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Тишина до (24ч)</span>
						</span>
						<input type="hidden" name="quietHoursEnd" value={cadence.quietHoursEnd} readOnly />
						<DenteSelect
							ariaLabel="Тишина до (24-часовой формат)"
							testId="cadence-quiet-hours-end"
							value={cadence.quietHoursEnd}
							onChange={(val) => patchCadence("quietHoursEnd", val)}
							options={build24hTimeOptions(cadence.quietHoursEnd)}
						/>
					</div>
					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Профосмотр (дней)
						</span>
						<DenteInput
							type="number"
							min={MIN_RECALL_DAYS}
							max={MAX_RECALL_DAYS}
							step={1}
							value={recallInput}
							error={recallError ?? undefined}
							onChange={(e) => {
								const raw = e.target.value;
								setRecallInput(raw);
								const validation = parseBoundedIntInput(
									raw,
									MIN_RECALL_DAYS,
									MAX_RECALL_DAYS,
									"дн.",
								);
								if (validation.ok) {
									setRecallError(null);
									patchCadence("recallDaysAfterHygiene", validation.value);
								} else {
									setRecallError(validation.error);
								}
							}}
							className="max-sm:min-h-[44px]"
						/>
					</label>
					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Контроль после лечения (ч)
						</span>
						<DenteInput
							type="number"
							min={MIN_POST_OP_HOURS}
							max={MAX_POST_OP_HOURS}
							step={1}
							value={postOpInput}
							error={postOpError ?? undefined}
							onChange={(e) => {
								const raw = e.target.value;
								setPostOpInput(raw);
								const validation = parseBoundedIntInput(
									raw,
									MIN_POST_OP_HOURS,
									MAX_POST_OP_HOURS,
									"ч",
								);
								if (validation.ok) {
									setPostOpError(null);
									patchCadence("postOpCheckupHours", validation.value);
								} else {
									setPostOpError(validation.error);
								}
							}}
							className="max-sm:min-h-[44px]"
						/>
					</label>
				</div>

				{isQuietWindowEqual ? (
					<div
						role="alert"
						data-testid="reminder-cadence-quiet-hours-warning"
						className="flex items-start gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--ink)]"
					>
						<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
						<span>{QUIET_HOURS_EQUAL_WARNING}</span>
					</div>
				) : hasEmptyQuietTime ? (
					<div
						role="alert"
						data-testid="reminder-cadence-quiet-hours-warning"
						className="flex items-start gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--ink)]"
					>
						<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
						<span>Укажите время начала и окончания тихих часов.</span>
					</div>
				) : null}
			</DenteCard>
		</div>
	);
};
