/**
 * apps/web/src/components/settings/MigrationWizard.tsx
 *
 * Единый мастер переноса клиники (Omni-Migrator 2.0):
 * «3 Бесшовных Пути в два щелчка» — Автопилот, Живой диалог уточнений и Экспертная шторка.
 */

import { formatShortEntityCode } from "@dental/shared";
import { FolderSearch, Loader2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	settingsDownloadText,
	triggerBrowserBlobDownload,
} from "../../services/settingsApi";
import { DenteBadge, DenteButton, DenteCard, DenteStatusBanner } from "../ui";
import { AutopilotTrustScreen } from "./migrationModules/AutopilotTrustScreen";
import { ExpertColumnMappingDrawer } from "./migrationModules/ExpertColumnMappingDrawer";
import { HumanClarificationQuizCard } from "./migrationModules/HumanClarificationQuizCard";
import {
	MigrationRunHistoryPanel,
	formatMigrationDate,
} from "./migrationModules/MigrationRunHistoryPanel";
import { MigrationRunQuarantineDrawer } from "./migrationModules/MigrationRunQuarantineDrawer";
import { MigrationSourceChannelPanel } from "./migrationModules/MigrationSourceChannelPanel";
import { QuarantineResolverDrawer } from "./migrationModules/QuarantineResolverDrawer";
import { ReconciliationActView } from "./migrationModules/ReconciliationActView";
import {
	labelForMigrationBundleStatus,
	toneForMigrationStatus,
} from "./migrationModules/migrationWizardLabels";
import { useMigrationWizardController } from "./migrationModules/useMigrationWizardController";
import "./MigrationWizard.css";

export function ReconciliationActDownloadButton(props: {
	runId: string;
}): React.ReactElement {
	const [busy, setBusy] = useState(false);

	const handleDownload = async () => {
		if (!props.runId || busy) return;
		setBusy(true);
		try {
			const text = await settingsDownloadText(
				`/api/migration/runs/${encodeURIComponent(props.runId)}/reconciliation.csv`,
				{
					useResolveApiUrl: true,
					credentials: "include",
					accept: "text/csv",
				},
				"Не удалось скачать акт сверки",
			);
			const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
			await triggerBrowserBlobDownload(
				blob,
				`akt-sverki-${formatShortEntityCode(props.runId, 8) || "export"}.csv`,
			);
		} catch (err: unknown) {
			clientLogger.warn("[ReconciliationActDownloadButton] Download failed:", err);
		} finally {
			setBusy(false);
		}
	};

	return (
		<DenteButton
			variant="secondary"
			size="sm"
			loading={busy}
			onClick={() => void handleDownload()}
			disabled={!props.runId}
		>
			Скачать сверку
		</DenteButton>
	);
}

export interface MigrationWizardProps {
	readonly clinicTimezone?: string | null | undefined;
	readonly organizationId?: string | null | undefined;
}

export function MigrationWizard({
	clinicTimezone,
	organizationId,
}: MigrationWizardProps = {}): React.ReactElement {
	const ctrl = useMigrationWizardController({ organizationId });
	const sectionRef = useRef<HTMLElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const pendingOpenFilePickerRef = useRef(false);
	const prevStepRef = useRef(ctrl.step);

	useEffect(() => {
		if (pendingOpenFilePickerRef.current && ctrl.sourceChannel === "files") {
			pendingOpenFilePickerRef.current = false;
			fileInputRef.current?.click();
		}
	}, [ctrl.sourceChannel]);

	useEffect(() => {
		if (prevStepRef.current !== ctrl.step) {
			prevStepRef.current = ctrl.step;
			if (typeof sectionRef.current?.scrollIntoView === "function") {
				sectionRef.current.scrollIntoView({ block: "start", behavior: "auto" });
			}
		}
	}, [ctrl.step]);

	return (
		<section
			ref={sectionRef}
			className="migration-wizard space-y-4 max-md:space-y-3 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))]"
			aria-label="Перенос базы клиники"
		>
			<div
				className={
					ctrl.step === "source"
						? "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
						: "flex items-center justify-between gap-2"
				}
			>
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<h2 className="text-base font-semibold text-[var(--ink)]">
							Перенос базы клиники
						</h2>
						{ctrl.workerStatus && (
							<span data-testid="migration-worker-status">
								<DenteBadge
									dot
									tone={
										!ctrl.workerStatus.running
											? "warning"
											: ctrl.workerStatus.activeRunId !== null
												? "info"
												: "success"
									}
								>
									{!ctrl.workerStatus.running
										? "Фоновый перенос остановлен"
										: ctrl.workerStatus.activeRunId !== null
											? "Идёт перенос"
											: "Готов к переносу"}
								</DenteBadge>
							</span>
						)}
						{!ctrl.workerStatus && ctrl.workerStatusError && (
							<div
								className="inline-flex flex-wrap items-center gap-1.5 text-xs text-[var(--warn-fg)]"
								data-testid="migration-worker-status-error"
							>
								<span>{ctrl.workerStatusError}</span>
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => void ctrl.refreshWorkerStatus()}
								>
									Повторить
								</DenteButton>
							</div>
						)}
					</div>
					<p className="text-xs text-[var(--muted)] mt-0.5 max-md:hidden">
						Подходят архивы и таблицы из iDent, Инфодент, DentalPRO, 1С, YCLIENTS и других программ.
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{ctrl.step === "source" && (
						<DenteButton
							variant="secondary"
							size="md"
							loading={ctrl.discoveryLoading}
							leftIcon={<FolderSearch className="w-4 h-4" />}
							onClick={() => void ctrl.runLocalDiscovery()}
							data-testid="m5-discover-btn"
						>
							Найти программы на ПК
						</DenteButton>
					)}
					{ctrl.step !== "source" && (
						<DenteButton
							variant="ghost"
							size="md"
							onClick={ctrl.resetWizard}
						>
							В начало
						</DenteButton>
					)}
				</div>
			</div>

			<DenteStatusBanner
				visible={Boolean(ctrl.errorMessage)}
				tone="warning"
				message={ctrl.errorMessage}
				actionLabel="Закрыть"
				onAction={() => ctrl.setErrorMessage(null)}
			/>

			<DenteStatusBanner
				visible={Boolean(ctrl.noticeMessage)}
				tone="info"
				message={ctrl.noticeMessage}
				actionLabel="Понятно"
				onAction={() => ctrl.setNoticeMessage(null)}
			/>

			<DenteStatusBanner
				visible={Boolean(ctrl.restoreError)}
				tone="warning"
				message={ctrl.restoreError}
				actionLabel="Повторить"
				onAction={() => void ctrl.retryRestoreBundle()}
			/>

			{ctrl.step === "source" && ctrl.bundleDetail && (
				<DenteCard
					padding="sm"
					title="Восстановлен предыдущий перенос"
					subtitle={`${ctrl.bundleDetail.bundle.title} · ${
						ctrl.bundleDetail.sources.length > 0
							? `Таблиц: ${ctrl.bundleDetail.sources.length}`
							: "Подготовка переноса"
					} · Обновлено: ${formatMigrationDate(ctrl.bundleDetail.bundle.updatedAt, clinicTimezone)}`}
					badge={
						<DenteBadge
							tone={toneForMigrationStatus(ctrl.bundleDetail.bundle.status)}
						>
							{labelForMigrationBundleStatus(ctrl.bundleDetail.bundle.status)}
						</DenteBadge>
					}
					data-testid="migration-restored-bundle-card"
				>
					<div className="space-y-2.5">
						<p className="text-xs text-[var(--ink-2)] m-0">
							{ctrl.bundleDetail.sources.length > 0
								? "Прогресс сохранён после обновления страницы — повторный перенос не создаётся."
								: "Черновик сохранён после обновления страницы — добавьте файлы, чтобы продолжить."}
						</p>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								variant={
									ctrl.sourceChannel === "files" &&
									ctrl.selectedFiles.length === 0
										? "primary"
										: "secondary"
								}
								size="sm"
								clinicalAutonomy
								loading={ctrl.restoreLoading}
								onClick={() => {
									const detail = ctrl.bundleDetail;
									if (!detail) return;
									if (detail.bundle.status === "completed_with_quarantine") {
										void ctrl.loadBundleQuarantine(detail.bundle.id);
										ctrl.setQuarantineDrawerOpen(true);
										return;
									}
									if (detail.bundle.status === "completed") {
										void ctrl.openPrintableAct();
										return;
									}
									void ctrl.refreshBundleDetail(detail.bundle.id);
									if (ctrl.sourceChannel === "files" && fileInputRef.current) {
										fileInputRef.current.click();
									} else {
										pendingOpenFilePickerRef.current = true;
										ctrl.setSourceChannel("files");
									}
								}}
								data-testid="migration-open-restored-btn"
							>
								Открыть перенос
							</DenteButton>
							{ctrl.bundleDetail.bundle.status ===
								"completed_with_quarantine" && (
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => void ctrl.openPrintableAct()}
								>
									Открыть акт сверки
								</DenteButton>
							)}
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={ctrl.resetWizard}
								data-testid="migration-reset-restored-btn"
							>
								Сбросить
							</DenteButton>
						</div>
					</div>
				</DenteCard>
			)}

			{ctrl.step === "source" && (
				<div className="space-y-4">
					<MigrationSourceChannelPanel
						sourceChannel={ctrl.sourceChannel}
						onChangeSourceChannel={ctrl.setSourceChannel}
						selectedFiles={ctrl.selectedFiles}
						filePreviewHead={ctrl.filePreviewHead}
						allowSmartAssist={ctrl.allowSmartAssist}
						onChangeAllowSmartAssist={ctrl.setAllowSmartAssist}
						detectedLocalCrms={ctrl.detectedLocalCrms}
						discoveryLoading={ctrl.discoveryLoading}
						busy={ctrl.busy}
						busyLabel={ctrl.busyLabel}
						fileInputRef={fileInputRef}
						onPickFiles={(fileList) => {
							if (!fileList || fileList.length === 0) return;
							void ctrl.previewFilesSlice(Array.from(fileList));
						}}
						onRunLocalDiscovery={() => void ctrl.runLocalDiscovery()}
						onUploadAndProbe={(files) => void ctrl.uploadAndProbeFiles(files)}
						onShowNotice={ctrl.setNoticeMessage}
						onShowError={ctrl.setErrorMessage}
						watermarks={ctrl.watermarks}
						watermarksError={ctrl.watermarksError}
						onRetryWatermarks={() => void ctrl.refreshWatermarks()}
						clinicTimezone={clinicTimezone}
						dicomInspectResult={ctrl.dicomInspectResult}
						dicomInspectLoading={ctrl.dicomInspectLoading}
						dicomInspectError={ctrl.dicomInspectError}
						onInspectDicom={(path) => void ctrl.inspectDicomFile(path)}
						onClearDicomInspect={ctrl.clearDicomInspect}
						hasRestoredBundle={Boolean(ctrl.bundleDetail)}
					/>

					<MigrationRunHistoryPanel
						runs={ctrl.migrationRuns}
						loading={ctrl.runsLoading}
						error={ctrl.runsError}
						clinicTimezone={clinicTimezone}
						onRefresh={() => void ctrl.refreshMigrationRuns()}
						onInspectQuarantine={ctrl.openRunQuarantine}
					/>
				</div>
			)}

			{ctrl.step === "autopilot" && ctrl.probeData && (
				<AutopilotTrustScreen
					probe={ctrl.probeData}
					busy={ctrl.busy}
					onStartMigration={() => void ctrl.executeCurrentBundle(false)}
					onStartDryRun={() => void ctrl.executeCurrentBundle(true)}
					onOpenExpert={() => ctrl.setExpertDrawerOpen(true)}
					onOpenQuiz={() => ctrl.setStep("quiz")}
					onChangeFiles={ctrl.resetWizard}
				/>
			)}

			{ctrl.step === "quiz" && ctrl.probeData && (
				<HumanClarificationQuizCard
					session={ctrl.probeData.clarificationSession}
					sourcesPreview={ctrl.probeData.sourcesPreview}
					deductionToast={ctrl.deductionToast}
					busy={ctrl.busy}
					onAnswer={(qId, optId) =>
						void ctrl.answerClarificationQuestion(qId, optId)
					}
					onOpenExpert={() => ctrl.setExpertDrawerOpen(true)}
					onSkipToAutopilot={() => ctrl.setStep("autopilot")}
				/>
			)}

			{ctrl.step === "running" && (
				<DenteCard title="Выполняем перенос данных">
					<div className="py-6 flex flex-col items-center text-center gap-3">
						<Loader2 className="w-8 h-8 text-[var(--primary-text)] animate-spin" />
						<div className="text-2xl font-bold text-[var(--ink)] tabular-nums">
							{Math.round(ctrl.progressEvent?.percent ?? 12)}%
						</div>
						<div className="text-sm font-medium text-[var(--ink-2)]">
							{ctrl.progressEvent?.phaseTitle ??
								(ctrl.busyLabel || "Переносим таблицы и проверяем связи")}
						</div>
						<div className="w-full max-w-md h-2 rounded-full bg-[var(--line)] overflow-hidden">
							<div
								className="h-full bg-[var(--primary)] transition-all duration-300"
								style={{
									width: `${Math.min(100, Math.max(6, Math.round(ctrl.progressEvent?.percent ?? 12)))}%`,
								}}
							/>
						</div>
						{ctrl.progressEvent && (
							<div className="text-xs text-[var(--muted)] tabular-nums">
								Таблиц: {ctrl.progressEvent.completedTables} из{" "}
								{ctrl.progressEvent.totalTables} · Строк обработано:{" "}
								{ctrl.progressEvent.processedRows}
							</div>
						)}
					</div>
				</DenteCard>
			)}

			{ctrl.step === "report" && ctrl.reconciliation && (
				<ReconciliationActView
					bundleDetail={ctrl.bundleDetail}
					reconciliation={ctrl.reconciliation}
					quarantineOpenCount={ctrl.quarantineOpenCount}
					busy={ctrl.busy}
					onOpenPrintableAct={() => void ctrl.openPrintableAct()}
					onOpenQuarantine={() => {
						void ctrl.loadBundleQuarantine();
						ctrl.setQuarantineDrawerOpen(true);
					}}
					onStartDelta={() => {
						ctrl.setStep("source");
						ctrl.setNoticeMessage(
							"Выберите свежую выгрузку — ранее перенесённые пациенты и оплаты автоматически обновятся без дублей.",
						);
					}}
					onRollback={() => void ctrl.rollbackCurrentBundle()}
					onReset={ctrl.resetWizard}
				/>
			)}

			<ExpertColumnMappingDrawer
				key={`expert-${ctrl.bundleDetail?.bundle.id ?? "none"}`}
				open={ctrl.expertDrawerOpen}
				probe={ctrl.probeData}
				busy={ctrl.busy}
				onClose={() => ctrl.setExpertDrawerOpen(false)}
				onSaveSpec={(specInput) => void ctrl.saveExpertSpec(specInput)}
			/>

			<QuarantineResolverDrawer
				key={`quarantine-${ctrl.bundleDetail?.bundle.id ?? "none"}`}
				open={ctrl.quarantineDrawerOpen}
				items={ctrl.quarantineItems}
				openCount={ctrl.quarantineOpenCount}
				nextCursor={ctrl.quarantineCursor}
				busy={ctrl.busy}
				onClose={() => ctrl.setQuarantineDrawerOpen(false)}
				onLoadMore={(cursor) =>
					void ctrl.loadBundleQuarantine(undefined, cursor)
				}
				onResolveBatch={(items) => void ctrl.resolveQuarantineBatch(items)}
			/>

			<MigrationRunQuarantineDrawer
				key={`run-quarantine-${ctrl.selectedRunForQuarantine?.runId ?? "none"}`}
				open={ctrl.selectedRunForQuarantine !== null}
				run={ctrl.selectedRunForQuarantine}
				items={ctrl.runQuarantineItems}
				cursor={ctrl.runQuarantineCursor}
				loading={ctrl.runQuarantineLoading}
				error={ctrl.runQuarantineError}
				isNotFound={ctrl.runQuarantineNotFound}
				onClose={ctrl.closeRunQuarantine}
				onRetry={ctrl.retryRunQuarantine}
				onLoadMore={ctrl.loadMoreRunQuarantine}
				onOpenInteractiveResolver={
					ctrl.bundleDetail &&
					ctrl.selectedRunForQuarantine &&
					ctrl.bundleDetail.sources.some(
						(src) => src.runId === ctrl.selectedRunForQuarantine?.runId,
					)
						? () => {
								const bundleId = ctrl.bundleDetail?.bundle.id;
								ctrl.closeRunQuarantine();
								if (!bundleId) return;
								void ctrl.loadBundleQuarantine(bundleId);
								ctrl.setQuarantineDrawerOpen(true);
							}
						: undefined
				}
			/>
		</section>
	);
}
