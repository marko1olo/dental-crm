import { useMemo, useState } from "react";
import { generatedDocumentSchema, type DocumentIssueSignatureMode, type GeneratedDocument, type Patient } from "@dental/shared";
import { useOptionalAppLogicContext } from "../../../../contexts/AppLogicContext";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { useDocumentStore } from "../../../../store/documentStore";
import type { FastPrintDocType } from "../../../documents/FastClinicalPrintEngine";
import { useShallow } from "zustand/react/shallow";

export interface TabletSignatureData {
	readonly signedAt?: string | undefined;
	readonly recipientFullName?: string | undefined;
	readonly recipientRole?: string | undefined;
	readonly sha256Fingerprint?: string | undefined;
	readonly signatureSvg?: string | undefined;
	readonly pepCode?: string | undefined;
	readonly mode?: DocumentIssueSignatureMode | string | undefined;
}

function extractActiveDocuments(store: unknown): GeneratedDocument[] | null {
	if (!isPlainRecord(store) || !Array.isArray(store.activeDocuments)) {
		return null;
	}
	return store.activeDocuments
		.map((entry) => generatedDocumentSchema.safeParse(entry))
		.filter((res): res is { success: true; data: GeneratedDocument } => res.success)
		.map((res) => res.data);
}

export function usePatientDocumentsLogic(patient: Patient) {
	const appLogic = useOptionalAppLogicContext();
	const docStore = useDocumentStore(useShallow((s) => s));

	const [isFastPrintOpen, setIsFastPrintOpen] = useState(false);
	const [fastPrintDocType, setFastPrintDocType] = useState<FastPrintDocType>("medical_card");
	const [tabletSignDoc, setTabletSignDoc] = useState<GeneratedDocument | null>(null);
	const [isTaxModalOpen, setIsTaxModalOpen] = useState(false);
	const [taxModalInitialTab, setTaxModalInitialTab] = useState<"form" | "checks" | "family" | "xml" | "registry">("form");

	const handleOpenTaxCert = (tab: "form" | "checks" | "family" | "xml" | "registry" = "form") => {
		setTaxModalInitialTab(tab);
		setIsTaxModalOpen(true);
	};

	const handleTabletSignatureConfirm = async (sigData: TabletSignatureData) => {
		if (!tabletSignDoc) return;
		docStore.setDocumentIssueConfirmationId(tabletSignDoc.id);
		docStore.setDocumentIssueSignatureMode("simple_electronic_signature");
		docStore.setDocumentIssueSignedAt(sigData.signedAt ?? new Date().toISOString());
		docStore.setDocumentIssueRecipientFullName(sigData.recipientFullName ?? "");
		docStore.setDocumentIssueRecipientRole(sigData.recipientRole ?? "patient");
		docStore.setDocumentIssueIdentityChecked(true);
		docStore.setDocumentIssueDocumentOpenedAndChecked(true);
		docStore.setDocumentIssueRecipientSigned(true);
		docStore.setDocumentIssueClinicSigned(true);
		docStore.setDocumentIssueNote(`Подписано ПЭП на планшете. Хэш SHA-256: ${sigData.sha256Fingerprint?.slice(0, 16) ?? "N/A"}...`);
		await appLogic?.confirmDocumentIssue?.(true, sigData.signatureSvg, sigData.pepCode);
		setTabletSignDoc(null);
	};

	const allDocs = useMemo(() => {
		const fromStore = extractActiveDocuments(docStore);
		if (fromStore && fromStore.length > 0) return fromStore;
		return appLogic?.dashboard?.documents ?? [];
	}, [docStore, appLogic?.dashboard?.documents]);

	const patientDocs = useMemo(() => {
		return allDocs.filter((doc: GeneratedDocument) => doc && doc.patientId === patient.id);
	}, [allDocs, patient.id]);

	const activeIssueDoc = useMemo(() => {
		if (!docStore.documentIssueConfirmationId) return null;
		return allDocs.find((doc: GeneratedDocument) => doc.id === docStore.documentIssueConfirmationId) ?? null;
	}, [allDocs, docStore.documentIssueConfirmationId]);

	return {
		appLogic,
		docStore,
		isFastPrintOpen,
		setIsFastPrintOpen,
		fastPrintDocType,
		setFastPrintDocType,
		tabletSignDoc,
		setTabletSignDoc,
		handleTabletSignatureConfirm,
		patientDocs,
		activeIssueDoc,
		isTaxModalOpen,
		setIsTaxModalOpen,
		taxModalInitialTab,
		setTaxModalInitialTab,
		handleOpenTaxCert,
	};
}
