import React, { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Copy, Lock } from "lucide-react";
import {
	SETTINGS_REGISTRY,
	type SettingDefinition,
	type SettingScopeType,
	type SettingsSectionId,
} from "@dental/shared/settings";
import { z } from "zod";
import { showToast } from "../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSegmented,
	DenteSelect,
	DenteSwitch,
} from "../../../components/ui/index.js";
import {
	ClinicSecretVaultInput,
	inferSecretProviderGroup,
} from "../shared/index.js";
import { SettingInheritanceBadge } from "./SettingsScopeSelector.js";
import {
	filterRegistryForSection,
	type SettingsVisibilityContext,
} from "./types.js";
import type { EffectiveSettingEntryDto } from "./useSettingsV2.js";

const ENUM_LABELS_RU: Readonly<Record<string, string>> = {
	light: "Светлая",
	dark: "Тёмная",
	system: "Как в системе",
	compact: "Компактная",
	comfortable: "Обычная",
	shift: "Смена",
	schedule: "Расписание",
	patients: "Пациенты",
	pipeline: "Планы лечения",
	finance: "Финансы",
	"dd.MM.yyyy": "ДД.ММ.ГГГГ",
	"yyyy-MM-dd": "ГГГГ-ММ-ДД",
	solo_doctor: "Соло-врач (1 кресло)",
	one_chair: "Кабинет (1 кресло)",
	small_clinic: "Клиника (2–5 кресел)",
	network_clinic: "Сеть клиник",
	permanent: "Постоянный",
	mixed: "Сменный",
	primary: "Молочный",
	standard_ambulatory: "Стандартный амбулаторный",
	simplified_ambulatory: "Упрощённый",
	implant_extended: "Расширенный (хирургия)",
	usn_income: "УСН Доходы (6%)",
	usn_income_expense: "УСН Доходы минус расходы (15%)",
	psn: "Патентная система",
	osn: "Общая система (ОСН)",
	platforma_ofd: "Платформа ОФД",
	taxcom: "Такском",
	sbis: "СБИС",
	first_ofd: "Первый ОФД",
	kontur_ofd: "Контур.ОФД",
	v1_2: "Формат 1.2 (маркировка)",
	v1_05: "Формат 1.05",
	clinic_absorbs: "За счёт клиники",
	shared_proportional: "Пропорционально",
	doctor_absorbs: "За счёт врача",
	proportional_paid: "Пропорционально оплате",
	after_full_settlement: "После полной оплаты",
	immediate_full: "Сразу полностью",
	server_host: "Главный сервер клиники",
	client_workstation: "Рабочее место",
	kiosk: "Инфокиоск",
	lounge_display: "Экран ожидания",
	second_monitor: "Второй монитор пациента",
	auto: "Автоматически",
	force_low_spec: "Облегчённый режим",
	force_full: "Максимальное качество",
	none: "Не подключено",
	atol: "АТОЛ",
	shtrih_m: "Штрих-М",
	evotor: "Эвотор",
	tcp: "По сети (TCP)",
	usb: "USB",
	com: "COM-порт",
	ez3d: "Vatech Ez3D",
	romexis: "Planmeca Romexis",
	sidexis: "Sirona Sidexis",
	cs3d: "Carestream 3D",
	custom: "Свой просмотрщик",
	sms_ru: "SMS.RU",
	smsc: "SMSC",
	uis: "UIS",
	mango: "Mango Office",
	zadarma: "Zadarma",
	asterisk: "Asterisk",
	disabled: "Отключён",
	rf_only: "Только РФ и локально",
	anonymized_cloud: "Обезличенное облако",
	gemini: "Облачный ассистент (основной)",
	yandexgpt: "YandexGPT",
	gigachat: "GigaChat",
	openai: "OpenAI",
	groq: "Groq",
	ollama: "Локальная модель (ПК)",
	server_managed: "Ключ клиники",
	custom_byok: "Собственный ключ",
	gemini_live: "Потоковая диктовка (основная)",
	yandex_speechkit: "Яндекс Диктовка",
	whisper_local: "Локальная диктовка (ПК)",
	browser_fallback: "Браузерное распознавание",
	standard: "Стандартное",
	high: "Повышенное",
	drill_filter: "Фильтр турбины кабинета",
	confirm_all: "Всегда спрашивать",
	balanced: "Сбалансированный",
	autonomous: "Автономный",
	manual: "Вручную",
	after_shift: "После закрытия смены",
	daily: "Ежедневно",
	yandex_disk: "Яндекс Диск",
	s3_ru: "Облачное хранилище S3",
	shadow: "Теневой",
	semi_auto: "С подтверждением",
	full_auto: "Полный автопилот",
};

const WEEKDAY_PILLS: readonly { readonly day: number; readonly label: string }[] = [
	{ day: 1, label: "Пн" },
	{ day: 2, label: "Вт" },
	{ day: 3, label: "Ср" },
	{ day: 4, label: "Чт" },
	{ day: 5, label: "Пт" },
	{ day: 6, label: "Сб" },
	{ day: 0, label: "Вс" },
];

function extractEnumOptions(schema: z.ZodTypeAny): readonly string[] | null {
	if (schema instanceof z.ZodEnum) {
		return schema.options.map((v) => String(v));
	}
	if (schema instanceof z.ZodUnion) {
		const options: unknown[] = schema._def.options;
		if (options.every((opt) => opt instanceof z.ZodLiteral)) {
			return options.map((opt) => String(Reflect.get(opt, "value")));
		}
	}
	return null;
}

export interface SettingsRegistryFieldListProps {
	readonly sectionId: SettingsSectionId;
	readonly visibility: SettingsVisibilityContext;
	readonly scopeType: SettingScopeType;
	readonly highlightedKey: string | null;
	readonly getEffectiveEntry: (key: string) => EffectiveSettingEntryDto;
	readonly onChangeValue: (key: string, value: unknown) => void;
	readonly onResetToInherited: (key: string) => void;
	readonly showItAdminMeta?: boolean | undefined;
	readonly keysFilter?: ((def: SettingDefinition) => boolean) | undefined;
	readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
}

export const SettingsRegistryFieldList: React.FC<SettingsRegistryFieldListProps> = ({
	sectionId,
	visibility,
	scopeType,
	highlightedKey,
	getEffectiveEntry,
	onChangeValue,
	onResetToInherited,
	showItAdminMeta = false,
	keysFilter,
	fieldErrors,
}) => {
	const [showPowerUser, setShowPowerUser] = useState(false);

	const sectionDefs = useMemo(() => {
		const filtered = filterRegistryForSection(
			SETTINGS_REGISTRY,
			sectionId,
			visibility,
		);
		return keysFilter ? filtered.filter(keysFilter) : filtered;
	}, [sectionId, visibility, keysFilter]);

	const primaryDefs = useMemo(
		() => sectionDefs.filter((d) => d.tier === "basic" || d.tier === "guided"),
		[sectionDefs],
	);
	const powerDefs = useMemo(
		() =>
			sectionDefs.filter(
				(d) => d.tier === "power_user" || d.tier === "it_admin",
			),
		[sectionDefs],
	);

	const hasHighlightedPower = useMemo(
		() =>
			Boolean(
				highlightedKey &&
					powerDefs.some((d) => d.key === highlightedKey),
			),
		[highlightedKey, powerDefs],
	);

	if (sectionDefs.length === 0) {
		return null;
	}

	const renderFieldCard = (def: SettingDefinition) => {
		const entry = getEffectiveEntry(def.key);
		const isHighlighted = highlightedKey === def.key;
		const enumValues = extractEnumOptions(def.schema);
		const isNumberLiteralEnum =
			enumValues !== null &&
			def.schema instanceof z.ZodUnion;
		const hasLongEnumOption =
			enumValues !== null &&
			enumValues.some((opt) => (ENUM_LABELS_RU[opt] ?? opt).length > 13);
		const currentVal = entry.value ?? def.defaultValue;

		const handleCopyKey = () => {
			void copyToClinicClipboard(def.key).then((ok) => {
				if (ok) {
					showToast(`Ключ скопирован: ${def.key}`, "info");
				} else {
					showToast("Не удалось скопировать ключ параметра", "error");
				}
			});
		};

		return (
			<div
				key={def.key}
				data-setting-key={def.key}
				data-highlighted={isHighlighted ? "true" : undefined}
				className={[
					"rounded-xl border p-3 sm:p-4 transition-all duration-300 min-w-0",
					isHighlighted
						? "border-[var(--primary)] bg-[var(--teal-surface)] ring-2 ring-[var(--primary)]/40"
						: "border-[var(--line)] bg-[var(--paper)]",
				].join(" ")}
			>
				<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 sm:gap-3">
					<div className="min-w-0 flex-1 space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
								{def.titleRu}
							</h3>
							{def.isSecret ? (
								<DenteBadge
									tone="warning"
									icon={<Lock className="w-3 h-3" />}
								>
									Секрет
								</DenteBadge>
							) : null}
							{scopeType !== "org" &&
							entry.effectiveScope === scopeType &&
							def.allowedScopes.includes(scopeType) ? (
								<SettingInheritanceBadge
									activeScope={scopeType}
									effectiveScope={entry.effectiveScope}
									allowedScopes={def.allowedScopes}
									onReset={() => onResetToInherited(def.key)}
								/>
							) : null}
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
							{def.descriptionRu}
						</p>
						{def.impactWarningRu ? (
							<p className="m-0 mt-1 text-xs text-[var(--warn-fg)] flex items-center gap-1.5">
								<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								<span>{def.impactWarningRu}</span>
							</p>
						) : null}
						{fieldErrors?.[def.key] &&
						(def.schema instanceof z.ZodBoolean ||
							(enumValues !== null && enumValues.length <= 3) ||
							def.schema instanceof z.ZodArray) ? (
							<p
								role="alert"
								data-testid={`setting-error-${def.key}`}
								className="m-0 mt-1 text-xs font-medium text-[var(--bad-fg)]"
							>
								{fieldErrors[def.key]}
							</p>
						) : null}
						{showItAdminMeta ? (
							<div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono text-[var(--ink-muted)]">
								<span>{def.key}</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={handleCopyKey}
									title="Скопировать ключ параметра"
									leftIcon={<Copy className="w-3 h-3" aria-hidden="true" />}
								>
									Копировать
								</DenteButton>
							</div>
						) : null}
					</div>

					<div
						className={
							def.isSecret
								? "shrink-0 max-w-full w-full sm:w-[360px]"
								: "shrink-0 max-w-full w-full sm:w-auto sm:min-w-[220px] flex items-center sm:justify-end"
						}
					>
						{def.schema instanceof z.ZodBoolean ? (
							<DenteSwitch
								checked={Boolean(currentVal)}
								onCheckedChange={(checked) => onChangeValue(def.key, checked)}
								ariaLabel={def.titleRu}
								testId={`setting-control-${def.key}`}
								label={Boolean(currentVal) ? "Включено" : "Выключено"}
								size="sm"
							/>
						) : enumValues !== null ? (
							enumValues.length <= 3 && !hasLongEnumOption ? (
								<DenteSegmented
									size="sm"
									ariaLabel={def.titleRu}
									value={String(currentVal)}
									onChange={(val) =>
										onChangeValue(
											def.key,
											isNumberLiteralEnum ? Number(val) : val,
										)
									}
									options={enumValues.map((opt) => ({
										value: opt,
										label: ENUM_LABELS_RU[opt] ?? opt,
										testId: `setting-opt-${def.key}-${opt}`,
									}))}
								/>
							) : (
								<DenteSelect
									ariaLabel={def.titleRu}
									testId={`setting-control-${def.key}`}
									value={String(currentVal)}
									error={fieldErrors?.[def.key]}
									onChange={(val) =>
										onChangeValue(
											def.key,
											isNumberLiteralEnum ? Number(val) : val,
										)
									}
									options={enumValues.map((opt) => ({
										value: opt,
										label: ENUM_LABELS_RU[opt] ?? opt,
									}))}
								/>
							)
						) : def.schema instanceof z.ZodNumber ? (
							<div className="w-full sm:w-40">
								<DenteInput
									type="number"
									aria-label={def.titleRu}
									data-testid={`setting-control-${def.key}`}
									error={fieldErrors?.[def.key]}
									value={String(typeof currentVal === "number" ? currentVal : def.defaultValue)}
									onChange={(e) => {
										const parsed = Number(e.target.value);
										if (Number.isFinite(parsed)) {
											onChangeValue(def.key, Math.trunc(parsed));
										}
									}}
								/>
							</div>
						) : def.schema instanceof z.ZodArray ? (
							<div className="flex flex-wrap gap-1.5">
								{WEEKDAY_PILLS.map((pill) => {
									const activeDays = Array.isArray(currentVal)
										? currentVal.filter((d): d is number => typeof d === "number")
										: [];
									const selected = activeDays.includes(pill.day);
									return (
										<DenteButton
											key={pill.day}
											type="button"
											size="sm"
											variant={selected ? "secondary" : "ghost"}
											onClick={() => {
												const next = selected
													? activeDays.filter((d) => d !== pill.day)
													: [...activeDays, pill.day];
												if (next.length > 0) {
													onChangeValue(def.key, next);
												}
											}}
											className={
												selected
													? "border-[var(--primary)] bg-[var(--teal-surface)] font-semibold"
													: ""
											}
										>
											{pill.label}
										</DenteButton>
									);
								})}
							</div>
						) : def.isSecret ? (
							<ClinicSecretVaultInput
								secretKey={def.key}
								providerGroup={inferSecretProviderGroup(def.key)}
								label="Значение ключа"
								scopeType={scopeType}
								embedded
							/>
						) : (
							<div className="w-full sm:w-64">
								<DenteInput
									aria-label={def.titleRu}
									data-testid={`setting-control-${def.key}`}
									error={fieldErrors?.[def.key]}
									value={typeof currentVal === "string" ? currentVal : String(currentVal ?? "")}
									onChange={(e) => onChangeValue(def.key, e.target.value)}
								/>
							</div>
						)}
					</div>
				</div>
			</div>
		);
	};

	const expandPowerUser = showPowerUser || hasHighlightedPower;

	return (
		<DenteCard
			title="Параметры раздела"
			subtitle="Общие правила для всей клиники — их можно переопределить в филиале или кабинете"
			className="max-md:p-3"
		>
			<div className="space-y-3" data-testid={`settings-registry-list-${sectionId}`}>
				{primaryDefs.map(renderFieldCard)}

				{powerDefs.length > 0 ? (
					<div className="pt-2 border-t border-[var(--line)]">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							multiline={true}
							onClick={() => setShowPowerUser((prev) => !prev)}
							data-testid={`toggle-power-user-${sectionId}`}
							rightIcon={
								<ChevronDown
									className={`w-4 h-4 transition-transform ${expandPowerUser ? "rotate-180" : ""}`}
								/>
							}
						>
							Расширенные параметры ({powerDefs.length})
						</DenteButton>
						{expandPowerUser ? (
							<div className="mt-3 space-y-3">
								{powerDefs.map(renderFieldCard)}
							</div>
						) : null}
					</div>
				) : null}
			</div>
		</DenteCard>
	);
};
