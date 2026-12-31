/**
 * apps/web/src/components/settings/audit/StaffActionJournalSection.tsx
 *
 * Staff Action & Security Audit Journal.
 * Delegates filtering and event rendering to auditModules/AuditLogFilterBar and AuditLogEventsTable.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StaffActionAuditEntry } from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { FileText, History, RefreshCw } from "lucide-react";
import { showToast } from "../../GlobalToast";
import {
	canRoleViewAuditJournal,
	type SettingsVisibilityContext,
} from "../../../features/settings-onboarding/shell/types";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { extractCachedStaffRole } from "../../../native/workstation/workstationStandbyAndLeaseClient";
import clientLogger from "../../../services/logging/clientLogger";
import { getCachedActiveStaffUser } from "../../../services/offline/offlineStorage";
import { settingsRequestRawResult } from "../../../services/settingsApi";
import { DenteButton } from "../../ui";
import {
	buildAuditReportMarkdown,
	formatAuditAmountDisplay,
	formatAuditReasonForUi,
} from "../auditModules/auditDisplayFormatters";
import {
	ACTION_LABELS,
	AuditLogFilterBar,
	filterStaffAuditRows,
	humanizeAuditRole,
	normalizeAuditRow,
	type StaffAuditRow,
} from "../auditModules/AuditLogFilterBar";
import { AuditLogEventsTable } from "../auditModules/AuditLogEventsTable";

export type { StaffAuditRow };

export interface StaffActionJournalSectionProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

function extractAuditLogsList(raw: unknown): Array<Record<string, unknown>> {
	if (!isPlainRecord(raw)) return [];
	const dataNode = isPlainRecord(raw.data) ? raw.data : raw;
	const logs = dataNode.logs;
	if (!Array.isArray(logs)) return [];
	return logs.filter(isPlainRecord);
}

function staffAuditEntryToRecord(entry: StaffActionAuditEntry): Record<string, unknown> {
	return {
		id: entry.id,
		actionType: entry.actionType,
		entityType: entry.entityType,
		entityId: entry.entityId,
		patientId: entry.patientId,
		actorUserId: entry.actorUserId,
		actorRole: entry.actorRole,
		actorName: entry.actorName,
		details: entry.details,
		reason: entry.reason,
		organizationId: entry.organizationId,
		clientTimestamp: entry.clientTimestamp,
	};
}

function auditLoadErrorText(status: number | undefined): string {
	if (status === 401 || status === 403) {
		return "Недостаточно прав для чтения журнала действий. Войдите под владельцем, главврачом или бухгалтером клиники.";
	}
	if (status !== undefined && status >= 500) {
		return "Сервер клиники не собрал журнал действий. Локальные события показаны ниже — нажмите «Повторить».";
	}
	return "Не удалось загрузить журнал действий с сервера. Проверьте связь и нажмите «Повторить».";
}

export function StaffActionJournalSection({
	visibility,
	clinicTimezone,
}: StaffActionJournalSectionProps = {}): React.JSX.Element | null {
	const resolvedRole =
		visibility?.role ?? extractCachedStaffRole(getCachedActiveStaffUser()) ?? undefined;
	const canView = canRoleViewAuditJournal({
		role: resolvedRole,
		clinicMode: visibility?.clinicMode,
		isSoloDoctor: visibility?.isSoloDoctor,
	});
	const resolvedTimeZone = resolveClinicTimeZone(clinicTimezone);

	const [rows, setRows] = useState<StaffAuditRow[]>([]);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [searchQuery, setSearchQuery] = useState<string>("");
	const [actionCategory, setActionCategory] = useState<string>("all");
	const [operationFilter, setOperationFilter] = useState<string>("all");
	const [entityTypeFilter, setEntityTypeFilter] = useState<string>("all");
	const [actorFilter, setActorFilter] = useState<string>("all");
	const [discountMinPercent, setDiscountMinPercent] = useState<number | null>(null);
	const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
	const abortControllerRef = useRef<AbortController | null>(null);

	const loadJournal = useCallback(async () => {
		if (!canView) return;
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setIsLoading(true);
		setLoadError(null);
		try {
			const params = new URLSearchParams();
			params.set("limit", "100");
			if (entityTypeFilter !== "all") {
				params.set("entityType", entityTypeFilter);
			}
			if (operationFilter !== "all") {
				params.set("action", operationFilter);
			}
			if (discountMinPercent !== null) {
				params.set("discountMinPercent", String(discountMinPercent));
			}

			const result = await settingsRequestRawResult(
				"GET",
				`/api/audit/logs?${params.toString()}`,
				undefined,
				{ signal: controller.signal },
			);
			const rawList: Array<Record<string, unknown>> = [];

			if (result.ok) {
				rawList.push(...extractAuditLogsList(result.data));
			} else if (!controller.signal.aborted) {
				setLoadError(auditLoadErrorText(result.status));
			}

			// Add offline local records from clientLogger
			const offline = clientLogger.getOfflineStaffAuditBuffer();
			for (const entry of offline) {
				rawList.push(staffAuditEntryToRecord(entry));
			}

			const mapped = rawList.map((raw, idx) => normalizeAuditRow(raw, idx));
			// Sort newest first
			mapped.sort(
				(a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
			);
			if (!controller.signal.aborted) {
				setRows(mapped);
			}
		} catch (err) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			clientLogger.warn("[StaffActionJournalSection] Ошибка загрузки журнала:", err);
			setLoadError(auditLoadErrorText(undefined));
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [canView, discountMinPercent, entityTypeFilter, operationFilter]);

	useEffect(() => {
		if (!canView) return;
		void loadJournal();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [canView, loadJournal]);

	const availableActors = useMemo(() => {
		const set = new Set<string>();
		rows.forEach((r) => {
			if (r.actorName && r.actorName !== "Сотрудник клиники") {
				set.add(r.actorName);
			}
		});
		return Array.from(set).sort();
	}, [rows]);

	const filteredRows = useMemo(() => {
		return filterStaffAuditRows(rows, {
			searchQuery,
			actionCategory,
			operationFilter,
			entityTypeFilter,
			actorFilter,
			discountMinPercent,
		});
	}, [
		rows,
		searchQuery,
		actionCategory,
		operationFilter,
		entityTypeFilter,
		actorFilter,
		discountMinPercent,
	]);

	if (!canView) {
		return null;
	}

	const formatDateTimeRu = (iso: string) => {
		try {
			const d = new Date(iso);
			if (Number.isNaN(d.getTime())) return iso || "—";
			return d.toLocaleString("ru-RU", {
				day: "2-digit",
				month: "2-digit",
				year: "numeric",
				hour: "2-digit",
				minute: "2-digit",
				second: "2-digit",
				timeZone: resolvedTimeZone,
			});
		} catch (err) {
			clientLogger.warn("[StaffActionJournal] Failed to format audit timestamp:", err);
			return iso;
		}
	};

	const handleDownloadReport = useCallback(() => {
		if (filteredRows.length === 0) {
			showToast("Нет записей журнала для сохранения отчёта", "warning");
			return;
		}
		const { fileName, content } = buildAuditReportMarkdown(
			filteredRows.map((row) => {
				const amount = formatAuditAmountDisplay(row.amountKopecks, row.actionType);
				return {
					timestamp: row.timestamp,
					actionLabel: ACTION_LABELS[row.actionType]?.label ?? row.actionType,
					entityType: row.entityType,
					actorName: row.actorName,
					actorRoleLabel: humanizeAuditRole(row.actorRole),
					ipAddress: row.ipAddress,
					amountText: amount?.text ?? null,
					discountPercent: row.discountPercent,
					reasonText: formatAuditReasonForUi(row.reason),
				};
			}),
			resolvedTimeZone,
		);
		if (typeof window !== "undefined" && typeof document !== "undefined") {
			const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
			const url = URL.createObjectURL(blob);
			try {
				const link = document.createElement("a");
				link.href = url;
				link.download = fileName;
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
			} finally {
				URL.revokeObjectURL(url);
			}
		}
		showToast(`Отчёт сохранён: ${fileName}`, "success");
	}, [filteredRows, resolvedTimeZone]);

	const countLabel = formatPlural("ru-RU", filteredRows.length, {
		one: "# запись",
		few: "# записи",
		many: "# записей",
		other: "# записей",
	});

	return (
		<section
			className="staff-audit-journal-card scroll-mt-20 rounded-xl bg-[var(--paper)] border border-[var(--line)] p-4 max-md:p-2.5 flex flex-col gap-3 max-md:gap-2 min-w-0"
			data-testid="staff-action-audit-journal"
		>
			<div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 max-md:gap-1.5 min-w-0">
				<div className="min-w-0 sm:flex-1">
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
						<History size={18} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h3 className="m-0 text-[15px] font-bold text-[var(--ink)] leading-snug break-words min-w-0">
							Журнал критических действий персонала
						</h3>
						<span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--teal-surface)] whitespace-nowrap shrink-0">
							<span className="text-[var(--primary-text)]">{countLabel}</span>
						</span>
					</div>
					<p className="m-0 mt-1 max-md:mt-0.5 text-xs text-[var(--ink-muted)] leading-snug max-md:hidden">
						Правки цен и ставок, крупные скидки, возвраты, отмены записей и выгрузки базы.
					</p>
				</div>

				<div className="flex items-center gap-2 shrink-0 sm:self-start">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void loadJournal()}
						disabled={isLoading}
						className="min-h-[32px] max-md:min-h-[44px]"
						aria-label="Обновить журнал действий"
						leftIcon={
							<RefreshCw
								size={14}
								className={`shrink-0 ${isLoading ? "animate-spin" : ""}`}
								aria-hidden="true"
							/>
						}
					>
						{isLoading ? "Обновляю" : "Обновить"}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleDownloadReport}
						data-testid="audit-journal-export"
						className="min-h-[32px] max-md:min-h-[44px] whitespace-nowrap"
						leftIcon={<FileText size={14} className="shrink-0" aria-hidden="true" />}
					>
						Скачать отчёт
					</DenteButton>
				</div>
			</div>

			<AuditLogFilterBar
				searchQuery={searchQuery}
				onSearchQueryChange={setSearchQuery}
				actionCategory={actionCategory}
				onActionCategoryChange={setActionCategory}
				operationFilter={operationFilter}
				onOperationFilterChange={setOperationFilter}
				entityTypeFilter={entityTypeFilter}
				onEntityTypeFilterChange={setEntityTypeFilter}
				actorFilter={actorFilter}
				onActorFilterChange={setActorFilter}
				discountMinPercent={discountMinPercent}
				onDiscountMinPercentChange={setDiscountMinPercent}
				availableActors={availableActors}
			/>

			{loadError ? (
				<div
					role="alert"
					data-testid="staff-action-journal-error"
					className="rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-line)] px-3 py-2.5 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
				>
					<span>{loadError}</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void loadJournal()}
						disabled={isLoading}
						className="min-h-[32px] max-md:min-h-[44px]"
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			<AuditLogEventsTable
				rows={filteredRows}
				expandedRowId={expandedRowId}
				onToggleExpand={(id) =>
					setExpandedRowId((prev) => (prev === id ? null : id))
				}
				formatDateTimeRu={formatDateTimeRu}
				clinicTimezone={resolvedTimeZone}
			/>
		</section>
	);
}

export default StaffActionJournalSection;
