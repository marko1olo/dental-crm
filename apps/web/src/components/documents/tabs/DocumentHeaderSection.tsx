import React from "react";
import { FileText, PenTool, Printer } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { DocumentHeaderSectionProps } from "./header/documentHeaderTypes";
import { DocumentHeadingBar } from "./header/DocumentHeadingBar";
import { DocumentPatientBanner } from "./header/DocumentPatientBanner";
import { DocumentScenariosAccordion } from "./header/DocumentScenariosAccordion";
import { handlePrintBlankContract } from "./header/printBlankHelper";

export type { DocumentHeaderSectionProps };

export const DocumentHeaderSection: React.FC<DocumentHeaderSectionProps> = React.memo(
	function DocumentHeaderSection(props) {
		const {
			activePatient, activeDoctor, clinicProfileDraft, typedActiveDocuments,
			patientIssuedDocsCount, patientDraftDocsCount, activeUsableDocuments,
			latestDocumentOpenGuidanceId, handleOpenLatestDocument, handleDirectPrintPrimaryIntake,
			setIsPrimaryIntakeOpen, setIsSurgicalPackageOpen, setIsClinicalVisitOpen,
			setIsTaxAccountingOpen, setIsSanpinRegistryOpen, setIsSickLeaveElnOpen,
			setIsA4PrintPreviewOpen, setIsPatientConsentSignDrawerOpen, onSelectDocumentKind,
		} = props;

		return (
			<>
				<DocumentHeadingBar
					setIsSickLeaveElnOpen={setIsSickLeaveElnOpen}
					activeUsableDocuments={activeUsableDocuments}
					latestDocumentOpenGuidanceId={latestDocumentOpenGuidanceId}
					handleOpenLatestDocument={handleOpenLatestDocument}
				/>

				<DocumentPatientBanner
					activePatient={activePatient}
					patientIssuedDocsCount={patientIssuedDocsCount}
					patientDraftDocsCount={patientDraftDocsCount}
					typedActiveDocuments={typedActiveDocuments}
				/>

				<div className="document-primary-intake-banner" data-testid="document-primary-intake-banner">
					<div className="document-primary-intake-heading">
						<div className="document-primary-intake-badge-title">
							<span className="document-primary-intake-pill">Первичный приём (Договор + ИДС + Персданные)</span>
							<span className="document-primary-intake-hint hidden sm:inline">Комплект бланков для оформления нового пациента</span>
						</div>
					</div>
					<div className="document-primary-intake-btn-group document-intake-quick-action-bar" data-testid="document-intake-quick-action-bar">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							className="document-intake-quick-print-btn"
							data-tour="print-contract-btn"
							onClick={handleDirectPrintPrimaryIntake}
							data-testid="btn-quick-print-primary-intake-package"
							leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
						>
							Печать первичного пакета
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							className="document-intake-blank-contract-btn"
							data-tour="print-blank-contract-btn"
							onClick={() => handlePrintBlankContract(activePatient, activeDoctor, clinicProfileDraft)}
							data-testid="btn-documents-print-blank-contract"
							leftIcon={<FileText className="w-4 h-4" aria-hidden="true" />}
						>
							Пустой бланк
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							className="document-intake-open-modal-btn"
							onClick={() => setIsPrimaryIntakeOpen(true)}
							data-testid="scenario-primary-intake-btn"
						>
							Состав пакета (4 док.)
						</DenteButton>
						{setIsPatientConsentSignDrawerOpen && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => setIsPatientConsentSignDrawerOpen(true)}
								data-testid="btn-open-patient-consent-drawer"
								leftIcon={<PenTool className="w-4 h-4" aria-hidden="true" />}
							>
								Подпись на планшете
							</DenteButton>
						)}
						{setIsA4PrintPreviewOpen && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								className="document-intake-a4-preview-btn"
								onClick={() => setIsA4PrintPreviewOpen(true)}
								data-testid="btn-open-pro-a4-modal"
								leftIcon={<Printer className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />}
							>
								Бланки А4 (Договор и Акт)
							</DenteButton>
						)}
					</div>
				</div>

				<DocumentScenariosAccordion
					setIsPrimaryIntakeOpen={setIsPrimaryIntakeOpen}
					handleDirectPrintPrimaryIntake={handleDirectPrintPrimaryIntake}
					setIsSurgicalPackageOpen={setIsSurgicalPackageOpen}
					setIsClinicalVisitOpen={setIsClinicalVisitOpen}
					setIsTaxAccountingOpen={setIsTaxAccountingOpen}
					setIsSanpinRegistryOpen={setIsSanpinRegistryOpen}
					setIsSickLeaveElnOpen={setIsSickLeaveElnOpen}
					onSelectDocumentKind={onSelectDocumentKind}
				/>
			</>
		);
	},
);

DocumentHeaderSection.displayName = "DocumentHeaderSection";
