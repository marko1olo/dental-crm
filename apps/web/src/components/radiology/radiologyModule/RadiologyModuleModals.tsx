import React from "react";
import { createPortal } from "react-dom";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens.js";
import { DicomViewerModal } from "../../imaging/DicomViewerModal.js";
import { SensorStudyViewer } from "../SensorStudyViewer.js";
import { RadiologyConsultationSplit } from "../RadiologyConsultationSplit.js";
import { CbctMprImplantStudioModal } from "../CbctMprImplantStudioModal.js";
import { DirectRvgCaptureModal } from "../DirectRvgCaptureModal.js";
import { RadiationSafetyRegistryModal } from "../RadiationSafetyRegistryModal.js";
import { RadiologyReportStudioModal } from "../RadiologyReportStudioModal.js";
import { HotFolderIntakeModal } from "../HotFolderIntakeModal.js";
import { CtSelectorModal } from "../CtSelectorModal.js";
import { RadiologyReferralModal } from "../RadiologyReferralModal.js";
import { RadiologyPatientSearchModal, DEFAULT_TACTILE_FILTERS, type RadiologyTactileFilterState } from "../RadiologyPatientSearchModal.js";
import { convertImagingStudyToRadiologyStudy, type AdaptableStudyInput } from "../archive/radiologyStudyAdapter.js";
import { applyRadiologyProtocolToForm043 } from "../radiologyProtocols.js";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import type { ImagingStudy } from "@dental/shared";

export function isAdaptableStudyInput(value: unknown): value is AdaptableStudyInput {
	return isPlainRecord(value) && typeof value.id === "string" && value.id.trim().length > 0;
}

export interface RadiologyModuleModalsProps {
	modals: {
		showReferral: boolean; setShowReferral: (v: boolean) => void;
		show3dStudio: boolean; setShow3dStudio: (v: boolean) => void;
		showDicomViewer: boolean; setShowDicomViewer: (v: boolean) => void;
		showSensorViewer: boolean; setShowSensorViewer: (v: boolean) => void;
		showRvgCapture: boolean; setShowRvgCapture: (v: boolean) => void;
		showDoseSheet: boolean; setShowDoseSheet: (v: boolean) => void;
		showHotFolder: boolean; setShowHotFolder: (v: boolean) => void;
		showImplant: boolean; setShowImplant: (v: boolean) => void;
		showConsultation: boolean; setShowConsultation: (v: boolean) => void;
		showReportStudio: boolean; setShowReportStudio: (v: boolean) => void;
		showTactileSearch: boolean; setShowTactileSearch: (v: boolean) => void;
		showCtSelector: boolean; setShowCtSelector: (v: boolean) => void;
	};
	tactileFilters: RadiologyTactileFilterState;
	setTactileFilters: (f: RadiologyTactileFilterState) => void;
	setActiveView: (view: "archive" | "hub") => void;
	patient?: {
		readonly id?: string | null | undefined;
		readonly fullName?: string | null | undefined;
		readonly birthDate?: string | null | undefined;
		readonly gender?: string | null | undefined;
		readonly phone?: string | null | undefined;
		readonly cardNumber?: string | null | undefined;
		readonly medicalCardNumber?: string | null | undefined;
		readonly name?: string | undefined;
	} | null | undefined;
	patientName: string;
	cardNum: string;
	docName: string;
	doctorSpecialty?: string | null | undefined; clinicName?: string | null | undefined;
	activeToothFdi?: string | number | null | undefined;
	selectedStudyForStudio: AdaptableStudyInput | null; setSelectedStudyForStudio: (s: AdaptableStudyInput | null) => void;
	selectedStudyForViewer: ImagingStudy | null; setSelectedStudyForViewer: (s: ImagingStudy | null) => void;
	selectedStudyForSensorViewer: ImagingStudy | null; setSelectedStudyForSensorViewer: (s: ImagingStudy | null) => void;
}

export function RadiologyModuleModals(p: RadiologyModuleModalsProps) {
	const { modals, patient, patientName, cardNum, docName, doctorSpecialty, clinicName, activeToothFdi } = p;
	return (
		<>
			{modals.showReferral && (
				<RadiologyReferralModal isOpen={modals.showReferral} onClose={() => modals.setShowReferral(false)} patient={patient} doctorName={docName} doctorSpecialty={doctorSpecialty} clinicName={clinicName} initialTeeth={activeToothFdi ? [String(activeToothFdi)] : undefined} />
			)}
			{modals.show3dStudio && (
				<CbctMprImplantStudioModal isOpen={modals.show3dStudio} onClose={() => { modals.setShow3dStudio(false); p.setSelectedStudyForStudio(null); }} study={p.selectedStudyForStudio ? convertImagingStudyToRadiologyStudy(p.selectedStudyForStudio) : undefined} patientName={p.selectedStudyForStudio?.patientFullName || patientName} patientId={p.selectedStudyForStudio?.patientId || patient?.id || undefined} />
			)}
			{modals.showDicomViewer && (
				<DicomViewerModal
					key={`${p.selectedStudyForViewer?.patientId || patient?.id || "p"}_${p.selectedStudyForViewer?.id || "viewer"}`}
					isOpen={modals.showDicomViewer}
					onClose={() => { modals.setShowDicomViewer(false); p.setSelectedStudyForViewer(null); }}
					imageSrc={p.selectedStudyForViewer?.previewUrl || undefined}
					title={p.selectedStudyForViewer?.title || "Дентальный снимок"}
					patientName={p.selectedStudyForViewer?.patientFullName || patientName}
					patientId={p.selectedStudyForViewer?.patientId || patient?.id || undefined}
					studyId={p.selectedStudyForViewer?.id || undefined}
					toothFdiCode={p.selectedStudyForViewer?.toothCode || undefined}
				/>
			)}
			{modals.showSensorViewer && typeof document !== "undefined" && createPortal(
				<div
					data-fullscreen-backdrop="true"
					data-radiology-darkroom="true"
					data-theme="dark"
					style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
					className="fixed inset-0 z-50 bg-[var(--palette-graphite-950)] flex flex-col"
				>
					<SensorStudyViewer
						onClose={() => { modals.setShowSensorViewer(false); p.setSelectedStudyForSensorViewer(null); }}
						onConnectRvg={() => { modals.setShowSensorViewer(false); p.setSelectedStudyForSensorViewer(null); modals.setShowRvgCapture(true); }}
						study={p.selectedStudyForSensorViewer ? convertImagingStudyToRadiologyStudy(p.selectedStudyForSensorViewer) : undefined}
						patientName={p.selectedStudyForSensorViewer?.patientFullName || patientName}
						medicalCardNumber={cardNum}
						patientBirthDate={patient?.birthDate || undefined}
						toothFdiCode={p.selectedStudyForSensorViewer?.toothCode || (activeToothFdi ? String(activeToothFdi) : undefined)}
					/>
				</div>,
				document.body
			)}
			{modals.showRvgCapture && (
				<DirectRvgCaptureModal isOpen={modals.showRvgCapture} onClose={() => modals.setShowRvgCapture(false)} patientId={patient?.id || undefined} patientName={patientName} patientCardNumber={cardNum} doctorName={docName} initialToothFdi={activeToothFdi ? String(activeToothFdi) : undefined} />
			)}
			{modals.showDoseSheet && (
				<RadiationSafetyRegistryModal isOpen={modals.showDoseSheet} onClose={() => modals.setShowDoseSheet(false)} patientId={patient?.id || undefined} patientName={patientName} patientCardNumber={cardNum} patientBirthDate={patient?.birthDate || undefined} />
			)}
			{modals.showReportStudio && (
				<RadiologyReportStudioModal isOpen={modals.showReportStudio} onClose={() => modals.setShowReportStudio(false)} patientName={patientName} patientCardNumber={cardNum} patientAge={undefined} patientGender={patient?.gender === "female" ? "Жен." : patient?.gender === "male" ? "Муж." : undefined} clinicName={clinicName || ""} />
			)}
			{modals.showHotFolder && (
				<HotFolderIntakeModal isOpen={modals.showHotFolder} onClose={() => modals.setShowHotFolder(false)} patientId={patient?.id || undefined} patientName={patient?.fullName || undefined} patientCardNumber={patient?.medicalCardNumber || patient?.cardNumber || undefined} patientBirthDate={patient?.birthDate || undefined} />
			)}
			{modals.showImplant && (
				<CbctMprImplantStudioModal isOpen={modals.showImplant} onClose={() => modals.setShowImplant(false)} study={p.selectedStudyForStudio ? convertImagingStudyToRadiologyStudy(p.selectedStudyForStudio) : undefined} patientName={p.selectedStudyForStudio?.patientFullName || patientName} patientId={p.selectedStudyForStudio?.patientId || patient?.id || undefined} />
			)}
			{modals.showConsultation && typeof document !== "undefined" && createPortal(
				<div
					data-fullscreen-backdrop="true"
					data-radiology-darkroom="true"
					data-theme="dark"
					style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
					className="fixed inset-0 z-50 bg-[var(--palette-graphite-950)] flex flex-col"
					data-testid="radiology-consultation-modal-portal"
				>
					<RadiologyConsultationSplit patientName={patientName} patientCardNumber={cardNum} patientAge={undefined} patientGender={patient?.gender === "female" ? "Жен." : patient?.gender === "male" ? "Муж." : undefined} activeToothFdi={activeToothFdi || undefined} initialLeftStudy={p.selectedStudyForViewer ? convertImagingStudyToRadiologyStudy(p.selectedStudyForViewer) : undefined} onInsertProtocol={(note) => applyRadiologyProtocolToForm043({ protocol: { id: "consultation-note", titleRu: "Консультация сплит", shortLabel: "Консультация", text: note, category: "norma" }, options: { toothFdi: activeToothFdi ? String(activeToothFdi) : undefined, modalityLabel: "Консультация (Сплит)" }, showNotification: true, copyToClipboard: true })} onClose={() => modals.setShowConsultation(false)} />
				</div>,
				document.body
			)}
			<RadiologyPatientSearchModal isOpen={modals.showTactileSearch} onClose={() => modals.setShowTactileSearch(false)} initialFilters={p.tactileFilters} onApply={(f) => { p.setTactileFilters(f); p.setActiveView("archive"); }} onReset={() => p.setTactileFilters(DEFAULT_TACTILE_FILTERS)} />
			{modals.showCtSelector && (
				<CtSelectorModal
					isOpen={modals.showCtSelector}
					onClose={() => modals.setShowCtSelector(false)}
					patientId={patient?.id || undefined}
					patientName={patientName}
					cardNumber={cardNum}
					onOpenCbctStudio={(s) => {
						if (isAdaptableStudyInput(s)) {
							p.setSelectedStudyForStudio(s);
						}
						modals.setShowCtSelector(false);
						modals.setShow3dStudio(true);
					}}
					onImagesLoaded={(_ids, meta) => {
						if (isAdaptableStudyInput(meta)) {
							p.setSelectedStudyForStudio(meta);
						}
						modals.setShowCtSelector(false);
						modals.setShow3dStudio(true);
					}}
				/>
			)}
		</>
	);
}
