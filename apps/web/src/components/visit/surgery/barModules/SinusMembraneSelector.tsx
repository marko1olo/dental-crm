import React from "react";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface SinusMembraneSelectorProps {
	readonly selectedMembrane: string;
	readonly clinicDefaultMembrane?: string | undefined;
	readonly hasPins: boolean;
	readonly onMembraneSelect: (membrane: string) => void;
	readonly onTogglePins: () => void;
}

const MEMBRANE_OPTIONS = [
	{ label: "Резорбируемая коллагеновая мембрана 25×25 мм", short: "Коллагеновая 25×25" },
	{ label: "Перикардиальная мембрана", short: "Перикардиальная" },
	{ label: "Нерассасывающаяся d-PTFE мембрана", short: "d-PTFE мембрана" },
	{ label: "Без мембраны", short: "Без мембраны" },
] as const;

export const SinusMembraneSelector: React.FC<SinusMembraneSelectorProps> = ({
	selectedMembrane,
	clinicDefaultMembrane,
	hasPins,
	onMembraneSelect,
	onTogglePins,
}) => {
	const customMembrane = clinicDefaultMembrane?.trim() || "";
	const hasCustomMembraneChip =
		customMembrane.length > 0 &&
		!MEMBRANE_OPTIONS.some((m) => customMembrane.includes(m.short) || customMembrane === m.label);
	return (
		<div className="space-y-1.5" data-testid="sinus-membrane-section">
			<span className="text-[11px] font-bold text-[var(--muted)]">Барьерная мембрана и пины:</span>
			<div className="flex items-center gap-2 flex-wrap">
				{hasCustomMembraneChip ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						aria-pressed={selectedMembrane === customMembrane}
						onClick={() => onMembraneSelect(customMembrane)}
						className={`max-md:min-h-[44px] ${
							selectedMembrane === customMembrane
								? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
								: ""
						}`}
						data-testid="btn-membrane-clinic-default"
						leftIcon={selectedMembrane === customMembrane ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
					>
						<span>{customMembrane}</span>
					</DenteButton>
				) : null}
				{MEMBRANE_OPTIONS.map((m) => {
					const isSel = selectedMembrane.includes(m.short) || selectedMembrane === m.label;
					return (
						<DenteButton
							key={m.short}
							type="button"
							variant={isSel ? "primary" : "secondary"}
							size="sm"
							aria-pressed={isSel}
							onClick={() => onMembraneSelect(m.label)}
							className="max-md:min-h-[44px]"
							data-testid={`btn-membrane-${m.short.replace(/[\s×]+/g, "-")}`}
							leftIcon={isSel ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
						>
							<span>{m.short}</span>
						</DenteButton>
					);
				})}

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onTogglePins}
					className={`max-md:min-h-[44px] ml-auto ${
						hasPins
							? "text-[var(--primary-text)] border-[var(--primary)]"
							: "text-[var(--muted)]"
					}`}
					data-testid="btn-toggle-titanium-pins"
					leftIcon={<ShieldCheck className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{hasPins ? "Пины титановые: 2 шт" : "Без пинов"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
