import React from "react";
import { CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../../ui";
import {
	SURGICAL_HEMOSTASIS_OPTIONS,
	type SurgicalHemostasisMethod,
} from "../../../surgery/surgeryCatalogData";

export interface ExtractionHemostasisSelectorProps {
	readonly selectedHemostasis: readonly SurgicalHemostasisMethod[];
	readonly sutureMaterial: string;
	readonly clinicDefaultSuture?: string | undefined;
	readonly onToggleHemostasis: (method: SurgicalHemostasisMethod) => void;
	readonly onSelectSutureMaterial: (suture: string) => void;
}

const SUTURE_OPTIONS = [
	{ label: "Полигликолид / ПГА 4-0 (плетеный)", short: "ПГА 4-0 (плетеный)" },
	{ label: "Полипропилен 4-0 (монофиламент)", short: "Полипропилен 4-0" },
	{ label: "Шелк 3-0", short: "Шелк 3-0" },
	{ label: "Полиамид 5-0", short: "Полиамид 5-0" },
] as const;

export const ExtractionHemostasisSelector: React.FC<ExtractionHemostasisSelectorProps> = ({
	selectedHemostasis,
	sutureMaterial,
	clinicDefaultSuture,
	onToggleHemostasis,
	onSelectSutureMaterial,
}) => {
	const customSuture = clinicDefaultSuture?.trim() || "";
	const hasCustomSutureChip =
		customSuture.length > 0 &&
		!SUTURE_OPTIONS.some(
			(s) => customSuture === s.label || customSuture === s.short || customSuture.includes(s.short),
		);
	return (
		<div className="space-y-1.5" data-testid="extraction-hemostasis-section">
			<span className="text-[11px] font-bold text-[var(--muted)]">Местный гемостаз и лунка:</span>
			<div className="flex items-center gap-2 flex-wrap" role="toolbar" aria-label="Опции гемостаза">
				{SURGICAL_HEMOSTASIS_OPTIONS.map((opt) => {
					const isSel = selectedHemostasis.includes(opt.id);
					return (
						<DenteButton
							key={opt.id}
							type="button"
							variant={isSel ? "primary" : "secondary"}
							size="sm"
							onClick={() => onToggleHemostasis(opt.id)}
							className="max-md:min-h-[44px]"
							data-testid={`btn-hemostasis-${opt.id}`}
							title={opt.descriptionRu}
							leftIcon={isSel ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
						>
							<span>{opt.shortBadge}</span>
						</DenteButton>
					);
				})}

				<div className="flex items-center gap-1.5 ml-auto flex-wrap">
					<span className="text-[11px] text-[var(--muted)]">Шов:</span>
					{hasCustomSutureChip ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							aria-pressed={sutureMaterial === customSuture}
							onClick={() => onSelectSutureMaterial(customSuture)}
							className={`max-md:min-h-[44px] ${
								sutureMaterial === customSuture
									? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
									: ""
							}`}
							data-testid="btn-suture-clinic-default"
						>
							{customSuture}
						</DenteButton>
					) : null}
					{SUTURE_OPTIONS.map((s) => {
						const isSelected = sutureMaterial === s.label || sutureMaterial === s.short || (sutureMaterial && sutureMaterial.includes(s.short));
						return (
							<DenteButton
								key={s.short}
								type="button"
								variant={isSelected ? "primary" : "secondary"}
								size="sm"
								aria-pressed={Boolean(isSelected)}
								onClick={() => onSelectSutureMaterial(s.label)}
								className="max-md:min-h-[44px]"
								data-testid={`btn-suture-${s.short.replace(/[\s./()]+/g, "-")}`}
							>
								{s.short}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};
