import React from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { PatientClinicalSafetyProfile } from "../../safetyMath";

interface AllergyChipsGridProps {
	currentProfile: PatientClinicalSafetyProfile;
	disabled?: boolean;
	onToggleAllergy: (field: "hasPenicillinAllergy" | "hasNsaidAllergy" | "hasLatexAllergy") => void;
	variant?: "full" | "compact";
}

export const AllergyChipsGrid: React.FC<AllergyChipsGridProps> = ({
	currentProfile, disabled = false, onToggleAllergy, variant = "full",
}) => {
	const minH = variant === "full" ? "h-auto! min-h-[44px] md:h-8! md:min-h-[32px] px-3" : "h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-3";

	return (
		<div className="flex items-center gap-2 flex-wrap mt-1">
			<DenteButton
				type="button" variant="secondary" size="sm" data-testid="toggle-allergy-penicillin" disabled={disabled}
				className={`${minH} text-xs font-bold gap-1.5 ${
					currentProfile.hasPenicillinAllergy
						? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
						: ""
				}`}
				onClick={() => onToggleAllergy("hasPenicillinAllergy")}
				leftIcon={currentProfile.hasPenicillinAllergy ? <ShieldAlert className="w-3.5 h-3.5 text-current shrink-0" /> : <ShieldCheck className="w-3.5 h-3.5 text-current shrink-0" />}
			>
				<span>Пенициллины {currentProfile.hasPenicillinAllergy ? "(Аллергия)" : "(Норма)"}</span>
			</DenteButton>

			<DenteButton
				type="button" variant="secondary" size="sm" data-testid="toggle-allergy-nsaid" disabled={disabled}
				className={`${minH} text-xs font-bold gap-1.5 ${
					currentProfile.hasNsaidAllergy
						? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
						: ""
				}`}
				onClick={() => onToggleAllergy("hasNsaidAllergy")}
				leftIcon={currentProfile.hasNsaidAllergy ? <ShieldAlert className="w-3.5 h-3.5 text-current shrink-0" /> : <ShieldCheck className="w-3.5 h-3.5 text-current shrink-0" />}
			>
				<span>НПВП / Аспирин {currentProfile.hasNsaidAllergy ? "(Аллергия)" : "(Норма)"}</span>
			</DenteButton>

			<DenteButton
				type="button" variant="secondary" size="sm" data-testid="toggle-allergy-latex" disabled={disabled}
				className={`${minH} text-xs font-bold gap-1.5 ${
					currentProfile.hasLatexAllergy
						? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
						: ""
				}`}
				onClick={() => onToggleAllergy("hasLatexAllergy")}
				leftIcon={currentProfile.hasLatexAllergy ? <ShieldAlert className="w-3.5 h-3.5 text-current shrink-0" /> : <ShieldCheck className="w-3.5 h-3.5 text-current shrink-0" />}
			>
				<span>Латекс {currentProfile.hasLatexAllergy ? "(Аллергия)" : "(Норма)"}</span>
			</DenteButton>
		</div>
	);
};
