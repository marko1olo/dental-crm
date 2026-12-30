import { UserCheck } from "lucide-react";
import React from "react";
import { DenteInput } from "../../../../ui";
import type {
	ClinicProfileDraft,
	UpdateClinicProfileDraftFn,
} from "../clinicLegalTypes";

interface ClinicSignatoryInputsProps {
	clinicProfileDraft: ClinicProfileDraft | Record<string, unknown>;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
	isIp: boolean;
}

export function ClinicSignatoryInputs({
	clinicProfileDraft, updateClinicProfileDraft, isIp,
}: ClinicSignatoryInputsProps) {
	const signatoryName =
		typeof clinicProfileDraft.signatoryName === "string"
			? clinicProfileDraft.signatoryName
			: "";
	const signatoryTitle =
		typeof clinicProfileDraft.signatoryTitle === "string"
			? clinicProfileDraft.signatoryTitle
			: "";

	return (
		<div className="pt-3 border-t border-[var(--line)] space-y-3">
			<div className="flex items-center gap-2">
				<UserCheck size={16} className="text-[var(--teal-text)]" aria-hidden="true" />
				<span className="text-xs font-bold text-[var(--ink)]">
					Подписант документов со стороны клиники
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteInput
					type="text"
					label="ФИО подписанта"
					placeholder="Иванов Михаил Сергеевич"
					value={signatoryName}
					onChange={(e) => updateClinicProfileDraft("signatoryName", e.target.value)}
					hint="Выводится в блоке «Исполнитель» договоров"
				/>

				<DenteInput
					type="text"
					label="Должность подписанта"
					placeholder={isIp ? "Индивидуальный предприниматель" : "Генеральный директор"}
					value={signatoryTitle}
					onChange={(e) => updateClinicProfileDraft("signatoryTitle", e.target.value)}
					hint="Действует на основании Устава или листа записи ЕГРИП"
				/>
			</div>
		</div>
	);
}
