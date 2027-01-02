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
import { useClinicalOpsAlertsFeed } from "./useClinicalOpsAlertsFeed";

const DEFAULT_VISIBLE_LIMIT = 3;

export interface ShiftOpsAlertsCardProps {
	readonly items: readonly ClinicalOpsAlertDto[];
	readonly totalActiveCount?: number | undefined;
	readonly error?: string | null | undefined;
	readonly actionError?: string | null | undefined;
	readonly acknowledgingId?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly userRole?: string | null | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly className?: string | undefined;
	readonly onRetry?: (() => void) | undefined;
	readonly onDismissActionError?: (() => void) | undefined;
	readonly onAcknowledge: (alertId: string) => void;
	readonly onNavigate: (nav: OpsAlertNavigationAction) => void;
}

export const ShiftOpsAlertsCard: React.FC<ShiftOpsAlertsCardProps> = ({
	items,
	totalActiveCount,
	error = null,
	actionError = null,
	acknowledgingId = null,
	clinicTimezone,
	userRole,
	isSoloDoctor = false,
	className = "",
	onRetry,
	onDismissActionError,
	onAcknowledge,
	onNavigate,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);

	const sortedItems = useMemo(() => sortOpsAlertsByPriority(items), [items]);
	const visibleItems = isExpanded
		? sortedItems
		: sortedItems.slice(0, DEFAULT_VISIBLE_LIMIT);
	const hiddenCount = Math.max(0, sortedItems.length - visibleItems.length);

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
									disabled={isBusy}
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

			{hiddenCount > 0 || (isExpanded && sortedItems.length > DEFAULT_VISIBLE_LIMIT) ? (
				<div className="px-3.5 py-2 border-t border-[var(--line-subtle,var(--line))] bg-[var(--paper-soft)]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						className="h-8 max-md:min-h-[44px] max-md:h-11 justify-center text-xs text-[var(--primary-text)]"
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
	const [actionError, setActionError] = useState<string | null>(null);

	if (!enabled) {
		return null;
	}

	const effectiveSolo =
		isSoloDoctor || feed.clinicMode === "solo_doctor";

	const handleAcknowledge = async (alertId: string) => {
		if (!alertId || acknowledgingId === alertId) return;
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
			error={feed.error}
			actionError={actionError}
			acknowledgingId={acknowledgingId}
			clinicTimezone={clinicTimezone}
			userRole={userRole}
			isSoloDoctor={effectiveSolo}
			className={className}
			onRetry={feed.refresh}
			onDismissActionError={() => setActionError(null)}
			onAcknowledge={(id) => {
				void handleAcknowledge(id);
			}}
			onNavigate={handleNavigate}
		/>
	);
};
