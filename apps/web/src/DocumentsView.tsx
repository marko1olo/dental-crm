import React, { Suspense, lazy, useState } from "react";
import type { DocumentKind } from "@dental/shared";
import { DenteSegmented } from "./components/ui";
import { canAccessMedLegalShield } from "./features/medlegal/medlegalSchemas";
import { useAppSessionBridgeStore } from "./store/appSessionBridgeStore";
import { useAppStore } from "./store/appStore";
import { useSettingsStore } from "./store/settingsStore";
import { navigateClinicHash } from "./router/hashRouteBus";
import { InlinePanelLoadingFallback } from "./app/orchestratorModules/OverlayLoadingFallback";
import { DocumentsCatalogView } from "./components/documents/DocumentsCatalogView";

const MedLegalShieldStudio = lazy(() =>
	import("./features/medlegal/studio/MedLegalShieldStudio").then((m) => ({
		default: m.MedLegalShieldStudio,
	})),
);
import { MobileDocumentsHub } from "./components/documents/mobile/MobileDocumentsHub";
import { DocumentAuditFactsModal } from "./components/documents/tabs/DocumentAuditFactsModal";
import { DocumentHeaderSection } from "./components/documents/tabs/DocumentHeaderSection";
import { DocumentIssueConfirmationModal } from "./components/documents/tabs/DocumentIssueConfirmationModal";
import { DocumentModalsContainer } from "./components/documents/tabs/DocumentModalsContainer";
import { DocumentVoidConfirmationModal } from "./components/documents/tabs/DocumentVoidConfirmationModal";
import { DocumentsA4PrintPreview, DocumentsRecentList, DocumentsTemplateGrid, DocumentsToolbar, useDocumentsViewController } from "./documentsView/index";
import "./styles/modules/documents.css";
import "./components/documents/documentNavigation.css";

// Семантические доменные типы медицинских карт (Мандат 8ap: чистый доменный язык без советских приказов)
export type DentalMedicalCard = "dental_medical_card";
export type OutpatientMedicalCard = "outpatient_medical_card";

export const DENTAL_MEDICAL_CARD_KIND: DentalMedicalCard = "dental_medical_card";
export const OUTPATIENT_MEDICAL_CARD_KIND: OutpatientMedicalCard = "outpatient_medical_card";

// Строго типизированный интерфейс пропсов (Мандат 8be, DEF-DOC-07)
export type { DocumentsViewProps } from "./documentsView/types";
import type { DocumentsViewProps } from "./documentsView/types";

export const _decomposedDocumentModules = { DocumentsToolbar, DocumentsTemplateGrid };

export function DocumentsView(rawProps?: Partial<DocumentsViewProps>) {
	const vm = useDocumentsViewController(rawProps);
	const [documentsMode, setDocumentsMode] = useState<"registry" | "shield">("registry");
	const sessionStaffRole = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser?.role ?? null,
	);
	const fallbackWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveRole = sessionStaffRole ?? fallbackWorkspaceRole;
	const showShieldTab = canAccessMedLegalShield(effectiveRole, clinicMode);
	const {
		activePatient,
		patientIssuedDocsCount,
		patientDraftDocsCount,
		setIsAutoclaveLogOpen,
		selectedDocumentKind,
		setSelectedDocumentKind: rawSetSelectedDocumentKind,
	} = vm;
	const setSelectedDocumentKind = React.useCallback(
		(kind: DocumentKind | DentalMedicalCard) => rawSetSelectedDocumentKind(kind as DocumentKind),
		[rawSetSelectedDocumentKind],
	);

	React.useEffect(() => {
		// Клинический суверенитет стоматологической карты (Мандаты 8e, 8s, 8ap, DEF-DOC-06: чистый канонический dental_medical_card)
		const isOutpatientRedirectNeeded =
			(selectedDocumentKind as string) === OUTPATIENT_MEDICAL_CARD_KIND ||
			(selectedDocumentKind as string) === "outpatient_medical_card_025u" ||
			(selectedDocumentKind as string) === "outpatient_visit_record";
		if (!isOutpatientRedirectNeeded && (selectedDocumentKind as string) !== "outpatient_medical_card_025u") return;
		setSelectedDocumentKind("dental_medical_card");
	}, [selectedDocumentKind, setSelectedDocumentKind]);

	const modeSwitcher = showShieldTab ? (
		<DenteSegmented<"registry" | "shield">
			value={documentsMode}
			onChange={setDocumentsMode}
			size="sm"
			mobileLayout="grid2"
			className="w-full md:w-auto shrink-0"
			ariaLabel="Режим раздела документов"
			options={[
				{
					value: "registry",
					label: "Документы",
				},
				{
					value: "shield",
					label: "Юридический щит",
				},
			]}
		/>
	) : null;

	return (
		<div className="panel documents-panel" id="documents">
			{showShieldTab && documentsMode === "shield" ? (
				<>
					<div className="mb-1 max-w-xl w-full min-w-0">{modeSwitcher}</div>
					<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка юридического модуля…" />}>
						<MedLegalShieldStudio
							userRole={effectiveRole}
							clinicMode={clinicMode}
							initialPatientId={activePatient?.id}
							hideHeader
							onOpenPatientCard={(patientId) =>
								navigateClinicHash({ view: "patients", patientId, preserveParams: true })
							}
						/>
					</Suspense>
				</>
			) : (
				<>
					<div className="mobile-documents-hub-wrapper md:hidden w-full">
						{showShieldTab ? (
							<div className="mb-1.5 w-full min-w-0">{modeSwitcher}</div>
						) : null}
						<MobileDocumentsHub {...vm.mobileHubProps} hideTitle={showShieldTab} />
					</div>

					<div className="desktop-documents-experience hidden md:block w-full">
						<DocumentHeaderSection
							{...vm.legacyHeaderProps}
							modeSwitcher={showShieldTab ? modeSwitcher : undefined}
						/>

						{vm.isEditingInFocus ? (
							<DocumentsA4PrintPreview {...vm.focusPreviewProps} />
						) : (
							<>
								<DocumentsCatalogView {...vm.catalogViewProps} />
								<DocumentsRecentList {...vm.recentListProps} />
							</>
						)}

						<DocumentIssueConfirmationModal {...vm.issueModalProps} />
						<DocumentVoidConfirmationModal {...vm.voidModalProps} />
						<DocumentAuditFactsModal {...vm.auditModalProps} />
					</div>

					<DocumentModalsContainer
						{...vm.modalsContainerProps}
						onOpenAutoclaveLog={() => setIsAutoclaveLogOpen(true)}
					/>
				</>
			)}
		</div>
	);
}

export { DEFAULT_VOID_REASON_TEXT, DEFAULT_VOID_STAFF_NAME, DEFAULT_VOID_STAFF_ROLE, executeDocumentVoidAutonomy, executeOpenLatestDocumentAutonomy } from "./components/documents/documentAutonomy";
export default DocumentsView;
