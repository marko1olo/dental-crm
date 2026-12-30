/**
 * TopBarContinuitySection — Компактный чип состояния синхронизации (0px шума в норме).
 * При потере сети или очереди несинхронизированных записей рендерится как h-8 чип внутри AppTopBar.
 */

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useRealtimeSyncAndToastStore } from "../../../store/useRealtimeSyncAndToastStore";
import {
	DENTE_OFFLINE_CONFLICT_DIALOG_EVENT,
	OfflineConflictResolutionDialog,
	type OfflineConflictDialogEventDetail,
	type OfflineConflictResolutionSelection,
} from "../../offline/OfflineConflictResolutionDialog";
import type { TopBarEmergencyAndSyncProps } from "../types/topBarBaseTypes";
import { DenteButton } from "../../ui";
import { useTranslation } from "../../../i18n";

export const TopBarContinuitySection = React.memo(function TopBarContinuitySection({
	browserContinuityCritical: browserContinuityCriticalProp,
	isOnline: isOnlineProp,
	isPendingVisitSyncing: isPendingVisitSyncingProp,
	flushPendingVisitSaves = async () => {},
	pendingSpeechChunkCount: pendingSpeechChunkCountProp,
	pendingVisitSaveCount: pendingVisitSaveCountProp,
	pendingMutationCount: pendingMutationCountProp,
	syncOfflineMutations = async () => {},
	isSyncingMutations: isSyncingMutationsProp,
}: Partial<TopBarEmergencyAndSyncProps>) {
	const { t } = useTranslation("nav");
	const syncState = useRealtimeSyncAndToastStore(
		useShallow((s) => ({
			isOnline: s.isOnline,
			browserContinuityCritical: s.browserContinuityCritical,
			pendingOutboxCount: s.pendingOutboxCount,
			pendingVisitSaveCount: s.pendingVisitSaveCount,
			pendingSpeechChunkCount: s.pendingSpeechChunkCount,
			isSyncingOutbox: s.isSyncingOutbox,
			isPendingVisitSyncing: s.isPendingVisitSyncing,
		})),
	);

	const browserContinuityCritical =
		browserContinuityCriticalProp ?? syncState.browserContinuityCritical;
	const isOnline = isOnlineProp ?? syncState.isOnline;
	const isPendingVisitSyncing =
		isPendingVisitSyncingProp ?? syncState.isPendingVisitSyncing;
	const pendingSpeechChunkCount =
		pendingSpeechChunkCountProp ?? syncState.pendingSpeechChunkCount;
	const pendingVisitSaveCount =
		pendingVisitSaveCountProp ?? syncState.pendingVisitSaveCount;
	const pendingMutationCount =
		pendingMutationCountProp ?? syncState.pendingOutboxCount;
	const isSyncingMutations = isSyncingMutationsProp ?? syncState.isSyncingOutbox;

	const [conflictDialogState, setConflictDialogState] =
		useState<OfflineConflictDialogEventDetail | null>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleOpenConflictDialog = (event: Event) => {
			if (!(event instanceof CustomEvent)) return;
			const detail: unknown = event.detail;
			if (!detail || typeof detail !== "object") return;
			const rawConflicts = Reflect.get(detail, "conflicts");
			if (!Array.isArray(rawConflicts)) return;
			const rawPatientName = Reflect.get(detail, "patientName");
			const rawAutoMerged = Reflect.get(detail, "autoMergedItems");
			const rawOnResolved = Reflect.get(detail, "onResolved");
			setConflictDialogState({
				patientName: typeof rawPatientName === "string" ? rawPatientName : undefined,
				autoMergedItems: Array.isArray(rawAutoMerged) ? rawAutoMerged : [],
				conflicts: rawConflicts,
				onResolved: typeof rawOnResolved === "function" ? rawOnResolved : undefined,
			});
		};
		window.addEventListener(DENTE_OFFLINE_CONFLICT_DIALOG_EVENT, handleOpenConflictDialog);
		return () => {
			window.removeEventListener(DENTE_OFFLINE_CONFLICT_DIALOG_EVENT, handleOpenConflictDialog);
		};
	}, []);

	const handleConfirmConflictDialog = useCallback(
		(resolutions: readonly OfflineConflictResolutionSelection[]) => {
			conflictDialogState?.onResolved?.(resolutions);
			setConflictDialogState(null);
		},
		[conflictDialogState],
	);

	const totalPending = pendingMutationCount + pendingSpeechChunkCount + pendingVisitSaveCount;
	const hasIssue = !isOnline || browserContinuityCritical || totalPending > 0;

	if (!hasIssue && !conflictDialogState) {
		return null;
	}

	const conflictDialogNode = conflictDialogState ? (
		<OfflineConflictResolutionDialog
			open={true}
			onClose={() => setConflictDialogState(null)}
			patientName={conflictDialogState.patientName}
			autoMergedItems={conflictDialogState.autoMergedItems}
			conflicts={conflictDialogState.conflicts}
			onConfirm={handleConfirmConflictDialog}
		/>
	) : null;

	if (!hasIssue) {
		return conflictDialogNode;
	}

	const busy = isPendingVisitSyncing || isSyncingMutations;
	const label = !isOnline
		? totalPending > 0
			? t("nav.topbarOfflineCount", { count: totalPending })
			: t("common.offline")
		: busy
			? t("common.syncing")
			: t("nav.topbarQueueCount", { count: totalPending || 1 });

	return (
		<>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="topbar-continuity-chip"
				onClick={() => {
					void syncOfflineMutations();
					void flushPendingVisitSaves({ silent: false });
				}}
				className="bg-[var(--paper-soft)] hover:bg-[var(--paper)]"
				title={t("nav.topbarContinuityTitle")}
				leftIcon={
					!isOnline ? (
						<WifiOff className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" aria-hidden="true" />
					) : (
						<RefreshCw
							className={`w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 ${busy ? "animate-spin" : ""}`}
							aria-hidden="true"
						/>
					)
				}
			>
				{label}
			</DenteButton>
			{conflictDialogNode}
		</>
	);
});
