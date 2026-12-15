/**
 * apps/web/src/app/ModalOrchestrator.tsx
 *
 * Единый глобальный оркестратор модальных окон и клинических студий (Wave F1-B).
 * Тонкий фасад (<= 220L), делегирующий рендер студий в domain-рендереры ./orchestratorModules/*.
 *
 * Гарантирует:
 * - Ровно 1 точка монтирования в AppShell.tsx
 * - Max Modal Depth = 1 (не более 1 активного диалога в DOM)
 * - 100% lazyWithRetry (0 статических импортов тяжёлых студий)
 * - Keyed Remount и сброс черновиков при закрытии и при смене активного пациента
 * - Проброс AppLogicProvider + AuthProvider через appSessionBridgeStore
 */

import React, { Suspense, useCallback, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { isDemoShowcaseMode } from "../lib/demoMode.js";
import { OVERLAY_PRIORITY, pushModalBackHandler } from "../native/mobile/modalBackStack.js";
import { AppLogicProvider, useOptionalAppLogicContext } from "../contexts/AppLogicContext.js";
import { AuthProvider } from "../contexts/AuthContext.js";
import { useAppSessionBridgeStore } from "../store/appSessionBridgeStore.js";
import { useAppStore } from "../store/appStore.js";
import { usePatientStore } from "../store/patientStore.js";
import { useVisitStore } from "../store/visitStore.js";
import { useImagingStore } from "../store/imagingStore.js";
import { useDocumentBrandingStore } from "../store/documentBrandingStore.js";
import { useUiSurfaceStore } from "../store/uiSurfaceStore.js";
import {
	selectActivePatientId,
	useActivePatientWorkspaceStore,
} from "../store/useActivePatientWorkspaceStore.js";
import {
	ORCHESTRATED_PRIMARY_MODAL_IDS,
	type OrchestratedModalSurface,
	useModalOrchestratorStore,
} from "../store/modalOrchestratorStore.js";
import {
	extractLoyaltyPayload,
	mapPrimaryModalToSurface,
	withSurfacePatientId,
} from "./modalOrchestratorHelpers.js";
import {
	buildModalOrchestratorContext,
	HonestStudioPatientPicker,
	OverlayLoadingFallback,
	PATIENT_BOUND_STUDIOS,
	resolveOrchestratorMetadata,
} from "./orchestratorModules/orchestratorShared.js";
import { renderClinicalSurface } from "./orchestratorModules/renderClinicalSurface.js";
import { renderImagingAndLabSurface } from "./orchestratorModules/renderImagingAndLabSurface.js";
import { renderFinanceAndScheduleSurface } from "./orchestratorModules/renderFinanceAndScheduleSurface.js";
import { renderDocumentsAndSystemSurface } from "./orchestratorModules/renderDocumentsAndSystemSurface.js";

export { HonestStudioPatientPicker };

export interface ModalOrchestratorProps {
	/** Optional explicit surface override for deterministic SSR/behavioral tests. */
	readonly surfaceOverride?: OrchestratedModalSurface | null | undefined;
}

export const ModalOrchestrator: React.FC<ModalOrchestratorProps> = ({ surfaceOverride }) => {
	const {
		active,
		backStackCount,
		draftResetNonce,
		openSurface,
		closeSurface,
		syncFromLocation,
		onPatientChanged,
	} = useModalOrchestratorStore(
		useShallow((s) => ({
			active: s.active,
			backStackCount: s.backStack.length,
			draftResetNonce: s.draftResetNonce,
			openSurface: s.open,
			closeSurface: s.close,
			syncFromLocation: s.syncFromLocation,
			onPatientChanged: s.onPatientChanged,
		})),
	);

	const primaryModal = useUiSurfaceStore((s) => s.primaryModal);
	const bridgedSession = useAppSessionBridgeStore((s) => s.session);
	const optionalAppLogic = useOptionalAppLogicContext();

	const workspaceActivePatientId = useActivePatientWorkspaceStore(selectActivePatientId);
	const { selectedPatientId: storeSelectedPatientId, patientCoreFullName } = usePatientStore(
		useShallow((s) => ({
			selectedPatientId: s.selectedPatientId,
			patientCoreFullName: s.patientCoreDraft.fullName,
		})),
	);
	const selectedPatientId = workspaceActivePatientId ?? storeSelectedPatientId;
	const { dashboard, appActivePatientId, activeDoctorName } = useAppStore(
		useShallow((s) => ({
			dashboard: s.dashboard,
			appActivePatientId: s.activePatientId,
			activeDoctorName: s.activeDoctorName,
		})),
	);
	const activeToothNumber = useVisitStore((s) => s.activeToothNumber);
	const visitToothRecord = useVisitStore((s) =>
		activeToothNumber ? s.visitToothRecordsByCode[String(activeToothNumber)] : undefined,
	);
	const selectedImagingStudyId = useImagingStore((s) => s.selectedImagingStudyId);
	const brandingClinicName = useDocumentBrandingStore((s) => s.clinicName);

	const effectiveSurface = useMemo(
		() =>
			surfaceOverride !== undefined
				? surfaceOverride
				: (active ?? mapPrimaryModalToSurface(primaryModal)),
		[active, primaryModal, surfaceOverride],
	);

	const handleClose = useCallback(() => {
		if (active) {
			closeSurface();
			return;
		}
		if (primaryModal && ORCHESTRATED_PRIMARY_MODAL_IDS.has(primaryModal.id)) {
			useUiSurfaceStore.getState().closePrimaryModal(primaryModal.id);
		}
	}, [active, closeSurface, primaryModal]);

	useEffect(() => {
		syncFromLocation();
		window.addEventListener("hashchange", syncFromLocation);
		window.addEventListener("popstate", syncFromLocation);
		return () => {
			window.removeEventListener("hashchange", syncFromLocation);
			window.removeEventListener("popstate", syncFromLocation);
		};
	}, [syncFromLocation]);

	useEffect(() => {
		if (!effectiveSurface) return undefined;
		return pushModalBackHandler(
			"global-modal-orchestrator",
			() => {
				handleClose();
				return true;
			},
			OVERLAY_PRIORITY.ORCHESTRATOR_FALLBACK,
		);
	}, [effectiveSurface, handleClose]);

	const metadata = useMemo(
		() =>
			effectiveSurface
				? resolveOrchestratorMetadata({
						effectiveSurface,
						selectedPatientId,
						appActivePatientId,
						dashboard,
						patientCoreFullName,
						bridgedDoctorFullName: bridgedSession?.sessionAuth?.activeStaffUser?.fullName,
						activeDoctorName,
						brandingClinicName,
						selectedImagingStudyId,
						activeToothNumber,
				  })
				: null,
		[
			activeDoctorName,
			activeToothNumber,
			brandingClinicName,
			bridgedSession?.sessionAuth?.activeStaffUser?.fullName,
			dashboard,
			effectiveSurface,
			appActivePatientId,
			patientCoreFullName,
			selectedImagingStudyId,
			selectedPatientId,
		],
	);
	const resolvedPatientId = metadata?.resolvedPatientId;

	useEffect(() => {
		onPatientChanged(resolvedPatientId ?? null);
	}, [onPatientChanged, resolvedPatientId]);

	if (!effectiveSurface || !metadata) return null;

	const requiresPatient =
		PATIENT_BOUND_STUDIOS.has(effectiveSurface.kind) ||
		(effectiveSurface.kind === "patient_card" && effectiveSurface.mode !== "create");

	if (requiresPatient && !resolvedPatientId && !isDemoShowcaseMode()) {
		return (
			<HonestStudioPatientPicker
				onClose={handleClose}
				onSelectPatient={(patientId) => {
					usePatientStore.getState().setSelectedPatientId(patientId);
					useAppStore.getState().setActivePatientId(patientId);
					openSurface(withSurfacePatientId(effectiveSurface, patientId), {
						patientId,
					});
				}}
			/>
		);
	}

	const ctx = buildModalOrchestratorContext({
		effectiveSurface,
		resolvedPatientId,
		resolvedPatient: metadata.resolvedPatient,
		resolvedPatientName: metadata.resolvedPatientName,
		doctorName: metadata.doctorName,
		clinicName: metadata.clinicName,
		activeToothNumber,
		visitToothRecord,
		exportStudy: metadata.exportStudy,
		dashboard,
		backStackCount,
		loyaltyPayload:
			primaryModal?.id === "loyalty" ? extractLoyaltyPayload(primaryModal.payload) : null,
		bridgedSession,
		draftResetNonce,
		handleClose,
		openSurface,
	});

	const modalBody = (
		<Suspense fallback={<OverlayLoadingFallback />}>
			{renderClinicalSurface(ctx) ??
				renderImagingAndLabSurface(ctx) ??
				renderFinanceAndScheduleSurface(ctx) ??
				renderDocumentsAndSystemSurface(ctx)}
		</Suspense>
	);

	const effectiveAppLogic = optionalAppLogic ?? bridgedSession?.appLogic ?? null;
	if (effectiveAppLogic && !optionalAppLogic) {
		return (
			<AppLogicProvider value={effectiveAppLogic}>
				<AuthProvider>{modalBody}</AuthProvider>
			</AppLogicProvider>
		);
	}

	return modalBody;
};

export default ModalOrchestrator;
