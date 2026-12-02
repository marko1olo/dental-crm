import { Search } from "lucide-react";
import React from "react";
import { DenteButton, DenteInput } from "../../ui/index.js";
import type { MacroMaterialGroup } from "../MaterialBomsQuickCatalogModal.js";

export const DOMAIN_TABS: readonly { readonly id: MacroMaterialGroup; readonly label: string }[] = [
	{ id: "all", label: "Все направления" },
	{ id: "implant", label: "Имплантация" },
	{ id: "bone_graft", label: "Костная пластика" },
	{ id: "surg", label: "Хирургия" },
	{ id: "endo", label: "Эндодонтия" },
	{ id: "ortho", label: "Ортодонтия" },
	{ id: "prostho", label: "Ортопедия" },
	{ id: "therapy", label: "Терапия" },
	{ id: "lab", label: "ЗТЛ и CAD/CAM" },
];

export interface MaterialBomsCatalogSearchHeaderProps {
	readonly searchQuery: string;
	readonly onSearchChange: (query: string) => void;
	readonly activeGroup: MacroMaterialGroup;
	readonly onSelectGroup: (group: MacroMaterialGroup) => void;
}

export const MaterialBomsCatalogSearchHeader: React.FC<MaterialBomsCatalogSearchHeaderProps> = ({
	searchQuery,
	onSearchChange,
	activeGroup,
	onSelectGroup,
}) => {
	return (
		<div className="pb-3 border-b border-[var(--line)] flex flex-col gap-2.5">
			<DenteInput
				type="text"
				placeholder="Поиск по названию, категории или производителю..."
				value={searchQuery}
				onChange={(e) => onSearchChange(e.target.value)}
				leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
			/>

			<div className="flex flex-wrap gap-1.5">
				{DOMAIN_TABS.map((tab) => {
					const isActive = activeGroup === tab.id;
					return (
						<DenteButton
							key={tab.id}
							type="button"
							variant={isActive ? "secondary" : "ghost"}
							size="sm"
							aria-pressed={isActive}
							onClick={() => onSelectGroup(tab.id)}
						>
							{tab.label}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};

export default MaterialBomsCatalogSearchHeader;
