import React from "react";
import type { DocumentKind, DocumentStatus, DocumentVoidAttestation, GeneratedDocument } from "@dental/shared";
import { DenteInput, DenteSelect, DenteTextarea } from "../../../ui/index.js";
import { CANONICAL_DOCUMENT_STATUS_LABELS } from "../../documentAutonomy";

export interface DocumentVoidAttestationGridProps {
	documentId: string;
	documentVoidReasonCode: DocumentVoidAttestation["reasonCode"];
	setDocumentVoidReasonCode: (code: DocumentVoidAttestation["reasonCode"]) => void;
	normalizedDocumentVoidReasonCode: (val: string) => DocumentVoidAttestation["reasonCode"];
	documentVoidReasonLabels: Record<string, string>;
	documentVoidStaffFullName: string;
	setDocumentVoidStaffFullName: (val: string) => void;
	activeDoctor?: { fullName?: string } | null | undefined;
	documentVoidStaffRole: string;
	setDocumentVoidStaffRole: (val: string) => void;
	documentVoidCorrectionDocumentId: string;
	setDocumentVoidCorrectionDocumentId: (val: string) => void;
	activeUsableDocuments: GeneratedDocument[];
	documentLabels?: Record<DocumentKind, string> | undefined;
	documentStatusLabels?: Record<DocumentStatus, string> | undefined;
	documentVoidReasonText: string;
	setDocumentVoidReasonText: (val: string) => void;
}

export const DocumentVoidAttestationGrid: React.FC<DocumentVoidAttestationGridProps> = ({
	documentId,
	documentVoidReasonCode,
	setDocumentVoidReasonCode,
	normalizedDocumentVoidReasonCode,
	documentVoidReasonLabels,
	documentVoidStaffFullName,
	setDocumentVoidStaffFullName,
	activeDoctor,
	documentVoidStaffRole,
	setDocumentVoidStaffRole,
	documentVoidCorrectionDocumentId,
	setDocumentVoidCorrectionDocumentId,
	activeUsableDocuments,
	documentLabels,
	documentStatusLabels,
	documentVoidReasonText,
	setDocumentVoidReasonText,
}) => {
	const reasonOptions = Object.entries(documentVoidReasonLabels).map(([code, label]) => ({
		value: code,
		label,
	}));
	const correctionDocOptions = [
		{ value: "", label: "Не выбран" },
		...activeUsableDocuments
			.filter((doc) => doc.id !== documentId)
			.map((doc) => ({
				value: doc.id,
				label: `${documentLabels?.[doc.kind] ?? doc.kind} · ${documentStatusLabels?.[doc.status] ?? CANONICAL_DOCUMENT_STATUS_LABELS[doc.status] ?? doc.status}`,
			})),
	];

	return (
		<div className="document-issue-attestation-grid">
			<DenteSelect
				label="Причина"
				options={reasonOptions}
				value={documentVoidReasonCode}
				onChange={(val) => setDocumentVoidReasonCode(normalizedDocumentVoidReasonCode(val))}
			/>
			<DenteInput
				label="Ответственный сотрудник"
				value={documentVoidStaffFullName}
				onChange={(e) => setDocumentVoidStaffFullName(e.target.value)}
				placeholder={activeDoctor?.fullName ?? "ФИО сотрудника"}
			/>
			<DenteInput
				label="Роль сотрудника"
				value={documentVoidStaffRole}
				onChange={(e) => setDocumentVoidStaffRole(e.target.value)}
				placeholder="врач, администратор"
			/>
			<DenteSelect
				label="Исправляющий документ"
				options={correctionDocOptions}
				value={documentVoidCorrectionDocumentId}
				onChange={setDocumentVoidCorrectionDocumentId}
			/>
			<DenteTextarea
				label="Подробная причина"
				containerClassName="document-issue-attestation-note"
				value={documentVoidReasonText}
				rows={2}
				onChange={(e) => setDocumentVoidReasonText(e.target.value)}
				placeholder="Например: в справке указан неверный плательщик, нужна новая годовая справка после проверки чеков."
			/>
		</div>
	);
};
