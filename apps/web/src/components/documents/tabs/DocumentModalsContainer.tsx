import React, { Suspense } from "react";
import { OverlayLoadingFallback } from "../../../app/orchestratorModules/OverlayLoadingFallback";
import { DocumentClinicalModals } from "./modals/DocumentClinicalModals";
import { DocumentRegulatoryModals } from "./modals/DocumentRegulatoryModals";
import { DocumentsStudioModal } from "../DocumentsStudioModal";
import { PediatricBraveryDiplomaModal } from "../../pediatric/PediatricBraveryDiplomaModal";
import type { DocumentModalsContainerProps } from "./modals/types";

export type { DocumentModalsContainerProps } from "./modals/types";

export const DocumentModalsContainer: React.FC<DocumentModalsContainerProps> = React.memo(
	function DocumentModalsContainer(props) {
		const {
			isA4PrintPreviewOpen,
			setIsA4PrintPreviewOpen,
			isDiplomaModalOpen,
			setIsDiplomaModalOpen,
			a4InitialTab,
			activePatient,
			activeDoctor,
			clinicProfileDraft,
		} = props;

		const mappedTemplate = a4InitialTab === "act"
			? "card_extract"
			: (a4InitialTab === "consent" || a4InitialTab === "informed_consent")
				? "informed_consent"
				: "intake";

		return (
			<Suspense fallback={<OverlayLoadingFallback label="Открытие документа…" />}>
				<DocumentClinicalModals {...props} />
				<DocumentRegulatoryModals {...props} />
				{isA4PrintPreviewOpen && setIsA4PrintPreviewOpen && (
					<DocumentsStudioModal
						key={activePatient?.id || "a4-preview-docs"}
						isOpen={isA4PrintPreviewOpen}
						onClose={() => setIsA4PrintPreviewOpen(false)}
						initialTemplate={mappedTemplate}
						patient={activePatient ?? undefined}
						doctorFullName={activeDoctor?.fullName ?? undefined}
						clinicProfileDraft={clinicProfileDraft ?? undefined}
					/>
				)}
				{isDiplomaModalOpen && setIsDiplomaModalOpen && (
					<PediatricBraveryDiplomaModal
						key={activePatient?.id || "header-bravery-diploma"}
						isOpen={isDiplomaModalOpen}
						onClose={() => setIsDiplomaModalOpen(false)}
						patientId={activePatient?.id}
						patientName={activePatient?.fullName ?? ""}
						patientPhone={activePatient?.phone ?? undefined}
						doctorName={activeDoctor?.fullName ?? undefined}
						clinicName={
							(typeof clinicProfileDraft?.clinicName === "string" && clinicProfileDraft.clinicName) ||
							(typeof clinicProfileDraft?.legalName === "string" && clinicProfileDraft.legalName) ||
							undefined
						}
					/>
				)}
			</Suspense>
		);
	},
);
