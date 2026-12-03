import React from "react";
import { ExternalLink } from "lucide-react";
import { formatSnils, formatTaxpayerInn } from "../../../../utils/inputSanitation";
import { DenteButton } from "../../../ui";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface SnilsOmsFieldsProps {
	patient?: PatientGeneralInfo | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	disabled?: boolean | undefined;
	onOpenTaxCertificate?: (() => void) | undefined;
}

export const SnilsOmsFields: React.FC<SnilsOmsFieldsProps> = ({
	patient, onUpdatePatient, disabled = false, onOpenTaxCertificate,
}) => {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
			<div className="flex flex-col gap-1">
				<label className="text-[11px] font-bold text-[var(--muted)] flex items-center justify-between">
					<span>СНИЛС (по желанию)</span>
					<span className="flex items-center gap-1.5">
						<span className="text-[9px] text-[var(--teal, #0d9488)] font-semibold">Для вычета 13%</span>
						{onOpenTaxCertificate && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onOpenTaxCertificate}
								className="text-[10px] text-[var(--teal,#0d9488)] hover:underline font-bold h-auto min-h-0 p-0 gap-0.5"
								title="Оформить справку для налогового вычета (13%)"
								data-testid="link-order-tax-certificate"
								rightIcon={<ExternalLink className="w-2.5 h-2.5" />}
							>
								<span data-testid="btn-patient-tax-deduction-tab">Справка для вычета (13%)</span>
							</DenteButton>
						)}
					</span>
				</label>
				<input
					type="text"
					className="min-h-[44px] sm:min-h-[32px] h-8 px-2.5 py-1 text-xs rounded-lg bg-[var(--paper)] border border-[var(--glass-border)] text-[var(--ink)] font-mono focus:outline-hidden focus:ring-2 focus:ring-[var(--teal)] transition-colors"
					value={patient?.snils ?? ""}
					onChange={(e) => onUpdatePatient?.("snils", formatSnils(e.target.value))}
					placeholder="123-456-789 00 (необязательно)"
					disabled={disabled}
					data-testid="input-snils"
					title="СНИЛС не обязателен для приёма и лечения. Нужен только при оформлении справки для налогового вычета 13%"
				/>
			</div>

			<div className="flex flex-col gap-1">
				<label className="text-[11px] font-bold text-[var(--muted)] flex items-center justify-between">
					<span>ИНН пациента</span>
					<span className="text-[9px] text-[var(--muted)]">Необязательно (по желанию)</span>
				</label>
				<input
					type="text"
					className="min-h-[44px] sm:min-h-[32px] h-8 px-2.5 py-1 text-xs rounded-lg bg-[var(--paper)] border border-[var(--glass-border)] text-[var(--ink)] font-mono focus:outline-hidden focus:ring-2 focus:ring-[var(--teal)] transition-colors"
					value={patient?.inn ?? ""}
					onChange={(e) => onUpdatePatient?.("inn", formatTaxpayerInn(e.target.value))}
					placeholder="10 или 12 цифр (по желанию)"
					disabled={disabled}
					data-testid="input-inn"
					title="ИНН пациента (заполняется добровольно при наличии)"
				/>
			</div>
		</div>
	);
};
