/**
 * apps/web/src/components/prescriptions/studio/PrescriptionDrugList.tsx
 *
 * Каталог стоматологических препаратов и список выписанных лекарств (Мандаты 8e, 8y & Apple HIG).
 * Фильтрация по клиническим группам, живой поиск, разметка Rp. и удаление в 1 клик.
 */

import React from "react";
import { Check, X } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import {
	DENTAL_PRESCRIPTION_CATEGORIES,
	type DentalOutpatientDrug,
} from "../prescriptionCatalogData";

export interface PrescriptionDrugListProps {
	readonly searchQuery: string;
	readonly onSearchChange: (query: string) => void;
	readonly activeCategory: string;
	readonly onSelectCategory: (categoryKey: string) => void;
	readonly filteredDrugs: readonly DentalOutpatientDrug[];
	readonly selectedDrugIds: readonly string[];
	readonly onToggleDrug: (drugId: string) => void;
	readonly selectedDrugs: readonly DentalOutpatientDrug[];
	readonly onRemoveDrug: (drugId: string) => void;
	readonly onClearDrugs: () => void;
	readonly hasPenicillinAllergy: boolean;
	readonly hasNsaidAllergy: boolean;
}

export const PrescriptionDrugList: React.FC<PrescriptionDrugListProps> = ({
	searchQuery,
	onSearchChange,
	activeCategory,
	onSelectCategory,
	filteredDrugs,
	selectedDrugIds,
	onToggleDrug,
	selectedDrugs,
	onRemoveDrug,
	onClearDrugs,
	hasPenicillinAllergy,
	hasNsaidAllergy,
}) => {
	const [showAllDrugs, setShowAllDrugs] = React.useState(false);
	const isFiltered = Boolean(searchQuery.trim()) || activeCategory !== "all";
	const visibleDrugs = showAllDrugs || isFiltered ? filteredDrugs : filteredDrugs.slice(0, 2);

	return (
		<>
			{/* Active Prescribed Drugs List (placed above catalog so items never collide with footer fold) */}
			<div>
				<div className="rx-section-header">
					<span>Выписанные препараты ({selectedDrugs.length})</span>
					{selectedDrugs.length > 0 && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onClearDrugs}
							className="h-auto min-h-0 px-1 py-0.5 text-xs text-[var(--rx-ink-muted)] hover:text-red-500 border-none bg-transparent"
						>
							Очистить всё
						</DenteButton>
					)}
				</div>
				{selectedDrugs.length === 0 ? (
					<div className="p-4 text-center text-xs text-[var(--rx-ink-muted)] border border-dashed border-[var(--rx-line)] rounded-xl">
						Выберите экспресс-набор или кликните по препаратам в каталоге
					</div>
				) : (
					<div className="rx-active-list">
						{selectedDrugs.map((drug) => (
							<div key={drug.id} className="rx-active-item">
								<div className="rx-active-item-details">
									<div className="rx-active-item-title">{drug.tradeName}</div>
									<div className="rx-active-item-latin">{drug.latinName}</div>
									<div className="rx-active-item-scheme">{drug.signaRussian}</div>
								</div>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onRemoveDrug(drug.id)}
									className="rx-remove-btn min-h-[44px]"
									aria-label={`Удалить ${drug.tradeName}`}
									title="Удалить препарат"
								>
									<X className="w-4 h-4" />
								</DenteButton>
							</div>
						))}
					</div>
				)}
			</div>

			{/* Clinical Groups & Live Search */}
			<div>
				<div className="rx-section-header">
					<span>Клинические группы</span>
					<div className="flex items-center gap-2 flex-wrap">
						{!isFiltered && filteredDrugs.length > 2 && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowAllDrugs((prev) => !prev)}
								className="min-h-[44px] sm:min-h-[30px] text-xs"
							>
								{showAllDrugs ? "Свернуть" : `Весь справочник (${filteredDrugs.length})`}
							</DenteButton>
						)}
						<input
							type="text"
							placeholder="Поиск препарата..."
							value={searchQuery}
							onChange={(e) => onSearchChange(e.target.value)}
							className="px-2.5 py-1 text-xs rounded-lg border border-[var(--rx-line)] bg-[var(--rx-paper)] text-[var(--rx-ink)] outline-none focus:border-[var(--rx-primary)] w-44 sm:w-52 max-sm:min-h-[44px] font-normal"
						/>
					</div>
				</div>
				<div className="sm:hidden mb-2">
					<select
						aria-label="Клиническая группа препаратов"
						value={activeCategory}
						onChange={(e) => onSelectCategory(e.target.value)}
						className="w-full min-h-[44px] px-3 py-1.5 text-xs font-semibold rounded-xl border border-[var(--rx-line)] bg-[var(--rx-paper)] text-[var(--rx-ink)]"
					>
						<option value="all">Все препараты</option>
						{DENTAL_PRESCRIPTION_CATEGORIES.map((cat) => (
							<option key={cat.key} value={cat.key}>{cat.labelRu}</option>
						))}
					</select>
				</div>
				<div className="hidden sm:flex rx-category-row">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectCategory("all")}
						className={`rx-category-chip h-auto ${activeCategory === "all" ? "active" : ""}`}
					>
						Все препараты
					</DenteButton>
					{DENTAL_PRESCRIPTION_CATEGORIES.map((cat) => (
						<DenteButton
							key={cat.key}
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSelectCategory(cat.key)}
							className={`rx-category-chip h-auto ${activeCategory === cat.key ? "active" : ""}`}
						>
							{cat.labelRu}
						</DenteButton>
					))}
				</div>
			</div>

			{/* Drug Cards Grid */}
			<div className={`${showAllDrugs || isFiltered ? "grid" : "hidden sm:grid"} rx-drugs-grid`}>
				{visibleDrugs.map((drug) => {
					const isSelected = selectedDrugIds.includes(drug.id);
					const isConflicting =
						(hasPenicillinAllergy && drug.category === "antibiotic" && /амокси/i.test(drug.activeSubstanceRu || "")) ||
						(hasNsaidAllergy && drug.category === "nsaid");
					return (
						<DenteButton
							key={drug.id}
							type="button"
							variant="ghost"
							size="md"
							onClick={() => onToggleDrug(drug.id)}
							className={`rx-drug-card h-auto justify-between text-left ${isSelected ? "selected" : ""}`}
							data-testid={isConflicting ? `drug-allergy-badge-${drug.id}` : undefined}
						>
							<div className="rx-drug-card-info flex-1 min-w-0 text-left">
								<div className="rx-drug-card-name">
									{isSelected && <Check className="w-3.5 h-3.5 text-[var(--primary)] inline mr-1 shrink-0" />}
									{drug.tradeName}
								</div>
								<div className="rx-drug-card-scheme">{drug.memoInstruction}</div>
							</div>
							<span className="text-xs px-2 py-0.5 rounded-md bg-[var(--rx-paper-soft)] text-[var(--rx-ink-muted)] shrink-0 font-medium">
								{drug.dosageRu}
							</span>
						</DenteButton>
					);
				})}
			</div>
		</>
	);
};

PrescriptionDrugList.displayName = "PrescriptionDrugList";
