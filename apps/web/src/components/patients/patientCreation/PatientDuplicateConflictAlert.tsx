import { AlertTriangle, Users } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface PatientDuplicateConflictAlertProps {
	readonly duplicateConflict?: {
		message: string;
		existingPatientId?: string;
		isNameOnlyDuplicate?: boolean;
	} | null | undefined;
	readonly onCreateAsNewDuplicate?: (() => void) | undefined;
	readonly onSelectExistingPatient: (id: string) => void;
}

export function PatientDuplicateConflictAlert({
	duplicateConflict,
	onCreateAsNewDuplicate,
	onSelectExistingPatient,
}: PatientDuplicateConflictAlertProps) {
	if (!duplicateConflict) return null;
	const existingPatientId = duplicateConflict.existingPatientId;

	return (
		<div
			className="p-3.5 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-xs space-y-2 mt-2 animate-in fade-in"
			data-testid="duplicate-conflict-banner"
			role="alert"
		>
			<div className="flex items-start gap-2">
				<AlertTriangle size={16} className="text-current shrink-0 mt-0.5" />
				<div className="space-y-0.5">
					<p className="font-bold m-0 text-[var(--warn-fg)]">
						{duplicateConflict.isNameOnlyDuplicate
							? "В базе уже есть пациент с таким ФИО (возможный тёзка)"
							: "Пациент с такими данными уже зарегистрирован"}
					</p>
					<p className="m-0 text-[var(--ink)]">
						{duplicateConflict.message ||
							"Проверьте существующую карту, чтобы не создать дубликат. Если это другой человек, создайте новую карту."}
					</p>
				</div>
			</div>
			<div className="flex items-center gap-2 pl-6 pt-1 flex-wrap">
				{onCreateAsNewDuplicate && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onCreateAsNewDuplicate}
						className="px-3 text-xs font-bold border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-fg)] hover:brightness-95 shadow-sm gap-1.5"
						data-testid="allow-duplicate-create-btn"
						leftIcon={<Users size={14} className="text-current shrink-0" />}
					>
						<span>Это другой человек (однофамилец) — Создать новую карту</span>
					</DenteButton>
				)}
				{existingPatientId && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onSelectExistingPatient(existingPatientId)}
						className="px-3 text-xs font-semibold border-[var(--primary)]/50 text-[var(--primary-text)] shadow-sm"
						data-testid="open-conflict-existing-patient-btn"
					>
						Открыть найденную карту
					</DenteButton>
				)}
			</div>
		</div>
	);
}
