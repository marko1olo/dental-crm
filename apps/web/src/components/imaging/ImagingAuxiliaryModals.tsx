/**
 * ImagingAuxiliaryModals.tsx — Дополнительные модальные окна лучевой диагностики
 * Mandate 8b: строго <= 120 строк.
 */

import React, { Suspense } from "react";
import type { ImagingStudy as LocalImagingStudy } from "./types.js";
import { convertImagingStudyToRadiologyStudy } from "../radiology/archive/radiologyStudyAdapter.js";
import { lazyWithRetry } from "../../lib/lazyWithRetry.js";
import { isDemoShowcaseMode } from "../../utils/demoModeEngine.js";
import { DenteModalLoadingFallback } from "../ui/index.js";

const ImagingExportModal = lazyWithRetry(() =>
	import("./ImagingExportModal.js").then((m) => ({
		default: m.ImagingExportModal,
	})),
);

const CbctMprImplantStudioModal = lazyWithRetry(() =>
	import("../radiology/CbctMprImplantStudioModal.js").then((m) => ({
		default: m.CbctMprImplantStudioModal,
	})),
);
const RadiologyModule = lazyWithRetry(() =>
	import("../radiology/RadiologyModule.js").then((m) => ({
		default: m.RadiologyModule,
	})),
);
const RadiologyConsultationSplit = lazyWithRetry(() =>
	import("../radiology/RadiologyConsultationSplit.js").then((m) => ({
		default: m.RadiologyConsultationSplit,
	})),
);

export interface ImagingAuxiliaryModalsProps {
	isPanoramicWindowOpen: boolean;
	setIsPanoramicWindowOpen: (open: boolean) => void;
	isRadiologyModuleOpen: boolean;
	setIsRadiologyModuleOpen: (open: boolean) => void;
	isExportModalOpen: boolean;
	setIsExportModalOpen: (open: boolean) => void;
	isComparisonOpen?: boolean | undefined;
	setIsComparisonOpen?: ((open: boolean) => void) | undefined;
	activeImagingStudies?: LocalImagingStudy[] | undefined;
	selectedImagingStudy?: LocalImagingStudy | null | undefined;
	activePatient?: { id?: string | null; fullName?: string | null; name?: string | null; birthDate?: string | null; phone?: string | null; cardNumber?: string | null; medicalCardNumber?: string | null; gender?: string | null } | null | undefined;
	activeAppointment?: { doctorName?: string | null; [key: string]: unknown } | null | undefined;
	authClinicName?: string | undefined;
	effectivePreviewUrl?: string | null | undefined;
	selectedStudySummary?: string | null | undefined;
	localImageIds?: string[] | undefined;
}

export function ImagingAuxiliaryModals({
	isPanoramicWindowOpen, setIsPanoramicWindowOpen,
	isRadiologyModuleOpen, setIsRadiologyModuleOpen,
	isExportModalOpen, setIsExportModalOpen,
	isComparisonOpen, setIsComparisonOpen,
	activeImagingStudies, selectedImagingStudy,
	activePatient, activeAppointment,
	authClinicName, effectivePreviewUrl,
	selectedStudySummary,
	localImageIds,
}: ImagingAuxiliaryModalsProps) {
	return (
		<>
			{isPanoramicWindowOpen && (
				<Suspense
					fallback={
						<div data-fullscreen-backdrop="true" className="panoramic-recon-window-modal fixed inset-0 z-[var(--z-studio,100)] flex items-center justify-center bg-black/80">
							<div className="w-8 h-8 border-4 border-[var(--teal)] border-t-transparent rounded-full animate-spin" />
						</div>
					}
				>
					<CbctMprImplantStudioModal
						key={selectedImagingStudy?.id ?? activePatient?.id ?? "panoramic-studio"}
						isOpen={isPanoramicWindowOpen}
						onClose={() => setIsPanoramicWindowOpen(false)}
						study={selectedImagingStudy ? convertImagingStudyToRadiologyStudy(selectedImagingStudy) : undefined}
						patientId={activePatient?.id ?? undefined}
						patientName={activePatient?.name ?? activePatient?.fullName ?? undefined}
						initialStudioMode="panoramic"
						initialImageIds={localImageIds}
					/>
				</Suspense>
			)}

			{isRadiologyModuleOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Цифровая рентгенология и КЛКТ"
					data-dente-modal-surface="true"
					data-fullscreen-backdrop="true"
					className="radiology-module-modal fixed inset-0 z-[var(--z-studio,100)] flex items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
					onClick={() => setIsRadiologyModuleOpen(false)}
				>
					<div
						className="w-full max-w-7xl h-dvh sm:h-[92vh] overflow-hidden rounded-none sm:rounded-2xl bg-[var(--paper)] border-0 sm:border border-[var(--line)] shadow-2xl flex flex-col"
						onClick={(e) => e.stopPropagation()}
					>
						<Suspense fallback={<div className="p-6 text-sm text-[var(--ink-muted)]">Открытие рентген-кабинета...</div>}>
							<RadiologyModule
								key={activePatient?.id ?? "radiology-module"}
								patient={activePatient ? {
									id: activePatient.id ?? null,
									fullName: activePatient.fullName || activePatient.name || null,
									birthDate: activePatient.birthDate ?? null,
									gender: activePatient.gender ?? null,
									phone: activePatient.phone ?? null,
									cardNumber: activePatient.cardNumber ?? null,
									medicalCardNumber: activePatient.medicalCardNumber ?? null,
								} : null}
								doctorName={activeAppointment?.doctorName ?? null}
								clinicName={authClinicName || (isDemoShowcaseMode() ? "ООО «ДЕНТЕ»" : "")}
								onClose={() => setIsRadiologyModuleOpen(false)}
							/>
						</Suspense>
					</div>
				</div>
			)}

			{isExportModalOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<ImagingExportModal
						key={selectedImagingStudy?.id ?? activePatient?.id ?? "imaging-export"}
						isOpen={isExportModalOpen}
						onClose={() => setIsExportModalOpen(false)}
						study={selectedImagingStudy}
						patient={activePatient ? {
							fullName: activePatient.fullName || activePatient.name || undefined,
							name: activePatient.name || undefined,
							birthDate: activePatient.birthDate || undefined,
							medicalCardNumber: activePatient.medicalCardNumber || undefined,
							cardNumber: activePatient.cardNumber || undefined,
							phone: activePatient.phone || undefined,
						} : undefined}
						doctorName={activeAppointment?.doctorName ?? undefined}
						clinicName={authClinicName}
						previewUrl={effectivePreviewUrl}
						reportSummary={selectedStudySummary ?? null}
					/>
				</Suspense>
			)}

			{isComparisonOpen && (
				<Suspense fallback={<div className="p-4 text-xs text-[var(--ink-muted)]">Загрузка сравнения снимков...</div>}>
					<RadiologyConsultationSplit
						key={selectedImagingStudy?.id ?? activePatient?.id ?? "consultation-split"}
						isOpen={true}
						asModal={true}
						onClose={() => setIsComparisonOpen?.(false)}
						patientName={activePatient?.fullName || activePatient?.name || undefined}
						patientCardNumber={activePatient?.cardNumber || activePatient?.medicalCardNumber || undefined}
						currentStudy={selectedImagingStudy ? convertImagingStudyToRadiologyStudy(selectedImagingStudy) : undefined}
						historyStudies={activeImagingStudies ? activeImagingStudies.map((s) => convertImagingStudyToRadiologyStudy(s)) : undefined}
					/>
				</Suspense>
			)}
		</>
	);
}
