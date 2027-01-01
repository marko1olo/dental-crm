/**
 * apps/web/src/components/settings/insurance/InsuranceContractModal.tsx
 *
 * Модальное окно добавления/редактирования договора ДМС клиники:
 * - Выбор из быстрых пресетов топ-страховщиков РФ (СОГАЗ, Ингосстрах, РЕСО, АльфаСтрахование, Росгосстрах, ВСК)
 * - Название и маска полиса
 * - Покрытие по категориям (Терапия, Хирургия, Ортодонтия, Гигиена)
 * - Франшиза / со-платеж пациента (0%, 10%, 20%, 30%)
 * - Требование гарантийного письма (ГП)
 * - Годовой лимит в рублях
 *
 * Мандаты 8b, 8d: строго <= 800 строк, ноль мультяшных эмодзи.
 */

import { FileCheck2 } from "lucide-react";
import type React from "react";
import { useId } from "react";
import { DMS_INSURANCE_COMPANIES_CATALOG, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney";
import type { InsuranceContract } from "../insuranceContractsPanelData";
import {
	DenteButton,
	DenteCheckbox,
	DenteInput,
	ResponsiveModalSurface,
} from "../../ui";

export interface ContractFormData {
	companyName: string;
	policyNumberMask: string;
	coverageTherapyPct: string;
	coverageSurgeryPct: string;
	coverageOrthoPct: string;
	coverageHygienePct: string;
	annualLimitRub: string;
	patientFranchisePct: string;
	requiresGuaranteeLetter: boolean;
}

export interface InsuranceContractModalProps {
	isOpen: boolean;
	isSaving: boolean;
	editingContract: InsuranceContract | null;
	formData: ContractFormData;
	setFormData: React.Dispatch<React.SetStateAction<ContractFormData>>;
	onClose: () => void;
	onSave: (e: React.FormEvent) => void;
	currencyCode?: WorldCurrencyCode | undefined;
}

export const TOP_INSURERS_PRESETS = DMS_INSURANCE_COMPANIES_CATALOG.slice(0, 6).map((comp) => {
	const maskPrefix = comp.shortNameRu.includes("СОГАЗ")
		? "СГЗ"
		: comp.shortNameRu.includes("Ингосстрах")
			? "ИНГ"
			: comp.shortNameRu.includes("РЕСО")
				? "РЕС"
				: comp.shortNameRu.includes("Альфа")
					? "АЛЬФА"
					: comp.shortNameRu.includes("Росгосстрах")
						? "РГС"
						: "ВСК";
	const defaultFranchise = String(comp.defaultFranchiseRates[0] ?? 0);
	return {
		name: comp.shortNameRu,
		mask: `${maskPrefix}-####-######`,
		limit: "100000",
		therapy: "100",
		surgery: "100",
		ortho: "50",
		hygiene: "100",
		franchise: defaultFranchise,
		requiresLetter: true,
	};
});

const STANDARD_FRANCHISE_OPTIONS = [
	{ value: "0", label: "0% (100% ДМС)", desc: "Полное покрытие страховой компанией" },
	{ value: "10", label: "10%", desc: "10% пациент, 90% ДМС" },
	{ value: "20", label: "20%", desc: "20% пациент, 80% ДМС" },
	{ value: "30", label: "30%", desc: "30% пациент, 70% ДМС" },
];

export const InsuranceContractModal: React.FC<InsuranceContractModalProps> = ({
	isOpen,
	isSaving,
	editingContract,
	formData,
	setFormData,
	onClose,
	onSave,
	currencyCode,
}) => {
	const clinicLocale = useClinicLocale();
	const currencyMeta = getCurrencyInputMeta(currencyCode ?? clinicLocale.currencyCode);
	const formId = useId();

	const coverageCategories: Array<{
		label: string;
		key: keyof Pick<
			ContractFormData,
			"coverageTherapyPct" | "coverageSurgeryPct" | "coverageOrthoPct" | "coverageHygienePct"
		>;
	}> = [
		{ label: "Терапия", key: "coverageTherapyPct" },
		{ label: "Хирургия", key: "coverageSurgeryPct" },
		{ label: "Ортодонтия", key: "coverageOrthoPct" },
		{ label: "Гигиена", key: "coverageHygienePct" },
	];

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={editingContract ? "Редактировать договор ДМС" : "Новый договор ДМС"}
			subtitle="Условия страхового покрытия, франшиза и гарантийные письма"
			size="md"
			testId="insurance-contract-modal"
			footer={
				<>
					<DenteButton type="button" variant="secondary" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form={formId}
						variant="primary"
						clinicalAutonomy={false}
						disabled={isSaving}
					>
						{isSaving
							? "Сохраняем…"
							: editingContract
								? "Сохранить изменения"
								: "Добавить договор"}
					</DenteButton>
				</>
			}
		>
			<form id={formId} onSubmit={onSave} className="flex flex-col gap-4">
				{/* Шаблоны договоров топ-страховщиков */}
				<div className="flex flex-col gap-1.5">
					<span className="text-xs text-[var(--muted)] font-semibold">
						Быстрые шаблоны договоров ДМС:
					</span>
					<div className="flex flex-wrap gap-1.5">
						{TOP_INSURERS_PRESETS.map((tmpl) => (
							<DenteButton
								key={tmpl.name}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									setFormData((prev) => ({
										...prev,
										companyName: tmpl.name,
										policyNumberMask: tmpl.mask,
										annualLimitRub: tmpl.limit,
										coverageTherapyPct: tmpl.therapy,
										coverageSurgeryPct: tmpl.surgery,
										coverageOrthoPct: tmpl.ortho,
										coverageHygienePct: tmpl.hygiene,
										patientFranchisePct: tmpl.franchise,
										requiresGuaranteeLetter: tmpl.requiresLetter,
									}));
								}}
							>
								+ {tmpl.name}
							</DenteButton>
						))}
					</div>
				</div>

				{/* Company name */}
				<DenteInput
					id="insurance-company-name"
					label="Страховая компания *"
					type="text"
					required
					value={formData.companyName}
					onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
					placeholder="АО «СОГАЗ», СПАО «Ингосстрах»..."
				/>

				{/* Policy mask & Annual limit */}
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteInput
						id="insurance-policy-mask"
						label="Маска полиса (опционально)"
						type="text"
						value={formData.policyNumberMask}
						onChange={(e) =>
							setFormData({
								...formData,
								policyNumberMask: e.target.value,
							})
						}
						placeholder="ХХХХ-####-######"
					/>

					<DenteInput
						id="insurance-annual-limit"
						label={`Годовой лимит (${currencyMeta.symbol})`}
						type="number"
						min="0"
						step={currencyMeta.step}
						inputMode={currencyMeta.inputMode}
						value={formData.annualLimitRub}
						onChange={(e) =>
							setFormData({ ...formData, annualLimitRub: e.target.value })
						}
						placeholder={currencyMeta.placeholder}
					/>
				</div>

				{/* Patient Co-Pay / Franchise (0%, 10%, 20%, 30%) */}
				<div className="flex flex-col gap-1.5">
					<div className="flex items-center justify-between">
						<span className="text-xs text-[var(--muted)] font-semibold">
							Франшиза / Со-платеж пациента (доля пациента)
						</span>
						<span className="text-[11px] font-mono font-bold text-[var(--teal-text)]">
							{formData.patientFranchisePct}% пациента
						</span>
					</div>
					<div id="franchise-chips-group" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
						{STANDARD_FRANCHISE_OPTIONS.map((opt) => {
							const isSelected = formData.patientFranchisePct === opt.value;
							return (
								<DenteButton
									key={opt.value}
									type="button"
									variant={isSelected ? "secondary" : "ghost"}
									multiline
									onClick={() =>
										setFormData({ ...formData, patientFranchisePct: opt.value })
									}
									className={`h-auto p-2.5 rounded-xl border text-left ${
										isSelected
											? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)]"
											: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--muted)]"
									}`}
								>
									<span className="flex flex-col items-start justify-between w-full">
										<span className="font-bold text-xs">{opt.label}</span>
										<span className="text-[10px] text-[var(--muted)] font-normal mt-0.5 leading-tight">
											{opt.desc}
										</span>
									</span>
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* Guarantee Letter Requirement Toggle */}
				<div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
					<div className="flex items-center gap-2.5 min-w-0">
						<FileCheck2 size={16} className="shrink-0 text-[var(--teal-text)]" />
						<div className="min-w-0">
							<span className="text-xs font-bold text-[var(--ink)] block">
								Требуется гарантийное письмо (ГП)
							</span>
							<span className="text-[11px] text-[var(--muted)] block">
								Обязательное наличие согласованного письма от страховой на услуги
							</span>
						</div>
					</div>
					<DenteCheckbox
						id="insurance-requires-guarantee-letter"
						checked={formData.requiresGuaranteeLetter}
						onCheckedChange={(checked) =>
							setFormData({
								...formData,
								requiresGuaranteeLetter: checked,
							})
						}
						aria-label="Требуется гарантийное письмо"
					/>
				</div>

				{/* Coverage fields */}
				<div>
					<p className="m-0 mb-2 text-xs font-semibold text-[var(--ink)]">
						Покрытие страховой компании по категориям (%)
					</p>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						{coverageCategories.map(({ label, key }) => (
							<DenteInput
								key={key}
								id={`insurance-coverage-${key}`}
								label={label}
								type="number"
								min="0"
								max="100"
								step="1"
								value={formData[key]}
								onChange={(e) =>
									setFormData({ ...formData, [key]: e.target.value })
								}
								rightSlot={<span className="text-[var(--muted)] text-xs">%</span>}
							/>
						))}
					</div>
				</div>
			</form>
		</ResponsiveModalSurface>
	);
};
