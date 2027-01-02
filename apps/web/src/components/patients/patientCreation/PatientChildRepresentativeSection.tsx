import { Users } from "lucide-react";
import React from "react";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import { DenteButton, DenteInput } from "../../ui";
import { CHILD_REPRESENTATIVE_ROLES } from "./constants";

export interface PatientChildRepresentativeSectionProps {
	readonly parentRole: string;
	readonly onParentRoleChange: (role: string) => void;
	readonly parentName: string;
	readonly onParentNameChange: (name: string) => void;
	readonly parentPhone: string;
	readonly onParentPhoneChange: (phone: string) => void;
	readonly onCopyChildPhone: () => void;
	readonly hasEffectivePhone: boolean;
}

export function PatientChildRepresentativeSection({
	parentRole,
	onParentRoleChange,
	parentName,
	onParentNameChange,
	parentPhone,
	onParentPhoneChange,
	onCopyChildPhone,
	hasEffectivePhone,
}: PatientChildRepresentativeSectionProps) {
	const { countryCode } = useClinicLocale();
	const phonePlaceholder = getSamplePhoneForCountry(countryCode);
	return (
		<div
			className="p-3 rounded-xl border border-[var(--teal-border)] bg-[var(--teal-surface)] space-y-2.5 mt-2 animate-in fade-in duration-200"
			data-testid="create-patient-child-rep-section"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
					<Users size={14} className="text-[var(--teal-text)] shrink-0" />
					<span>Привязка родителя / опекуна</span>
				</div>
				<span className="text-[11px] text-[var(--muted)]">Для записи и звонков</span>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				{CHILD_REPRESENTATIVE_ROLES.map((item) => (
					<DenteButton
						key={item.role}
						type="button"
						variant="secondary"
						size="sm"
						aria-pressed={parentRole === item.role}
						data-testid={item.testId}
						onClick={() => onParentRoleChange(item.role)}
						className={`min-h-[30px] max-md:min-h-[44px] h-7.5 px-2.5 text-xs rounded-lg font-bold ${
							parentRole === item.role
								? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--teal-border)] ring-1 ring-[var(--teal-ring)]"
								: ""
						}`}
					>
						{item.label}
					</DenteButton>
				))}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<div className="create-patient-form-field">
					<DenteInput
						id="patient-create-parent-name"
						label="Имя родителя"
						type="text"
						placeholder="Имя и фамилия"
						value={parentName}
						onChange={(e) => onParentNameChange(e.target.value)}
						className="text-xs"
						data-testid="input-child-parent-name"
					/>
				</div>

				<div className="create-patient-form-field">
					<div className="flex items-center justify-between gap-2">
						<label htmlFor="patient-create-parent-phone" className="create-patient-label text-xs">
							Телефон родителя
						</label>
						{hasEffectivePhone && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onCopyChildPhone}
								className="text-xs text-[var(--primary-text)] hover:underline font-semibold md:h-auto md:min-h-0 md:p-0 max-md:min-h-[44px] max-md:px-2"
								title="Скопировать телефон ребёнка родителю"
								data-testid="btn-copy-child-phone"
							>
								Взять телефон ребёнка
							</DenteButton>
						)}
					</div>
					<DenteInput
						id="patient-create-parent-phone"
						type="tel"
						inputMode="tel"
						placeholder={phonePlaceholder}
						value={parentPhone}
						onChange={(e) => onParentPhoneChange(e.target.value)}
						className="text-xs"
						data-testid="input-child-parent-phone"
					/>
				</div>
			</div>
		</div>
	);
}
