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
import type { StaffRole, ClinicBranch, Chair } from "@dental/shared";
import { DenteButton, DenteCheckbox, DenteInput, DenteSelect } from "../ui";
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
	readonly role: StaffRole;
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
}) => {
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
									variant={isSelected ? "secondary" : "ghost"}
									size="sm"
									onClick={() => handleSpecialtyToggle(spec.id)}
									className={`!h-7 !min-h-0 px-3 rounded-full text-[12.5px] select-none ${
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
						<div className="grid grid-cols-2 gap-1.5">
							{chairsList.map((chair) => {
								const checked = assignedChairIds.includes(chair.id);
								return (
									<div
										key={chair.id}
										className="p-1.5 rounded border border-[var(--line)] bg-[var(--paper-soft)]"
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
					<DenteInput
						id="staff-salary-rub"
						label="Окладная часть (₽)"
						type="number"
						min={0}
						step={1000}
						value={baseSalaryRub}
						onChange={(e) => setBaseSalaryRub(Number(e.target.value) || 0)}
						placeholder="50 000"
					/>
					<DenteInput
						id="staff-commission-pct"
						label="Ставка ЗП (%)"
						type="number"
						min={0}
						max={100}
						step={0.5}
						value={commissionPct}
						onChange={(e) => setCommissionPct(Number(e.target.value) || 0)}
						placeholder="25 %"
					/>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<DenteInput
						id="staff-mat-deduction"
						label="Удержание расходников (%)"
						type="number"
						min={0}
						max={100}
						value={materialCostDeductionPct}
						onChange={(e) =>
							setMaterialCostDeductionPct(Number(e.target.value) || 0)
						}
						placeholder="0 %"
					/>
					<DenteInput
						id="staff-lab-deduction"
						label="Удержание ЗТЛ (%)"
						type="number"
						min={0}
						max={100}
						value={labCostDeductionPct}
						onChange={(e) =>
							setLabCostDeductionPct(Number(e.target.value) || 0)
						}
						placeholder="0 %"
					/>
				</div>

				<div className="pt-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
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
