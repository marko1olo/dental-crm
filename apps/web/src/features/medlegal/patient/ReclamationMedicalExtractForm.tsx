import React, { useState } from "react";
import { FileOutput, Printer } from "lucide-react";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { showToast } from "../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
} from "../../../components/ui";
import { issueReclamationMedicalExtract } from "../medlegalApi";
import { buildMedicalExtractPrintHtml } from "../medlegalCopyHelpers";
import type { MedicalExtractIssueResponse } from "../medlegalSchemas";

export interface ReclamationMedicalExtractFormProps {
	readonly reclamationId: string;
	readonly patientName?: string | undefined;
	readonly onIssued: (issuedAtIso: string) => void;
	readonly onClose: () => void;
	readonly onMutated: () => void | Promise<void>;
}

export const ReclamationMedicalExtractForm: React.FC<
	ReclamationMedicalExtractFormProps
> = ({ reclamationId, patientName, onIssued, onClose, onMutated }) => {
	const [requesterRole, setRequesterRole] = useState<"patient" | "legal_representative">(
		"patient",
	);
	const [deliveryMethod, setDeliveryMethod] = useState<
		"hand_receipt" | "registered_mail" | "portal"
	>("hand_receipt");
	const [includeImagingLinks, setIncludeImagingLinks] = useState(true);
	const [recipientRepresentative, setRecipientRepresentative] = useState("");
	const [representativeDocumentRef, setRepresentativeDocumentRef] = useState("");
	const [rpoTrackingNumber, setRpoTrackingNumber] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [issuedExtract, setIssuedExtract] =
		useState<MedicalExtractIssueResponse | null>(null);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (
			requesterRole === "legal_representative" &&
			(!recipientRepresentative.trim() || !representativeDocumentRef.trim())
		) {
			setError(
				"Для выдачи меддокументации представителю укажите ФИО представителя и реквизиты доверенности.",
			);
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const res = await issueReclamationMedicalExtract(reclamationId, {
				includeImagingLinks,
				deliveryMethod,
				requesterRole,
				recipientRepresentative: recipientRepresentative.trim() || undefined,
				representativeDocumentRef: representativeDocumentRef.trim() || undefined,
				rpoTrackingNumber: rpoTrackingNumber.trim() || undefined,
			});
			setIssuedExtract(res);
			onIssued(res.tripleDeadlines.emkExtract30d.issuedAtIso ?? new Date().toISOString());
			showToast("Выписка из медицинской карты сформирована", "success", 3500);
			DentePrintEngine.printHtml(
				buildMedicalExtractPrintHtml(res, patientName),
				{ title: res.document.title },
			);
			await onMutated();
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось выдать выписку из медицинской карты.",
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<form
			onSubmit={(e) => void handleSubmit(e)}
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-3.5 space-y-3"
		>
			<div className="text-xs font-semibold text-[var(--ink)]">
				Выдача выписки из медицинской карты (срок до 30 календарных дней)
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<DenteSelect
					label="Заявитель"
					value={requesterRole}
					onChange={(v) => {
						if (v === "patient" || v === "legal_representative") {
							setRequesterRole(v);
						}
					}}
					options={[
						{ value: "patient", label: "Пациент лично" },
						{ value: "legal_representative", label: "Законный представитель / доверенность" },
					]}
				/>
				<DenteSelect
					label="Способ выдачи"
					value={deliveryMethod}
					onChange={(v) => {
						if (v === "hand_receipt" || v === "registered_mail" || v === "portal") {
							setDeliveryMethod(v);
						}
					}}
					options={[
						{ value: "hand_receipt", label: "На руки под расписку" },
						{ value: "registered_mail", label: "Заказным письмом с описью" },
						{ value: "portal", label: "Через личный кабинет пациента" },
					]}
				/>
			</div>

			{requesterRole === "legal_representative" ? (
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					<DenteInput
						label="ФИО представителя"
						placeholder="Полное имя представителя"
						value={recipientRepresentative}
						onChange={(e) => setRecipientRepresentative(e.target.value)}
					/>
					<DenteInput
						label="Доверенность или документ полномочий"
						placeholder="Доверенность № 12 от 01.02.2026"
						value={representativeDocumentRef}
						onChange={(e) => setRepresentativeDocumentRef(e.target.value)}
					/>
				</div>
			) : null}

			{deliveryMethod === "registered_mail" ? (
				<DenteInput
					label="Трек-код Почты России"
					placeholder="14 цифр трек-номера"
					value={rpoTrackingNumber}
					onChange={(e) => setRpoTrackingNumber(e.target.value)}
				/>
			) : null}

			<DenteCheckbox
				label="Включить опись снимков и лучевых исследований"
				checked={includeImagingLinks}
				onCheckedChange={setIncludeImagingLinks}
			/>

			{error ? <p className="m-0 text-xs text-[var(--bad-fg)]">{error}</p> : null}

			{issuedExtract ? (
				<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
					<div className="flex flex-wrap items-center gap-2">
						<DenteBadge tone="success">Выписка выдана</DenteBadge>
						<span className="text-[var(--ink-muted)]">
							Посещений: {issuedExtract.visitsCount} · Листов:{" "}
							{issuedExtract.totalSheetsCount} · Снимков:{" "}
							{issuedExtract.imagingLinks.length}
						</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Printer className="w-3.5 h-3.5" />}
						onClick={() =>
							DentePrintEngine.printHtml(
								buildMedicalExtractPrintHtml(issuedExtract, patientName),
								{ title: issuedExtract.document.title },
							)
						}
					>
						Печать описи
					</DenteButton>
				</div>
			) : null}

			<div className="flex flex-wrap justify-end gap-2">
				<DenteButton type="button" variant="ghost" size="sm" onClick={onClose}>
					Отмена
				</DenteButton>
				<DenteButton
					type="submit"
					variant="primary"
					size="md"
					loading={busy}
					leftIcon={<FileOutput className="w-4 h-4" />}
				>
					Выдать выписку карты
				</DenteButton>
			</div>
		</form>
	);
};
