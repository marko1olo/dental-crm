import React from "react";
import { Building, Stethoscope } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { PracticeScale } from "./registerHelpers";

interface RegisterScaleSelectorProps {
	scale: PracticeScale;
	onScaleChange: (scale: PracticeScale) => void;
}

export function RegisterScaleSelector({ scale, onScaleChange }: RegisterScaleSelectorProps) {
	return (
		<div className="auth-scale-selector">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => onScaleChange("solo")}
				className={`auth-scale-btn h-auto justify-start text-left ${scale === "solo" ? "active border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}
				leftIcon={<Stethoscope size={16} />}
			>
				<div className="auth-scale-btn-text">
					<strong>Частная практика</strong>
					<span>1 врач, 1 кресло</span>
				</div>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				onClick={() => onScaleChange("clinic")}
				className={`auth-scale-btn h-auto justify-start text-left ${scale === "clinic" ? "active border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}
				leftIcon={<Building size={16} />}
			>
				<div className="auth-scale-btn-text">
					<strong>Клиника / Центр</strong>
					<span>2+ кресла, филиалы</span>
				</div>
			</DenteButton>
		</div>
	);
}
