/**
 * prescriptionDrugList.tsx — Medication catalog & selected items list for A5 prescriptions.
 */

import React from "react";
import { Check, X } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";
import { DENTAL_PRESCRIPTION_CATEGORIES, type DentalOutpatientDrug } from "./prescriptionCatalogData";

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
	const visibleDrugs = showAllDrugs || isFiltered ? filteredDrugs : filteredDrugs.slice(0, 6);

	return (
		<>
			<div>
				<div className="rx-section-header">
					<span>Выбрано ({selectedDrugs.length})</span>
					{selectedDrugs.length > 0 ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onClearDrugs}
							className="px-1 py-0.5 text-xs text-[var(--rx-ink-muted)] hover:text-red-500 border-none bg-transparent"
						>
							Очистить список
						</DenteButton>
					) : null}
				</div>
				{selectedDrugs.length === 0 ? (
					<div className="p-4 text-center text-xs text-[var(--rx-ink-muted)] border border-dashed border-[var(--rx-line)] rounded-xl">
						Препараты ещё не выбраны. Выберите готовый набор выше или добавьте нужную позицию из списка ниже.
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
									leftIcon={<X className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
								/>
							</div>
						))}
					</div>
				)}
			</div>

			<div>
				<div className="rx-section-header">
					<span>Справочник препаратов</span>
					<div className="flex items-center gap-2 flex-wrap">
						{!isFiltered && filteredDrugs.length > 6 ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowAllDrugs((prev) => !prev)}
								className="min-h-[44px] sm:min-h-[30px] text-xs"
							>
								{showAllDrugs ? "Свернуть" : `Показать все (${filteredDrugs.length})`}
							</DenteButton>
						) : null}
						<div className="w-44 shrink-0 sm:w-52">
							<DenteInput
								type="text"
								placeholder="Название или вещество"
								aria-label="Поиск препарата"
								value={searchQuery}
								onChange={(e) => onSearchChange(e.target.value)}
								className="border-[var(--rx-line)] bg-[var(--rx-paper)] font-normal text-xs text-[var(--rx-ink)] focus:border-[var(--rx-primary)]"
							/>
						</div>
					</div>
				</div>
				<div className="sm:hidden mb-2">
					<DenteSelect
						ariaLabel="Группа препаратов"
						value={activeCategory}
						onChange={(next) => onSelectCategory(next)}
						className="font-semibold"
						options={[
							{ value: "all", label: "Все группы" },
							...DENTAL_PRESCRIPTION_CATEGORIES.map((cat) => ({
								value: cat.key,
								label: cat.labelRu,
							})),
						]}
					/>
				</div>
				<div className="hidden sm:flex rx-category-row">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => onSelectCategory("all")}
						className={`rx-category-chip ${activeCategory === "all" ? "active" : ""}`}
					>
						Все группы
					</DenteButton>
					{DENTAL_PRESCRIPTION_CATEGORIES.map((cat) => (
						<DenteButton
							key={cat.key}
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSelectCategory(cat.key)}
							className={`rx-category-chip ${activeCategory === cat.key ? "active" : ""}`}
						>
							{cat.labelRu}
						</DenteButton>
					))}
				</div>
			</div>

			{visibleDrugs.length === 0 ? (
				<div className="p-4 text-center text-xs text-[var(--rx-ink-muted)] border border-dashed border-[var(--rx-line)] rounded-xl space-y-2">
					<div>По этому запросу препараты не найдены.</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => {
							onSearchChange("");
							onSelectCategory("all");
						}}
					>
						Сбросить фильтр
					</DenteButton>
				</div>
			) : (
				<div className="grid rx-drugs-grid">
					{visibleDrugs.map((drug) => {
						const isSelected = selectedDrugIds.includes(drug.id);
						const isConflicting =
							(hasPenicillinAllergy &&
								drug.category === "antibiotic" &&
								/амокси/i.test(drug.activeSubstanceRu || "")) ||
							(hasNsaidAllergy && drug.category === "nsaid");
						return (
							<DenteButton
								key={drug.id}
								type="button"
								variant="ghost"
								size="md"
								multiline
								onClick={() => onToggleDrug(drug.id)}
								className={`rx-drug-card h-auto justify-between text-left ${isSelected ? "selected" : ""}`}
								data-testid={isConflicting ? `drug-allergy-badge-${drug.id}` : undefined}
							>
								<div className="rx-drug-card-info flex-1 min-w-0 text-left">
									<div className="rx-drug-card-name">
										{isSelected ? (
											<Check className="w-3.5 h-3.5 text-[var(--primary-text)] inline mr-1 shrink-0" aria-hidden="true" />
										) : null}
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
			)}
		</>
	);
};

PrescriptionDrugList.displayName = "PrescriptionDrugList";
