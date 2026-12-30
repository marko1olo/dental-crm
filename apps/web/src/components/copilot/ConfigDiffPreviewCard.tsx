/**
 * @file ConfigDiffPreviewCard.tsx
 * @description Предпросмотр изменений настроек клиники ("Было → Станет · Скоуп · Кого затронет · Риски")
 * с подтверждением в один шаг и мгновенным откатом по auditId.
 *
 * Инварианты: 0 any, 1 Primary CTA (var(--primary)), 0 сырого JSON/технических ключей в обычном режиме (8zg/8am),
 * SSR-safe инвалидация denteQueryClient.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, RotateCcw, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard } from "../ui/index.js";
import { denteQueryClient } from "../../lib/queryClient";
import { clientLogger } from "../../services/logging/clientLogger";
import { isPlainRecord } from "../../utils/typeGuards";
import {
	applyConfiguratorBatch,
	previewConfiguratorDiff,
	rollbackConfiguratorBatch,
	type ConfiguratorApplyBatchResponseDto,
	type ConfiguratorDiffEntryDto,
	type ConfiguratorRollbackResponseDto,
} from "./client/c1c4ConfiguratorApi";

export interface ConfigDiffPatchInput {
	readonly key: string;
	readonly value: unknown;
	readonly scopeType?: "org" | "branch" | "workstation" | "user" | undefined;
	readonly scopeId?: string | null | undefined;
}

export interface ConfigDiffPreviewCardProps {
	readonly patches: ReadonlyArray<ConfigDiffPatchInput>;
	readonly reason?: string | undefined;
	readonly initialDiffs?: ReadonlyArray<ConfiguratorDiffEntryDto> | undefined;
	readonly initialAuditId?: string | null | undefined;
	readonly initialStatus?: "preview" | "applied" | "rolled_back" | "rejected" | undefined;
	readonly affectedSummaryRu?: string | undefined;
	readonly riskNoteRu?: string | undefined;
	readonly confirmToken?: string | undefined;
	readonly showTechnicalKeys?: boolean | undefined;
	readonly apiBaseUrl?: string | null | undefined;
	readonly onApplied?: ((res: ConfiguratorApplyBatchResponseDto) => void) | undefined;
	readonly onRolledBack?: ((res: ConfiguratorRollbackResponseDto) => void) | undefined;
	readonly onRejected?: (() => void) | undefined;
}

const SCOPE_LABELS_RU: Readonly<Record<ConfiguratorDiffEntryDto["scopeType"], string>> = {
	org: "Вся клиника",
	branch: "Выбранный филиал",
	workstation: "Рабочее место",
	user: "Персональная настройка",
};

const SCOPE_AFFECTS_RU: Readonly<Record<ConfiguratorDiffEntryDto["scopeType"], string>> = {
	org: "Все врачи, администраторы и касса клиники",
	branch: "Сотрудники и расписание выбранного филиала",
	workstation: "Текущий компьютер и подключённые устройства",
	user: "Только ваш рабочий профиль",
};

function formatHumanSettingValue(val: unknown, isSecret: boolean): string {
	if (isSecret) {
		return val === null || val === undefined || val === "" ? "Не задано" : "••••••••";
	}
	if (val === null || val === undefined) {
		return "По умолчанию";
	}
	if (typeof val === "boolean") {
		return val ? "Включено" : "Выключено";
	}
	if (typeof val === "number") {
		return String(val);
	}
	if (typeof val === "string") {
		return val.trim().length > 0 ? val : "Пусто";
	}
	if (Array.isArray(val)) {
		if (val.length === 0) {
			return "Ничего не выбрано";
		}
		const primitives = val.filter(
			(item): item is string | number | boolean =>
				typeof item === "string" || typeof item === "number" || typeof item === "boolean",
		);
		if (primitives.length === val.length && primitives.length <= 4) {
			return primitives.map(String).join(", ");
		}
		return `Элементов: ${val.length}`;
	}
	if (isPlainRecord(val)) {
		const entries = Object.entries(val);
		if (entries.length === 0) {
			return "Не задано";
		}
		return `Настроено параметров: ${entries.length}`;
	}
	return "Задано";
}

function summarizeAffectedScope(
	diffs: ReadonlyArray<ConfiguratorDiffEntryDto>,
	customSummary?: string,
): string {
	if (customSummary && customSummary.trim().length > 0) {
		return customSummary.trim();
	}
	const uniqueScopes = Array.from(new Set(diffs.map((d) => d.scopeType)));
	if (uniqueScopes.length === 0) {
		return "Параметры текущей клиники";
	}
	return uniqueScopes.map((s) => SCOPE_AFFECTS_RU[s]).join(" · ");
}

function summarizeRiskNote(
	diffs: ReadonlyArray<ConfiguratorDiffEntryDto>,
	customRisk?: string,
): string {
	if (customRisk && customRisk.trim().length > 0) {
		return customRisk.trim();
	}
	const hasReloadRequired = diffs.some((d) => d.saveMode === "reload_required");
	const hasOrgScope = diffs.some((d) => d.scopeType === "org");
	if (hasReloadRequired) {
		return "После применения потребуется обновить экран, чтобы новые правила вступили в силу.";
	}
	if (hasOrgScope) {
		return "Изменение повлияет на работу всей клиники. При необходимости его можно сразу откатить.";
	}
	return "Изменение обратимо: предыдущее состояние сохранится в журнале и доступно для отката.";
}

export const ConfigDiffPreviewCard: React.FC<ConfigDiffPreviewCardProps> = ({
	patches,
	reason,
	initialDiffs,
	initialAuditId = null,
	initialStatus = "preview",
	affectedSummaryRu,
	riskNoteRu,
	confirmToken,
	showTechnicalKeys = false,
	apiBaseUrl,
	onApplied,
	onRolledBack,
	onRejected,
}) => {
	const [diffs, setDiffs] = useState<ReadonlyArray<ConfiguratorDiffEntryDto>>(initialDiffs ?? []);
	const [status, setStatus] = useState<"preview" | "applied" | "rolled_back" | "rejected">(initialStatus);
	const [auditId, setAuditId] = useState<string | null>(initialAuditId);
	const [isLoadingPreview, setIsLoadingPreview] = useState(
		(!initialDiffs || initialDiffs.length === 0) && patches.length > 0,
	);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [revealKeys, setRevealKeys] = useState(Boolean(showTechnicalKeys));

	const loadPreview = useCallback(async () => {
		if (patches.length === 0) {
			return;
		}
		setIsLoadingPreview(true);
		setErrorMessage(null);
		try {
			const res = await previewConfiguratorDiff({ patches, reason }, apiBaseUrl);
			setDiffs(res.diffs);
		} catch (err: unknown) {
			clientLogger.warn("[ConfigDiffPreviewCard] previewConfiguratorDiff failed:", err);
			setErrorMessage(
				err instanceof Error && err.message
					? err.message
					: "Не удалось загрузить сравнение настроек перед применением.",
			);
		} finally {
			setIsLoadingPreview(false);
		}
	}, [apiBaseUrl, patches, reason]);

	useEffect(() => {
		if ((!initialDiffs || initialDiffs.length === 0) && patches.length > 0 && typeof window !== "undefined") {
			void loadPreview();
		}
	}, [initialDiffs, loadPreview, patches.length]);

	const visibleDiffs = useMemo(() => {
		const changed = diffs.filter((d) => d.changed);
		return changed.length > 0 ? changed : diffs;
	}, [diffs]);

	const scopeLabel = useMemo(() => {
		const uniqueScopes = Array.from(new Set(visibleDiffs.map((d) => SCOPE_LABELS_RU[d.scopeType])));
		return uniqueScopes.length > 0 ? uniqueScopes.join(", ") : "Вся клиника";
	}, [visibleDiffs]);

	const affectedText = useMemo(
		() => summarizeAffectedScope(visibleDiffs, affectedSummaryRu),
		[affectedSummaryRu, visibleDiffs],
	);

	const riskText = useMemo(
		() => summarizeRiskNote(visibleDiffs, riskNoteRu),
		[riskNoteRu, visibleDiffs],
	);

	const invalidateClinicCaches = useCallback(() => {
		void denteQueryClient.invalidateQueries({ queryKey: ["clinic"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["settings"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["c1c4"] });
	}, []);

	const handleApply = useCallback(async () => {
		setIsSubmitting(true);
		setErrorMessage(null);
		try {
			const res = await applyConfiguratorBatch(
				{
					patches,
					reason: reason ?? "Изменение настроек клиники",
					confirmToken,
				},
				apiBaseUrl,
			);
			setAuditId(res.batchId);
			if (res.diffs.length > 0) {
				setDiffs(res.diffs);
			}
			setStatus("applied");
			invalidateClinicCaches();
			onApplied?.(res);
		} catch (err: unknown) {
			clientLogger.warn("[ConfigDiffPreviewCard] applyConfiguratorBatch failed:", err);
			setErrorMessage(
				err instanceof Error && err.message
					? err.message
					: "Не удалось применить изменения. Попробуйте повторить.",
			);
		} finally {
			setIsSubmitting(false);
		}
	}, [apiBaseUrl, confirmToken, invalidateClinicCaches, onApplied, patches, reason]);

	const handleRollback = useCallback(async () => {
		if (!auditId) {
			setErrorMessage("Запись для отката не найдена.");
			return;
		}
		setIsSubmitting(true);
		setErrorMessage(null);
		try {
			const res = await rollbackConfiguratorBatch(
				{
					auditId,
					reason: "Быстрый откат изменений из карточки предпросмотра",
				},
				apiBaseUrl,
			);
			setStatus("rolled_back");
			invalidateClinicCaches();
			onRolledBack?.(res);
		} catch (err: unknown) {
			clientLogger.warn("[ConfigDiffPreviewCard] rollbackConfiguratorBatch failed:", err);
			setErrorMessage(
				err instanceof Error && err.message
					? err.message
					: "Не удалось откатить применённые настройки.",
			);
		} finally {
			setIsSubmitting(false);
		}
	}, [apiBaseUrl, auditId, invalidateClinicCaches, onRolledBack]);

	const handleReject = useCallback(() => {
		setStatus("rejected");
		onRejected?.();
	}, [onRejected]);

	const statusTone =
		status === "applied"
			? "success"
			: status === "rolled_back" || status === "rejected"
				? "neutral"
				: "info";

	const statusTitle =
		status === "applied"
			? "Применено"
			: status === "rolled_back"
				? "Откачено"
				: status === "rejected"
					? "Отклонено"
					: "Ожидает подтверждения";

	return (
		<DenteCard
			className="space-y-3 border-[var(--primary)]/30 bg-[var(--paper)]"
			padding="sm"
			data-testid="config-diff-preview-card"
		>
			<div className="flex flex-wrap items-start justify-between gap-2">
				<div className="flex items-start gap-2.5 min-w-0">
					<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0 leading-snug">
							Предпросмотр изменений настроек
						</h4>
						<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
							{reason || "Было → Станет · Область действия · Кого затронет · Риски"}
						</p>
					</div>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					{showTechnicalKeys ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setRevealKeys((prev) => !prev)}
							className="max-md:min-h-[44px]"
							leftIcon={
								revealKeys ? (
									<EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								) : (
									<Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
								)
							}
						>
							<span>{revealKeys ? "Скрыть ключи" : "Показать ключи"}</span>
						</DenteButton>
					) : null}
					<DenteBadge tone={statusTone}>{statusTitle}</DenteBadge>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2">
					<div className="text-[var(--ink-muted)] font-medium">Область действия и кого затронет</div>
					<div className="text-[var(--ink)] mt-0.5 leading-snug">
						{scopeLabel}: {affectedText}
					</div>
				</div>
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2">
					<div className="text-[var(--ink-muted)] font-medium flex items-center gap-1">
						<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Риски и обратимость</span>
					</div>
					<div className="text-[var(--ink)] mt-0.5 leading-snug">{riskText}</div>
				</div>
			</div>

			{isLoadingPreview ? (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 text-xs text-[var(--ink-muted)]">
					Подготавливаем наглядное сравнение параметров...
				</div>
			) : null}

			{visibleDiffs.length > 0 ? (
				<div className="space-y-2" data-testid="config-diff-rows">
					{visibleDiffs.map((entry) => {
						const oldFormatted = formatHumanSettingValue(entry.oldValue, entry.isSecret);
						const newFormatted = formatHumanSettingValue(entry.newValue, entry.isSecret);
						return (
							<div
								key={`${entry.scopeType}:${entry.scopeId ?? "default"}:${entry.key}`}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="text-xs font-semibold text-[var(--ink)]">
										{entry.titleRu}
									</span>
									<span className="text-xs text-[var(--ink-muted)]">
										{SCOPE_LABELS_RU[entry.scopeType]}
									</span>
								</div>
								{revealKeys ? (
									<div className="text-xs font-mono text-[var(--ink-muted)] break-all">
										{entry.key}
										{entry.scopeId ? ` (${entry.scopeId})` : ""}
									</div>
								) : null}
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
									<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2">
										<div className="text-[var(--ink-muted)]">Было</div>
										<div className="text-[var(--ink)] font-medium mt-0.5 break-words">
											{oldFormatted}
										</div>
									</div>
									<div className="rounded-lg border border-[var(--primary)]/35 bg-[var(--teal-surface)] px-2.5 py-2">
										<div className="text-[var(--primary-text)] font-medium">Станет</div>
										<div className="text-[var(--ink)] font-semibold mt-0.5 break-words">
											{newFormatted}
										</div>
									</div>
								</div>
							</div>
						);
					})}
				</div>
			) : !isLoadingPreview ? (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-muted)]">
					Параметры уже соответствуют желаемому состоянию.
				</div>
			) : null}

			{errorMessage ? (
				<div
					role="alert"
					className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
				>
					<div className="flex items-center gap-1.5 min-w-0">
						<AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span className="break-words">{errorMessage}</span>
					</div>
					{diffs.length === 0 ? (
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => void loadPreview()}>
							<span>Повторить</span>
						</DenteButton>
					) : null}
				</div>
			) : null}

			{status === "preview" ? (
				<div className="flex flex-wrap items-center justify-end gap-2 pt-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReject}
						className="max-md:min-h-[44px]"
						leftIcon={<X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Отклонить</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						loading={isSubmitting}
						onClick={() => void handleApply()}
						data-testid="config-diff-apply-btn"
						className="max-md:min-h-[44px]"
						leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Применить изменения</span>
					</DenteButton>
				</div>
			) : null}

			{status === "applied" && auditId ? (
				<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
					<span className="text-xs text-[var(--ink-muted)]">
						Изменения активны. Можно вернуть всё как было одним действием.
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isSubmitting}
						onClick={() => void handleRollback()}
						data-testid="config-diff-rollback-btn"
						className="max-md:min-h-[44px]"
						leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Откатить</span>
					</DenteButton>
				</div>
			) : null}
		</DenteCard>
	);
};
