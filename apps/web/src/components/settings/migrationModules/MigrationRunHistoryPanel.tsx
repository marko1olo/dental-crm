/**
 * apps/web/src/components/settings/migrationModules/MigrationRunHistoryPanel.tsx
 *
 * Collapsible history of clinic migration runs (GET /api/migration/runs)
 * with clinicTimezone formatting, honest Empty/Error/Retry states, and
 * responsive desktop table / mobile Apple HIG cards.
 */

import type { MigrationRunSummary } from "@dental/shared";
import {
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { AlertCircle, ChevronDown, ChevronUp, History, RefreshCw } from "lucide-react";
import React, { useMemo, useState } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteSkeleton,
	DenteStatusBanner,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import {
	labelForMigrationRunStatus,
	toneForMigrationStatus,
} from "./migrationWizardLabels";

export interface MigrationRunHistoryPanelProps {
	readonly runs: readonly MigrationRunSummary[];
	readonly loading: boolean;
	readonly error: string | null;
	readonly clinicTimezone?: string | null | undefined;
	readonly defaultExpanded?: boolean | undefined;
	readonly onRefresh: () => void;
	readonly onInspectQuarantine: (run: MigrationRunSummary) => void;
}

export function formatMigrationDate(
	iso: string | null | undefined,
	clinicTimezone?: string | null,
): string {
	if (!iso) return "Дата не указана";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "Дата не указана";
	return formatInClinicTz(
		parsed,
		resolveClinicTimeZone(clinicTimezone),
		"DD.MM.YYYY HH:mm",
	);
}

export function MigrationRunHistoryPanel({
	runs,
	loading,
	error,
	clinicTimezone,
	defaultExpanded = false,
	onRefresh,
	onInspectQuarantine,
}: MigrationRunHistoryPanelProps): React.ReactElement {
	const [expanded, setExpanded] = useState(defaultExpanded);

	const attentionRunsCount = useMemo(
		() =>
			runs.filter(
				(run) =>
					run.quarantinedRows > 0 ||
					run.status === "completed_with_quarantine",
			).length,
		[runs],
	);

	const columns: Array<DenteVirtualColumn<MigrationRunSummary>> = useMemo(
		() => [
			{
				key: "source",
				header: "Источник",
				render: (run) => (
					<div className="min-w-0">
						<div
							className="font-medium text-[var(--ink)] [overflow-wrap:anywhere]"
							title={run.sourceName}
						>
							{run.sourceName}
						</div>
						{run.dryRun && (
							<div className="text-xs text-[var(--muted)]">
								Пробная проверка
							</div>
						)}
					</div>
				),
			},
			{
				key: "date",
				header: "Дата",
				widthClass: "w-[96px]",
				render: (run) => {
					const formatted = formatMigrationDate(
						run.finishedAt ?? run.startedAt,
						clinicTimezone,
					);
					const [datePart, timePart] = formatted.split(" ");
					return (
						<div className="text-xs text-[var(--ink-2)] tabular-nums leading-4">
							<div>{datePart ?? formatted}</div>
							{timePart ? (
								<div className="text-[var(--muted)]">{timePart}</div>
							) : null}
						</div>
					);
				},
			},
			{
				key: "status",
				header: "Статус",
				widthClass: "w-[132px]",
				render: (run) => (
					<DenteBadge tone={toneForMigrationStatus(run.status)}>
						{labelForMigrationRunStatus(run.status)}
					</DenteBadge>
				),
			},
			{
				key: "rows",
				header: "Строки",
				align: "right",
				widthClass: "w-[144px]",
				render: (run) => (
					<div className="text-xs tabular-nums leading-4 text-[var(--ink-2)]">
						<div>{`Загружено: ${run.loadedRows}`}</div>
						{run.updatedRows > 0 ? (
							<div className="text-[var(--muted)]">
								{`Обновлено: ${run.updatedRows}`}
							</div>
						) : null}
						{run.quarantinedRows > 0 ? (
							<div className="font-medium text-[var(--bad-fg)]">
								{`К правке: ${run.quarantinedRows}`}
							</div>
						) : null}
					</div>
				),
			},
			{
				key: "actions",
				header: "Проверка",
				align: "right",
				widthClass: "w-[138px]",
				render: (run) => (
					<DenteButton
						variant={run.quarantinedRows > 0 ? "secondary" : "ghost"}
						size="sm"
						onClick={() => onInspectQuarantine(run)}
						data-testid="migration-run-quarantine-btn"
					>
						{run.quarantinedRows > 0
							? `К правке (${run.quarantinedRows})`
							: "Журнал"}
					</DenteButton>
				),
			},
		],
		[clinicTimezone, onInspectQuarantine],
	);

	return (
		<DenteCard padding="sm" data-testid="migration-history-panel">
			<div
				className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 ${expanded ? "pb-3 mb-2 border-b border-[var(--line)]" : ""}`}
			>
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<span className="inline-flex items-center gap-2 whitespace-nowrap">
						<History className="w-4 h-4 text-[var(--muted)] shrink-0" />
						<h3 className="m-0 text-sm sm:text-base font-semibold text-[var(--ink)] whitespace-nowrap">
							История переносов
						</h3>
					</span>
					{runs.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5">
							<DenteBadge tone="neutral">{`Всего: ${runs.length}`}</DenteBadge>
							{attentionRunsCount > 0 && (
								<DenteBadge tone="warning">
									{`С замечаниями: ${attentionRunsCount}`}
								</DenteBadge>
							)}
						</div>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{expanded && (
						<DenteButton
							variant="ghost"
							size="sm"
							loading={loading}
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							onClick={onRefresh}
							data-testid="migration-history-refresh-btn"
						>
							Обновить
						</DenteButton>
					)}
					<DenteButton
						variant="secondary"
						size="sm"
						rightIcon={
							expanded ? (
								<ChevronUp className="w-4 h-4" />
							) : (
								<ChevronDown className="w-4 h-4" />
							)
						}
						onClick={() => setExpanded((prev) => !prev)}
						aria-expanded={expanded}
						data-testid="migration-history-toggle-btn"
					>
						{expanded ? "Скрыть" : "Показать"}
					</DenteButton>
				</div>
			</div>

			{expanded ? (
				<div className="space-y-3 pt-1">
					<DenteStatusBanner
						visible={Boolean(error)}
						tone="warning"
						message={error}
						actionLabel="Повторить"
						onAction={onRefresh}
					/>

					{loading && runs.length === 0 ? (
						<div className="space-y-2 py-2" aria-label="Загрузка истории переносов">
							<DenteSkeleton variant="line" className="h-10 w-full" />
							<DenteSkeleton variant="line" className="h-10 w-full" />
						</div>
					) : runs.length === 0 && !error ? (
						<DenteEmptyState
							compact
							variant="plain"
							icon={<History className="w-7 h-7 text-[var(--muted)]" />}
							title="Переносов пока не было"
							description="После первого переноса здесь появятся даты, итоги по строкам и записи, требующие проверки."
						/>
					) : runs.length > 0 ? (
						<DenteVirtualTable
							rows={runs}
							columns={columns}
							getRowKey={(run) => run.runId}
							rowHeightPx={64}
							containerHeightPx={Math.min(480, Math.max(240, runs.length * 80))}
							ariaLabel="История переносов базы клиники"
							renderMobileCard={(run) => (
								<div className="w-full min-w-0 space-y-2 py-1">
									<div className="flex items-start justify-between gap-2">
										<div className="min-w-0">
											<div className="text-sm font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
												{run.sourceName}
											</div>
											<div className="text-xs text-[var(--muted)] tabular-nums mt-0.5">
												{formatMigrationDate(
													run.finishedAt ?? run.startedAt,
													clinicTimezone,
												)}
												{run.dryRun ? " · Пробная проверка" : ""}
											</div>
										</div>
										<DenteBadge tone={toneForMigrationStatus(run.status)}>
											{labelForMigrationRunStatus(run.status)}
										</DenteBadge>
									</div>

									<div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
										<div className="flex items-center justify-between gap-1">
											<span className="text-[var(--muted)]">Загружено</span>
											<span className="tabular-nums font-medium text-[var(--ink)]">
												{run.loadedRows}
											</span>
										</div>
										<div className="flex items-center justify-between gap-1">
											<span className="text-[var(--muted)]">Обновлено</span>
											<span className="tabular-nums text-[var(--ink-2)]">
												{run.updatedRows}
											</span>
										</div>
										<div className="flex items-center justify-between gap-1">
											<span className="text-[var(--muted)]">Совпадений</span>
											<span className="tabular-nums text-[var(--muted)]">
												{run.duplicateRows}
											</span>
										</div>
										<div className="flex items-center justify-between gap-1">
											<span className="text-[var(--muted)]">К правке</span>
											<span
												className={
													run.quarantinedRows > 0
														? "tabular-nums font-semibold text-[var(--bad-fg)]"
														: "tabular-nums text-[var(--muted)]"
												}
											>
												{run.quarantinedRows}
											</span>
										</div>
									</div>

									{run.errorMessage && (
										<div className="flex items-start gap-1.5 text-xs text-[var(--warn-fg)]">
											<AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
											<span className="[overflow-wrap:anywhere]">{run.errorMessage}</span>
										</div>
									)}

									<div className={run.quarantinedRows > 0 ? "w-full" : "flex justify-end"}>
										<DenteButton
											variant={run.quarantinedRows > 0 ? "secondary" : "ghost"}
											size={run.quarantinedRows > 0 ? "md" : "sm"}
											className={run.quarantinedRows > 0 ? "w-full" : "w-auto"}
											onClick={() => onInspectQuarantine(run)}
											data-testid="migration-run-quarantine-btn-mobile"
										>
											{run.quarantinedRows > 0
												? `К правке (${run.quarantinedRows})`
												: "Журнал"}
										</DenteButton>
									</div>
								</div>
							)}
						/>
					) : null}
				</div>
			) : null}
		</DenteCard>
	);
}
