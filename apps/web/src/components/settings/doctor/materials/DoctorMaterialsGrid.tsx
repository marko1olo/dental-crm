import { Check } from "lucide-react";
import React from "react";
import type { ClinicalMaterialOption } from "../../../../store/doctorPreferencesStore";
import { DenteButton } from "../../../ui";

interface DoctorMaterialsGridProps {
	materials: readonly ClinicalMaterialOption[];
	isSelected: (id: string) => boolean;
	onSelect: (mat: ClinicalMaterialOption) => void;
}

export function DoctorMaterialsGrid({
	materials,
	isSelected,
	onSelect,
}: DoctorMaterialsGridProps) {
	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[360px] overflow-y-auto pr-1">
			{materials.map((mat) => {
				const selected = isSelected(mat.id);
				return (
					<DenteButton
						key={mat.id}
						type="button"
						variant="secondary"
						multiline
						onClick={() => onSelect(mat)}
						className={`w-full min-w-0 h-auto max-md:h-auto p-3 rounded-xl text-left min-h-[96px] ${
							selected
								? "bg-[var(--paper)] border-[var(--primary)] shadow-xs ring-2 ring-[var(--teal-ring)]"
								: "bg-[var(--paper)] border-[var(--line)] hover:border-[var(--teal-border)]"
						}`}
						data-testid={`material-item-${mat.id}`}
					>
						<span className="flex flex-col items-stretch justify-between gap-1.5 w-full min-w-0">
							<span className="flex items-start justify-between gap-1.5 w-full min-w-0">
								<span className="min-w-0 flex-1">
									<span className="flex items-center gap-1.5 flex-wrap">
										<span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0">
											#{mat.popularityRank}
										</span>
										<span className="text-xs font-bold text-[var(--ink)] leading-snug break-words">
											{mat.name}
										</span>
									</span>
									<span className="text-[10px] text-[var(--muted)] font-normal block mt-0.5">
										{mat.manufacturer}
									</span>
								</span>
								{selected ? (
									<span
										className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0"
										title="Выбран по умолчанию"
									>
										<Check size={12} className="stroke-[3] text-current shrink-0" />
									</span>
								) : (
									<span
										className="w-5 h-5 rounded-full border border-[var(--line)] shrink-0"
										title="Нажмите для выбора"
									/>
								)}
							</span>

							<span className="block text-[11px] text-[var(--muted)] font-normal m-0 line-clamp-2 leading-relaxed w-full min-w-0">
								{mat.description}
							</span>

							<span className="flex items-center justify-between gap-1 flex-wrap mt-1 pt-1 border-t border-[var(--line)]/50 w-full">
								<span className="text-[10px] font-medium text-[var(--primary-text)]">
									{mat.category || mat.generation || mat.badge || "Стандарт"}
								</span>
								{selected && (
									<span className="text-[10px] font-bold text-[var(--ok-fg)] bg-[var(--ok-bg)] border border-[var(--ok-border)] px-1.5 py-0.5 rounded">
										Выбран для медкарты
									</span>
								)}
							</span>
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
}
