/**
 * apps/web/src/components/settings/migrationModules/MigrationPreviewAndValidationStep.tsx
 *
 * Preview of parsed patient cards, phone duplicate detection (+7...),
 * deduplication summary metrics, and running/reconciliation report views.
 */

import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Phone, Users } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney, DenteSegmented, DenteVirtualTable } from "../../ui";
import { MigrationReportPanel } from "../migration/MigrationReportPanel";
import { MigrationRunningPanel } from "../migration/MigrationRunningPanel";
import type {
	DeduplicationReport,
	ParsedPatientPreviewRow,
	ReconciliationResponse,
	RunStatus,
	WizardStep,
} from "./migrationWizardTypes";

export interface MigrationPreviewAndValidationStepProps {
	step: WizardStep;
	previewRows: ParsedPatientPreviewRow[];
	dedupReport: DeduplicationReport;
	status: RunStatus | null;
	report: ReconciliationResponse | null;
	dryRun: boolean;
	runId: string;
	busy: boolean;
	downloadButton: React.ReactNode;
	onCancelRun: () => void;
	onLiveRun: () => void;
	onRollback: () => void;
	onRestart: () => void;
}

export function MigrationPreviewAndValidationStep({
	step,
	previewRows,
	dedupReport,
	status,
	report,
	dryRun,
	runId,
	busy,
	downloadButton,
	onCancelRun,
	onLiveRun,
	onRollback,
	onRestart,
}: MigrationPreviewAndValidationStepProps) {
	const [statusFilter, setStatusFilter] = useState<
		"all" | "ready" | "duplicate" | "invalid"
	>("all");

	const filteredPreviewRows = previewRows.filter((row) =>
		statusFilter === "all" ? true : row.validationStatus === statusFilter,
	);

	const filterOptions = [
		{ value: "all" as const, label: `Все (${dedupReport.totalRows})` },
		{ value: "ready" as const, label: `К импорту (${dedupReport.readyCount})` },
		{
			value: "duplicate" as const,
			label: `Дубликаты (${dedupReport.duplicateCount})`,
			testId: "migration-filter-duplicates-btn",
		},
		...(dedupReport.invalidCount > 0
			? [{ value: "invalid" as const, label: `Ошибки (${dedupReport.invalidCount})` }]
			: []),
	];

	return (
		<div className="space-y-4" data-testid="migration-preview-and-validation-step">
			{previewRows.length > 0 && (
				<div
					className="p-4 rounded-2xl border border-[var(--line)] bg-[var(--paper)] space-y-3"
					data-testid="migration-patient-preview-card"
				>
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<h4 className="m-0 text-sm font-bold text-[var(--ink)] flex items-center gap-2">
								<Users className="w-4 h-4 text-[var(--primary-text,var(--accent-text))]" aria-hidden="true" />
								Предпросмотр карточек пациентов и дедупликация телефонов
							</h4>
							<p className="m-0 text-xs text-[var(--muted)]">
								Телефоны автоматически приведены к формату +7, дубликаты помечены до записи в БД
							</p>
						</div>

						<DenteSegmented
							size="sm"
							value={statusFilter}
							onChange={setStatusFilter}
							options={filterOptions}
							ariaLabel="Фильтр строк импорта"
						/>
					</div>

					<DenteVirtualTable
						rows={filteredPreviewRows.slice(0, 15)}
						getRowKey={(row) => String(row.rowIndex)}
						rowHeightPx={46}
						containerHeightPx={380}
						ariaLabel="Предпросмотр импорта пациентов"
						columns={[
							{
								key: "rowIndex",
								header: "#",
								widthClass: "w-12",
								render: (row) => <span className="text-[var(--muted)] font-mono">{row.rowIndex}</span>,
							},
							{
								key: "fullName",
								header: "ФИО пациента",
								render: (row) => <span className="font-semibold text-[var(--ink)]">{row.fullName}</span>,
							},
							{
								key: "phone",
								header: "Телефон (+7)",
								render: (row) => (
									<span className="inline-flex items-center gap-1 font-mono text-xs text-[var(--ink)]">
										<Phone className="w-3 h-3 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
										{row.normalizedPhone}
									</span>
								),
							},
							{
								key: "balance",
								header: "Баланс",
								align: "right",
								render: (row) => (
									<DenteMoney
										kopecks={rublesToKopecks(row.balanceRub)}
										size="xs"
										emphasize={row.balanceRub < 0 ? "debt" : "default"}
									/>
								),
							},
							{
								key: "lastVisitDate",
								header: "Последний приём",
								render: (row) => <span className="text-[var(--muted)]">{row.lastVisitDate || "—"}</span>,
							},
							{
								key: "status",
								header: "Статус проверки",
								render: (row) =>
									row.validationStatus === "ready" ? (
										<span className="inline-flex items-center gap-1 text-[var(--primary-text,var(--accent-text))] font-semibold">
											<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
											Готов к записи
										</span>
									) : (
										<span className="inline-flex items-center gap-1 text-[var(--warn-fg)] font-semibold">
											<AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
											{row.validationReason}
										</span>
									),
							},
						]}
						renderMobileCard={(row) => (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1 text-xs">
								<div className="flex items-center justify-between gap-2">
									<span className="font-semibold text-[var(--ink)]">{row.fullName}</span>
									<DenteMoney kopecks={rublesToKopecks(row.balanceRub)} size="xs" />
								</div>
								<div className="flex items-center justify-between text-[var(--muted)]">
									<span className="font-mono">{row.normalizedPhone}</span>
									<span>{row.validationStatus === "ready" ? "Готов" : row.validationReason}</span>
								</div>
							</div>
						)}
					/>
				</div>
			)}

			{step === "running" && (
				<MigrationRunningPanel
					status={status}
					dryRun={dryRun}
					onCancel={onCancelRun}
				/>
			)}

			{step === "report" && report !== null && status !== null && (
				<MigrationReportPanel
					report={report}
					status={status}
					dryRun={dryRun}
					runId={runId}
					busy={busy}
					downloadButton={downloadButton}
					onLiveRun={onLiveRun}
					onRollback={onRollback}
					onRestart={onRestart}
				/>
			)}
		</div>
	);
}
