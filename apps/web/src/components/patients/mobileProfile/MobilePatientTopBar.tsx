import { ArrowLeft, Check } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface MobilePatientTopBarProps {
	readonly onBack: () => void;
	readonly patientCoreDirty?: boolean | undefined;
	readonly patientCoreSaveState?: ("idle" | "saving" | "saved" | "error") | undefined;
	readonly savePatientCore?: (() => Promise<void> | void) | undefined;
}

export function MobilePatientTopBar({
	onBack,
	patientCoreDirty = false,
	patientCoreSaveState = "idle",
	savePatientCore,
}: MobilePatientTopBarProps) {
	return (
		<header className="mobile-patient-top-bar" data-testid="mobile-patient-top-bar">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				className="mobile-patient-back-btn gap-1.5"
				onClick={onBack}
				aria-label="Вернуться к списку пациентов"
				data-testid="mobile-patient-back-btn"
				leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				Пациенты
			</DenteButton>

			{patientCoreDirty && (
				<DenteButton
					type="button"
					variant="primary"
					onClick={savePatientCore}
					disabled={patientCoreSaveState === "saving"}
					className="min-h-[44px] h-11 px-3 rounded-xl font-semibold text-xs gap-1.5 shadow-xs shrink-0"
					data-testid="mobile-save-patient-btn"
					leftIcon={<Check size={14} />}
				>
					<span>{patientCoreSaveState === "saving" ? "Сохранение..." : "Сохранить"}</span>
				</DenteButton>
			)}
		</header>
	);
}
