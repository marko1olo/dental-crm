import { Check, Stethoscope } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface MobilePatientTopBarProps {
	readonly onBack: () => void;
	readonly patientCoreDirty?: boolean | undefined;
	readonly patientCoreSaveState?: ("idle" | "saving" | "saved" | "error") | undefined;
	readonly savePatientCore?: (() => Promise<void> | void) | undefined;
	readonly onStartVisit: () => void;
}

export function MobilePatientTopBar({
	onBack,
	patientCoreDirty = false,
	patientCoreSaveState = "idle",
	savePatientCore,
	onStartVisit,
}: MobilePatientTopBarProps) {
	return (
		<header className="mobile-patient-top-bar" data-testid="mobile-patient-top-bar">
			<DenteButton
				type="button"
				variant="ghost"
				className="mobile-patient-back-btn min-h-[44px]"
				onClick={onBack}
				aria-label="Вернуться к списку пациентов"
				data-testid="mobile-patient-back-btn"
			>
				<span className="text-base leading-none">&larr;</span>
				<span>Пациенты</span>
			</DenteButton>

			<div className="flex items-center gap-1.5 shrink-0">
				{patientCoreDirty && (
					<DenteButton
						type="button"
						variant="primary"
						onClick={savePatientCore}
						disabled={patientCoreSaveState === "saving"}
						className="min-h-[44px] h-11 px-3 rounded-xl font-bold text-xs gap-1.5 shadow-xs"
						data-testid="mobile-save-patient-btn"
						leftIcon={<Check size={14} />}
					>
						<span>{patientCoreSaveState === "saving" ? "Сохранение..." : "Сохранить"}</span>
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onStartVisit}
					className="min-h-[44px] h-11 px-3 rounded-xl font-semibold text-xs gap-1.5 shadow-2xs"
					data-testid="mobile-quick-visit-btn"
					leftIcon={<Stethoscope size={14} className="text-[var(--teal,#0d9488)]" />}
				>
					<span>Приём</span>
				</DenteButton>
			</div>
		</header>
	);
}
