import React from "react";
import { Building, Stethoscope } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { useTranslation } from "../../../i18n";
import type { PracticeScale } from "./registerHelpers";

interface RegisterScaleSelectorProps {
	scale: PracticeScale;
	onScaleChange: (scale: PracticeScale) => void;
}

export function RegisterScaleSelector({ scale, onScaleChange }: RegisterScaleSelectorProps) {
	const { t } = useTranslation("auth");
	return (
		<div className="auth-scale-selector">
			<DenteButton
				variant="secondary"
				size="md"
				multiline
				onClick={() => onScaleChange("solo")}
				className={`auth-scale-btn h-auto justify-start text-start ${scale === "solo" ? "active border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}
				leftIcon={<Stethoscope size={16} />}
			>
				<div className="auth-scale-btn-text">
					<strong>{t("auth.scaleSoloTitle")}</strong>
					<span>{t("auth.scaleSoloSubtitle")}</span>
				</div>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				multiline
				onClick={() => onScaleChange("clinic")}
				className={`auth-scale-btn h-auto justify-start text-start ${scale === "clinic" ? "active border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}
				leftIcon={<Building size={16} />}
			>
				<div className="auth-scale-btn-text">
					<strong>{t("auth.scaleClinicTitle")}</strong>
					<span>{t("auth.scaleClinicSubtitle")}</span>
				</div>
			</DenteButton>
		</div>
	);
}
