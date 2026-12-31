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
					? "bg-[var(--bad-bg)] border-[var(--bad-line)]"
					: "bg-[var(--paper)] border-[var(--line)]"
			}`}
		>
			<div className="flex items-center justify-between mb-3 pb-2 border-b border-[var(--line)]">
				<div className="flex items-center space-x-2">
					<ShieldAlert
						aria-hidden="true"
						className={`w-5 h-5 shrink-0 ${logic.isBlacklisted && !logic.statusUnknown ? "text-[var(--bad-fg)]" : "text-[var(--warn-fg)]"}`}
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
							<span className="inline-flex rounded-xl bg-[var(--paper)]">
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
									className={`px-4 min-h-[44px] md:min-h-[32px] rounded-xl text-xs font-bold ${
										logic.isBlacklisted
											? "hover:bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:border-[var(--ok-border)]! shadow-2xs"
											: "hover:bg-[var(--bad-bg)]! hover:text-[var(--bad-fg)]! hover:border-[var(--bad-line)]! shadow-2xs"
									}`}
								>
									{logic.loading
										? "Читаем статус…"
										: logic.isBlacklisted
											? "Восстановить из черного списка"
											: "Добавить в черный список"}
								</DenteButton>
							</span>

							{logic.isArchived && (
								<span className="inline-flex rounded-xl bg-[var(--paper)]">
									<DenteButton
										type="button"
										variant="secondary"
										onClick={() => void logic.handleUnarchivePatient()}
										disabled={logic.loading || logic.isUnarchiving}
										data-testid="btn-unarchive-patient"
										title="Вернуть карту пациента из архива"
										className="px-4 min-h-[44px] md:min-h-[32px] rounded-xl text-xs font-bold hover:bg-[var(--ok-bg)]! text-[var(--ok-fg)]! hover:border-[var(--ok-border)]! shadow-2xs"
									>
										{logic.isUnarchiving ? "Восстанавливаем" : "Восстановить из архива"}
									</DenteButton>
								</span>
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
