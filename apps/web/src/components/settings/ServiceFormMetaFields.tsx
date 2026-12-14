import type React from "react";
import { CheckCircle2, ReceiptText } from "lucide-react";
import type { DentalSpecialty, ServiceCategory } from "@dental/shared";
import { DenteCheckbox, DenteSelect } from "../ui";

export interface ServiceFormState {
	title: string;
	code: string;
	catalogCode?: string;
	standardCode?: string;
	order804nCode?: string;
	category: ServiceCategory;
	specialty: DentalSpecialty;
	basePriceRub: number;
	materialsCostRub?: number;
	durationMinutes: number;
	taxDeductible: boolean;
	vatRate?: "vat_exempt" | "vat_0" | "vat_20" | undefined;
	active: boolean;
}

export interface ServiceFormMetaFieldsProps {
	readonly editServiceForm: ServiceFormState;
	readonly setEditServiceForm: React.Dispatch<
		React.SetStateAction<ServiceFormState>
	>;
	readonly serviceCategoryLabels: Record<string, string>;
	readonly specialtyLabels: Record<string, string>;
}

export const ServiceFormMetaFields: React.FC<ServiceFormMetaFieldsProps> = ({
	editServiceForm,
	setEditServiceForm,
	serviceCategoryLabels,
	specialtyLabels,
}) => {
	return (
		<>
			<div className="staff-form-grid">
				<div className="staff-form-group">
					<DenteSelect
						id="service-category-select"
						label="Категория"
						value={editServiceForm.category}
						onChange={(val) => {
							if (val in serviceCategoryLabels) {
								setEditServiceForm((prev) => ({
									...prev,
									category: val as ServiceCategory,
								}));
							}
						}}
						options={Object.entries(serviceCategoryLabels).map(([key, label]) => ({
							value: key,
							label,
						}))}
					/>
				</div>
				<div className="staff-form-group">
					<DenteSelect
						id="service-specialty-select"
						label="Специализация врача"
						value={editServiceForm.specialty}
						onChange={(val) => {
							if (val in specialtyLabels) {
								setEditServiceForm((prev) => ({
									...prev,
									specialty: val as DentalSpecialty,
								}));
							}
						}}
						options={Object.entries(specialtyLabels).map(([key, label]) => ({
							value: key,
							label,
						}))}
					/>
				</div>
			</div>

			<div className="staff-form-grid">
				<div className="staff-form-group">
					<DenteSelect
						id="service-duration-select"
						label="Длительность (мин)"
						value={String(editServiceForm.durationMinutes)}
						onChange={(val) =>
							setEditServiceForm((prev) => ({
								...prev,
								durationMinutes: Number.parseInt(val, 10) || 30,
							}))
						}
						options={[
							{ value: "15", label: "15 минут" },
							{ value: "30", label: "30 минут" },
							{ value: "45", label: "45 минут" },
							{ value: "60", label: "1 час" },
							{ value: "90", label: "1.5 часа" },
							{ value: "120", label: "2 часа" },
							{ value: "180", label: "3 часа" },
						]}
					/>
				</div>
				<div className="staff-form-group">
					<label htmlFor="service-tax-status">Налогообложение (НДС)</label>
					<div
						id="service-tax-status"
						className="flex items-center h-10 px-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--muted)] font-medium"
						title="Медицинские услуги освобождены от налогообложения НДС на основании пп. 2 п. 2 ст. 149 НК РФ"
					>
						Без НДС (пп. 2 п. 2 ст. 149 НК РФ)
					</div>
				</div>
			</div>

			<div className="permissions-box" style={{ marginTop: "8px" }}>
				<DenteCheckbox
					checked={editServiceForm.taxDeductible}
					onCheckedChange={(checked) =>
						setEditServiceForm((prev) => ({
							...prev,
							taxDeductible: checked,
						}))
					}
					label={
						<span className="flex items-center gap-1.5">
							<ReceiptText
								size={14}
								className="text-amber-600 dark:text-amber-400 shrink-0"
							/>{" "}
							Учитывать в справках на налоговый вычет
						</span>
					}
				/>
				<DenteCheckbox
					checked={editServiceForm.active}
					onCheckedChange={(checked) =>
						setEditServiceForm((prev) => ({
							...prev,
							active: checked,
						}))
					}
					label={
						<span className="flex items-center gap-1.5">
							<CheckCircle2
								size={14}
								className="text-emerald-600 dark:text-emerald-400 shrink-0"
							/>{" "}
							Услуга активна (доступна для записи)
						</span>
					}
				/>
			</div>
		</>
	);
};
