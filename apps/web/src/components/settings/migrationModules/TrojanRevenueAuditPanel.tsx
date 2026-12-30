/**
 * apps/web/src/components/settings/migrationModules/TrojanRevenueAuditPanel.tsx
 *
 * Панель аудита упущенной выручки до или после переноса базы клиники.
 * Все суммы отображаются строго в копейках через DenteMoney (без float / 100).
 */

import type { TrojanAuditCaseEvidence, TrojanRevenueAuditReport } from "@dental/shared";
import { Download, FileSpreadsheet, TrendingUp } from "lucide-react";
import React from "react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteStatusBanner,
} from "../../ui";

export interface TrojanRevenueAuditPanelProps {
	readonly report: TrojanRevenueAuditReport | null;
	readonly loading: boolean;
	readonly pdfLoading: boolean;
	readonly error: string | null;
	readonly onRunAudit: () => void;
	readonly onDownloadPdf: () => void;
}

const AUDIT_CATEGORY_LABELS: Readonly<
	Record<TrojanAuditCaseEvidence["category"], string>
> = {
	orphan_completed_work: "Выполненные работы без счёта",
	uncollected_plan: "Неоплаченные этапы планов",
	unclosed_advance: "Незакрытые авансы",
	unbilled_consumable_delta: "Расходники вне списания",
	phantom_appointment_gap: "Визиты без начислений",
};

export const TrojanRevenueAuditPanel: React.FC<TrojanRevenueAuditPanelProps> = ({
	report,
	loading,
	pdfLoading,
	error,
	onRunAudit,
	onDownloadPdf,
}) => {
	const breakdownRows = report
		? [
				{
					key: "orphan",
					label: "Выполненные работы без счёта",
					kopecks: report.orphanCompletedWorkKopecks,
				},
				{
					key: "plans",
					label: "Неоплаченные этапы планов лечения",
					kopecks: report.uncollectedPlansKopecks,
				},
				{
					key: "advances",
					label: "Незакрытые авансы пациентов",
					kopecks: report.unclosedAdvancesKopecks,
				},
				{
					key: "consumables",
					label: "Расхождение по списанию материалов",
					kopecks: report.unbilledConsumablesDeltaKopecks,
				},
				{
					key: "appointments",
					label: "Состоявшиеся визиты без начисления",
					kopecks: report.phantomAppointmentsDeltaKopecks,
				},
			]
		: [];

	return (
		<DenteCard
			title="Аудит упущенной выручки"
			subtitle="Поиск неоплаченных работ, зависших этапов планов и незакрытых авансов по текущей выгрузке"
			headerActions={
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<TrendingUp className="w-3.5 h-3.5" />}
						loading={loading}
						onClick={onRunAudit}
						data-testid="m7-run-revenue-audit-btn"
					>
						{report ? "Пересчитать аудит" : "Найти упущенную выручку"}
					</DenteButton>
					{report && (
						<DenteButton
							variant="ghost"
							size="sm"
							leftIcon={<Download className="w-3.5 h-3.5" />}
							loading={pdfLoading}
							onClick={onDownloadPdf}
							data-testid="m7-download-revenue-audit-pdf-btn"
						>
							Скачать PDF-отчёт
						</DenteButton>
					)}
				</div>
			}
			data-testid="m7-revenue-audit-panel"
		>
			<div className="space-y-3" data-testid="m7-revenue-audit-body">
				{error && <DenteStatusBanner tone="warning" message={error} />}

				{!report ? (
					<div className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
						<div className="flex items-start gap-2.5 min-w-0">
							<FileSpreadsheet className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
							<div className="text-xs text-[var(--muted)] leading-relaxed">
								Перед запуском или после переноса можно проверить архив на зависшие начисления и получить обезличенную сводку для руководителя.
							</div>
						</div>
					</div>
				) : (
					<>
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 flex flex-wrap items-center justify-between gap-3">
							<div>
								<div className="text-xs text-[var(--muted)]">
									Выявленный резерв возврата выручки
								</div>
								<div className="text-xs text-[var(--ink-2)] mt-0.5">
									Обезличенный расчёт без передачи персональных данных
								</div>
							</div>
							<div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 min-w-0">
								<DenteBadge tone="info">Обезличенный отчёт</DenteBadge>
								<DenteMoney
									kopecks={BigInt(report.totalFrozenRevenueKopecks)}
									size="md"
									emphasize="positive"
									className="text-base sm:text-xl font-bold"
								/>
							</div>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
							{breakdownRows.map((row) => (
								<div
									key={row.key}
									className="rounded-lg bg-[var(--paper-soft)] px-3 py-2.5 flex items-center justify-between gap-2"
								>
									<span className="text-xs text-[var(--muted)] leading-snug">
										{row.label}
									</span>
									<DenteMoney kopecks={BigInt(row.kopecks)} size="sm" />
								</div>
							))}
						</div>

						{report.dataCompletenessWarnings.length > 0 && (
							<DenteStatusBanner
								tone="warning"
								message="Неполное покрытие таблиц в текущей выгрузке"
								detail={report.dataCompletenessWarnings.join(" ")}
							/>
						)}

						{report.topCases.length > 0 && (
							<div className="space-y-1.5">
								<div className="text-xs font-semibold text-[var(--ink-2)]">
									Крупнейшие выявленные расхождения ({report.topCases.length})
								</div>
								<div className="space-y-1.5">
									{report.topCases.slice(0, 5).map((item, index) => (
										<div
											key={`${item.patientIdMasked}-${item.category}-${index}`}
											className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
										>
											<div className="min-w-0">
												<div className="flex flex-wrap items-center gap-1.5">
													<span className="font-semibold text-[var(--ink)]">
														Карта {item.patientIdMasked}
													</span>
													<DenteBadge tone="neutral">
														{AUDIT_CATEGORY_LABELS[item.category]}
													</DenteBadge>
												</div>
												<div className="text-[var(--muted)] mt-0.5 break-words leading-snug">
													{item.summary}
												</div>
											</div>
											<DenteMoney
												kopecks={BigInt(item.amountKopecks)}
												size="sm"
												emphasize="debt"
											/>
										</div>
									))}
								</div>
							</div>
						)}
					</>
				)}
			</div>
		</DenteCard>
	);
};

export default TrojanRevenueAuditPanel;
