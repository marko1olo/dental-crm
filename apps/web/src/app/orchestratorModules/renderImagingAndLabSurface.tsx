import React from "react";
import { formatShortEntityCode } from "@dental/shared";
import { lazyWithRetry } from "../../lib/lazyWithRetry.js";
import { extractDentalLabModalProps } from "../modalOrchestratorHelpers.js";
import type { ModalOrchestratorRenderContext } from "./orchestratorShared.js";

const ClinicalPhotoProtocolModal = lazyWithRetry(() =>
	import("../../components/photography/ClinicalPhotoProtocolModal.js").then((m) => ({
		default: m.ClinicalPhotoProtocolModal,
	})),
);
const ChairsidePhotoQrBridgeModal = lazyWithRetry(() =>
	import("../../components/photography/ChairsidePhotoQrBridgeModal.js").then((m) => ({
		default: m.ChairsidePhotoQrBridgeModal,
	})),
);
const DsdAestheticStudioModal = lazyWithRetry(() =>
	import("../../components/photography/dsd/DsdAestheticStudioModal.js").then((m) => ({
		default: m.DsdAestheticStudioModal,
	})),
);
const DirectRvgCaptureModal = lazyWithRetry(() =>
	import("../../components/radiology/DirectRvgCaptureModal.js").then((m) => ({
		default: m.DirectRvgCaptureModal,
	})),
);
const DentalLabStudioModal = lazyWithRetry(() =>
	import("../../components/lab/DentalLabStudioModal.js").then((m) => ({
		default: m.DentalLabStudioModal,
	})),
);
const DicomViewerModal = lazyWithRetry(() =>
	import("../../components/imaging/DicomViewerModal.js").then((m) => ({
		default: m.DicomViewerModal,
	})),
);
const RadiologyConsultationSplit = lazyWithRetry(() =>
	import("../../components/radiology/RadiologyConsultationSplit.js").then((m) => ({
		default: m.RadiologyConsultationSplit,
	})),
);
const ImagingExportModal = lazyWithRetry(() =>
	import("../../components/imaging/ImagingExportModal.js").then((m) => ({
		default: m.ImagingExportModal,
	})),
);
const CbctMprImplantStudioModal = lazyWithRetry(() =>
	import("../../components/radiology/CbctMprImplantStudioModal.js").then((m) => ({
		default: m.CbctMprImplantStudioModal,
	})),
);
const CtSelectorModal = lazyWithRetry(() =>
	import("../../components/radiology/CtSelectorModal.js").then((m) => ({
		default: m.CtSelectorModal,
	})),
);

export function renderImagingAndLabSurface(ctx: ModalOrchestratorRenderContext): React.ReactNode {
	const {
		effectiveSurface,
		remountKey,
		resolvedPatientId,
		resolvedPatient,
		resolvedPatientName,
		doctorName,
		clinicName,
		activeToothNumber,
		exportStudy,
		handleClose,
	} = ctx;

	switch (effectiveSurface.kind) {
		case "photo_protocol":
			if (effectiveSurface.mode === "dsd") {
				return (
					<DsdAestheticStudioModal
						key={remountKey}
						isOpen={true}
						onClose={handleClose}
						patientId={resolvedPatientId}
						patientName={resolvedPatientName}
					/>
				);
			}
			if (effectiveSurface.mode === "qr" && resolvedPatientId) {
				return (
					<ChairsidePhotoQrBridgeModal
						key={remountKey}
						isOpen={true}
						onClose={handleClose}
						patientId={resolvedPatientId}
						patientName={resolvedPatientName}
					/>
				);
			}
			return (
				<ClinicalPhotoProtocolModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					doctorName={doctorName}
					clinicName={clinicName}
				/>
			);
		case "rvg_capture": {
			const shortPatientCardCode = formatShortEntityCode(resolvedPatientId, 8);
			return (
				<DirectRvgCaptureModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientId={resolvedPatientId}
					patientName={resolvedPatientName}
					patientCardNumber={shortPatientCardCode ? `ЭМК №${shortPatientCardCode}` : undefined}
					doctorName={doctorName}
					initialToothFdi={
						effectiveSurface.toothFdi
							? String(effectiveSurface.toothFdi)
							: activeToothNumber
								? String(activeToothNumber)
								: undefined
					}
				/>
			);
		}
		case "lab_order":
			return (
				<DentalLabStudioModal
					key={`${remountKey}:${effectiveSurface.payload?.orderId ?? "new"}`}
					isOpen={true}
					onClose={handleClose}
					{...extractDentalLabModalProps(effectiveSurface.payload)}
				/>
			);
		case "dicom_viewer":
			return (
				<DicomViewerModal
					key={`${remountKey}:${effectiveSurface.payload?.studyId ?? "viewer"}`}
					isOpen={true}
					onClose={handleClose}
					{...(effectiveSurface.payload ?? {})}
				/>
			);
		case "visiograph_comparison":
			return (
				<RadiologyConsultationSplit
					key={remountKey}
					isOpen={true}
					asModal={true}
					onClose={handleClose}
					patientName={resolvedPatientName}
					activeToothFdi={
						effectiveSurface.toothFdi
							? String(effectiveSurface.toothFdi)
							: activeToothNumber
								? String(activeToothNumber)
								: undefined
					}
				/>
			);
		case "imaging_export":
			return (
				<ImagingExportModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					study={exportStudy}
					patient={{
						fullName: resolvedPatientName || "Пациент не выбран",
						medicalCardNumber: "",
					}}
					doctorName={doctorName}
					clinicName={clinicName}
					patientId={resolvedPatientId}
					toothCode={
						effectiveSurface.toothFdi
							? String(effectiveSurface.toothFdi)
							: activeToothNumber
								? String(activeToothNumber)
								: undefined
					}
				/>
			);
		case "cbct_direct":
			return (
				<CbctMprImplantStudioModal
					key={`${remountKey}:${effectiveSurface.studyId ?? "cbct"}`}
					isOpen={true}
					onClose={handleClose}
					patientName={resolvedPatientName}
					patientId={resolvedPatientId}
					autoLoadDemo={false}
				/>
			);
		case "ct_selector":
			return (
				<CtSelectorModal
					key={remountKey}
					isOpen={true}
					onClose={handleClose}
					patientName={resolvedPatientName ?? null}
					cardNumber={
						resolvedPatient &&
						"cardNumber" in resolvedPatient &&
						typeof resolvedPatient.cardNumber === "string"
							? resolvedPatient.cardNumber
							: ""
					}
				/>
			);
		default:
			return null;
	}
}
