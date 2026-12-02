/**
 * MaterialBomsQuickCatalogModal.tsx — Панель/окно быстрого выбора клинических материалов
 * из канонического каталога (Мандаты 8d, 8e, 8n).
 * Поддерживает встроенный режим внутри другой модалки (inlinePanel) без нарушения Max Modal Depth = 1.
 */

import {
	type ClinicalMarketMaterialItem,
	searchClinicalMaterials,
} from "@dental/shared";
import { ArrowLeft } from "lucide-react";
import React, { useMemo, useState } from "react";
import { DenteButton, DenteEmptyState, ResponsiveModalSurface } from "../ui/index.js";
import { MaterialBomsCatalogRow } from "./quickCatalog/MaterialBomsCatalogRow.js";
import {
	DOMAIN_TABS,
	MaterialBomsCatalogSearchHeader,
} from "./quickCatalog/MaterialBomsCatalogSearchHeader.js";

export type MacroMaterialGroup =
	| "all" | "implant" | "bone_graft" | "surg" | "endo" | "ortho" | "prostho" | "therapy" | "lab";

export interface MaterialBomsQuickCatalogModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSelectMaterial: (material: ClinicalMarketMaterialItem) => void;
	readonly inlinePanel?: boolean;
}

export { DOMAIN_TABS };

export function MaterialBomsQuickCatalogContent({
	onClose,
	onSelectMaterial,
	onBack,
}: {
	readonly onClose: () => void;
	readonly onSelectMaterial: (material: ClinicalMarketMaterialItem) => void;
	readonly onBack?: () => void;
}) {
	const [activeGroup, setActiveGroup] = useState<MacroMaterialGroup>("all");
	const [searchQuery, setSearchQuery] = useState("");

	const filteredMaterials = useMemo(() => {
		let list = searchClinicalMaterials(searchQuery);

		if (activeGroup === "implant") list = list.filter((m) => m.domain === "implant_system");
		else if (activeGroup === "bone_graft") list = list.filter((m) => m.domain === "bone_graft_membrane");
		else if (activeGroup === "surg") list = list.filter((m) => m.domain === "surg_suture" || m.domain === "surg_hemostatic");
		else if (activeGroup === "endo") list = list.filter((m) => m.domain.startsWith("endo_"));
		else if (activeGroup === "ortho") list = list.filter((m) => m.domain.startsWith("ortho_"));
		else if (activeGroup === "prostho") list = list.filter((m) => m.domain.startsWith("prostho_"));
		else if (activeGroup === "therapy") list = list.filter((m) => m.domain.startsWith("therapy_"));
		else if (activeGroup === "lab") list = list.filter((m) => m.domain.startsWith("lab_") || m.domain === "lab_cad_material");

		return list;
	}, [searchQuery, activeGroup]);

	return (
		<div className="space-y-3">
			{onBack ? (
				<div className="flex items-center justify-between gap-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						onClick={onBack}
					>
						Назад к норме списания
					</DenteButton>
				</div>
			) : null}

			<MaterialBomsCatalogSearchHeader
				searchQuery={searchQuery}
				onSearchChange={setSearchQuery}
				activeGroup={activeGroup}
				onSelectGroup={setActiveGroup}
			/>

			{filteredMaterials.length === 0 ? (
				<DenteEmptyState
					title="В каталоге ничего не найдено"
					description="Попробуйте изменить поисковый запрос или направление."
				/>
			) : (
				<div className="flex flex-col gap-2 max-h-[55vh] overflow-y-auto pr-1">
					{filteredMaterials.map((mat) => (
						<MaterialBomsCatalogRow
							key={mat.id}
							mat={mat}
							onSelectMaterial={onSelectMaterial}
							onClose={onClose}
						/>
					))}
				</div>
			)}

			<div className="pt-2 border-t border-[var(--line)] text-xs text-[var(--ink-muted)]">
				Найдено позиций: {filteredMaterials.length}
			</div>
		</div>
	);
}

export function MaterialBomsQuickCatalogModal({
	isOpen,
	onClose,
	onSelectMaterial,
	inlinePanel = false,
}: MaterialBomsQuickCatalogModalProps) {
	if (!isOpen) return null;

	if (inlinePanel) {
		return (
			<MaterialBomsQuickCatalogContent
				onClose={onClose}
				onSelectMaterial={onSelectMaterial}
				onBack={onClose}
			/>
		);
	}

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Каталог клинических материалов"
			size="lg"
			testId="material-boms-quick-catalog-modal"
		>
			<MaterialBomsQuickCatalogContent
				onClose={onClose}
				onSelectMaterial={onSelectMaterial}
			/>
		</ResponsiveModalSurface>
	);
}

export default MaterialBomsQuickCatalogModal;
