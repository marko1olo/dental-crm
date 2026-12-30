/**
 * apps/web/src/components/treatment-plans/actHeader/ActRequisitesTable.tsx
 *
 * Матрица реквизитов исполнителя и заказчика (клиника, пациент, врач).
 */

import React from "react";
import type { ActRequisitesTableProps } from "./types";

export const ActRequisitesTable: React.FC<ActRequisitesTableProps> = ({
	actData,
	legalName,
	inn,
	kpp,
	ogrn,
	license,
	patientDob,
	patientGenderText,
	patientPass,
	patientRegAddress,
	patientContactPhone,
	patientSnilsVal,
	patientOmsVal,
	patientMedCard,
	doctorSpec,
	doctorSnilsVal,
}) => {
	const cleanInn = inn.trim();
	const cleanKpp = kpp.trim();
	const cleanOgrn = ogrn.trim();
	const innKppLine = [
		cleanInn ? `ИНН:\u00a0${cleanInn}` : "",
		cleanKpp ? `КПП:\u00a0${cleanKpp}` : "",
	]
		.filter(Boolean)
		.join(" / ");
	const clinicTaxLine = [
		innKppLine,
		cleanOgrn ? `ОГРН:\u00a0${cleanOgrn}` : "",
	]
		.filter(Boolean)
		.join(" · ");

	const cleanPatientDob = patientDob.trim();
	const cleanPatientGender = patientGenderText.trim();
	const patientDobParts = [
		cleanPatientDob ? `Дата рожд.: ${cleanPatientDob}` : "",
		cleanPatientGender ? (cleanPatientDob ? `(${cleanPatientGender})` : cleanPatientGender) : "",
	]
		.filter(Boolean)
		.join(" ");

	const cleanDoctorSpec = doctorSpec.trim();
	const cleanDoctorSnils = doctorSnilsVal.trim();
	const doctorMetaLine = [
		cleanDoctorSpec,
		cleanDoctorSnils ? `СНИЛС: ${cleanDoctorSnils}` : "",
	]
		.filter(Boolean)
		.join(" · ");

	const cleanPatientOms = patientOmsVal.trim();
	const cleanPatientSnils = patientSnilsVal.trim();
	const patientInsuranceLine = [
		cleanPatientOms,
		cleanPatientSnils ? `СНИЛС: ${cleanPatientSnils}` : "",
	]
		.filter(Boolean)
		.join(" · ");

	const cleanPatientPhone = patientContactPhone.trim();
	const cleanPatientAddress = patientRegAddress.trim();
	const patientContactLine = [
		cleanPatientPhone ? `Тел: ${cleanPatientPhone}` : "",
		cleanPatientAddress,
	]
		.filter(Boolean)
		.join(" · ");

	const cleanContractNumber = actData.contractNumber?.trim() ?? "";

	return (
		<div className="mb-5 print:mb-3 overflow-hidden rounded-xl border border-[var(--line)] print:border-slate-300 text-xs">
			<div className="print-paper-sheet" style={{ boxShadow: "none", margin: 0, padding: 0 }}>
				<table className="w-full border-collapse text-left">
				<tbody>
					<tr className="border-b border-[var(--line)] print:border-slate-300">
						<td className="w-1/4 p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Исполнитель (Клиника):
						</td>
						<td className="w-1/4 p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 border-r border-[var(--line)] print:border-slate-300 leading-snug">
							<strong className="block text-[var(--ink)] print:text-slate-950 min-w-0 break-words">{legalName}</strong>
							{clinicTaxLine && (
								<span className="text-[11px] text-[var(--ink-muted)] print:text-slate-600 block mt-0.5">
									{clinicTaxLine}
								</span>
							)}
						</td>
						<td className="w-1/4 p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Пациент (Заказчик):
						</td>
						<td className="w-1/4 p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 leading-snug">
							<strong className="block text-[var(--ink)] print:text-slate-950">{actData.patientName}</strong>
							{patientDobParts && (
								<span className="text-[11px] text-[var(--ink-muted)] print:text-slate-600 block mt-0.5">
									{patientDobParts}
								</span>
							)}
						</td>
					</tr>
					<tr className="border-b border-[var(--line)] print:border-slate-300">
						<td className="p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Лицензия клиники:
						</td>
						<td className="p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 border-r border-[var(--line)] print:border-slate-300 text-[11px] leading-snug">
							{license}
						</td>
						<td className="p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Паспортные данные:
						</td>
						<td className="p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 text-[11px] leading-snug">
							{patientPass}
						</td>
					</tr>
					<tr className="border-b border-[var(--line)] print:border-slate-300">
						<td className="p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Лечащий врач (Исполнитель):
						</td>
						<td className="p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 border-r border-[var(--line)] print:border-slate-300 leading-snug">
							<strong className="block text-[var(--ink)] print:text-slate-950">{actData.doctorFullName}</strong>
							{doctorMetaLine && (
								<span className="text-[11px] text-[var(--ink-muted)] print:text-slate-600 block mt-0.5">
									{doctorMetaLine}
								</span>
							)}
						</td>
						<td className="p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Полис ОМС / СНИЛС / Контакт:
						</td>
						<td className="p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 text-[11px] leading-snug">
							{patientInsuranceLine && <div>{patientInsuranceLine}</div>}
							{patientContactLine && (
								<div className="text-[var(--ink-muted)] print:text-slate-600 mt-0.5">
									{patientContactLine}
								</div>
							)}
						</td>
					</tr>
					<tr>
						<td className="p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							Основание и этап лечения:
						</td>
						<td className="p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 border-r border-[var(--line)] print:border-slate-300 leading-snug">
							{cleanContractNumber ? (
								<>
									Договор № <strong>{cleanContractNumber}</strong> · План лечения
								</>
							) : (
								"План лечения"
							)}
						</td>
						<td className="p-2.5 bg-[var(--paper-soft)] print:bg-slate-100 font-bold text-[var(--ink)] print:text-slate-800 border-r border-[var(--line)] print:border-slate-300">
							№ Медкарты / ID:
						</td>
						<td className="p-2.5 bg-[var(--paper)] print:bg-white text-[var(--ink)] print:text-slate-900 font-mono font-bold leading-snug">
							{patientMedCard} (ID: {actData.patientId})
						</td>
					</tr>
				</tbody>
			</table>
			</div>
		</div>
	);
};
