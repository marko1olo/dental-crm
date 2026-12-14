import type {
	GeneratedDocument,
	Patient,
} from "@dental/shared";
import { Edit3 } from "lucide-react";
import React from "react";
import {
	formatShortDate,
	type MedicalDocumentReleaseChannel,
	medicalDocumentReleaseChannelLabels,
	normalizedMedicalDocumentReleaseChannel,
} from "../../../AppHelpers";
import { useDocumentStore } from "../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteInput, DenteSelect, DenteTextarea } from "../../ui/index.js";

export type MedicalCopyRequestSourceDocument = GeneratedDocument & {
	chainSummary?: {
		medicalRecordCopyRequest?: {
			requestedDocumentTypes?: string[];
			recipientFullName?: string;
			requestedFormat?: MedicalDocumentReleaseChannel;
		} | null;
	} | null;
};

export interface MedicalDocumentReleaseReceiptFormProps {
	documentPatient?: Patient | null | undefined;
	issuedMedicalCopyRequestDocuments?: MedicalCopyRequestSourceDocument[] | undefined;
	releaseProtectionNote?: string | undefined;
	setReleaseProtectionNote?: ((value: string) => void) | undefined;
}

export function releaseSourceRequestOptionLabel(
	document: MedicalCopyRequestSourceDocument,
): string {
	const request = document.chainSummary?.medicalRecordCopyRequest;
	const requestedDocuments = (request?.requestedDocumentTypes ?? [])
		.map((type) => type.trim())
		.filter(Boolean)
		.slice(0, 2)
		.join(", ");
	return [
		document.title,
		document.issuedAt ? formatShortDate(document.issuedAt) : null,
		request?.recipientFullName?.trim() || null,
		request?.requestedFormat
			? medicalDocumentReleaseChannelLabels[request.requestedFormat]
			: null,
		requestedDocuments || null,
	]
		.filter((part): part is string => Boolean(part))
		.join(" · ");
}

export const MedicalDocumentReleaseReceiptForm: React.FC<
	MedicalDocumentReleaseReceiptFormProps
> = ({
	documentPatient,
	issuedMedicalCopyRequestDocuments,
	releaseProtectionNote: propReleaseProtectionNote,
	setReleaseProtectionNote: propSetReleaseProtectionNote,
}) => {
	const {
		releaseAccessExpiresAt,
		releaseChannel,
		releaseDeliveredAt,
		releaseDocumentTypes,
		releasePeriodEnd,
		releasePeriodStart,
		releaseRecipientAuthority,
		releaseRecipientFullName,
		releaseRecipientIdentityDocument,
		releaseThirdPartyDataChecked,
		releaseSourceRequestDocumentId,
		setReleaseAccessExpiresAt,
		setReleaseChannel,
		setReleaseDeliveredAt,
		setReleaseDocumentTypes,
		setReleasePeriodEnd,
		setReleasePeriodStart,
		setReleaseRecipientAuthority,
		setReleaseRecipientFullName,
		setReleaseRecipientIdentityDocument,
		setReleaseSourceRequestDocumentId,
		setReleaseThirdPartyDataChecked,
	} = useDocumentStore(useShallow((s) => ({ releaseAccessExpiresAt: s.releaseAccessExpiresAt, releaseChannel: s.releaseChannel, releaseDeliveredAt: s.releaseDeliveredAt, releaseDocumentTypes: s.releaseDocumentTypes, releasePeriodEnd: s.releasePeriodEnd, releasePeriodStart: s.releasePeriodStart, releaseRecipientAuthority: s.releaseRecipientAuthority, releaseRecipientFullName: s.releaseRecipientFullName, releaseRecipientIdentityDocument: s.releaseRecipientIdentityDocument, releaseThirdPartyDataChecked: s.releaseThirdPartyDataChecked, releaseSourceRequestDocumentId: s.releaseSourceRequestDocumentId, setReleaseAccessExpiresAt: s.setReleaseAccessExpiresAt, setReleaseChannel: s.setReleaseChannel, setReleaseDeliveredAt: s.setReleaseDeliveredAt, setReleaseDocumentTypes: s.setReleaseDocumentTypes, setReleasePeriodEnd: s.setReleasePeriodEnd, setReleasePeriodStart: s.setReleasePeriodStart, setReleaseRecipientAuthority: s.setReleaseRecipientAuthority, setReleaseRecipientFullName: s.setReleaseRecipientFullName, setReleaseRecipientIdentityDocument: s.setReleaseRecipientIdentityDocument, setReleaseSourceRequestDocumentId: s.setReleaseSourceRequestDocumentId, setReleaseThirdPartyDataChecked: s.setReleaseThirdPartyDataChecked })));

	return (
		<article className="document-payload-card">
			<div>
				<h3>Выдача меддокументов</h3>
				<p>
					Только по конкретному уже выданному запросу пациента или
					представителя.
				</p>
			</div>
			<details className="document-manual-override">
				<summary
					style={{
						cursor: "pointer",
						fontWeight: 600,
						color: "var(--brand-700)",
						userSelect: "none",
					}}
				>
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: "6px",
						}}
					>
						<Edit3 size={13} aria-hidden="true" />
						Ручная корректировка полей (развернуть)
					</span>
				</summary>
				<div
					className="document-payload-collapsed-content"
					style={{
						marginTop: "16px",
						display: "flex",
						flexDirection: "column",
						gap: "16px",
					}}
				>
					<div className="flex flex-col gap-1">
						<DenteSelect
							label="Основание выдачи"
							options={[
								{ value: "", label: "Выберите выданный запрос на копии" },
								...(issuedMedicalCopyRequestDocuments ?? []).map((document) => ({
									value: document.id,
									label: releaseSourceRequestOptionLabel(document),
								})),
							]}
							value={releaseSourceRequestDocumentId}
							onChange={(value) => setReleaseSourceRequestDocumentId(value)}
						/>
						<small>
							Сначала создайте и выдайте документ «Запрос на копии
							медицинской документации». Расписка будет привязана к
							выбранному запросу.
						</small>
					</div>
					<DenteInput
						label="Получатель"
						value={releaseRecipientFullName}
						onChange={(event) => setReleaseRecipientFullName(event.target.value)}
						placeholder={documentPatient?.fullName ?? "ФИО пациента"}
					/>
					<DenteInput
						label="Документ получателя"
						value={releaseRecipientIdentityDocument}
						onChange={(event) => setReleaseRecipientIdentityDocument(event.target.value)}
						placeholder={
							documentPatient?.administrativeProfile
								?.identityDocument ?? "паспорт / доверенность"
						}
					/>
					<DenteInput
						label="Основание полномочий"
						value={releaseRecipientAuthority}
						onChange={(event) => setReleaseRecipientAuthority(event.target.value)}
					/>
					<DenteSelect
						label="Канал выдачи"
						options={Object.entries(medicalDocumentReleaseChannelLabels).map(([value, label]) => ({
							value,
							label,
						}))}
						value={releaseChannel}
						onChange={(value) =>
							setReleaseChannel(normalizedMedicalDocumentReleaseChannel(value))
						}
					/>
					<DenteTextarea
						label="Состав выдачи"
						value={releaseDocumentTypes}
						onChange={(event) => setReleaseDocumentTypes(event.target.value)}
						rows={3}
					/>
					<div className="document-payload-row">
						<DenteInput
							label="Период с"
							value={releasePeriodStart}
							onChange={(event) => setReleasePeriodStart(event.target.value)}
						/>
						<DenteInput
							label="Период по"
							value={releasePeriodEnd}
							onChange={(event) => setReleasePeriodEnd(event.target.value)}
						/>
					</div>
					<DenteInput
						label="Дата и время выдачи"
						value={releaseDeliveredAt}
						onChange={(event) => setReleaseDeliveredAt(event.target.value)}
					/>
					<DenteInput
						label="Доступ действует до"
						value={releaseAccessExpiresAt}
						onChange={(event) => setReleaseAccessExpiresAt(event.target.value)}
					/>
					<DenteTextarea
						label="Защита передачи"
						value={propReleaseProtectionNote ?? ""}
						onChange={(event) => propSetReleaseProtectionNote?.(event.target.value)}
						rows={2}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={releaseThirdPartyDataChecked}
						label="Лишние данные третьих лиц исключены"
						onCheckedChange={(checked) => setReleaseThirdPartyDataChecked(checked)}
					/>
				</div>
			</details>
		</article>
	);
};
