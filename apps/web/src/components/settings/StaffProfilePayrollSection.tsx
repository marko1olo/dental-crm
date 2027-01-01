/**
 * apps/web/src/components/settings/StaffProfilePayrollSection.tsx
 *
 * Column 2 of StaffProfileCard: Role, specialties, branches, chairs, price category,
 * salary rates (base salary, commission %, material & lab deductions).
 *
 * Mandate 8b: Strictly <= 800 lines.
 * Mandate 8f: Fully tokenized theme variables (zero hardcoded slate/white).
 */

import React from "react";
import { Building2, DollarSign, Stethoscope } from "lucide-react";
import type { StaffRole, ClinicBranch, Chair, WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../i18n/formatDisplayMoney";
import { DenteButton, DenteCheckbox, DenteSelect } from "../ui";
import { StrictNumericDraftInput } from "./StrictNumericDraftInput";
import { openSettingsSection } from "./settingsDeepLink";
import { CREATABLE_STAFF_ROLES, staffRoleTitle } from "./settingsInviteRoles";

export const DENTAL_SPECIALTIES_LIST = [
	{ id: "universal", label: "Стоматолог общей практики" },
	{ id: "therapist", label: "Терапевт" },
	{ id: "surgeon", label: "Хирург" },
	{ id: "orthopedist", label: "Ортопед" },
	{ id: "orthodontist", label: "Ортодонт" },
	{ id: "periodontist", label: "Пародонтолог" },
	{ id: "implantologist", label: "Имплантолог" },
	{ id: "pediatric", label: "Детский стоматолог" },
	{ id: "hygienist", label: "Гигиенист" },
	{ id: "radiologist", label: "Рентгенолог" },
];

export const PRICE_CATEGORIES = [
	{ id: "standard", label: "Стандартная категория" },
	{ id: "first", label: "Первая категория" },
	{ id: "highest", label: "Высшая категория" },
	{ id: "vip", label: "Ведущий специалист / VIP" },
];

export interface StaffProfilePayrollSectionProps {
	readonly role: StaffRole | "";
	readonly setRole: (r: StaffRole) => void;
	readonly specialties: string[];
	readonly handleSpecialtyToggle: (id: string) => void;
	readonly clinicsList: readonly ClinicBranch[];
	readonly assignedBranches: string[];
	readonly handleBranchToggle: (id: string) => void;
	readonly chairsList: readonly Chair[];
	readonly assignedChairIds: string[];
	readonly handleChairToggle: (id: string) => void;
	readonly priceCategory: string;
	readonly setPriceCategory: (cat: string) => void;
	readonly baseSalaryRub: number;
	readonly setBaseSalaryRub: (v: number) => void;
	readonly commissionPct: number;
	readonly setCommissionPct: (v: number) => void;
	readonly materialCostDeductionPct: number;
	readonly setMaterialCostDeductionPct: (v: number) => void;
	readonly labCostDeductionPct: number;
	readonly setLabCostDeductionPct: (v: number) => void;
	readonly activeTabMobile: "requisites" | "payroll" | "security";
	readonly onOpenFinanceCommissions?: (() => void) | undefined;
	readonly onPayrollFieldErrorChange?: ((field: string, hasError: boolean) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
}

export const StaffProfilePayrollSection: React.FC<StaffProfilePayrollSectionProps> = ({
	role,
	setRole,
	specialties,
	handleSpecialtyToggle,
	clinicsList,
	assignedBranches,
	handleBranchToggle,
	chairsList,
	assignedChairIds,
	handleChairToggle,
	priceCategory,
	setPriceCategory,
	baseSalaryRub,
	setBaseSalaryRub,
	commissionPct,
	setCommissionPct,
	materialCostDeductionPct,
	setMaterialCostDeductionPct,
	labCostDeductionPct,
	setLabCostDeductionPct,
	activeTabMobile,
	onOpenFinanceCommissions,
	onPayrollFieldErrorChange,
	currencyCode,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	return (
		<div
			className={`staff-profile-column ${
				activeTabMobile !== "payroll" ? "hidden md:flex" : ""
			}`}
		>
			<section className="staff-profile-card-section">
				<h4 className="staff-profile-section-title">
					<span className="staff-profile-section-title-left">
						<Stethoscope className="w-4 h-4" />
						<span>Роль и специальности</span>
					</span>
				</h4>

				<div className="staff-profile-form-group">
					<DenteSelect
						id="staff-role-select"
						label="Должность в клинике"
						value={role}
						onChange={(val) => {
							const matched = CREATABLE_STAFF_ROLES.find((r) => r === val);
							if (matched) setRole(matched);
						}}
						options={CREATABLE_STAFF_ROLES.map((r) => ({
							value: r,
							label: staffRoleTitle(r),
						}))}
					/>
				</div>

				<div className="staff-profile-form-group">
					<label>Специализации врача</label>
					<div className="flex flex-wrap gap-1.5 mt-1">
						{DENTAL_SPECIALTIES_LIST.map((spec) => {
							const isSelected = specialties.includes(spec.id);
							return (
								<DenteButton
									key={spec.id}
									type="button"
									variant="secondary"
									size="sm"
									aria-pressed={isSelected}
									onClick={() => handleSpecialtyToggle(spec.id)}
									className={`h-7 min-h-0 px-3 rounded-full text-[12.5px] select-none ${
										isSelected
											? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold shadow-xs"
											: "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)] hover:text-[var(--ink)]"
									}`}
								>
									{spec.label}
								</DenteButton>
							);
						})}
					</div>
				</div>
			</section>

			<section className="staff-profile-card-section">
				<h4 className="staff-profile-section-title">
					<span className="staff-profile-section-title-left">
						<Building2 className="w-4 h-4" />
						<span>Привязка филиалов и кабинетов</span>
					</span>
				</h4>

				<div className="staff-profile-form-group">
					<label>Филиалы клиники</label>
					{clinicsList.length === 0 ? (
						<span className="text-xs text-[var(--muted)]">
							Филиалы не настроены (основной филиал)
						</span>
					) : (
						<div className="flex flex-col gap-1.5">
							{clinicsList.map((clinic) => {
								const checked = assignedBranches.includes(clinic.id);
								return (
									<DenteCheckbox
										key={clinic.id}
										checked={checked}
										onCheckedChange={() => handleBranchToggle(clinic.id)}
										label={clinic.name || "Филиал"}
									/>
								);
							})}
						</div>
					)}
				</div>

				<div className="staff-profile-form-group">
					<label>Рабочие кабинеты и кресла</label>
					{chairsList.length === 0 ? (
						<span className="text-xs text-[var(--muted)]">
							Кресла клиники не настроены
						</span>
					) : (
						<div className="grid grid-cols-1 gap-1.5">
							{chairsList.map((chair) => {
								const checked = assignedChairIds.includes(chair.id);
								return (
									<div
										key={chair.id}
										className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] min-w-0 break-words"
									>
										<DenteCheckbox
											checked={checked}
											onCheckedChange={() => handleChairToggle(chair.id)}
											label={chair.name || "Кресло"}
										/>
									</div>
								);
							})}
						</div>
					)}
				</div>
			</section>

			<section className="staff-profile-card-section">
				<h4 className="staff-profile-section-title">
					<span className="staff-profile-section-title-left">
						<DollarSign className="w-4 h-4" />
						<span>Тарификация и ставки ЗП</span>
					</span>
				</h4>

				<div className="staff-profile-form-group">
					<DenteSelect
						id="staff-price-category"
						label="Прайс-категория"
						value={priceCategory}
						onChange={setPriceCategory}
						options={PRICE_CATEGORIES.map((cat) => ({
							value: cat.id,
							label: cat.label,
						}))}
					/>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<StrictNumericDraftInput
						id="staff-salary-rub"
						label={`Окладная часть (${currencyMeta.symbol})`}
						mode="rubles"
						currencyCode={effectiveCurrency}
						value={baseSalaryRub}
						onValidChange={setBaseSalaryRub}
						onValidationChange={(hasErr) => onPayrollFieldErrorChange?.("baseSalaryRub", hasErr)}
						placeholder={currencyMeta.example}
					/>
					<StrictNumericDraftInput
						id="staff-commission-pct"
						label="Ставка ЗП (%)"
						mode="percent"
						value={commissionPct}
						onValidChange={setCommissionPct}
						onValidationChange={(hasErr) => onPayrollFieldErrorChange?.("commissionPct", hasErr)}
						placeholder="25"
					/>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<StrictNumericDraftInput
						id="staff-mat-deduction"
						label="Удержание расходников (%)"
						mode="percent"
						value={materialCostDeductionPct}
						onValidChange={setMaterialCostDeductionPct}
						onValidationChange={(hasErr) => onPayrollFieldErrorChange?.("materialCostDeductionPct", hasErr)}
						placeholder="0"
					/>
					<StrictNumericDraftInput
						id="staff-lab-deduction"
						label="Удержание ЗТЛ (%)"
						mode="percent"
						value={labCostDeductionPct}
						onValidChange={setLabCostDeductionPct}
						onValidationChange={(hasErr) => onPayrollFieldErrorChange?.("labCostDeductionPct", hasErr)}
						placeholder="0"
					/>
				</div>

				<div className="pt-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline={true}
						className="w-full sm:w-auto max-md:min-h-[44px] text-left"
						onClick={() => {
							onOpenFinanceCommissions?.();
							openSettingsSection("finance", { subTab: "commissions" });
						}}
						data-testid="link-staff-to-finance-commissions"
					>
						Единая сетка комиссий и ЗП в разделе «Финансы и касса»
					</DenteButton>
				</div>
			</section>
		</div>
	);
};
