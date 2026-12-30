import { CheckCircle2, CreditCard } from "lucide-react";
import React from "react";
import { DenteInput } from "../../../../ui";
import {
	type ClinicProfileDraft,
	type UpdateClinicProfileDraftFn,
	validateBik,
	validateCheckingAccount,
} from "../clinicLegalTypes";

interface ClinicBankingInputsProps {
	clinicProfileDraft: ClinicProfileDraft | Record<string, unknown>;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
	bik: string;
	checkingAccount: string;
}

export function ClinicBankingInputs({
	clinicProfileDraft, updateClinicProfileDraft, bik, checkingAccount,
}: ClinicBankingInputsProps) {
	const bikValidation = validateBik(bik);
	const accValidation = validateCheckingAccount(checkingAccount, bik);

	return (
		<div className="pt-3 border-t border-[var(--line)] space-y-3">
			<div className="flex items-center gap-2">
				<CreditCard size={16} className="text-[var(--teal-text)]" aria-hidden="true" />
				<span className="text-xs font-bold text-[var(--ink)]">
					Банковские реквизиты для безналичных расчетов
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
				<div className="flex flex-col gap-1 text-xs font-medium text-[var(--ink)]">
					<div className="flex items-center justify-between">
						<span>БИК Банка</span>
						{bik && bikValidation.isValid && (
							<span className="text-[11px] text-teal-600 dark:text-teal-400 font-semibold inline-flex items-center gap-1">
								<CheckCircle2 size={12} /> Корректен
							</span>
						)}
					</div>
					<DenteInput
						type="text"
						inputMode="numeric"
						aria-label="БИК Банка"
						data-testid="input-clinic-bik"
						placeholder="044525225"
						value={bik}
						error={bik && !bikValidation.isValid ? bikValidation.message : undefined}
						hint="9 цифр, код ЦБ РФ"
						onChange={(e) => updateClinicProfileDraft("bik", e.target.value.replace(/[^\d]/g, "").slice(0, 9))}
					/>
				</div>

				<div className="sm:col-span-2 flex flex-col gap-1 text-xs font-medium text-[var(--ink)]">
					<div className="flex items-center justify-between">
						<span>Расчетный счет (р/с)</span>
						{checkingAccount && accValidation.isValid && (
							<span className="text-[11px] text-teal-600 dark:text-teal-400 font-semibold inline-flex items-center gap-1">
								<CheckCircle2 size={12} /> Корректен
							</span>
						)}
					</div>
					<DenteInput
						type="text"
						inputMode="numeric"
						aria-label="Расчетный счет"
						data-testid="input-clinic-checking-account"
						placeholder="40702810000000000000"
						value={checkingAccount}
						error={checkingAccount && !accValidation.isValid ? accValidation.message : undefined}
						hint="20 цифр в валюте РФ"
						onChange={(e) => updateClinicProfileDraft("checkingAccount", e.target.value.replace(/[^\d]/g, "").slice(0, 20))}
					/>
				</div>
			</div>
		</div>
	);
}
