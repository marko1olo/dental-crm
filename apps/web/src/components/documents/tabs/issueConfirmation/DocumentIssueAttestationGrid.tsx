import React from "react";
import {
	DenteDateInput,
	DenteInput,
	DenteSelect,
	DenteTextarea,
} from "../../../ui/index.js";

export interface DocumentIssueAttestationGridProps {
	signatureMode: string;
	onSignatureModeChange: (val: string) => void;
	signatureModeLabels: Record<string, string>;
	signedAt: string;
	onSignedAtChange: (val: string) => void;
	recipientFullName: string;
	onRecipientFullNameChange: (val: string) => void;
	recipientRole: string;
	onRecipientRoleChange: (val: string) => void;
	staffFullName: string;
	onStaffFullNameChange: (val: string) => void;
	staffRole: string;
	onStaffRoleChange: (val: string) => void;
	note: string;
	onNoteChange: (val: string) => void;
	defaultStaffName?: string | undefined;
}

export const DocumentIssueAttestationGrid: React.FC<DocumentIssueAttestationGridProps> = React.memo(
	function DocumentIssueAttestationGrid({
		signatureMode, onSignatureModeChange, signatureModeLabels,
		signedAt, onSignedAtChange,
		recipientFullName, onRecipientFullNameChange,
		recipientRole, onRecipientRoleChange,
		staffFullName, onStaffFullNameChange,
		staffRole, onStaffRoleChange,
		note, onNoteChange, defaultStaffName,
	}) {
		return (
			<div className="document-issue-attestation-grid">
				<DenteSelect
					label="Способ фиксации подписи"
					value={signatureMode}
					onChange={onSignatureModeChange}
					options={Object.entries(signatureModeLabels).map(([mode, label]) => ({
						value: mode,
						label,
					}))}
				/>
				<DenteDateInput
					label="Дата и время фиксации"
					mode="datetime-local"
					value={signedAt}
					onChange={onSignedAtChange}
				/>
				<DenteInput
					label="Получатель документа"
					value={recipientFullName}
					onChange={(e) => onRecipientFullNameChange(e.target.value)}
					placeholder="ФИО получателя"
				/>
				<DenteInput
					label="Статус получателя"
					value={recipientRole}
					onChange={(e) => onRecipientRoleChange(e.target.value)}
					placeholder="пациент / представитель"
				/>
				<DenteInput
					label="Сотрудник клиники"
					value={staffFullName}
					onChange={(e) => onStaffFullNameChange(e.target.value)}
					placeholder={defaultStaffName || "ФИО сотрудника"}
				/>
				<DenteInput
					label="Роль сотрудника"
					value={staffRole}
					onChange={(e) => onStaffRoleChange(e.target.value)}
					placeholder="врач / администратор"
				/>
				<DenteTextarea
					containerClassName="document-issue-attestation-note col-span-full"
					label="Примечание"
					value={note}
					onChange={(e) => onNoteChange(e.target.value)}
					placeholder="паспорт предъявлен, код подтверждения проверен"
					className="min-h-[56px] resize-y"
				/>
			</div>
		);
	},
);
