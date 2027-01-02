/**
 * ShiftOpsAlertsSection.tsx — Компактный блок «Задачи смены» для экрана смены (ПК и 390×844).
 *
 * Инварианты (Mandate 8ba / 8d / 8al / 8zg):
 * - 0 активных задач и нет ошибки → 0px DOM-шума (`return null`).
 * - Спокойная иерархия против усталости от уведомлений: не более 3 строк сразу,
 *   остальные по нажатию «Показать ещё». В списке только Secondary/Ghost кнопки.
 * - Честные ошибки загрузки/закрытия с кнопкой «Повторить» (ноль тихих `catch`).
 * - Все даты строго в `clinicTimezone`, живой русский язык без технических кодов.
 */

import React, { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import type { ClinicalOpsAlertDto } from "../../../services/clinicalOpsAlertsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import {
	formatOpsAlertTimestamp,
	formatOpsMoreTasksLabelRu,
	formatOpsTaskCountRu,
	resolveOpsAlertCategoryLabel,
	resolveOpsAlertDisplayTitle,
	resolveOpsAlertNavigationAction,
	resolveOpsAlertSeverityMeta,
	sanitizeOpsAlertCopy,
	sortOpsAlertsByPriority,
	type OpsAlertNavigationAction,
} from "./opsAlertHelpers";
import {
	OPS_ALERTS_SERVER_MAX_LIMIT,
	useClinicalOpsAlertsFeed,
} from "./useClinicalOpsAlertsFeed";

const DEFAULT_VISIBLE_LIMIT = 3;

export interface ShiftOpsAlertsCardProps {
	readonly items: readonly ClinicalOpsAlertDto[];
	readonly totalActiveCount?: number | undefined;
	readonly hasMoreOnServer?: boolean | undefined;
	readonly isCappedByServerLimit?: boolean | undefined;
	readonly isLoadingMore?: boolean | undefined;
	readonly isBatchBusy?: boolean | undefined;
	readonly error?: string | null | undefined;
	readonly actionError?: string | null | undefined;
	readonly acknowledgingId?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly userRole?: string | null | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly className?: string | undefined;
	readonly onRetry?: (() => void) | undefined;
	readonly onLoadMore?: (() => void) | undefined;
	readonly onDismissActionError?: (() => void) | undefined;
	readonly onAcknowledge: (alertId: string) => void;
	readonly onAcknowledgeBatch?: ((alertIds: readonly string[]) => void) | undefined;
	readonly onNavigate: (nav: OpsAlertNavigationAction) => void;
}

export const ShiftOpsAlertsCard: React.FC<ShiftOpsAlertsCardProps> = ({
	items,
	totalActiveCount,
	hasMoreOnServer = false,
	isCappedByServerLimit = false,
	isLoadingMore = false,
	isBatchBusy = false,
	error = null,
	actionError = null,
	acknowledgingId = null,
	clinicTimezone,
	userRole,
	isSoloDoctor = false,
	className = "",
	onRetry,
	onLoadMore,
	onDismissActionError,
	onAcknowledge,
	onAcknowledgeBatch,
	onNavigate,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [selectedCategory, setSelectedCategory] = useState<string>("all");

	const sortedItems = useMemo(() => sortOpsAlertsByPriority(items), [items]);
	const categoryGroups = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of sortedItems) {
			const label = resolveOpsAlertCategoryLabel(item);
			counts.set(label, (counts.get(label) ?? 0) + 1);
		}
		return Array.from(counts.entries()).map(([label, count]) => ({ label, count }));
	}, [sortedItems]);
	const effectiveCategory =
		selectedCategory !== "all" && categoryGroups.some((g) => g.label === selectedCategory)
			? selectedCategory
			: "all";
	const filteredItems = useMemo(
		() =>
			effectiveCategory === "all"
				? sortedItems
				: sortedItems.filter((item) => resolveOpsAlertCategoryLabel(item) === effectiveCategory),
		[sortedItems, effectiveCategory],
	);
	const visibleItems = isExpanded
		? filteredItems
		: filteredItems.slice(0, DEFAULT_VISIBLE_LIMIT);
	const hiddenCount = Math.max(0, filteredItems.length - visibleItems.length);
	const remainingOnServer =
		totalActiveCount !== undefined ? Math.max(0, totalActiveCount - sortedItems.length) : 0;
	const canLoadMore = Boolean(
		onLoadMore &&
			(hasMoreOnServer ||
				(remainingOnServer > 0 && sortedItems.length < OPS_ALERTS_SERVER_MAX_LIMIT)) &&
			(isExpanded || hiddenCount === 0),
	);
	const loadableCount = Math.max(
		0,
		Math.min(remainingOnServer, OPS_ALERTS_SERVER_MAX_LIMIT - sortedItems.length),
	);
	const showServerCapNotice = Boolean(
		(isCappedByServerLimit ||
			(remainingOnServer > 0 && sortedItems.length >= OPS_ALERTS_SERVER_MAX_LIMIT)) &&
			(isExpanded || hiddenCount === 0),
	);
	const showBatchButton = Boolean(onAcknowledgeBatch && visibleItems.length >= 2);

	if (!error && sortedItems.length === 0) {
		return null;
	}

	if (error && sortedItems.length === 0) {
		return (
			<section
				className={`rounded-xl bg-[var(--paper)] border border-[var(--line)] p-3 flex items-center justify-between gap-3 ${className}`}
				role="alert"
				data-testid="shift-ops-alerts-error"
			>
				<p className="m-0 text-xs text-[var(--ink-muted)] min-w-0 break-words leading-snug">
					Не удалось загрузить задачи смены: {sanitizeOpsAlertCopy(error, isSoloDoctor) || "нет связи с сервером."}
				</p>
				{onRetry ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="shrink-0 h-9 max-md:min-h-[44px] max-md:h-11"
						onClick={onRetry}
					>
						Повторить
					</DenteButton>
				) : null}
			</section>
		);
	}

	return (
		<section
			className={`rounded-xl bg-[var(--paper)] border border-[var(--line)] overflow-hidden min-w-0 ${className}`}
			aria-label="Задачи смены"
			data-testid="shift-ops-alerts-section"
		>
			<div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[var(--paper-soft)] border-b border-[var(--line-subtle,var(--line))]">
				<h2 className="m-0 text-sm font-semibold text-[var(--ink)] leading-tight">
					Задачи смены
				</h2>
				<span
					className="text-xs font-medium text-[var(--ink-muted)] font-sans tabular-nums shrink-0"
					data-testid="shift-ops-alerts-count"
				>
					{totalActiveCount !== undefined && totalActiveCount > sortedItems.length
						? `Показано ${sortedItems.length} из ${totalActiveCount}`
						: formatOpsTaskCountRu(sortedItems.length)}
				</span>
			</div>

			{error || actionError ? (
				<div
					className="px-3.5 py-2 border-b border-[var(--line-subtle,var(--line))] bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2"
					role="alert"
					data-testid="shift-ops-alerts-inline-error"
				>
					<span className="min-w-0 break-words leading-snug">
						{sanitizeOpsAlertCopy(error || actionError, isSoloDoctor)}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="shrink-0 h-8 max-md:min-h-[44px] max-md:h-11"
						onClick={error ? onRetry : onDismissActionError}
					>
						{error ? "Повторить" : "Скрыть"}
					</DenteButton>
				</div>
			) : null}

			{isExpanded && categoryGroups.length >= 2 ? (
				<div
					className="px-3.5 py-2 border-b border-[var(--line-subtle,var(--line))] bg-[var(--paper-soft)] flex flex-wrap items-center gap-1.5"
					data-testid="shift-ops-alerts-categories"
				>
					<DenteButton
						type="button"
						variant={effectiveCategory === "all" ? "secondary" : "ghost"}
						size="sm"
						className="h-7 max-md:min-h-[44px] max-md:h-11 px-2.5 text-xs"
						onClick={() => setSelectedCategory("all")}
					>
						Все ({sortedItems.length})
					</DenteButton>
					{categoryGroups.map((group) => (
						<DenteButton
							key={group.label}
							type="button"
							variant={effectiveCategory === group.label ? "secondary" : "ghost"}
							size="sm"
							className="h-7 max-md:min-h-[44px] max-md:h-11 px-2.5 text-xs"
							onClick={() => setSelectedCategory(group.label)}
						>
							{group.label} ({group.count})
						</DenteButton>
					))}
				</div>
			) : null}

			<ul className="m-0 p-0 list-none divide-y divide-[var(--line-subtle,var(--line))]">
				{visibleItems.map((item) => {
					const severityMeta = resolveOpsAlertSeverityMeta(item.severity);
					const title = resolveOpsAlertDisplayTitle(item, isSoloDoctor);
					const message = sanitizeOpsAlertCopy(item.message, isSoloDoctor);
					const categoryLabel = resolveOpsAlertCategoryLabel(item);
					const formattedTime = formatOpsAlertTimestamp(
						item.createdAt,
						clinicTimezone,
					);
					const navAction = resolveOpsAlertNavigationAction(
						item,
						userRole,
						isSoloDoctor,
					);
					const isBusy = acknowledgingId === item.id;

					return (
						<li
							key={item.id}
							data-testid={`shift-ops-alert-item-${item.id}`}
							className={`px-3.5 py-2.5 border-l-2 ${severityMeta.railClass} flex flex-col gap-2 min-w-0`}
						>
							<div className="min-w-0 space-y-1">
								<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-muted)]">
									<span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
										<span
											className={`w-1.5 h-1.5 rounded-full shrink-0 ${severityMeta.dotClass}`}
											aria-hidden="true"
										/>
										{severityMeta.label}
									</span>
									<span className="opacity-45" aria-hidden="true">·</span>
									<span>{categoryLabel}</span>
									{formattedTime ? (
										<>
											<span className="opacity-45" aria-hidden="true">·</span>
											<span className="font-sans tabular-nums" dir="ltr">
												{formattedTime}
											</span>
										</>
									) : null}
								</div>

								<p className="m-0 text-sm font-semibold text-[var(--ink)] leading-snug break-words">
									{title}
								</p>
								{message ? (
									<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug break-words">
										{message}
									</p>
								) : null}
							</div>

							<div className="flex flex-wrap items-center gap-2">
								{navAction ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="h-9 max-md:min-h-[44px] max-md:h-11 shrink-0 whitespace-nowrap"
										onClick={() => onNavigate(navAction)}
									>
										{navAction.label}
									</DenteButton>
								) : null}
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									clinicalAutonomy
									disabled={isBusy || isBatchBusy}
									className="h-9 max-md:min-h-[44px] max-md:h-11 shrink-0 whitespace-nowrap text-[var(--ink-muted)] hover:text-[var(--ink)]"
									leftIcon={<Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
									aria-label={`Отметить выполненным: ${title}`}
									onClick={() => onAcknowledge(item.id)}
								>
									{isBusy ? "Сохраняем" : "Выполнено"}
								</DenteButton>
							</div>
						</li>
					);
				})}
			</ul>

			{hiddenCount > 0 ||
			(isExpanded && filteredItems.length > DEFAULT_VISIBLE_LIMIT) ||
			canLoadMore ||
			showServerCapNotice ||
			showBatchButton ? (
				<div className="px-3.5 py-2 border-t border-[var(--line-subtle,var(--line))] bg-[var(--paper-soft)] space-y-2">
					<div className="flex flex-wrap items-center gap-2">
						{hiddenCount > 0 || (isExpanded && filteredItems.length > DEFAULT_VISIBLE_LIMIT) ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								className="flex-1 min-w-[140px] h-8 max-md:min-h-[44px] max-md:h-11 justify-center text-xs text-[var(--primary-text)]"
								rightIcon={
									isExpanded ? (
										<ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
									) : (
										<ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
									)
								}
								onClick={() => setIsExpanded((prev) => !prev)}
							>
								{isExpanded
									? "Свернуть список"
									: formatOpsMoreTasksLabelRu(hiddenCount)}
							</DenteButton>
						) : null}
						{canLoadMore && onLoadMore ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								disabled={isLoadingMore}
								data-testid="shift-ops-alerts-load-more"
								className="flex-1 min-w-[140px] h-8 max-md:min-h-[44px] max-md:h-11 justify-center text-xs"
								onClick={onLoadMore}
							>
								{isLoadingMore
									? "Загружаем"
									: loadableCount > 0
										? formatOpsMoreTasksLabelRu(loadableCount)
										: "Показать ещё"}
							</DenteButton>
						) : null}
						{showBatchButton && onAcknowledgeBatch ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								clinicalAutonomy
								disabled={isBatchBusy}
								data-testid="shift-ops-alerts-batch-ack"
								className="h-8 max-md:min-h-[44px] max-md:h-11 shrink-0 whitespace-nowrap text-xs"
								leftIcon={<Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
								onClick={() => onAcknowledgeBatch(visibleItems.map((it) => it.id))}
							>
								{isBatchBusy
									? "Закрываем"
									: `Отметить показанные (${visibleItems.length})`}
							</DenteButton>
						) : null}
					</div>
					{showServerCapNotice ? (
						<p
							className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug"
							data-testid="shift-ops-alerts-cap-notice"
						>
							Показаны первые {sortedItems.length} срочных задач. Остальные{" "}
							{remainingOnServer} появятся после закрытия текущих.
						</p>
					) : null}
				</div>
			) : null}
		</section>
	);
};

export interface ShiftOpsAlertsSectionProps {
	readonly clinicTimezone?: string | null | undefined;
	readonly userRole?: string | null | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly className?: string | undefined;
	readonly onSelectPatient?: ((patientId: string | null) => void) | undefined;
}

function hasRealStaffToken(): boolean {
	if (typeof window === "undefined") return false;
	if (isDemoShowcaseMode()) return false;
	const token = readDenteStaffToken();
	return Boolean(token && token.trim().length > 0 && !token.trim().startsWith("demo-"));
}

export const ShiftOpsAlertsSection: React.FC<ShiftOpsAlertsSectionProps> = ({
	clinicTimezone,
	userRole,
	isSoloDoctor = false,
	className,
	onSelectPatient,
}) => {
	const enabled = hasRealStaffToken();
	const feed = useClinicalOpsAlertsFeed(enabled);
	const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
	const [isBatchBusy, setIsBatchBusy] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	if (!enabled) {
		return null;
	}

	const effectiveSolo =
		isSoloDoctor || feed.clinicMode === "solo_doctor";

	const handleAcknowledge = async (alertId: string) => {
		if (!alertId || acknowledgingId === alertId || isBatchBusy) return;
		setAcknowledgingId(alertId);
		setActionError(null);
		try {
			await feed.acknowledge(alertId);
			showToast("Задача закрыта", "info");
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось закрыть задачу смены. Попробуйте ещё раз.";
			clientLogger.warn("[ShiftOpsAlertsSection] Acknowledge failed", {
				alertId,
				message: msg,
			});
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setAcknowledgingId(null);
		}
	};

	const handleAcknowledgeBatch = async (alertIds: readonly string[]) => {
		if (isBatchBusy || alertIds.length === 0) return;
		setIsBatchBusy(true);
		setActionError(null);
		try {
			const result = await feed.acknowledgeBatch(alertIds);
			if (result.failed.length === 0) {
				showToast(
					`Закрыто ${formatOpsTaskCountRu(result.succeededIds.length)}`,
					"info",
				);
			} else {
				const firstMsg = result.failed[0]?.message ?? "нет связи с сервером.";
				const summary = `Закрыто ${result.succeededIds.length} из ${alertIds.length}. Не удалось закрыть ${result.failed.length}: ${firstMsg}`;
				setActionError(summary);
				showToast(summary, "error");
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось закрыть выбранные задачи. Попробуйте ещё раз.";
			clientLogger.warn("[ShiftOpsAlertsSection] Batch acknowledge failed", {
				message: msg,
			});
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setIsBatchBusy(false);
		}
	};

	const handleNavigate = (nav: OpsAlertNavigationAction) => {
		if (nav.patientId) {
			onSelectPatient?.(nav.patientId);
		}
		navigateClinicHash(nav.target);
	};

	return (
		<ShiftOpsAlertsCard
			items={feed.items}
			totalActiveCount={feed.totalActiveCount}
			hasMoreOnServer={feed.hasMoreOnServer}
			isCappedByServerLimit={feed.isCappedByServerLimit}
			isLoadingMore={feed.isLoadingMore}
			isBatchBusy={isBatchBusy}
			error={feed.error}
			actionError={actionError}
			acknowledgingId={acknowledgingId}
			clinicTimezone={clinicTimezone}
			userRole={userRole}
			isSoloDoctor={effectiveSolo}
			className={className}
			onRetry={feed.refresh}
			onLoadMore={feed.loadMore}
			onDismissActionError={() => setActionError(null)}
			onAcknowledge={(id) => {
				void handleAcknowledge(id);
			}}
			onAcknowledgeBatch={(ids) => {
				void handleAcknowledgeBatch(ids);
			}}
			onNavigate={handleNavigate}
		/>
	);
};
