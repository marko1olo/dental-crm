import React, { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Layers, RotateCcw, Save } from "lucide-react";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	clinicMaterialStackSchema,
	type SettingScopeType,
} from "@dental/shared/settings";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteStatusBanner,
} from "../../../../components/ui/index.js";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import {
	extractStaffTokenClaims,
	hasAuthenticatedSession,
} from "../../../../lib/denteRequestHeaders";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../../../../lib/query/index.js";
import { readDenteStaffToken } from "../../../../lib/safeLocalStorage";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	SettingsApiError,
	fetchResolvedSettingsMapApi,
	readSettingsErrorMessage,
	saveSettingsBatchItemsApi,
} from "../../../../services/settingsApi";
import { useAppStore } from "../../../../store/appStore";
import { ClinicMaterialStackFields } from "./ClinicMaterialStackFields.js";
import {
	EMPTY_MATERIAL_STACK_DRAFT,
	areMaterialStackDraftsEqual,
	buildClinicMaterialStackPayload,
	canWriteClinicMaterialStack,
	draftFromClinicMaterialStack,
	validateMaterialStackDraft,
	type ClinicMaterialStackDraft,
	type ClinicMaterialStackFieldKey,
} from "./clinicMaterialStackForm.js";

const READ_ONLY_NOTICE = "Изменять материалы клиники могут руководитель или главврач.";
const LOAD_ERROR_TEXT =
	"Не удалось загрузить материалы клиники. Поля можно заполнить вручную или нажать «Повторить».";
const SAVE_ERROR_FALLBACK =
	"Не удалось сохранить материалы клиники. Черновик остался в форме — проверьте связь и нажмите «Повторить».";

export interface ClinicMaterialStackCardProps {
	readonly organizationId?: string | undefined;
	readonly scopeType?: SettingScopeType | undefined;
	readonly branchId?: string | null | undefined;
	readonly branchName?: string | null | undefined;
	readonly userRole?: string | null | undefined;
	readonly isHighlighted?: boolean | undefined;
	readonly initialValue?: unknown;
	readonly initialEffectiveScope?: "org" | "branch" | "default" | undefined;
	readonly skipInitialFetch?: boolean | undefined;
}

function readResolvedScopeAndValue(resolvedMap: Record<string, unknown>): {
	readonly value: unknown;
	readonly effectiveScope: "org" | "branch" | "default";
} {
	const entry = resolvedMap[CLINIC_MATERIAL_STACK_SETTING_KEY];
	if (!isPlainRecord(entry)) {
		return { value: null, effectiveScope: "default" };
	}
	const rawScope = entry.effectiveScope;
	const effectiveScope =
		rawScope === "branch" ? "branch" : rawScope === "org" ? "org" : "default";
	return { value: entry.value, effectiveScope };
}

/**
 * Карточка настройки рабочего стека материалов клиники поверх Settings v2
 * (`clinical.materials.clinic_material_stack`, скоупы `org` / `branch`).
 * Кнопка сохранения всегда разблокирована (`8e`), в `procedure-boms` используется
 * вторичный вариант (`pCTA = 1` остаётся у «Добавить норму»).
 */
export const ClinicMaterialStackCard: React.FC<ClinicMaterialStackCardProps> = ({
	organizationId,
	scopeType = "org",
	branchId = null,
	branchName = null,
	userRole,
	isHighlighted = false,
	initialValue,
	initialEffectiveScope,
	skipInitialFetch = false,
}) => {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId(organizationId);
	const effectiveScopeType: "org" | "branch" =
		scopeType === "branch" && branchId ? "branch" : "org";
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);

	const resolvedRole =
		userRole !== undefined
			? userRole
			: (extractStaffTokenClaims(readDenteStaffToken()).role ?? storeRole);

	const [serverReadOnly, setServerReadOnly] = useState(false);
	const isReadOnly = serverReadOnly || !canWriteClinicMaterialStack(resolvedRole);

	const initialParsed = draftFromClinicMaterialStack(initialValue);
	const [savedDraft, setSavedDraft] = useState<ClinicMaterialStackDraft>(
		initialParsed.draft,
	);
	const [draft, setDraft] = useState<ClinicMaterialStackDraft>(initialParsed.draft);
	const [catalogSkuIds, setCatalogSkuIds] = useState<readonly string[]>(
		initialParsed.catalogSkuIds,
	);
	const [effectiveScope, setEffectiveScope] = useState<"org" | "branch" | "default">(
		initialEffectiveScope ?? (effectiveScopeType === "branch" ? "org" : "default"),
	);
	const [isLoading, setIsLoading] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [fieldErrors, setFieldErrors] = useState<
		Readonly<Partial<Record<ClinicMaterialStackFieldKey, string>>>
	>({});

	const isDirty = !areMaterialStackDraftsEqual(draft, savedDraft);
	const isDirtyRef = useRef(isDirty);
	isDirtyRef.current = isDirty;

	const loadFromServer = useCallback(
		async (signal?: AbortSignal) => {
			if (!hasAuthenticatedSession() || typeof fetch === "undefined") return;
			setIsLoading(true);
			setLoadError(null);
			try {
				const resolvedMap = await fetchResolvedSettingsMapApi(
					[CLINIC_MATERIAL_STACK_SETTING_KEY],
					effectiveScopeType === "branch" ? branchId : undefined,
					undefined,
					signal ? { signal } : undefined,
				);
				if (signal?.aborted) return;
				const { value, effectiveScope: nextScope } =
					readResolvedScopeAndValue(resolvedMap);
				const parsed = draftFromClinicMaterialStack(value);
				if (parsed.wasCorrupt) {
					clientLogger.warn(
						"[ClinicMaterialStackCard] Ignoring malformed clinic material stack value",
						{ settingKey: CLINIC_MATERIAL_STACK_SETTING_KEY },
						{ module: "ClinicMaterialStackCard" },
					);
				}
				setEffectiveScope(nextScope);
				setSavedDraft(parsed.draft);
				setCatalogSkuIds(parsed.catalogSkuIds);
				if (!isDirtyRef.current) {
					setDraft(parsed.draft);
				}
			} catch (err: unknown) {
				if (signal?.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				if (err instanceof SettingsApiError && err.status === 403) {
					setServerReadOnly(true);
					return;
				}
				clientLogger.warn(
					"[ClinicMaterialStackCard] Failed to load clinic material stack",
					err,
					{ module: "ClinicMaterialStackCard", scopeType: effectiveScopeType },
				);
				setLoadError(readSettingsErrorMessage(err, LOAD_ERROR_TEXT));
			} finally {
				if (!signal?.aborted) {
					setIsLoading(false);
				}
			}
		},
		[branchId, effectiveScopeType],
	);

	useEffect(() => {
		if (skipInitialFetch) return;
		const controller = new AbortController();
		void loadFromServer(controller.signal);
		return () => controller.abort();
	}, [loadFromServer, skipInitialFetch]);

	const handleChangeField = useCallback(
		(key: ClinicMaterialStackFieldKey, value: string) => {
			setDraft((prev) => ({ ...prev, [key]: value }));
			setSaveError(null);
			setFieldErrors((prev) => {
				if (!prev[key]) return prev;
				const next = { ...prev };
				delete next[key];
				return next;
			});
		},
		[],
	);

	const resetDraft = useCallback(() => {
		setDraft(savedDraft);
		setSaveError(null);
		setFieldErrors({});
	}, [savedDraft]);

	const handleSave = useCallback(async () => {
		if (isReadOnly) return;
		const localErrors = validateMaterialStackDraft(draft);
		if (Object.keys(localErrors).length > 0) {
			setFieldErrors(localErrors);
			return;
		}
		const payload = buildClinicMaterialStackPayload(draft, catalogSkuIds);
		const checked = clinicMaterialStackSchema.safeParse(payload);
		if (!checked.success) {
			setSaveError(
				checked.error.issues[0]?.message ||
					"Проверьте длину полей и повторите сохранение.",
			);
			return;
		}

		setIsSaving(true);
		setSaveError(null);
		setFieldErrors({});
		try {
			await saveSettingsBatchItemsApi(
				[
					{
						scopeType: effectiveScopeType,
						...(effectiveScopeType === "branch" && branchId
							? { scopeId: branchId }
							: {}),
						key: CLINIC_MATERIAL_STACK_SETTING_KEY,
						value: checked.data,
					},
				],
				"clinic_material_stack_ui",
			);
			const nextParsed = draftFromClinicMaterialStack(checked.data);
			setSavedDraft(nextParsed.draft);
			setDraft(nextParsed.draft);
			setCatalogSkuIds(nextParsed.catalogSkuIds);
			setEffectiveScope(effectiveScopeType);
			await queryClient.invalidateQueries({
				queryKey: clinicQueryKeys.settings.all(orgId),
			});
			showToast("Материалы клиники сохранены", "success");
		} catch (err: unknown) {
			if (err instanceof SettingsApiError && err.status === 403) {
				setServerReadOnly(true);
				setSaveError(null);
				return;
			}
			clientLogger.warn(
				"[ClinicMaterialStackCard] Failed to save clinic material stack",
				err,
				{ module: "ClinicMaterialStackCard", scopeType: effectiveScopeType },
			);
			setSaveError(readSettingsErrorMessage(err, SAVE_ERROR_FALLBACK));
		} finally {
			setIsSaving(false);
		}
	}, [branchId, catalogSkuIds, draft, effectiveScopeType, isReadOnly, orgId, queryClient]);

	const scopeBadgeLabel =
		effectiveScopeType === "branch"
			? effectiveScope === "branch"
				? branchName
					? `Филиал: ${branchName}`
					: "Для филиала"
				: "Из настроек клиники"
			: null;

	return (
		<div
			data-setting-key={CLINIC_MATERIAL_STACK_SETTING_KEY}
			data-highlighted={isHighlighted ? "true" : undefined}
			className="min-w-0"
		>
			<DenteCard
				padding="md"
				icon={<Layers className="w-4 h-4 shrink-0" aria-hidden="true" />}
				title="Материалы клиники"
				subtitle="Помогут ассистенту точнее составлять планы лечения. Все поля необязательные."
				className={
					isHighlighted
						? "border-[var(--primary)] bg-[var(--teal-surface)] ring-2 ring-[var(--primary)]/40"
						: ""
				}
				headerActions={
					<div className="flex flex-wrap items-center gap-1.5">
						{scopeBadgeLabel ? (
							<DenteBadge tone={effectiveScope === "branch" ? "accent" : "neutral"}>
								{scopeBadgeLabel}
							</DenteBadge>
						) : null}
						{isDirty && !isReadOnly ? (
							<DenteBadge tone="warning">Есть изменения</DenteBadge>
						) : null}
						{isLoading ? (
							<DenteBadge tone="neutral">Обновление</DenteBadge>
						) : null}
					</div>
				}
				data-testid="clinic-material-stack-card"
			>
				<div className="space-y-4 min-w-0">
					{loadError ? (
						<DenteStatusBanner
							tone="warning"
							message={loadError}
							actionLabel="Повторить"
							onAction={() => void loadFromServer()}
						/>
					) : null}

					{saveError ? (
						<DenteStatusBanner
							tone="warning"
							message={saveError}
							actionLabel="Повторить"
							onAction={() => void handleSave()}
						/>
					) : null}

					{isReadOnly ? (
						<p
							role="status"
							data-testid="clinic-material-stack-readonly-notice"
							className="m-0 rounded-lg border border-[var(--line-subtle)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-2)] text-start"
						>
							{READ_ONLY_NOTICE}
						</p>
					) : null}

					<ClinicMaterialStackFields
						draft={draft}
						onChangeField={handleChangeField}
						fieldErrors={fieldErrors}
						readOnly={isReadOnly}
						testIdPrefix="clinic-material-stack"
					/>

					{!isReadOnly ? (
						<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-[var(--line-subtle)]">
							{isDirty ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="md"
									onClick={resetDraft}
									leftIcon={<RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />}
									className="max-md:w-full"
									data-testid="clinic-material-stack-reset-btn"
								>
									Отменить
								</DenteButton>
							) : null}
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								clinicalAutonomy={true}
								loading={isSaving}
								onClick={() => void handleSave()}
								leftIcon={<Save className="w-4 h-4 shrink-0" aria-hidden="true" />}
								className="max-md:w-full"
								data-testid="clinic-material-stack-save-btn"
							>
								Сохранить материалы
							</DenteButton>
						</div>
					) : null}
				</div>
			</DenteCard>
		</div>
	);
};

export { EMPTY_MATERIAL_STACK_DRAFT };
