import React, { useEffect, useState } from "react";
import type { DmsGuaranteeLetter, WorldCurrencyCode } from "@dental/shared";
import { Plus } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import { DenteButton, DenteInput } from "../../ui";
import { DmsGuaranteeLetterLifecycleTools } from "./DmsGuaranteeLetterLifecycleTools.js";

export interface DmsGuaranteeLettersTabProps {
	readonly availableInsurers: ReadonlyArray<{ id: string; shortNameRu: string }>;
	readonly selectedInsurerId: string;
	readonly onSelectInsurerId: (id: string) => void;
	readonly newLetterNumber: string;
	readonly onChangeNewLetterNumber: (num: string) => void;
	readonly newLetterLimitRub: number;
	readonly onChangeNewLetterLimitRub: (limit: number) => void;
	readonly onAddLetter: () => void;
	readonly patientId?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly patientPolicyNumber?: string | undefined;
	readonly selectedInsurerTitle?: string | undefined;
	readonly selectedLetter?: DmsGuaranteeLetter | undefined;
	readonly onLetterMutated?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DmsGuaranteeLettersTab: React.FC<DmsGuaranteeLettersTabProps> = ({
	availableInsurers,
	selectedInsurerId,
	onSelectInsurerId,
	newLetterNumber,
	onChangeNewLetterNumber,
	newLetterLimitRub,
	onChangeNewLetterLimitRub,
	onAddLetter,
	patientId = "",
	patientFullName = "",
	patientPolicyNumber,
	selectedInsurerTitle = "Страховая компания",
	selectedLetter,
	onLetterMutated,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [limitDraft, setLimitDraft] = useState<string>(() => String(newLetterLimitRub));
	const [limitError, setLimitError] = useState<string | undefined>(undefined);

	useEffect(() => {
		const parsedCurrent = parseNonNegativeMajorDraft(limitDraft, effectiveCurrency);
		if (parsedCurrent.kind === "valid" && parsedCurrent.majorAmount === newLetterLimitRub) return;
		if (parsedCurrent.kind === "empty" && newLetterLimitRub === 0) return;
		setLimitDraft(String(newLetterLimitRub));
		setLimitError(undefined);
	}, [newLetterLimitRub, effectiveCurrency]);

	const handleLimitChange = (rawValue: string) => {
		setLimitDraft(rawValue);
		const parsed = parseNonNegativeMajorDraft(rawValue, effectiveCurrency);
		if (parsed.kind === "empty") {
			setLimitError(undefined);
			onChangeNewLetterLimitRub(0);
			return;
		}
		if (parsed.kind === "valid") {
			setLimitError(undefined);
			onChangeNewLetterLimitRub(parsed.majorAmount);
			return;
		}
		setLimitError(
			effectiveCurrency === "RUB"
				? "Введите лимит цифрами, например 50 000"
				: `Введите лимит цифрами, например ${inputMeta.example}`,
		);
	};

	return (
		<div className="flex flex-col gap-4">
			<div className="text-xs font-semibold text-[var(--ink)]">
				Выберите страховую компанию РФ:
			</div>
			<div className="flex flex-wrap gap-2">
				{availableInsurers.map((ins) => {
					const active = selectedInsurerId === ins.id;
					return (
						<DenteButton
							key={ins.id}
							variant={active ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onSelectInsurerId(ins.id)}
							className={active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]" : ""}
						>
							{ins.shortNameRu}
						</DenteButton>
					);
				})}
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 flex flex-col gap-3">
				<div className="text-sm font-semibold text-[var(--ink)]">
					Прикрепить новое гарантийное письмо
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteInput
						label="Номер гарантийного письма"
						type="text"
						value={newLetterNumber}
						onChange={(e) => onChangeNewLetterNumber(e.target.value)}
					/>
					<DenteInput
						label={`Лимит покрытия (${inputMeta.symbol})`}
						type="text"
						inputMode={inputMeta.inputMode}
						placeholder={inputMeta.placeholder}
						value={limitDraft}
						error={limitError}
						onChange={(e) => handleLimitChange(e.target.value)}
					/>
				</div>
				<div>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onAddLetter}
						leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
					>
						Прикрепить гарантийное письмо
					</DenteButton>
				</div>
			</div>

			<DmsGuaranteeLetterLifecycleTools
				patientId={patientId}
				patientFullName={patientFullName}
				patientPolicyNumber={patientPolicyNumber}
				selectedInsurerKey={selectedInsurerId}
				selectedInsurerTitle={selectedInsurerTitle}
				selectedLetter={selectedLetter}
				onLetterMutated={onLetterMutated}
				currencyCode={effectiveCurrency}
				locale={effectiveLocale}
			/>
		</div>
	);
};

DmsGuaranteeLettersTab.displayName = "DmsGuaranteeLettersTab";
