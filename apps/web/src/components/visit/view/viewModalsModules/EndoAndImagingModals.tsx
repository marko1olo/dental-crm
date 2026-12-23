/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DENTE Dental CRM — Endo & Imaging Modals Section
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * Модальные окна эндодонтического протокола (обработка корневых каналов)
 * и сплит-сравнения визиографических снимков (EzDent-i Dual View).
 */

import React, { Suspense } from "react";
import { OverlayLoadingFallback } from "../../../../app/orchestratorModules/OverlayLoadingFallback";
import { lazyWithRetry } from "../../../../lib/lazyWithRetry";

const EndodonticStudioModal = lazyWithRetry(() =>
	import("../../../endo/EndodonticStudioModal").then((m) => ({ default: m.EndodonticStudioModal })),
);
const RadiologyConsultationSplit = lazyWithRetry(() =>
	import("../../../radiology/RadiologyConsultationSplit").then((m) => ({ default: m.RadiologyConsultationSplit })),
);
import { useUiSurfaceStore } from "../../../../store/uiSurfaceStore";
import { saveToothEndoProtocolApi } from "../../../../services/visitApi";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import type { VisitModalPatientEntity, VisitModalDashboardEntity } from "./visitViewModalsTypes";
import type { VisitDashboardEntity } from "../VisitViewProps";
import type { Dashboard } from "@dental/shared";

export interface EndoAndImagingModalsProps {
	effectiveActiveModal: string | null;
	isEndoModalOpen: boolean;
	setIsEndoModalOpen: (v: boolean) => void;
	endoModalToothNumber: string | number | null;
	setEndoModalToothNumber: (v: string | number | null) => void;
	endoModalToothState?: string | undefined;
	isVisiographComparisonModalOpen?: boolean | undefined;
	setIsVisiographComparisonModalOpen?: ((v: boolean) => void) | undefined;
	activePatient: VisitModalPatientEntity | null | undefined;
	dashboard: VisitDashboardEntity | undefined;
	patientAge?: string | number | null | undefined;
	appendToEMKField: (field: string, text: string) => void;
}

export const EndoAndImagingModals: React.FC<EndoAndImagingModalsProps> = ({
	effectiveActiveModal,
	isEndoModalOpen,
	setIsEndoModalOpen,
	endoModalToothNumber,
	setEndoModalToothNumber,
	endoModalToothState,
	isVisiographComparisonModalOpen,
	setIsVisiographComparisonModalOpen,
	activePatient,
	dashboard,
	patientAge,
	appendToEMKField,
}) => {
	return (
		<>
			{/* Endodontic Root Canal Log Modal */}
			{effectiveActiveModal === "endo_canal" && endoModalToothNumber && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие эндодонтии…" />}>
				<EndodonticStudioModal
					key={`${activePatient?.id || "visit"}-${endoModalToothNumber}`}
					isOpen={isEndoModalOpen || effectiveActiveModal === "endo_canal"}
					onClose={() => {
						setIsEndoModalOpen(false);
						setEndoModalToothNumber(null);
						useUiSurfaceStore.getState().closePrimaryModal("endo_canal");
					}}
					toothNumber={Number(endoModalToothNumber)}
					toothState={endoModalToothState}
					visitId={
						((dashboard as Record<string, unknown> | null | undefined)?.activeVisit as { id?: string } | undefined)?.id ||
						((dashboard as Record<string, unknown> | null | undefined)?.activeVisitId as string | undefined)
					}
					patientId={
						activePatient?.id ||
						((dashboard as Record<string, unknown> | null | undefined)?.activeVisit as { patientId?: string } | undefined)?.patientId
					}
					onInsertToProtocol={(protocolText) => {
						appendToEMKField("treatmentPlan", protocolText);
					}}
					onSaveCanals={async (canals, clinicalData) => {
						const patId =
							activePatient?.id ||
							((dashboard as Record<string, unknown> | null | undefined)?.activeVisit as { patientId?: string } | undefined)?.patientId;
						if (!patId || !endoModalToothNumber) return;
						const toothNum = Number(endoModalToothNumber);
						try {
							await saveToothEndoProtocolApi(patId, toothNum, {
								toothNumber: toothNum,
								canals,
								irrigation: clinicalData.irrigation,
								rotarySystem: clinicalData.rotarySystem,
								radiologyControl: clinicalData.radiologyControl,
								apexLocator: clinicalData.apexLocator,
								stageStamp: clinicalData.stageStamp,
								notes: clinicalData.notes,
								visitId:
									((dashboard as Record<string, unknown> | null | undefined)?.activeVisit as { id?: string } | undefined)?.id ||
									((dashboard as Record<string, unknown> | null | undefined)?.activeVisitId as string | undefined),
							});
						} catch (saveErr) {
							clientLogger.error("onSaveCanals error", saveErr, { module: "EndoAndImagingModals" });
							showToast(
								saveErr instanceof Error && saveErr.message
									? saveErr.message
									: "Ошибка соединения при сохранении протокола каналов",
								"error",
								4000,
							);
							throw saveErr;
						}
					}}
				/>
				</Suspense>
			)}

			{/* Модальное окно сплит-сравнения визиографа (EzDent-i Dual View) */}
			{isVisiographComparisonModalOpen && effectiveActiveModal === "visiograph_comparison" && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие сравнения снимков…" />}>
				<RadiologyConsultationSplit
					key={activePatient?.id || "visiograph_comparison"}
					isOpen={Boolean(isVisiographComparisonModalOpen)}
					asModal={true}
					onClose={() => setIsVisiographComparisonModalOpen?.(false)}
					patientName={(activePatient?.fullName || activePatient?.name) ?? undefined}
					patientCardNumber={
						(typeof activePatient?.cardNumber === "string"
							? activePatient.cardNumber
							: typeof activePatient?.medicalCardNumber === "string"
								? activePatient.medicalCardNumber
								: undefined)
					}
					activeToothFdi={endoModalToothNumber ?? undefined}
					patientAge={patientAge != null ? String(patientAge) : undefined}
					onInsertProtocol={(note) => appendToEMKField("anamnesis", note)}
				/>
				</Suspense>
			)}
		</>
	);
};
