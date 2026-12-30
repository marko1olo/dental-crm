import React from "react";
import { AlertCircle, AlertTriangle, ShieldCheck } from "lucide-react";
import type { ConflictToothGroup } from "../starProtocolValidationEngine";
import { DenteCheckbox } from "../../ui/DenteCheckbox";

export interface SignatureLegalAndConflictsProps {
	readonly clinicName: string;
	readonly doctorFullName: string;
	readonly conflicts: readonly ConflictToothGroup[];
	readonly termsAccepted: boolean;
	readonly setTermsAccepted: (val: boolean) => void;
	readonly errorText: string | null;
}

export const SignatureLegalAndConflicts: React.FC<SignatureLegalAndConflictsProps> = ({
	clinicName,
	doctorFullName,
	conflicts,
	termsAccepted,
	setTermsAccepted,
	errorText,
}) => {
	const trimmedClinicName = clinicName.trim();
	const trimmedDoctorName = doctorFullName.trim();

	return (
		<>
			<div className="p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--border)] text-xs text-[var(--muted)] space-y-2 leading-relaxed max-h-36 overflow-y-auto">
				<div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
					<ShieldCheck size={14} className="text-[var(--primary-text)]" />
					<span>Информированное согласие на стоматологическое лечение:</span>
				</div>
				<p className="m-0">
					1. Я подтверждаю, что ознакомлен(а) с диагнозом, перечнем этапов лечения, используемыми материалами, ожидаемыми сроками и общей стоимостью.
				</p>
				<p className="m-0">
					{trimmedClinicName
						? `2. Мне разъяснены альтернативные методы лечения, возможные риски и гарантийные обязательства клиники «${trimmedClinicName}».`
						: "2. Мне разъяснены альтернативные методы лечения, возможные риски и гарантийные обязательства клиники."}
				</p>
				<p className="m-0">
					{trimmedDoctorName
						? `3. Я даю свое информированное добровольное согласие на проведение запланированных медицинских вмешательств лечащим врачом (${trimmedDoctorName}).`
						: "3. Я даю свое информированное добровольное согласие на проведение запланированных медицинских вмешательств."}
				</p>
			</div>

			{conflicts.length > 0 && (
				<div className="p-4 rounded-2xl bg-[var(--warning-soft)] border border-[var(--warning)]/30 text-[var(--ink)] text-xs flex items-start gap-3" data-testid="clinical-conflict-alert">
					<AlertTriangle size={20} className="shrink-0 text-[var(--warning)] mt-0.5" />
					<div className="space-y-1.5 flex-1">
						<div className="font-bold text-sm">Клиническое предупреждение: взаимоисключающие манипуляции</div>
						<div className="space-y-1">
							{conflicts.map((c, idx) => (
								<div key={idx} className="text-xs leading-relaxed">
									• <strong>Зуб №{c.toothNumber}:</strong> {c.descriptionRu}
								</div>
							))}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] font-semibold pt-1 border-t border-[var(--warning)]/20">
							Внимание: в плане назначены взаимоисключающие манипуляции. Врач вправе утвердить план под личную клиническую ответственность.
						</div>
					</div>
				</div>
			)}

			<DenteCheckbox
				checked={termsAccepted}
				onCheckedChange={setTermsAccepted}
				label="Подтверждаю правильность выбранного плана и даю согласие на начало лечения."
				containerClassName="pt-1"
			/>

			{errorText && (
				<div className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-[var(--danger)] text-xs font-medium">
					<AlertCircle size={14} className="shrink-0" />
					<span>{errorText}</span>
				</div>
			)}
		</>
	);
};
