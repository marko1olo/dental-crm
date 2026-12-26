import type { Patient } from "@dental/shared";
import { Edit3 } from "lucide-react";
import React from "react";
import {
	medicalDocumentReleaseChannelLabels,
	normalizedMedicalDocumentReleaseChannel,
} from "../../../AppHelpers";
import { useDocumentStore } from "../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteInput, DenteSelect, DenteTextarea } from "../../ui/index.js";

export interface MedicalRecordCopyRequestFormProps {
	documentPatient?: Patient | null | undefined;
}

export const MedicalRecordCopyRequestForm: React.FC<
	MedicalRecordCopyRequestFormProps
> = ({ documentPatient }) => {
	const {
		copyRequestContactForDelivery,
		copyRequestDocumentTypes,
		copyRequestFormat,
		copyRequestIdentityVerified,
		copyRequestIncludeDicomSourceData,
		copyRequestPeriodEnd,
		copyRequestPeriodStart,
		copyRequestRecipientAuthority,
		copyRequestRecipientFullName,
		copyRequestRecipientIdentityDocument,
		copyRequestRepresentativeAuthorityDocument,
		copyRequestRequestedAt,
		copyRequestSpecialInstructions,
		copyRequestThirdPartyDataChecked,
		setCopyRequestContactForDelivery,
		setCopyRequestDocumentTypes,
		setCopyRequestFormat,
		setCopyRequestIdentityVerified,
		setCopyRequestIncludeDicomSourceData,
		setCopyRequestPeriodEnd,
		setCopyRequestPeriodStart,
		setCopyRequestRecipientAuthority,
		setCopyRequestRecipientFullName,
		setCopyRequestRecipientIdentityDocument,
		setCopyRequestRepresentativeAuthorityDocument,
		setCopyRequestRequestedAt,
		setCopyRequestSpecialInstructions,
		setCopyRequestThirdPartyDataChecked,
	} = useDocumentStore(useShallow((s) => ({ copyRequestContactForDelivery: s.copyRequestContactForDelivery, copyRequestDocumentTypes: s.copyRequestDocumentTypes, copyRequestFormat: s.copyRequestFormat, copyRequestIdentityVerified: s.copyRequestIdentityVerified, copyRequestIncludeDicomSourceData: s.copyRequestIncludeDicomSourceData, copyRequestPeriodEnd: s.copyRequestPeriodEnd, copyRequestPeriodStart: s.copyRequestPeriodStart, copyRequestRecipientAuthority: s.copyRequestRecipientAuthority, copyRequestRecipientFullName: s.copyRequestRecipientFullName, copyRequestRecipientIdentityDocument: s.copyRequestRecipientIdentityDocument, copyRequestRepresentativeAuthorityDocument: s.copyRequestRepresentativeAuthorityDocument, copyRequestRequestedAt: s.copyRequestRequestedAt, copyRequestSpecialInstructions: s.copyRequestSpecialInstructions, copyRequestThirdPartyDataChecked: s.copyRequestThirdPartyDataChecked, setCopyRequestContactForDelivery: s.setCopyRequestContactForDelivery, setCopyRequestDocumentTypes: s.setCopyRequestDocumentTypes, setCopyRequestFormat: s.setCopyRequestFormat, setCopyRequestIdentityVerified: s.setCopyRequestIdentityVerified, setCopyRequestIncludeDicomSourceData: s.setCopyRequestIncludeDicomSourceData, setCopyRequestPeriodEnd: s.setCopyRequestPeriodEnd, setCopyRequestPeriodStart: s.setCopyRequestPeriodStart, setCopyRequestRecipientAuthority: s.setCopyRequestRecipientAuthority, setCopyRequestRecipientFullName: s.setCopyRequestRecipientFullName, setCopyRequestRecipientIdentityDocument: s.setCopyRequestRecipientIdentityDocument, setCopyRequestRepresentativeAuthorityDocument: s.setCopyRequestRepresentativeAuthorityDocument, setCopyRequestRequestedAt: s.setCopyRequestRequestedAt, setCopyRequestSpecialInstructions: s.setCopyRequestSpecialInstructions, setCopyRequestThirdPartyDataChecked: s.setCopyRequestThirdPartyDataChecked })));

	return (
		<article className="document-payload-card">
			<div>
				<h3>Запрос копий меддокументов</h3>
				<p>
					Состав, период, формат, получатель, полномочия и контакт
					выдачи без пустых полей.
				</p>
			</div>
			<details className="document-manual-override">
				<summary
					style={{
						cursor: "pointer",
						fontWeight: 600,
						color: "var(--primary-text)",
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
					<DenteTextarea
						label="Что выдать"
						value={copyRequestDocumentTypes}
						onChange={(event) => setCopyRequestDocumentTypes(event.target.value)}
						rows={3}
					/>
					<div className="document-payload-row">
						<DenteInput
							label="Период с"
							value={copyRequestPeriodStart}
							onChange={(event) => setCopyRequestPeriodStart(event.target.value)}
						/>
						<DenteInput
							label="Период по"
							value={copyRequestPeriodEnd}
							onChange={(event) => setCopyRequestPeriodEnd(event.target.value)}
						/>
					</div>
					<DenteSelect
						label="Формат выдачи"
						options={Object.entries(medicalDocumentReleaseChannelLabels).map(([value, label]) => ({
							value,
							label,
						}))}
						value={copyRequestFormat}
						onChange={(value) =>
							setCopyRequestFormat(normalizedMedicalDocumentReleaseChannel(value))
						}
					/>
					<DenteInput
						label="Получатель"
						value={copyRequestRecipientFullName}
						onChange={(event) => setCopyRequestRecipientFullName(event.target.value)}
						placeholder={documentPatient?.fullName ?? "ФИО пациента"}
					/>
					<DenteInput
						label="Документ получателя"
						value={copyRequestRecipientIdentityDocument}
						onChange={(event) => setCopyRequestRecipientIdentityDocument(event.target.value)}
						placeholder={
							documentPatient?.administrativeProfile
								?.identityDocument ?? "паспорт / доверенность"
						}
					/>
					<DenteInput
						label="Основание полномочий"
						value={copyRequestRecipientAuthority}
						onChange={(event) => setCopyRequestRecipientAuthority(event.target.value)}
					/>
					<DenteInput
						label="Документ представителя"
						value={copyRequestRepresentativeAuthorityDocument}
						onChange={(event) => setCopyRequestRepresentativeAuthorityDocument(event.target.value)}
						placeholder="доверенность, свидетельство, законный представитель"
					/>
					<div className="document-payload-row">
						<DenteInput
							label="Дата запроса"
							value={copyRequestRequestedAt}
							onChange={(event) => setCopyRequestRequestedAt(event.target.value)}
						/>
						<DenteInput
							label="Контакт и канал"
							value={copyRequestContactForDelivery}
							onChange={(event) => setCopyRequestContactForDelivery(event.target.value)}
							placeholder={
								documentPatient?.phone ??
								documentPatient?.email ??
								"телефон, email или портал"
							}
						/>
					</div>
					<DenteTextarea
						label="Особые указания"
						value={copyRequestSpecialInstructions}
						onChange={(event) => setCopyRequestSpecialInstructions(event.target.value)}
						placeholder="например: выдать исходные файлы снимков, подготовить архив, передать только лично"
						rows={2}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={copyRequestIncludeDicomSourceData}
						label="Если есть КТ/снимки, запросить исходные файлы снимков"
						onCheckedChange={(checked) => setCopyRequestIncludeDicomSourceData(checked)}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={copyRequestIdentityVerified}
						label="Личность получателя проверена"
						onCheckedChange={(checked) => setCopyRequestIdentityVerified(checked)}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={copyRequestThirdPartyDataChecked}
						label="Лишние данные третьих лиц будут исключены"
						onCheckedChange={(checked) => setCopyRequestThirdPartyDataChecked(checked)}
					/>
				</div>
			</details>
		</article>
	);
};
