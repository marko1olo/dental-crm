import type React from "react";
import {
	type CompositeMaterialBrand,
	type AdhesiveSystemBrand,
	COMPOSITE_MATERIALS_CATALOG,
	ADHESIVE_SYSTEMS_CATALOG,
} from "@dental/shared";
import { DenteButton } from "../../../ui";

interface TherapyDetailsAccordionProps {
	showDetailsAccordion: boolean; isAnterior: boolean;
	selectedComposite: CompositeMaterialBrand; onSelectComposite: (c: CompositeMaterialBrand) => void;
	selectedAdhesive: AdhesiveSystemBrand; onSelectAdhesive: (a: AdhesiveSystemBrand) => void;
	shadeDentin: string; onChangeShadeDentin: (s: string) => void;
	shadeEnamel: string; onChangeShadeEnamel: (s: string) => void;
}

const COMPOSITES = ["filtek_ultimate", "estelite_asteria", "harmonize", "sdr_plus_flow", "beautifil_flow"] as const;
const ADHESIVES = ["optibond_fl", "single_bond_2", "clearfil_se_bond", "optibond_universal"] as const;

export const TherapyDetailsAccordion: React.FC<TherapyDetailsAccordionProps> = ({
	showDetailsAccordion, isAnterior, selectedComposite, onSelectComposite,
	selectedAdhesive, onSelectAdhesive, shadeDentin, onChangeShadeDentin, shadeEnamel, onChangeShadeEnamel,
}) => {
	if (!showDetailsAccordion) return null;

	return (
		<div className="mb-4 space-y-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 animate-fadeIn">
			<div>
				<label className="mb-1 block text-xs font-medium text-[var(--ink)]">Композитный материал:</label>
				<div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
					{COMPOSITES.map((matId) => {
						const info = COMPOSITE_MATERIALS_CATALOG[matId];
						const isSelected = selectedComposite === matId;
						const label = info.shortLabelRu ?? info.tradeNameRu;
						return (
							<DenteButton
								key={matId}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onSelectComposite(matId)}
								className={`h-auto max-md:min-h-[44px] px-2.5 py-1.5 text-left justify-start whitespace-normal break-words leading-snug ${
									isSelected
										? "border-[var(--primary)] bg-[var(--paper-soft)] font-bold ring-1 ring-[var(--primary)]"
										: ""
								}`}
								title={info.indicationRu}
							>
								{label}
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div>
				<label className="mb-1 block text-xs font-medium text-[var(--ink)]">Адгезивная система:</label>
				<div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
					{ADHESIVES.map((adhId) => {
						const info = ADHESIVE_SYSTEMS_CATALOG[adhId];
						const isSelected = selectedAdhesive === adhId;
						const label = info.shortLabelRu ?? info.tradeNameRu;
						return (
							<DenteButton
								key={adhId}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onSelectAdhesive(adhId)}
								className={`h-auto max-md:min-h-[44px] px-2.5 py-1.5 text-left justify-start whitespace-normal break-words leading-snug ${
									isSelected
										? "border-[var(--primary)] bg-[var(--paper-soft)] font-bold ring-1 ring-[var(--primary)]"
										: ""
								}`}
								title={info.protocolSummaryRu}
							>
								{label}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{isAnterior && (
				<div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--line)]">
					<div>
						<label className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]">Оттенок дентина:</label>
						<select
							value={shadeDentin}
							onChange={(e) => onChangeShadeDentin(e.target.value)}
							className="min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 text-xs text-[var(--ink)]"
						>
							<option value="A1B">A1 Body</option>
							<option value="A2B">A2 Body</option>
							<option value="A3B">A3 Body</option>
							<option value="A3.5B">A3.5 Body</option>
							<option value="OA2">OA2 Opaque</option>
							<option value="OA3">OA3 Opaque</option>
						</select>
					</div>
					<div>
						<label className="mb-1 block text-[11px] font-medium text-[var(--ink-muted)]">Оттенок эмали:</label>
						<select
							value={shadeEnamel}
							onChange={(e) => onChangeShadeEnamel(e.target.value)}
							className="min-h-[44px] w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 text-xs text-[var(--ink)]"
						>
							<option value="A1E">A1 Enamel</option>
							<option value="A2E">A2 Enamel</option>
							<option value="A3E">A3 Enamel</option>
							<option value="NE">NE (Natural Enamel)</option>
							<option value="WE">WE (White Enamel)</option>
						</select>
					</div>
				</div>
			)}
		</div>
	);
};
