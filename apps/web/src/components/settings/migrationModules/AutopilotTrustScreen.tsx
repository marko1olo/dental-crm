/**
 * apps/web/src/components/settings/migrationModules/AutopilotTrustScreen.tsx
 *
 * Экран №2A: Уверенный Автопилот переноса (1 Primary CTA #0d9488).
 */

import type { BundleProbeResponse } from "@dental/shared";
import { CheckCircle2, FileSpreadsheet, ShieldCheck, SlidersHorizontal } from "lucide-react";
import React from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteStatusBanner,
} from "../../ui";
import { labelForBundleEntity } from "./migrationWizardTypes";
import { DualSourceMergePanel } from "./DualSourceMergePanel";
import { TrojanRevenueAuditPanel } from "./TrojanRevenueAuditPanel";
import { useMigrationM7Controller } from "./useMigrationM7Controller";

export interface AutopilotTrustScreenProps {
	readonly probe: BundleProbeResponse;
	readonly busy: boolean;
	readonly onStartMigration: () => void;
	readonly onStartDryRun: () => void;
	readonly onOpenExpert: () => void;
	readonly onOpenQuiz: () => void;
	readonly onChangeFiles: () => void;
}

export function AutopilotTrustScreen({
	probe,
	busy,
	onStartMigration,
	onStartDryRun,
	onOpenExpert,
	onOpenQuiz,
	onChangeFiles,
}: AutopilotTrustScreenProps): React.ReactElement {
	const clinicLocale = useClinicLocale();
	const m7 = useMigrationM7Controller(probe.bundle.id);
	const confidencePct = Math.round(probe.overallConfidence * 100);
	const pendingQuestions = probe.clarificationSession.pendingQuestions.length;
	const vendorLabel = probe.detectedVendorName ?? "Выгрузка клиники";

	const kpis = [
		{ label: "Пациенты", value: probe.dryRunPreview.estimatedPatients },
		{ label: "Врачи", value: probe.dryRunPreview.estimatedDoctors },
		{ label: "Услуги", value: probe.dryRunPreview.estimatedServices },
		{ label: "Приёмы и визиты", value: probe.dryRunPreview.estimatedVisits },
		{
			label: "Счета и оплаты",
			value: probe.dryRunPreview.estimatedInvoicesAndPayments,
		},
		{
			label: "Документы и снимки",
			value: probe.dryRunPreview.estimatedDocumentsAndImages,
		},
	];

	return (
		<div className="space-y-4">
			<DenteCard
				title={`Распознан источник: ${vendorLabel}`}
				subtitle={`Таблиц в пакете: ${probe.sourcesPreview.length}. Все связи между картами и оплатами проверены.`}
				headerActions={
					<div className="flex flex-wrap items-center gap-2">
						<DenteBadge tone={confidencePct >= 90 ? "success" : "info"} dot>
							Точность {confidencePct}%
						</DenteBadge>
						{pendingQuestions > 0 && (
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onOpenQuiz}
							>
								Уточнить {pendingQuestions} вопр.
							</DenteButton>
						)}
					</div>
				}
			>
				<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
					{kpis.map((item) => (
						<div
							key={item.label}
							className="rounded-lg bg-[var(--paper-soft)] p-3"
						>
							<div className="text-xs text-[var(--muted)]">{item.label}</div>
							<div className="mt-1 text-lg font-semibold text-[var(--ink)] tabular-nums">
								{new Intl.NumberFormat(clinicLocale.staffUiLocale).format(item.value)}
							</div>
						</div>
					))}
				</div>

				<div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
					<div className="rounded-lg bg-[var(--paper-soft)] p-3 flex items-center justify-between">
						<span className="text-xs text-[var(--muted)]">Оплаты в файле</span>
						<DenteMoney
							kopecks={BigInt(probe.dryRunPreview.sourceMoneyTotalKopecks)}
							size="sm"
						/>
					</div>
					<div className="rounded-lg bg-[var(--paper-soft)] p-3 flex items-center justify-between">
						<span className="text-xs text-[var(--muted)]">Авансы пациентов</span>
						<DenteMoney
							kopecks={BigInt(probe.dryRunPreview.sourceAdvancesKopecks)}
							size="sm"
							emphasize="positive"
						/>
					</div>
					<div className="rounded-lg bg-[var(--paper-soft)] p-3 flex items-center justify-between">
						<span className="text-xs text-[var(--muted)]">Задолженности</span>
						<DenteMoney
							kopecks={BigInt(probe.dryRunPreview.sourceDebtsKopecks)}
							size="sm"
							emphasize="debt"
						/>
					</div>
				</div>

				<div className="mt-3 flex flex-wrap gap-2">
					{probe.sourcesPreview.map((src) => (
						<div
							key={src.sourceKey}
							className="inline-flex items-center gap-1.5 rounded-full bg-[var(--paper-soft)] px-2.5 py-1 text-xs text-[var(--ink-2)]"
						>
							<FileSpreadsheet className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							<span className="font-medium">{src.sourceKey}</span>
							<span className="text-[var(--muted)]">
								· {labelForBundleEntity(src.detectedEntityKind)} ({src.estimatedRows})
							</span>
						</div>
					))}
				</div>
			</DenteCard>

			<TrojanRevenueAuditPanel
				report={m7.auditReport}
				loading={m7.auditLoading}
				pdfLoading={m7.auditPdfLoading}
				error={m7.auditError}
				onRunAudit={() => {
					void m7.runRevenueAudit();
				}}
				onDownloadPdf={() => {
					void m7.downloadRevenueAuditPdf();
				}}
			/>

			<DualSourceMergePanel
				secondaryBundles={m7.secondaryBundles}
				summary={m7.mergeSummary}
				loading={m7.mergeLoading}
				error={m7.mergeError}
				onRunMerge={(params) => {
					void m7.runDualSourceMerge(params);
				}}
			/>

			<DenteStatusBanner
				tone="info"
				message="Повторных пациентов объединим без дублей, а неизвестные колонки сохраним в заметках карты."
				detail="После завершения вы получите печатный акт сверки по суммам и при необходимости сможете отменить перенос."
			/>

			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1">
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={<SlidersHorizontal className="w-4 h-4" />}
						onClick={onOpenExpert}
						disabled={busy}
					>
						Показать все поля
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="md"
						leftIcon={<ShieldCheck className="w-4 h-4" />}
						onClick={onStartDryRun}
						disabled={busy}
					>
						Пробная проверка
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="md"
						onClick={onChangeFiles}
						disabled={busy}
					>
						Другие файлы
					</DenteButton>
				</div>

				<DenteButton
					variant="primary"
					size="lg"
					clinicalAutonomy
					loading={busy}
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
					onClick={onStartMigration}
					data-testid="m5-autopilot-start-btn"
				>
					Перенести всю клинику
				</DenteButton>
			</div>
		</div>
	);
}
