import React from "react";
import type { OneCDocumentType } from "@dental/shared";
import { DenteButton, DenteDateInput, DenteInput, DenteSelect } from "../../ui";

export interface OneCRequisitesStripProps {
	readonly isEditingRequisites: boolean;
	readonly setIsEditingRequisites: (v: boolean) => void;
	readonly docType: OneCDocumentType;
	readonly setDocType: (v: OneCDocumentType) => void;
	readonly actNumber: string;
	readonly setActNumber: (v: string) => void;
	readonly docDate: string;
	readonly setDocDate: (v: string) => void;
	readonly customDoctorName: string;
	readonly setCustomDoctorName: (v: string) => void;
	readonly todayIso: string;
}

export const OneCRequisitesStrip: React.FC<OneCRequisitesStripProps> = ({
	isEditingRequisites,
	setIsEditingRequisites,
	docType,
	setDocType,
	actNumber,
	setActNumber,
	docDate,
	setDocDate,
	customDoctorName,
	setCustomDoctorName,
	todayIso,
}) => {
	if (isEditingRequisites) {
		return (
			<div className="p-3.5 rounded-2xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--border,#cbd5e1)] text-xs space-y-2.5">
				<div className="flex items-center justify-between border-b border-[var(--border,#cbd5e1)] pb-1.5">
					<span className="font-bold text-xs text-[var(--ink,#0f172a)]">Реквизиты документа для выгрузки в 1С:</span>
					<DenteButton type="button" variant="ghost" size="sm" onClick={() => setIsEditingRequisites(false)}>
						Готово
					</DenteButton>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
					<DenteSelect
						label="Тип документа в 1С"
						value={docType}
						onChange={(val) => {
							if (val === "act" || val === "invoice") {
								setDocType(val);
							}
						}}
						options={[
							{ value: "act", label: "Акт выполненных работ" },
							{ value: "invoice", label: "Заказ покупателя / Счет" },
						]}
					/>

					<DenteInput
						label="Номер документа"
						type="text"
						value={actNumber}
						onChange={(e) => setActNumber(e.target.value)}
						className="font-mono font-semibold"
					/>

					<DenteDateInput
						label="Дата документа"
						value={docDate}
						onChange={setDocDate}
					/>

					<DenteInput
						label="Лечащий врач"
						type="text"
						value={customDoctorName}
						onChange={(e) => setCustomDoctorName(e.target.value)}
						placeholder="ФИО врача"
					/>
				</div>
			</div>
		);
	}

	return (
		<div className="flex items-center justify-between gap-2 p-2.5 px-3.5 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--border,#cbd5e1)] text-xs">
			<div className="flex items-center gap-2 flex-wrap min-w-0 flex-1 text-[var(--ink,#0f172a)]">
				<span className="font-semibold whitespace-nowrap">
					{docType === "act" ? "Акт" : "Заказ"} № <strong className="font-mono font-bold">{actNumber}</strong> от {docDate ? docDate.split("-").reverse().join(".") : todayIso.split("-").reverse().join(".")}
				</span>
				{customDoctorName.trim().length > 0 && (
					<>
						<span className="text-[var(--muted,#64748b)]/60">•</span>
						<span className="text-[var(--muted,#64748b)] whitespace-nowrap">
							Врач: <strong className="text-[var(--ink,#0f172a)] font-semibold">{customDoctorName.trim()}</strong>
						</span>
					</>
				)}
			</div>
			<DenteButton type="button" variant="ghost" size="sm" onClick={() => setIsEditingRequisites(true)} className="shrink-0 ml-2">
				Изменить
			</DenteButton>
		</div>
	);
};
