import React from "react";
import { ShieldAlert } from "lucide-react";
import { PanelLoadFailure } from "../PanelLoadFailure";
import { DenteButton } from "../ui";
import { panelStateText } from "../../lib/panelStateText";
import { BLACKLIST_SUBJECT, type ArchiveReasonItem } from "./patientArchive/archiveTypes";
import { usePatientArchiveAndBlacklistLogic } from "./patientArchive/usePatientArchiveAndBlacklistLogic";
import { EmergencyCareAlertBanner } from "./patientArchive/EmergencyCareAlertBanner";
import { ArchiveConfirmModal } from "./patientArchive/ArchiveConfirmModal";

export type { ArchiveReasonItem };

export const PatientArchiveAndBlacklistWidget: React.FC<{
	patientId: string;
}> = ({ patientId }) => {
	const logic = usePatientArchiveAndBlacklistLogic(patientId);

	return (
		<div
			data-testid="patient-archive-blacklist-widget"
			className={`p-4 rounded-xl border my-4 shadow-sm transition-all duration-200 text-[var(--ink)] ${
				logic.isBlacklisted && !logic.statusUnknown
					? "bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800"
					: "bg-[var(--paper)] border-[var(--line)]"
			}`}
		>
			<div className="flex items-center justify-between mb-3 pb-2 border-b border-[var(--line)]">
				<div className="flex items-center space-x-2">
					<ShieldAlert
						className={`w-5 h-5 ${logic.isBlacklisted && !logic.statusUnknown ? "text-rose-600 dark:text-rose-400" : "text-amber-500"}`}
					/>
					<h3 className="font-semibold text-sm">
						Блокировка записи и черный список
					</h3>
				</div>
			</div>

			<div className="space-y-3">
				{logic.statusUnknown ? (
					<PanelLoadFailure
						subject={BLACKLIST_SUBJECT}
						status={logic.failureStatus}
						onRetry={logic.reload}
					/>
				) : (
					<>
						<p className="text-xs text-[var(--muted)] leading-relaxed break-words">
							{logic.isBlacklisted
								? "Запись на прием заблокирована во всех клиниках сети. Снимите блокировку, если причина больше не действует."
								: panelStateText(BLACKLIST_SUBJECT, { phase: "empty" }).hint}
						</p>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => {
									if (logic.isBlacklisted) {
										void logic.handleApplyStatus();
									} else {
										logic.setModalIsBlacklisted(true);
										logic.setConfirmModalOpen(true);
									}
								}}
								disabled={logic.loading || logic.isApplying}
								title={
									logic.isBlacklisted
										? "Снять блокировку записи"
										: "Заблокировать запись и добавить в ЧС"
								}
								className={`px-4 min-h-[44px] sm:min-h-[32px] rounded-xl text-xs font-bold ${
									logic.isBlacklisted
										? "hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:border-emerald-500 shadow-2xs"
										: "hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-400 shadow-2xs"
								}`}
							>
								{logic.loading
									? "Читаем статус…"
									: logic.isBlacklisted
										? "Восстановить из черного списка"
										: "Добавить в черный список"}
							</DenteButton>

							{logic.isArchived && (
								<DenteButton
									type="button"
									variant="secondary"
									onClick={() => void logic.handleUnarchivePatient()}
									disabled={logic.loading || logic.isUnarchiving}
									data-testid="btn-unarchive-patient"
									title="Вернуть карту пациента из архива"
									className="px-4 min-h-[44px] sm:min-h-[32px] rounded-xl text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:border-emerald-500 shadow-2xs"
								>
									{logic.isUnarchiving ? "Восстанавливаем" : "Восстановить из архива"}
								</DenteButton>
							)}
						</div>

						{logic.isBlacklisted && <EmergencyCareAlertBanner />}
					</>
				)}
			</div>

			{logic.confirmModalOpen && (
				<ArchiveConfirmModal
					isBlacklisted={logic.isBlacklisted}
					patientName={logic.patientName}
					archiveReason={logic.archiveReason}
					setArchiveReason={logic.setArchiveReason}
					modalIsBlacklisted={logic.modalIsBlacklisted}
					setModalIsBlacklisted={logic.setModalIsBlacklisted}
					blacklistReason={logic.blacklistReason}
					setBlacklistReason={logic.setBlacklistReason}
					archiveBlockers={logic.archiveBlockers}
					archiveBlockersMessage={logic.archiveBlockersMessage}
					archiveCatalogReasons={logic.archiveCatalogReasons}
					archiveReasonsLoading={logic.archiveReasonsLoading}
					archiveReasonsError={logic.archiveReasonsError}
					onRetryLoadReasons={() => void logic.loadArchiveCatalogReasons()}
					isApplying={logic.isApplying}
					onConfirm={(force) => void logic.handleApplyStatus(Boolean(force))}
					onCancel={logic.closeConfirmModal}
				/>
			)}
		</div>
	);
};

export default PatientArchiveAndBlacklistWidget;
