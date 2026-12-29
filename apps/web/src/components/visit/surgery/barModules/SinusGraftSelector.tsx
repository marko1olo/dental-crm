import React from "react";
import { Plus, CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface SinusGraftSelectorProps {
	readonly selectedGraft: string;
	readonly clinicDefaultGraft?: string | undefined;
	readonly onGraftSelect: (graft: string) => void;
	readonly onAddServicesToInvoice: () => void;
}

const GRAFT_OPTIONS = [
	{ label: "Ксеногенный гранулят 0.5 см³", short: "Ксеногранулят 0.5 см³" },
	{ label: "Аллогенный костный матрикс", short: "Алломатрикс" },
	{ label: "Аутогенная костная стружка", short: "Аутостружка" },
	{ label: "Синтетический фосфат кальция / бета-ТКФ", short: "Бета-ТКФ" },
] as const;

export const SinusGraftSelector: React.FC<SinusGraftSelectorProps> = ({
	selectedGraft,
	clinicDefaultGraft,
	onGraftSelect,
	onAddServicesToInvoice,
}) => {
	const customGraft = clinicDefaultGraft?.trim() || "";
	const hasCustomGraftChip =
		customGraft.length > 0 &&
		!GRAFT_OPTIONS.some((g) => customGraft.includes(g.short) || customGraft === g.label);
	return (
		<div className="space-y-1.5" data-testid="sinus-graft-section">
			<div className="flex items-center justify-between">
				<span className="text-[11px] font-bold text-[var(--muted)]">Костный графт (Остеопластика):</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onAddServicesToInvoice}
					className="text-[var(--primary-text)] max-md:min-h-[44px]"
					data-testid="btn-sinus-add-to-invoice"
					title="Добавить услуги синус-лифтинга и аугментации в смету"
					leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>В смету</span>
				</DenteButton>
			</div>
			<div className="flex items-center gap-2 flex-wrap" role="toolbar" aria-label="Выбор костного материала">
				{hasCustomGraftChip ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						aria-pressed={selectedGraft === customGraft}
						onClick={() => onGraftSelect(customGraft)}
						className={`max-md:min-h-[44px] ${
							selectedGraft === customGraft
								? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
								: ""
						}`}
						data-testid="btn-graft-clinic-default"
						leftIcon={selectedGraft === customGraft ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
					>
						<span>{customGraft}</span>
					</DenteButton>
				) : null}
				{GRAFT_OPTIONS.map((g) => {
					const isSel = selectedGraft.includes(g.short) || selectedGraft === g.label;
					return (
						<DenteButton
							key={g.short}
							type="button"
							variant={isSel ? "primary" : "secondary"}
							size="sm"
							aria-pressed={isSel}
							onClick={() => onGraftSelect(g.label)}
							className="max-md:min-h-[44px]"
							data-testid={`btn-graft-${g.short.replace(/[\s.]+/g, "-")}`}
							leftIcon={isSel ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
						>
							<span>{g.short}</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
