import { Check, ChevronDown, Syringe } from "lucide-react";
import React, { useMemo, useState } from "react";
import { ANESTHETIC_OPTIONS, type AnestheticKey } from "../../../../store/doctorPreferencesStore";
import { DenteButton } from "../../../ui";

const PRIMARY_KEYS: readonly AnestheticKey[] = [
	"articaine_200k", "articaine_100k", "septanest_100k", "scandonest_mepivacaine_3",
];

interface DoctorAnestheticSelectorProps {
	selectedAnestheticKey: AnestheticKey;
	onSelectAnesthetic: (key: AnestheticKey) => void;
}

export function DoctorAnestheticSelector({ selectedAnestheticKey, onSelectAnesthetic }: DoctorAnestheticSelectorProps) {
	const [showAll, setShowAll] = useState(false);

	const primary = useMemo(
		() => PRIMARY_KEYS.map((k) => ANESTHETIC_OPTIONS.find((a) => a.key === k || a.id === k) || {
			id: k, key: k, name: k, title: k, manufacturer: "Стандарт", description: "",
			popularityRank: 1, isFavoriteDefault: false, badge: k,
		}),
		[],
	);
	const secondary = useMemo(() => ANESTHETIC_OPTIONS.filter((a) => !PRIMARY_KEYS.includes(a.key as AnestheticKey)), []);

	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Syringe size={14} className="text-[var(--primary-text)]" />
					<span>Основной рабочий анестетик (препарат выбора):</span>
				</label>
				<span className="text-[11px] text-[var(--muted)]">Подставляется при создании протокола</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
				{primary.map((drug) => {
					const isSelected = selectedAnestheticKey === drug.key;
					const isCardio = drug.key === "scandonest_mepivacaine_3";
					return (
						<DenteButton
							key={drug.key}
							type="button"
							variant="secondary"
							multiline
							onClick={() => onSelectAnesthetic(drug.key as AnestheticKey)}
							className={`w-full min-w-0 h-auto max-md:h-auto p-3 rounded-xl text-left min-h-[96px] ${
								isSelected ? "bg-[var(--paper)] border-[var(--primary)] shadow-xs ring-2 ring-[var(--teal-ring)]" : "bg-[var(--paper)] border-[var(--line)] hover:border-[var(--teal-border)]"
							}`}
							data-testid={`anesthetic-option-${drug.key}`}
						>
							<span className="flex flex-col items-stretch justify-between gap-2 w-full min-w-0">
								<span className="flex items-start justify-between gap-1.5 w-full min-w-0">
									<span className="min-w-0 flex-1">
										<span className="text-xs font-bold text-[var(--ink)] leading-snug block break-words">{drug.name}</span>
										<span className="text-[10px] text-[var(--muted)] font-normal block mt-0.5">{drug.manufacturer}</span>
									</span>
									{isSelected ? (
										<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
											<Check size={12} className="stroke-[3]" />
										</span>
									) : <span className="w-5 h-5 rounded-full border border-[var(--line)] shrink-0" />}
								</span>
								<span className="block text-[11px] text-[var(--muted)] font-normal m-0 line-clamp-2 leading-relaxed w-full">{drug.description}</span>
								<span className="flex items-center justify-between gap-1 flex-wrap pt-1.5 border-t border-[var(--line)]/50 text-[10px] w-full">
									<span className={`font-semibold ${isCardio ? "text-rose-600 dark:text-rose-400 font-bold" : "text-[var(--primary-text)]"}`}>{drug.badge}</span>
									{isSelected && <span className="font-bold text-[var(--primary-text)] bg-[var(--teal-surface)] px-1.5 py-0.2 rounded">Активен</span>}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>

			{secondary.length > 0 && (
				<div className="pt-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setShowAll((prev) => !prev)}
						className="hover:border-[var(--teal-border)]"
						data-testid="toggle-secondary-anesthetics-btn"
						leftIcon={<ChevronDown size={14} className={`text-[var(--primary-text)] transition-transform duration-200 shrink-0 ${showAll ? "rotate-180" : ""}`} />}
					>
						<span>{showAll ? "Скрыть редкие анестетики" : `Показать другие анестетики каталога (${secondary.length})`}</span>
					</DenteButton>
					{showAll && (
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mt-2 pt-2 border-t border-[var(--line)]">
							{secondary.map((drug) => (
								<DenteButton
									key={drug.key}
									type="button"
									variant="secondary"
									multiline
									onClick={() => onSelectAnesthetic(drug.key as AnestheticKey)}
									className={`w-full min-w-0 h-auto max-md:h-auto p-2.5 rounded-xl text-left min-h-[72px] ${
										selectedAnestheticKey === drug.key ? "bg-[var(--paper)] border-[var(--primary)] ring-2 ring-[var(--teal-ring)]" : "bg-[var(--paper)] border-[var(--line)] hover:border-[var(--teal-border)]"
									}`}
								>
									<span className="flex flex-col items-stretch justify-between gap-1.5 w-full min-w-0">
										<span className="text-xs font-bold text-[var(--ink)] block break-words">{drug.name}</span>
										<span className="text-[10px] text-[var(--muted)] font-normal line-clamp-1">{drug.description}</span>
									</span>
								</DenteButton>
							))}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
