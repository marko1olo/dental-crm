import { CheckCircle2 } from "lucide-react";
import React from "react";
import { DenteInput } from "../../../../ui";
import {
	type ClinicProfileDraft,
	type UpdateClinicProfileDraftFn,
	validateInn,
	validateKpp,
	validateOgrn,
} from "../clinicLegalTypes";

interface ClinicRegistrationInputsProps {
	clinicProfileDraft: ClinicProfileDraft | Record<string, unknown>;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
	isIp: boolean;
	inn: string;
	kpp: string;
	ogrn: string;
}

export function ClinicRegistrationInputs({
	clinicProfileDraft, updateClinicProfileDraft, isIp, inn, kpp, ogrn,
}: ClinicRegistrationInputsProps) {
	const innValidation = validateInn(inn);
	const kppValidation = validateKpp(kpp, isIp);
	const ogrnValidation = validateOgrn(ogrn);
	const legalName =
		typeof clinicProfileDraft.legalName === "string"
			? clinicProfileDraft.legalName
			: "";

	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
			<div className="sm:col-span-2">
				<DenteInput
					type="text"
					label="Полное юридическое наименование организации или ИП"
					data-testid="input-clinic-legal-name"
					placeholder={isIp ? "Индивидуальный предприниматель Иванов Иван Иванович" : "Общество с ограниченной ответственностью «ДЕНТЕ»"}
					value={legalName}
					onChange={(e) => updateClinicProfileDraft("legalName", e.target.value)}
					hint="Вносится точно как в выписке ЕГРЮЛ / ЕГРИП"
				/>
			</div>

			<div className="flex flex-col gap-1.5 text-xs font-medium text-[var(--ink)]">
				<div className="flex items-center justify-between">
					<span>ИНН (10 цифр для ООО, 12 для ИП)</span>
					{inn && innValidation.isValid && (
						<span className="text-[11px] text-teal-600 dark:text-teal-400 font-semibold inline-flex items-center gap-1">
							<CheckCircle2 size={12} /> Корректен
						</span>
					)}
				</div>
				<DenteInput
					type="text"
					inputMode="numeric"
					aria-label="ИНН"
					data-testid="input-clinic-inn"
					placeholder="7701234567"
					value={inn}
					error={inn && !innValidation.isValid ? innValidation.message : undefined}
					hint={inn && !innValidation.isValid ? undefined : "Идентификационный номер налогоплательщика"}
					onChange={(e) => updateClinicProfileDraft("inn", e.target.value.replace(/[^\d]/g, "").slice(0, 12))}
				/>
			</div>

			<div className="flex flex-col gap-1.5 text-xs font-medium text-[var(--ink)]">
				<div className="flex items-center justify-between">
					<span>КПП (Код причины постановки)</span>
					{isIp && <span className="text-[11px] text-[var(--muted)] font-normal">Не требуется для ИП</span>}
				</div>
				<DenteInput
					type="text"
					inputMode="numeric"
					aria-label="КПП"
					data-testid="input-clinic-kpp"
					placeholder={isIp ? "Для ИП КПП отсутствует" : "770101001"}
					disabled={isIp}
					value={isIp ? "" : kpp}
					error={!isIp && kpp && !kppValidation.isValid ? kppValidation.message : undefined}
					hint={isIp ? "Индивидуальные предприниматели работают без КПП" : !isIp && kpp && !kppValidation.isValid ? undefined : "9 цифр для юридических лиц"}
					onChange={(e) => updateClinicProfileDraft("kpp", e.target.value.replace(/[^\d]/g, "").slice(0, 9))}
				/>
			</div>

			<div className="flex flex-col gap-1.5 text-xs font-medium text-[var(--ink)]">
				<div className="flex items-center justify-between">
					<span>ОГРН / ОГРНИП</span>
					{ogrn && ogrnValidation.isValid && (
						<span className="text-[11px] text-teal-600 dark:text-teal-400 font-semibold inline-flex items-center gap-1">
							<CheckCircle2 size={12} /> Корректен
						</span>
					)}
				</div>
				<DenteInput
					type="text"
					inputMode="numeric"
					aria-label="ОГРН или ОГРНИП"
					data-testid="input-clinic-ogrn"
					placeholder={isIp ? "321774600123456 (15 цифр)" : "1027700123456 (13 цифр)"}
					value={ogrn}
					error={ogrn && !ogrnValidation.isValid ? ogrnValidation.message : undefined}
					hint={ogrn && !ogrnValidation.isValid ? undefined : "Основной государственный регистрационный номер"}
					onChange={(e) => updateClinicProfileDraft("ogrn", e.target.value.replace(/[^\d]/g, "").slice(0, 15))}
				/>
			</div>

			<DenteInput
				type="email"
				label="Официальный Email клиники"
				data-testid="input-clinic-email"
				placeholder="info@clinic-dente.ru"
				value={typeof clinicProfileDraft.email === "string" ? clinicProfileDraft.email : ""}
				onChange={(e) => updateClinicProfileDraft("email", e.target.value)}
				hint="Для отправки чеков, справок об оплате и договоров"
			/>
		</div>
	);
}
