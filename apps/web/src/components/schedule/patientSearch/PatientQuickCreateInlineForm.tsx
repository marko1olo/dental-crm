import React from "react";
import { CalendarPlus, UserPlus } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";

interface Props {
	quickFullName: string;
	setQuickFullName: (v: string) => void;
	quickPhone: string;
	setQuickPhone: (v: string) => void;
	quickNameRef: React.RefObject<HTMLInputElement | null>;
	onCancel: () => void;
	onSubmit: (e?: React.FormEvent) => void;
}

export const PatientQuickCreateInlineForm: React.FC<Props> = ({
	quickFullName,
	setQuickFullName,
	quickPhone,
	setQuickPhone,
	quickNameRef,
	onCancel,
	onSubmit,
}) => {
	return (
		<form
			onSubmit={onSubmit}
			className="p-4 bg-[var(--primary-soft)]/50 border-b border-[var(--primary)]/30 space-y-3 animate-in fade-in duration-150"
			data-testid="quick-patient-inline-form"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 text-xs font-bold text-[var(--ink)]">
					<UserPlus className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Быстрое создание пациента: ФИО и телефон</span>
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					data-testid="quick-patient-cancel-btn"
					onClick={onCancel}
				>
					Свернуть
				</DenteButton>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
				<DenteInput
					ref={quickNameRef}
					label="ФИО пациента"
					data-testid="quick-patient-fullname-input"
					value={quickFullName}
					onChange={(e) => setQuickFullName(e.target.value)}
					placeholder="Фамилия Имя Отчество"
					autoFocus
				/>
				<DenteInput
					type="tel"
					label="Телефон"
					data-testid="quick-patient-phone-input"
					value={quickPhone}
					onChange={(e) => setQuickPhone(e.target.value)}
					placeholder="+7 (___) ___-__-__"
				/>
			</div>
			<div className="flex items-center justify-end gap-2 pt-1">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid="quick-patient-cancel-action-btn"
					onClick={onCancel}
				>
					Отмена
				</DenteButton>
				<DenteButton
					type="submit"
					variant="primary"
					size="sm"
					clinicalAutonomy
					data-testid="quick-patient-submit-btn"
					leftIcon={<CalendarPlus />}
				>
					Создать и записать на приём
				</DenteButton>
			</div>
		</form>
	);
};
