import type React from "react";
import {
	type CompositeMaterialBrand,
	type AdhesiveSystemBrand,
	COMPOSITE_MATERIALS_CATALOG,
	ADHESIVE_SYSTEMS_CATALOG,
} from "@dental/shared";
import { DenteButton, DenteSelect } from "../../../ui";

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
								multiline
								onClick={() => onSelectComposite(matId)}
								className={`max-md:min-h-[44px] px-2.5 py-1.5 text-left justify-start whitespace-normal break-words leading-snug ${
									isSelected
										? "border-[var(--teal-border)] bg-[var(--paper-soft)] font-bold ring-1 ring-[var(--teal-ring)]"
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
								multiline
								onClick={() => onSelectAdhesive(adhId)}
								className={`max-md:min-h-[44px] px-2.5 py-1.5 text-left justify-start whitespace-normal break-words leading-snug ${
									isSelected
										? "border-[var(--teal-border)] bg-[var(--paper-soft)] font-bold ring-1 ring-[var(--teal-ring)]"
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
						<DenteSelect
							label="Оттенок дентина:"
							ariaLabel="Оттенок дентина"
							value={shadeDentin}
							options={[
								{ value: "A1B", label: "A1 Body" },
								{ value: "A2B", label: "A2 Body" },
								{ value: "A3B", label: "A3 Body" },
								{ value: "A3.5B", label: "A3.5 Body" },
								{ value: "OA2", label: "OA2 Opaque" },
								{ value: "OA3", label: "OA3 Opaque" },
							]}
							onChange={onChangeShadeDentin}
						/>
					</div>
					<div>
						<DenteSelect
							label="Оттенок эмали:"
							ariaLabel="Оттенок эмали"
							value={shadeEnamel}
							options={[
								{ value: "A1E", label: "A1 Enamel" },
								{ value: "A2E", label: "A2 Enamel" },
								{ value: "A3E", label: "A3 Enamel" },
								{ value: "NE", label: "NE (Natural Enamel)" },
								{ value: "WE", label: "WE (White Enamel)" },
							]}
							onChange={onChangeShadeEnamel}
						/>
					</div>
				</div>
			)}
		</div>
	);
};
