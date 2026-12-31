/**
 * apps/web/src/components/settings/clinic/legalModules/ClinicRequisitesCard.tsx
 *
 * Clinic legal & banking requisites: INN, KPP, OGRN/OGRNIP,
 * bank details (BIK, settlement account), and contract signatories.
 * Decomposed facade strictly <= 120 lines following Mandate 8b.
 */

import React from "react";
import { Building } from "lucide-react";
import {
	type ClinicProfileDraft,
	type UpdateClinicProfileDraftFn,
	validateInn,
} from "./clinicLegalTypes";
import { ClinicRegistrationInputs } from "./requisites/ClinicRegistrationInputs";
import { ClinicBankingInputs } from "./requisites/ClinicBankingInputs";
import { ClinicSignatoryInputs } from "./requisites/ClinicSignatoryInputs";

export interface ClinicRequisitesCardProps {
	clinicProfileDraft: ClinicProfileDraft | Record<string, unknown>;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
}

export const ClinicRequisitesCard: React.FC<ClinicRequisitesCardProps> = ({
	clinicProfileDraft,
	updateClinicProfileDraft,
}) => {
	const inn = typeof clinicProfileDraft.inn === "string" ? clinicProfileDraft.inn : "";
	const kpp = typeof clinicProfileDraft.kpp === "string" ? clinicProfileDraft.kpp : "";
	const ogrn = typeof clinicProfileDraft.ogrn === "string" ? clinicProfileDraft.ogrn : "";
	const bik = typeof clinicProfileDraft.bik === "string" ? clinicProfileDraft.bik : "";
	const checkingAccount =
		typeof clinicProfileDraft.checkingAccount === "string"
			? clinicProfileDraft.checkingAccount
			: "";

	const innValidation = validateInn(inn);
	const cleanInnDigits = inn.trim().replace(/[^\d]/g, "");
	const isIp = innValidation.type === "physical" || cleanInnDigits.length === 12;
	const hasLegalForm = cleanInnDigits.length === 10 || isIp;
	const legalFormLabel = isIp
		? "Форма: ИП (Соло-врач)"
		: cleanInnDigits.length === 10
			? "Форма: Юрлицо (ООО/АО)"
			: "Форма не определена";

	return (
		<article
			className="p-4 sm:p-5 rounded-2xl bg-[var(--paper-soft)]/50 space-y-5"
			data-testid="clinic-requisites-card"
		>
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-2.5">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
						<Building size={18} aria-hidden="true" />
					</div>
					<div>
						<h4 className="text-sm font-bold text-[var(--ink)] m-0">
							Юридические и банковские реквизиты
						</h4>
						<p className="text-xs text-[var(--muted)] m-0 mt-0.5">
							Данные для подготовки договоров, актов, счетов и кассовых чеков
						</p>
					</div>
				</div>
				<div className="flex items-center gap-1.5">
					<span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]">
						{legalFormLabel}
					</span>
				</div>
			</div>

			<ClinicRegistrationInputs
				clinicProfileDraft={clinicProfileDraft}
				updateClinicProfileDraft={updateClinicProfileDraft}
				isIp={isIp}
				inn={inn}
				kpp={kpp}
				ogrn={ogrn}
			/>

			<ClinicBankingInputs
				clinicProfileDraft={clinicProfileDraft}
				updateClinicProfileDraft={updateClinicProfileDraft}
				bik={bik}
				checkingAccount={checkingAccount}
			/>

			<ClinicSignatoryInputs
				clinicProfileDraft={clinicProfileDraft}
				updateClinicProfileDraft={updateClinicProfileDraft}
				isIp={hasLegalForm && isIp}
			/>
		</article>
	);
};

export default ClinicRequisitesCard;
