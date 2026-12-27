import React, { useState } from "react";
import {
	basisPointsFromPercent,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { CONFIG_SETTING_VALUE_LABELS_RU } from "@dental/shared/settings";
import { z } from "zod";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSelect,
	DenteSwitch,
} from "../../../components/ui/index.js";

const COMMISSION_MODEL_OPTIONS = [
	{ value: "none", label: "Без комиссии" },
	{ value: "fixed_per_visit", label: "Фикс за визит" },
	{ value: "percent_first_visit", label: "Процент с первого визита" },
] as const;

const COMMISSION_MODEL_LABEL_BY_VALUE: Readonly<Record<string, string>> = {
	none: "Без комиссии",
	fixed_per_visit: "Фикс за визит",
	percent_first_visit: "Процент с первого визита",
};

const KPI_PRESET_FIELDS: readonly {
	readonly key: "chair_occupancy" | "rebooking" | "plan_execution";
	readonly labelRu: string;
}[] = [
	{ key: "chair_occupancy", labelRu: "Загрузка кресел (%)" },
	{ key: "rebooking", labelRu: "Повторная запись (%)" },
	{ key: "plan_execution", labelRu: "Выполнение планов (%)" },
];

const GENERIC_FIELD_LABELS_RU: Readonly<Record<string, string>> = {
	isEnabled: "Включено",
	clinicExternalId: "Идентификатор клиники",
	orgSlug: "Короткий код организации",
	autoConfirmBookings: "Автоподтверждение записей",
	yandexBusinessPaidContract: "Платный контракт Яндекс Бизнеса",
	commissionModel: "Модель комиссии",
	commissionKopecks: "Комиссия (коп.)",
	commissionBps: "Комиссия (б.п.)",
	slotHorizonDays: "Горизонт записи (дн)",
	lastAuthStatus: "Статус подключения",
	webhookUrl: "Адрес уведомлений",
	healthProbeUrl: "Адрес проверки связи",
	chair_occupancy: "Загрузка кресел",
	rebooking: "Повторная запись",
	plan_execution: "Выполнение планов",
};

export function isRecordObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAggregatorSetting(
	settingKey: string,
	value: unknown,
): boolean {
	if (settingKey.startsWith("integrations.aggregators.")) return true;
	if (!isRecordObject(value)) return false;
	return (
		"isEnabled" in value &&
		"clinicExternalId" in value &&
		"commissionModel" in value
	);
}

function isKpiPresetsSetting(settingKey: string, value: unknown): boolean {
	if (settingKey === "clinic.kpi.target_norm_presets") return true;
	if (!isRecordObject(value)) return false;
	return (
		"chair_occupancy" in value &&
		"rebooking" in value &&
		"plan_execution" in value
	);
}

function isYandexChannel(settingKey: string, value: Record<string, unknown>): boolean {
	return settingKey.endsWith(".yandex_maps") || value.channel === "yandex_maps";
}

function formatBpsAsPercentText(bps: number): string {
	const safe = Number.isFinite(bps) && bps > 0 ? Math.trunc(bps) : 0;
	const whole = Math.floor(safe / 100);
	const frac = safe % 100;
	if (frac === 0) return String(whole);
	return `${whole}.${String(frac).padStart(2, "0").replace(/0+$/, "")}`;
}

function parseStrictNonNegativeDecimal(raw: string): number | null {
	const normalized = raw.trim().replace(/\s+/g, "").replace(",", ".");
	if (normalized.length === 0) return 0;
	if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
	const num = Number(normalized);
	if (!Number.isFinite(num) || num < 0) return null;
	return num;
}

export function summarizeObjectSettingValue(value: unknown): string {
	if (!isRecordObject(value)) return "Не задано";
	const parts: string[] = [];
	if (typeof value.isEnabled === "boolean") {
		parts.push(value.isEnabled ? "Включено" : "Выключено");
	}
	if (typeof value.clinicExternalId === "string" && value.clinicExternalId.trim().length > 0) {
		parts.push(`Код: ${value.clinicExternalId.trim()}`);
	}
	if (typeof value.slotHorizonDays === "number" && Number.isFinite(value.slotHorizonDays)) {
		parts.push(`Горизонт: ${value.slotHorizonDays} дн.`);
	}
	if (typeof value.commissionModel === "string" && value.commissionModel !== "none") {
		parts.push(
			COMMISSION_MODEL_LABEL_BY_VALUE[value.commissionModel] ??
				CONFIG_SETTING_VALUE_LABELS_RU[value.commissionModel] ??
				"Комиссия задана",
		);
	}
	if (typeof value.lastAuthStatus === "string") {
		parts.push(
			CONFIG_SETTING_VALUE_LABELS_RU[value.lastAuthStatus] ?? "Статус задан",
		);
	}
	if (
		Array.isArray(value.chair_occupancy) &&
		Array.isArray(value.rebooking) &&
		Array.isArray(value.plan_execution)
	) {
		return `Загрузка ${value.chair_occupancy[0]}–${value.chair_occupancy[1]}% · Повтор ${value.rebooking[0]}–${value.rebooking[1]}%`;
	}
	if (parts.length > 0) return parts.join(" · ");
	const keysCount = Object.keys(value).length;
	return keysCount > 0 ? `Параметры (${keysCount})` : "Пусто";
}

export interface AggregatorDraftState {
	readonly isEnabled: boolean;
	readonly clinicExternalId: string;
	readonly autoConfirmBookings: boolean;
	readonly yandexBusinessPaidContract: boolean;
	readonly commissionModel: "none" | "fixed_per_visit" | "percent_first_visit";
	readonly commissionRubInput: string;
	readonly commissionPercentInput: string;
	readonly slotHorizonDaysInput: string;
}

function readCommissionModel(
	raw: unknown,
): "none" | "fixed_per_visit" | "percent_first_visit" {
	if (raw === "fixed_per_visit" || raw === "percent_first_visit") return raw;
	return "none";
}

export function buildAggregatorDraft(value: unknown): AggregatorDraftState {
	const rec = isRecordObject(value) ? value : {};
	const commissionKop =
		typeof rec.commissionKopecks === "number" ? rec.commissionKopecks : 0;
	const commissionBps =
		typeof rec.commissionBps === "number" ? rec.commissionBps : 0;
	const horizon =
		typeof rec.slotHorizonDays === "number" && Number.isFinite(rec.slotHorizonDays)
			? Math.trunc(rec.slotHorizonDays)
			: 14;
	return {
		isEnabled: Boolean(rec.isEnabled),
		clinicExternalId:
			typeof rec.clinicExternalId === "string" ? rec.clinicExternalId : "",
		autoConfirmBookings:
			typeof rec.autoConfirmBookings === "boolean"
				? rec.autoConfirmBookings
				: true,
		yandexBusinessPaidContract: Boolean(rec.yandexBusinessPaidContract),
		commissionModel: readCommissionModel(rec.commissionModel),
		commissionRubInput:
			Number.isFinite(commissionKop) && commissionKop > 0
				? String(kopecksToRubles(Math.trunc(commissionKop))).replace(".", ",")
				: "0",
		commissionPercentInput: formatBpsAsPercentText(commissionBps),
		slotHorizonDaysInput: String(horizon),
	};
}

export function validateAndBuildAggregatorObject(
	baseValue: unknown,
	draft: AggregatorDraftState,
	schema: z.ZodTypeAny,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string } {
	const base = isRecordObject(baseValue) ? baseValue : {};
	const trimmedHorizon = draft.slotHorizonDaysInput.trim();
	const horizonNum = Number(trimmedHorizon);
	if (!/^\d+$/.test(trimmedHorizon) || !Number.isInteger(horizonNum) || horizonNum < 1 || horizonNum > 90) {
		return {
			ok: false,
			error: "Горизонт записи должен быть целым числом от 1 до 90 дней.",
		};
	}

	let commissionKopecks =
		typeof base.commissionKopecks === "number" ? base.commissionKopecks : 0;
	let commissionBps =
		typeof base.commissionBps === "number" ? base.commissionBps : 0;

	if (draft.commissionModel === "fixed_per_visit") {
		const parsedRub = parseStrictNonNegativeDecimal(draft.commissionRubInput);
		if (parsedRub === null) {
			return {
				ok: false,
				error: "Укажите сумму комиссии цифрами, не более двух знаков после запятой (например, 500 или 350,50).",
			};
		}
		commissionKopecks = rublesToKopecks(parsedRub);
		commissionBps = 0;
	} else if (draft.commissionModel === "percent_first_visit") {
		const parsedPct = parseStrictNonNegativeDecimal(draft.commissionPercentInput);
		if (parsedPct === null || parsedPct > 100) {
			return {
				ok: false,
				error: "Укажите процент комиссии от 0 до 100 (например, 10 или 12,5).",
			};
		}
		commissionBps = basisPointsFromPercent(parsedPct);
		commissionKopecks = 0;
	} else {
		commissionKopecks = 0;
		commissionBps = 0;
	}

	// Preserve all existing keys (including orgSlug, webhookUrl, lastAuthStatus, or unknown keys)
	const candidate: Record<string, unknown> = {
		...base,
		isEnabled: draft.isEnabled,
		clinicExternalId: draft.clinicExternalId.trim(),
		autoConfirmBookings: draft.autoConfirmBookings,
		yandexBusinessPaidContract: draft.yandexBusinessPaidContract,
		commissionModel: draft.commissionModel,
		commissionKopecks,
		commissionBps,
		slotHorizonDays: horizonNum,
	};

	const parsed = schema.safeParse(candidate);
	if (!parsed.success) {
		const firstIssue = parsed.error.issues[0];
		return {
			ok: false,
			error: firstIssue?.message || "Проверьте заполненные поля и повторите сохранение.",
		};
	}
	return { ok: true, value: parsed.data };
}

function buildGenericLabel(fieldKey: string): string {
	return GENERIC_FIELD_LABELS_RU[fieldKey] ?? "Дополнительный параметр";
}

function validateAndBuildGenericObject(
	baseValue: Record<string, unknown>,
	draftMap: Readonly<Record<string, string | boolean>>,
	schema: z.ZodTypeAny,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string } {
	const candidate: Record<string, unknown> = { ...baseValue };
	for (const [key, origVal] of Object.entries(baseValue)) {
		const nextVal = draftMap[key];
		if (typeof origVal === "boolean" && typeof nextVal === "boolean") {
			candidate[key] = nextVal;
		} else if (typeof origVal === "number" && typeof nextVal === "string") {
			const parsed = Number(nextVal.trim().replace(",", "."));
			if (!Number.isFinite(parsed)) {
				return {
					ok: false,
					error: `Поле «${buildGenericLabel(key)}» должно быть числом.`,
				};
			}
			candidate[key] = parsed;
		} else if (typeof origVal === "string" && typeof nextVal === "string") {
			candidate[key] = nextVal;
		}
	}
	const parsed = schema.safeParse(candidate);
	if (!parsed.success) {
		const firstIssue = parsed.error.issues[0];
		return {
			ok: false,
			error: firstIssue?.message || "Проверьте заполненные поля и повторите сохранение.",
		};
	}
	return { ok: true, value: parsed.data };
}

function buildGenericDraftMap(value: Record<string, unknown>): Record<string, string | boolean> {
	const result: Record<string, string | boolean> = {};
	for (const [key, val] of Object.entries(value)) {
		if (typeof val === "boolean") {
			result[key] = val;
		} else if (typeof val === "number") {
			result[key] = String(val);
		} else if (typeof val === "string") {
			result[key] = val;
		}
	}
	return result;
}

function buildKpiDraft(value: unknown): Record<string, readonly [string, string]> {
	const rec = isRecordObject(value) ? value : {};
	const next: Record<string, readonly [string, string]> = {};
	for (const field of KPI_PRESET_FIELDS) {
		const tuple = rec[field.key];
		if (Array.isArray(tuple) && tuple.length >= 2) {
			next[field.key] = [String(tuple[0] ?? 65), String(tuple[1] ?? 85)];
		} else {
			next[field.key] = ["65", "85"];
		}
	}
	return next;
}

export interface SettingsObjectFieldEditorProps {
	readonly settingKey: string;
	readonly titleRu: string;
	readonly value: unknown;
	readonly schema: z.ZodTypeAny;
	readonly externalError?: string | undefined;
	readonly hasDirtySaveBar?: boolean | undefined;
	readonly defaultExpanded?: boolean | undefined;
	readonly onExpandedChange?: ((expanded: boolean) => void) | undefined;
	readonly onApply: (nextValue: unknown) => void;
}

export const SettingsObjectFieldEditor: React.FC<SettingsObjectFieldEditorProps> = ({
	settingKey,
	titleRu,
	value,
	schema,
	externalError,
	hasDirtySaveBar = false,
	defaultExpanded = false,
	onExpandedChange,
	onApply,
}) => {
	const [isExpanded, setIsExpanded] = useState(defaultExpanded);
	const [aggDraft, setAggDraft] = useState<AggregatorDraftState>(() =>
		buildAggregatorDraft(value),
	);
	const [kpiDraft, setKpiDraft] = useState<Record<string, readonly [string, string]>>(() =>
		buildKpiDraft(value),
	);
	const [genericDraft, setGenericDraft] = useState<Record<string, string | boolean>>(() =>
		buildGenericDraftMap(isRecordObject(value) ? value : {}),
	);
	const [localError, setLocalError] = useState<string | null>(null);

	const baseRec = isRecordObject(value) ? value : {};
	const isAggregator = isAggregatorSetting(settingKey, value);
	const isKpiPresets = !isAggregator && isKpiPresetsSetting(settingKey, value);
	const showYandexContract = isAggregator && isYandexChannel(settingKey, baseRec);

	const setExpanded = (next: boolean) => {
		setIsExpanded(next);
		onExpandedChange?.(next);
	};

	const resetDrafts = () => {
		setAggDraft(buildAggregatorDraft(value));
		setKpiDraft(buildKpiDraft(value));
		setGenericDraft(buildGenericDraftMap(baseRec));
		setLocalError(null);
	};

	const handleToggle = () => {
		if (!isExpanded) {
			resetDrafts();
		}
		setExpanded(!isExpanded);
	};

	const handleCancel = () => {
		resetDrafts();
		setExpanded(false);
	};

	const handleApply = () => {
		let result:
			| { readonly ok: true; readonly value: unknown }
			| { readonly ok: false; readonly error: string };

		if (isAggregator) {
			result = validateAndBuildAggregatorObject(value, aggDraft, schema);
		} else if (isKpiPresets) {
			const candidate: Record<string, unknown> = { ...baseRec };
			for (const field of KPI_PRESET_FIELDS) {
				const pair = kpiDraft[field.key] ?? ["65", "85"];
				const minNum = Number(pair[0].trim().replace(",", "."));
				const maxNum = Number(pair[1].trim().replace(",", "."));
				if (!Number.isFinite(minNum) || !Number.isFinite(maxNum)) {
					setLocalError(`Укажите числовые границы для «${field.labelRu}».`);
					return;
				}
				candidate[field.key] = [minNum, maxNum];
			}
			const parsed = schema.safeParse(candidate);
			if (!parsed.success) {
				setLocalError(
					parsed.error.issues[0]?.message ||
						"Проверьте границы целевых показателей.",
				);
				return;
			}
			result = { ok: true, value: parsed.data };
		} else {
			result = validateAndBuildGenericObject(baseRec, genericDraft, schema);
		}

		if (!result.ok) {
			setLocalError(result.error);
			return;
		}
		setLocalError(null);
		onApply(result.value);
		showToast(`Параметры «${titleRu}» обновлены`, "success");
		setExpanded(false);
	};

	const summaryText = summarizeObjectSettingValue(value);
	const enabledFlag = typeof baseRec.isEnabled === "boolean" ? baseRec.isEnabled : null;
	const displayedError = localError ?? externalError;

	return (
		<div
			className={isExpanded ? "w-full space-y-3" : "w-full sm:w-auto sm:min-w-[260px] space-y-2"}
			data-testid={`setting-object-${settingKey}`}
		>
			<div className="flex flex-wrap items-center sm:justify-end justify-between gap-2">
				<DenteBadge tone={enabledFlag === true ? "success" : "neutral"}>
					{summaryText}
				</DenteBadge>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleToggle}
					data-testid={`setting-object-toggle-${settingKey}`}
					className="max-md:min-h-[44px]"
				>
					{isExpanded ? "Свернуть" : "Настроить"}
				</DenteButton>
			</div>

			{externalError && !isExpanded ? (
				<p role="alert" className="m-0 text-xs font-medium text-[var(--bad-fg)]">
					{externalError}
				</p>
			) : null}

			{isExpanded ? (
				<div
					className="w-full rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 sm:p-4 space-y-3"
					data-testid={`setting-object-form-${settingKey}`}
				>
					{isAggregator ? (
						<div className="space-y-3">
							<DenteSwitch
								checked={aggDraft.isEnabled}
								onCheckedChange={(checked) => {
									setAggDraft((prev) => ({ ...prev, isEnabled: checked }));
									if (localError) setLocalError(null);
								}}
								label="Приём записей включён"
								testId={`setting-agg-enabled-${settingKey}`}
								size="sm"
							/>

							<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
								<DenteInput
									label="Идентификатор клиники"
									placeholder="Например, 1234567890"
									value={aggDraft.clinicExternalId}
									onChange={(e) => {
										setAggDraft((prev) => ({
											...prev,
											clinicExternalId: e.target.value,
										}));
										if (localError) setLocalError(null);
									}}
									data-testid={`setting-agg-external-id-${settingKey}`}
									className="max-md:min-h-[44px]"
								/>
								<DenteInput
									type="number"
									min={1}
									max={90}
									label="Горизонт записи (дн)"
									value={aggDraft.slotHorizonDaysInput}
									onChange={(e) => {
										setAggDraft((prev) => ({
											...prev,
											slotHorizonDaysInput: e.target.value,
										}));
										if (localError) setLocalError(null);
									}}
									data-testid={`setting-agg-horizon-${settingKey}`}
									className="max-md:min-h-[44px]"
								/>
							</div>

							<DenteSwitch
								checked={aggDraft.autoConfirmBookings}
								onCheckedChange={(checked) => {
									setAggDraft((prev) => ({
										...prev,
										autoConfirmBookings: checked,
									}));
									if (localError) setLocalError(null);
								}}
								label="Автоподтверждение записей"
								testId={`setting-agg-autoconfirm-${settingKey}`}
								size="sm"
							/>

							{showYandexContract ? (
								<DenteSwitch
									checked={aggDraft.yandexBusinessPaidContract}
									onCheckedChange={(checked) => {
										setAggDraft((prev) => ({
											...prev,
											yandexBusinessPaidContract: checked,
										}));
										if (localError) setLocalError(null);
									}}
									label="Платный контракт Яндекс Бизнеса"
									testId={`setting-agg-yandex-contract-${settingKey}`}
									size="sm"
								/>
							) : null}

							<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
								<DenteSelect
									label="Модель комиссии"
									ariaLabel="Модель комиссии"
									value={aggDraft.commissionModel}
									onChange={(val) => {
										setAggDraft((prev) => ({
											...prev,
											commissionModel: readCommissionModel(val),
										}));
										if (localError) setLocalError(null);
									}}
									options={COMMISSION_MODEL_OPTIONS.map((opt) => ({
										value: opt.value,
										label: opt.label,
									}))}
									testId={`setting-agg-commission-model-${settingKey}`}
								/>

								{aggDraft.commissionModel === "fixed_per_visit" ? (
									<DenteInput
										type="text"
										inputMode="decimal"
										label="Сумма комиссии (₽)"
										placeholder="500,00"
										value={aggDraft.commissionRubInput}
										onChange={(e) => {
											setAggDraft((prev) => ({
												...prev,
												commissionRubInput: e.target.value,
											}));
											if (localError) setLocalError(null);
										}}
										data-testid={`setting-agg-commission-rub-${settingKey}`}
										className="max-md:min-h-[44px]"
									/>
								) : aggDraft.commissionModel === "percent_first_visit" ? (
									<DenteInput
										type="text"
										inputMode="decimal"
										label="Процент комиссии (%)"
										placeholder="10"
										value={aggDraft.commissionPercentInput}
										onChange={(e) => {
											setAggDraft((prev) => ({
												...prev,
												commissionPercentInput: e.target.value,
											}));
											if (localError) setLocalError(null);
										}}
										data-testid={`setting-agg-commission-pct-${settingKey}`}
										className="max-md:min-h-[44px]"
									/>
								) : null}
							</div>
						</div>
					) : isKpiPresets ? (
						<div className="space-y-3">
							{KPI_PRESET_FIELDS.map((field) => {
								const pair = kpiDraft[field.key] ?? ["65", "85"];
								return (
									<div
										key={field.key}
										className="grid grid-cols-1 sm:grid-cols-[1fr_100px_100px] gap-2 items-center"
									>
										<span className="text-sm font-medium text-[var(--ink)]">
											{field.labelRu}
										</span>
										<DenteInput
											type="number"
											min={0}
											max={100}
											aria-label={`${field.labelRu}: минимум`}
											value={pair[0]}
											onChange={(e) => {
												const val = e.target.value;
												setKpiDraft((prev) => ({
													...prev,
													[field.key]: [val, pair[1]],
												}));
												if (localError) setLocalError(null);
											}}
											className="max-md:min-h-[44px]"
										/>
										<DenteInput
											type="number"
											min={0}
											max={100}
											aria-label={`${field.labelRu}: максимум`}
											value={pair[1]}
											onChange={(e) => {
												const val = e.target.value;
												setKpiDraft((prev) => ({
													...prev,
													[field.key]: [pair[0], val],
												}));
												if (localError) setLocalError(null);
											}}
											className="max-md:min-h-[44px]"
										/>
									</div>
								);
							})}
						</div>
					) : (
						<div className="space-y-2.5">
							{Object.entries(baseRec).map(([fieldKey, origVal]) => {
								const labelRu = buildGenericLabel(fieldKey);
								if (typeof origVal === "boolean") {
									return (
										<DenteSwitch
											key={fieldKey}
											checked={Boolean(genericDraft[fieldKey])}
											onCheckedChange={(checked) => {
												setGenericDraft((prev) => ({
													...prev,
													[fieldKey]: checked,
												}));
												if (localError) setLocalError(null);
											}}
											label={labelRu}
											size="sm"
										/>
									);
								}
								if (typeof origVal === "number" || typeof origVal === "string") {
									const rawVal = genericDraft[fieldKey];
									return (
										<DenteInput
											key={fieldKey}
											type={typeof origVal === "number" ? "number" : "text"}
											label={labelRu}
											value={typeof rawVal === "string" ? rawVal : String(origVal)}
											onChange={(e) => {
												const next = e.target.value;
												setGenericDraft((prev) => ({
													...prev,
													[fieldKey]: next,
												}));
												if (localError) setLocalError(null);
											}}
											className="max-md:min-h-[44px]"
										/>
									);
								}
								return (
									<div
										key={fieldKey}
										className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]"
									>
										<span>{labelRu}</span>
										<DenteBadge tone="neutral">
											{Array.isArray(origVal)
												? `Список (${origVal.length})`
												: "Сохраняется автоматически"}
										</DenteBadge>
									</div>
								);
							})}
						</div>
					)}

					{displayedError ? (
						<p
							role="alert"
							data-testid={`setting-object-error-${settingKey}`}
							className="m-0 text-xs font-medium text-[var(--bad-fg)]"
						>
							{displayedError}
						</p>
					) : null}

					<div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleCancel}
							data-testid={`setting-object-cancel-${settingKey}`}
							className="max-md:min-h-[44px]"
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant={hasDirtySaveBar ? "secondary" : "primary"}
							size="md"
							onClick={handleApply}
							data-testid={`setting-object-apply-${settingKey}`}
							className="max-md:min-h-[44px]"
						>
							Применить
						</DenteButton>
					</div>
				</div>
			) : null}
		</div>
	);
};
