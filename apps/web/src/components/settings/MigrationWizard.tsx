/**
 * apps/web/src/components/settings/MigrationWizard.tsx
 *
 * Единый мастер переноса клиники (Omni-Migrator 2.0):
 * «3 Бесшовных Пути в два щелчка» — Автопилот, Живой диалог уточнений и Экспертная шторка.
 */

import { FolderSearch, Loader2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../lib/resolveApiUrl";
import { DenteButton, DenteCard, DenteStatusBanner } from "../ui";
import { AutopilotTrustScreen } from "./migrationModules/AutopilotTrustScreen";
import { ExpertColumnMappingDrawer } from "./migrationModules/ExpertColumnMappingDrawer";
import { HumanClarificationQuizCard } from "./migrationModules/HumanClarificationQuizCard";
import { MigrationSourceChannelPanel } from "./migrationModules/MigrationSourceChannelPanel";
import { QuarantineResolverDrawer } from "./migrationModules/QuarantineResolverDrawer";
import { ReconciliationActView } from "./migrationModules/ReconciliationActView";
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
			const res = await fetch(
				resolveApiUrl(`/api/migration/runs/${props.runId}/reconciliation.csv`),
				{
					method: "GET",
					credentials: "include",
					headers: denteClinicalReadHeaders({ Accept: "text/csv" }),
				},
			);
			const text = await res.text();
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = `akt-sverki-${props.runId.slice(0, 8)}.csv`;
			link.click();
			window.setTimeout(() => {
				URL.revokeObjectURL(url);
			}, 15_000);
		} catch (err: unknown) {
			console.warn("[ReconciliationActDownloadButton] Download failed:", err);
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

export function MigrationWizard(): React.ReactElement {
	const ctrl = useMigrationWizardController();
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const sectionRef = useRef<HTMLElement | null>(null);
	const prevStepRef = useRef(ctrl.step);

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
					<h2 className="text-base font-semibold text-[var(--ink)]">
						Перенос базы клиники
					</h2>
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
				actionLabel="Ок"
				onAction={() => ctrl.setNoticeMessage(null)}
			/>

			{ctrl.step === "source" && (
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
				/>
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
						<Loader2 className="w-8 h-8 text-[var(--primary)] animate-spin" />
						<div className="text-2xl font-bold text-[var(--ink)] tabular-nums">
							{Math.round(ctrl.progressEvent?.percent ?? 12)}%
						</div>
						<div className="text-sm font-medium text-[var(--ink-2)]">
							{ctrl.progressEvent?.phaseTitle ??
								(ctrl.busyLabel || "Переносим таблицы и проверяем связи...")}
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
		</section>
	);
}
