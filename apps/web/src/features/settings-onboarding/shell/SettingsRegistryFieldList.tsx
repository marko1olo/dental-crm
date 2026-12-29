import React, { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, Copy, Lock } from "lucide-react";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	CONFIG_SETTING_VALUE_LABELS_RU,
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
import {
	isRecordObject,
	SettingsObjectFieldEditor,
} from "./SettingsObjectFieldEditor.js";
import { SettingInheritanceBadge } from "./SettingsScopeSelector.js";
import {
	filterRegistryForSection,
	type SettingsVisibilityContext,
} from "./types.js";
import type { EffectiveSettingEntryDto } from "./useSettingsV2.js";

const ENUM_LABELS_RU: Readonly<Record<string, string>> = CONFIG_SETTING_VALUE_LABELS_RU;

const WEEKDAY_PILLS: readonly { readonly day: number; readonly label: string }[] = [
	{ day: 1, label: "Пн" },
	{ day: 2, label: "Вт" },
	{ day: 3, label: "Ср" },
	{ day: 4, label: "Чт" },
	{ day: 5, label: "Пт" },
	{ day: 6, label: "Сб" },
	{ day: 0, label: "Вс" },
];

interface EnumSchemaMeta {
	readonly options: readonly string[];
	readonly isNullable: boolean;
	readonly isNumberLiteralUnion: boolean;
}

function extractEnumMeta(schema: z.ZodTypeAny): EnumSchemaMeta | null {
	const isNullable = schema instanceof z.ZodNullable;
	const inner: z.ZodTypeAny = isNullable ? schema.unwrap() : schema;
	if (inner instanceof z.ZodEnum) {
		return {
			options: inner.options.map((v) => String(v)),
			isNullable,
			isNumberLiteralUnion: false,
		};
	}
	if (inner instanceof z.ZodUnion) {
		const options: unknown[] = inner._def.options;
		if (options.every((opt) => opt instanceof z.ZodLiteral)) {
			return {
				options: options.map((opt) => String(Reflect.get(opt, "value"))),
				isNullable,
				isNumberLiteralUnion: true,
			};
		}
	}
	return null;
}

function unwrapNumberSchema(schema: z.ZodTypeAny): {
	readonly isNumber: boolean;
	readonly isNullable: boolean;
} {
	if (schema instanceof z.ZodNumber) {
		return { isNumber: true, isNullable: false };
	}
	if (schema instanceof z.ZodNullable && schema.unwrap() instanceof z.ZodNumber) {
		return { isNumber: true, isNullable: true };
	}
	return { isNumber: false, isNullable: false };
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
	readonly hasDirtySaveBar?: boolean | undefined;
	readonly defaultExpandedObjectKey?: string | null | undefined;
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
	hasDirtySaveBar = false,
	defaultExpandedObjectKey = null,
}) => {
	const [showPowerUser, setShowPowerUser] = useState(false);
	const [expandedObjectKey, setExpandedObjectKey] = useState<string | null>(
		defaultExpandedObjectKey,
	);

	const sectionDefs = useMemo(() => {
		const filtered = filterRegistryForSection(
			SETTINGS_REGISTRY,
			sectionId,
			visibility,
		).filter((def) => def.key !== CLINIC_MATERIAL_STACK_SETTING_KEY);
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
		const enumMeta = extractEnumMeta(def.schema);
		const enumValues = enumMeta?.options ?? null;
		const isEnumNullable = enumMeta?.isNullable ?? false;
		const numberSchemaMeta = unwrapNumberSchema(def.schema);
		const isNumberLiteralEnum = enumMeta?.isNumberLiteralUnion ?? false;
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

		const isObjectSetting =
			def.schema instanceof z.ZodObject || isRecordObject(currentVal);
		const isObjectExpanded = isObjectSetting && expandedObjectKey === def.key;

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
				<div
					className={
						isObjectExpanded
							? "flex flex-col gap-3"
							: "flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 sm:gap-3"
					}
				>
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
							(enumValues !== null && !isEnumNullable && enumValues.length <= 3 && !hasLongEnumOption) ||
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
							isObjectExpanded
								? "w-full min-w-0"
								: def.isSecret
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
							!isEnumNullable && enumValues.length <= 3 && !hasLongEnumOption ? (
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
									placeholder={isEnumNullable ? "Не задан" : undefined}
									value={
										currentVal === null || currentVal === undefined
											? ""
											: String(currentVal)
									}
									error={fieldErrors?.[def.key]}
									onChange={(val) =>
										onChangeValue(
											def.key,
											isEnumNullable && val === ""
												? null
												: isNumberLiteralEnum
													? Number(val)
													: val,
										)
									}
									options={[
										...(isEnumNullable ? [{ value: "", label: "Не задан" }] : []),
										...enumValues.map((opt) => ({
											value: opt,
											label: ENUM_LABELS_RU[opt] ?? opt,
										})),
									]}
								/>
							)
						) : numberSchemaMeta.isNumber ? (
							<div className="w-full sm:w-40">
								<DenteInput
									type="number"
									aria-label={def.titleRu}
									data-testid={`setting-control-${def.key}`}
									error={fieldErrors?.[def.key]}
									placeholder={numberSchemaMeta.isNullable ? "Не задан" : undefined}
									value={
										typeof currentVal === "number"
											? String(currentVal)
											: typeof def.defaultValue === "number"
												? String(def.defaultValue)
												: ""
									}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (raw === "") {
											if (numberSchemaMeta.isNullable) {
												onChangeValue(def.key, null);
											}
											return;
										}
										const parsed = Number(raw);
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
						) : isObjectSetting ? (
							<SettingsObjectFieldEditor
								settingKey={def.key}
								titleRu={def.titleRu}
								value={currentVal}
								schema={def.schema}
								externalError={fieldErrors?.[def.key]}
								hasDirtySaveBar={hasDirtySaveBar || (expandedObjectKey !== null && expandedObjectKey !== def.key)}
								defaultExpanded={isObjectExpanded}
								onExpandedChange={(open) => {
									setExpandedObjectKey((prev) =>
										open ? def.key : prev === def.key ? null : prev,
									);
								}}
								onApply={(nextValue) => onChangeValue(def.key, nextValue)}
							/>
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
			subtitle="Общие правила для всей клиники — их можно изменить для отдельного филиала или кабинета"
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
