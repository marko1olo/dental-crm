/**
 * apps/web/src/components/settings/migrationModules/ReconciliationActView.tsx
 *
 * Экран №4: Акт сверки переноса до копейки, разбор спорных записей, догрузка и откат.
 */

import type {
	BundleReconciliationResponse,
	MigrationBundleDetailResponse,
	MigrationEntityKind,
	MigrationReconciliationCheck,
} from "@dental/shared";
import {
	AlertTriangle,
	CheckCircle2,
	Printer,
	RefreshCw,
	RotateCcw,
} from "lucide-react";
import React, { useMemo, useState } from "react";
import {
	DenteButton,
	DenteCard,
	DenteMoney,
	DenteStatusBanner,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import { labelForBundleEntity } from "./migrationWizardTypes";
import { DualSourceMergePanel } from "./DualSourceMergePanel";
import { MediaBackfillProgressCard } from "./MediaBackfillProgressCard";
import { TrojanRevenueAuditPanel } from "./TrojanRevenueAuditPanel";
import { useMigrationM7Controller } from "./useMigrationM7Controller";

export interface ReconciliationActViewProps {
	readonly bundleDetail: MigrationBundleDetailResponse | null;
	readonly reconciliation: BundleReconciliationResponse;
	readonly quarantineOpenCount: number;
	readonly busy: boolean;
	readonly onOpenPrintableAct: () => void;
	readonly onOpenQuarantine: () => void;
	readonly onStartDelta: () => void;
	readonly onRollback: () => void;
	readonly onReset: () => void;
}

interface AggregatedEntityRow {
	readonly entityKind: MigrationEntityKind;
	readonly sourceRows: number;
	readonly created: number;
	readonly updated: number;
	readonly duplicates: number;
	readonly quarantined: number;
}

export function ReconciliationActView({
	bundleDetail,
	reconciliation,
	quarantineOpenCount,
	busy,
	onOpenPrintableAct,
	onOpenQuarantine,
	onStartDelta,
	onRollback,
	onReset,
}: ReconciliationActViewProps): React.ReactElement {
	const m7 = useMigrationM7Controller(bundleDetail?.bundle.id ?? null);
	const [confirmRollback, setConfirmRollback] = useState(false);
	const [showAllChecks, setShowAllChecks] = useState(false);

	const { entityRows, checks } = useMemo(() => {
		const map = new Map<
			MigrationEntityKind,
			{
				sourceRows: number;
				created: number;
				updated: number;
				duplicates: number;
				quarantined: number;
			}
		>();
		const allChecks: MigrationReconciliationCheck[] = [];

		for (const rep of reconciliation.runReports) {
			for (const chk of rep.checks) {
				allChecks.push(chk);
			}
			for (const eb of rep.entityBreakdown) {
				const prev = map.get(eb.entityKind) ?? {
					sourceRows: 0,
					created: 0,
					updated: 0,
					duplicates: 0,
					quarantined: 0,
				};
				prev.sourceRows += eb.sourceRows;
				prev.created += eb.created;
				prev.updated += eb.updated;
				prev.duplicates += eb.duplicates;
				prev.quarantined += eb.quarantined;
				map.set(eb.entityKind, prev);
			}
		}

		const rows: AggregatedEntityRow[] = Array.from(map.entries()).map(
			([entityKind, vals]) => ({
				entityKind,
				...vals,
			}),
		);
		return { entityRows: rows, checks: allChecks };
	}, [reconciliation.runReports]);

	const entityColumns: Array<DenteVirtualColumn<AggregatedEntityRow>> =
		useMemo(
			() => [
				{
					key: "entity",
					header: "Раздел клиники",
					render: (r) => (
						<span className="font-medium text-[var(--ink)]">
							{labelForBundleEntity(r.entityKind)}
						</span>
					),
				},
				{
					key: "source",
					header: "В файле",
					align: "right",
					render: (r) => (
						<span className="tabular-nums">{r.sourceRows}</span>
					),
				},
				{
					key: "created",
					header: "Создано",
					align: "right",
					render: (r) => (
						<span className="tabular-nums font-medium text-[var(--ok-fg)]">
							{r.created}
						</span>
					),
				},
				{
					key: "updated",
					header: "Обновлено",
					align: "right",
					render: (r) => <span className="tabular-nums">{r.updated}</span>,
				},
				{
					key: "dup",
					header: "Совпадений",
					align: "right",
					render: (r) => (
						<span className="tabular-nums text-[var(--muted)]">
							{r.duplicates}
						</span>
					),
				},
				{
					key: "quar",
					header: "На разбор",
					align: "right",
					render: (r) => (
						<span
							className={
								r.quarantined > 0
									? "tabular-nums font-semibold text-[var(--warn-fg)]"
									: "tabular-nums text-[var(--muted)]"
							}
						>
							{r.quarantined}
						</span>
					),
				},
			],
			[],
		);

	const failedChecks = useMemo(
		() => checks.filter((chk) => !chk.passed),
		[checks],
	);
	const visibleChecks = showAllChecks ? checks.slice(0, 12) : failedChecks;

	const verdictOk = reconciliation.balanced && quarantineOpenCount === 0;
	const verdictTitle = verdictOk
		? "Перенос завершён, сверка сошлась до копейки"
		: reconciliation.balanced
			? `Перенос завершён, но ${quarantineOpenCount} записей требуют уточнения`
			: "Обнаружены расхождения — проверьте контрольные итоги";

	return (
		<div className="space-y-4 max-md:space-y-2.5">
			<DenteStatusBanner
				tone={verdictOk ? "info" : "warning"}
				message={verdictTitle}
				detail={
					bundleDetail?.bundle.title
						? `Пакет: ${bundleDetail.bundle.title}`
						: undefined
				}
			/>

			<div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
				<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3.5">
					<div className="text-xs text-[var(--muted)]">Сумма оплат в файле</div>
					<div className="mt-1">
						<DenteMoney
							kopecks={BigInt(reconciliation.sourceMoneyTotalKopecks)}
							size="md"
						/>
					</div>
				</div>
				<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3.5">
					<div className="text-xs text-[var(--muted)]">Перенесено в DENTE</div>
					<div className="mt-1">
						<DenteMoney
							kopecks={BigInt(reconciliation.loadedMoneyTotalKopecks)}
							size="md"
							emphasize="positive"
						/>
					</div>
				</div>
				<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3.5">
					<div className="text-xs text-[var(--muted)]">Перенесено авансов</div>
					<div className="mt-1">
						<DenteMoney
							kopecks={BigInt(reconciliation.loadedAdvancesKopecks)}
							size="md"
							emphasize="positive"
						/>
					</div>
				</div>
				<div className="rounded-xl bg-[var(--paper-soft)] p-2.5 sm:p-3.5">
					<div className="text-xs text-[var(--muted)]">Зафиксировано долгов</div>
					<div className="mt-1">
						<DenteMoney
							kopecks={BigInt(reconciliation.loadedDebtsKopecks)}
							size="md"
							emphasize="debt"
						/>
					</div>
				</div>
			</div>

			<div className="space-y-2">
				<h3 className="text-sm font-semibold text-[var(--ink)]">
					Итоги по разделам клиники
				</h3>
				<DenteVirtualTable
					rows={entityRows}
					columns={entityColumns}
					getRowKey={(r) => r.entityKind}
					containerHeightPx={Math.max(480, entityRows.length * 160)}
					rowHeightPx={44}
					renderMobileCard={(r) => (
						<div className="space-y-1.5 w-full min-w-0">
							<div className="flex items-center justify-between gap-2">
								<span className="text-sm font-semibold text-[var(--ink)]">
									{labelForBundleEntity(r.entityKind)}
								</span>
								<span className="text-xs text-[var(--muted)] tabular-nums shrink-0">
									В файле: {r.sourceRows}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
								<div className="flex items-center justify-between">
									<span className="text-[var(--muted)]">Создано</span>
									<span className="tabular-nums font-medium text-[var(--ok-fg)]">
										{r.created}
									</span>
								</div>
								<div className="flex items-center justify-between">
									<span className="text-[var(--muted)]">Обновлено</span>
									<span className="tabular-nums text-[var(--ink-2)]">
										{r.updated}
									</span>
								</div>
								<div className="flex items-center justify-between">
									<span className="text-[var(--muted)]">Совпадений</span>
									<span className="tabular-nums text-[var(--muted)]">
										{r.duplicates}
									</span>
								</div>
								<div className="flex items-center justify-between">
									<span className="text-[var(--muted)]">На разбор</span>
									<span
										className={
											r.quarantined > 0
												? "tabular-nums font-semibold text-[var(--warn-fg)]"
												: "tabular-nums text-[var(--muted)]"
										}
									>
										{r.quarantined}
									</span>
								</div>
							</div>
						</div>
					)}
				/>
			</div>

			{checks.length > 0 && (
				<div className="space-y-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-2)]">
							<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<span className="leading-snug">
								{failedChecks.length === 0
									? `Проверки: ${checks.length} из ${checks.length} пройдены`
									: `Внимание: ${failedChecks.length} из ${checks.length}`}
							</span>
						</div>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setShowAllChecks((v) => !v)}
						>
							{showAllChecks ? "Скрыть" : "Подробнее"}
						</DenteButton>
					</div>

					{visibleChecks.length > 0 && (
						<DenteCard title="Контрольные проверки сохранности">
							<div className="space-y-2">
								{visibleChecks.map((chk, idx) => (
									<div
										key={`${chk.code}-${idx}`}
										className="flex items-start gap-2.5 rounded-lg bg-[var(--paper-soft)] px-3 py-2 text-xs"
									>
										{chk.passed ? (
											<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
										) : (
											<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" />
										)}
										<div className="min-w-0">
											<div className="font-semibold text-[var(--ink)]">
												{chk.title}
											</div>
											<div className="text-[var(--muted)] mt-0.5">
												{chk.detail}
											</div>
										</div>
									</div>
								))}
							</div>
						</DenteCard>
					)}
				</div>
			)}

			{bundleDetail?.bundle.id && (
				<div className="space-y-4" data-testid="m7-reconciliation-modules">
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
						onOpenQuarantine={onOpenQuarantine}
					/>

					<MediaBackfillProgressCard
						job={m7.mediaJob}
						loading={m7.mediaLoading}
						error={m7.mediaError}
						onStartBackfill={(params) => {
							void m7.startMediaBackfill(params);
						}}
						onTogglePause={() => {
							void m7.toggleMediaPause();
						}}
						onRefresh={() => {
							void m7.refreshMediaJob();
						}}
					/>
				</div>
			)}

			<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-1">
				<div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
					{quarantineOpenCount > 0 && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onOpenQuarantine}
							data-testid="m5-open-quarantine-btn"
						>
							Разобрать спорные записи ({quarantineOpenCount})
						</DenteButton>
					)}
					<DenteButton
						variant="secondary"
						size="sm"
						leftIcon={<RefreshCw className="w-4 h-4" />}
						onClick={onStartDelta}
						disabled={busy}
					>
						Догрузить изменения
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onReset}
						disabled={busy}
					>
						Новый перенос
					</DenteButton>
					{!confirmRollback ? (
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							leftIcon={<RotateCcw className="w-4 h-4" />}
							onClick={() => setConfirmRollback(true)}
							disabled={busy}
						>
							Откатить перенос
						</DenteButton>
					) : (
						<div className="inline-flex items-center gap-1.5">
							<DenteButton
								variant="destructive"
								size="sm"
								loading={busy}
								onClick={() => {
									setConfirmRollback(false);
									onRollback();
								}}
							>
								Подтвердить откат
							</DenteButton>
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => setConfirmRollback(false)}
							>
								Не отменять
							</DenteButton>
						</div>
					)}
				</div>

				<DenteButton
					variant="primary"
					size="lg"
					clinicalAutonomy
					className="max-md:w-full"
					leftIcon={<Printer className="w-4 h-4" />}
					onClick={onOpenPrintableAct}
					data-testid="m5-open-act-btn"
				>
					Открыть акт сверки для печати
				</DenteButton>
			</div>
		</div>
	);
}
