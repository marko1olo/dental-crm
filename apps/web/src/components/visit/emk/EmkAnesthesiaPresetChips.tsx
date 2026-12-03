import { CheckCircle2, ShieldAlert, Star, Syringe } from "lucide-react";
import {
	EMK_ANESTHESIA_PRESETS,
	type EmkAnesthesiaPreset,
} from "./emkAnesthesiaPresets";
import { DenteButton } from "../../ui";

export const ANESTHESIA_METHODS = [
	{ id: "infiltration", label: "Инфильтрационная", short: "Инфильтр." },
	{ id: "conduction", label: "Проводниковая", short: "Проводник." },
	{ id: "intraligamentary", label: "Интралигаментарная", short: "Интралигам." },
] as const;

export interface EmkAnesthesiaPresetChipsProps {
	selectedDrugKey: string;
	selectedMethod?: string;
	selectedCarpulesCount?: number;
	favoriteAnes?: string | null;
	onSelectMethod?: (method: string) => void;
	onSelectCarpulesCount?: (count: number) => void;
	onApplyPreset: (preset: EmkAnesthesiaPreset, count?: number) => void;
	onNoAnesthesia: () => void;
	onAntishockEmergency: () => void;
}

export function EmkAnesthesiaPresetChips({
	selectedDrugKey,
	selectedMethod = "infiltration",
	selectedCarpulesCount = 1,
	favoriteAnes,
	onSelectMethod,
	onSelectCarpulesCount,
	onApplyPreset,
	onNoAnesthesia,
	onAntishockEmergency,
}: EmkAnesthesiaPresetChipsProps) {
	return (
		<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)] bg-transparent min-w-0">
			{/* Способы анестезии и дозировка */}
			<div className="flex items-center gap-3 flex-wrap">
				<div className="flex items-center gap-1.5 shrink-0">
					<span className="text-[11px] font-bold text-[var(--muted)] flex items-center gap-1 shrink-0">
						<Syringe size={13} className="text-[var(--ink-muted)] shrink-0" />
						<span>Способ:</span>
					</span>
					<div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] shrink-0" role="tablist" aria-label="Способ анестезии">
						{ANESTHESIA_METHODS.map((m) => {
							const isSelected = selectedMethod === m.id;
							return (
								<DenteButton
									key={m.id}
									type="button"
									variant="ghost"
									size="sm"
									role="tab"
									aria-selected={isSelected}
									onClick={() => onSelectMethod?.(m.id)}
									data-testid={`anes-method-${m.id}`}
									className={`h-7 min-h-[28px] px-2.5 rounded-md font-semibold whitespace-nowrap ${
										isSelected
											? "bg-[var(--paper)] text-[var(--ink)] shadow-xs border-[var(--line-strong,var(--line))]"
											: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									<span className="hidden sm:inline">{m.label}</span>
									<span className="sm:hidden">{m.short}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>

				<div className="flex items-center gap-1.5 shrink-0">
					<span className="text-[11px] font-bold text-[var(--ink-muted)] shrink-0">
						Дозировка:
					</span>
					<div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] shrink-0" role="group" aria-label="Дозировка анестетика">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSelectCarpulesCount?.(1)}
							data-testid="btn-emk-dose-1carp"
							className={`h-7 min-h-[28px] px-2.5 rounded-md font-semibold whitespace-nowrap ${
								selectedCarpulesCount === 1
									? "bg-[var(--paper)] text-[var(--ink)] shadow-xs border-[var(--line-strong,var(--line))] font-bold"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
							}`}
							title="1 карпула (1.7 мл) — стандартная доза"
						>
							1 карпула (1.7 мл)
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => onSelectCarpulesCount?.(2)}
							data-testid="btn-emk-dose-2carp"
							className={`h-7 min-h-[28px] px-2.5 rounded-md font-semibold whitespace-nowrap ${
								selectedCarpulesCount === 2
									? "bg-[var(--paper)] text-[var(--ink)] shadow-xs border-[var(--line-strong,var(--line))] font-bold"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
							}`}
							title="2 карпулы (3.4 мл) — для проводниковой/длительной анестезии"
						>
							2 карпулы (3.4 мл)
						</DenteButton>
					</div>
				</div>
			</div>

			{/* 3 любимых препарата клиники: чистые аккуратные капсулы */}
			<div className="flex items-center gap-1.5 flex-wrap">
				{EMK_ANESTHESIA_PRESETS.map((preset) => {
					const isFav =
						(favoriteAnes === "articaine_100k" && preset.key === "ultracain_ds_forte") ||
						(favoriteAnes === "articaine_200k" && preset.key === "ultracain_ds") ||
						(favoriteAnes === "scandonest_mepivacaine_3" && preset.key === "scandonest_3");
					const isSelected = selectedDrugKey === preset.key;
					return (
						<DenteButton
							key={preset.key}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onApplyPreset(preset, selectedCarpulesCount)}
							data-testid={`btn-anes-${preset.key.replace(/_/g, "-")}`}
							className={`min-h-[34px] px-3 shadow-2xs whitespace-nowrap shrink-0 ${
								isSelected || isFav
									? "bg-[var(--paper-soft)] border-[var(--ink-secondary,var(--line-strong))] font-bold shadow-xs"
									: "hover:bg-[var(--paper-soft)] hover:border-[var(--line-strong)]"
							}`}
							title={`Внести ${preset.title} (${selectedCarpulesCount} карп.) в протокол и счёт`}
							leftIcon={<Syringe className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
							rightIcon={isFav ? <Star className="w-2.5 h-2.5 fill-[var(--ink-muted)] text-[var(--ink-muted)] shrink-0" /> : undefined}
						>
							<span>{preset.title}</span>
						</DenteButton>
					);
				})}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onNoAnesthesia}
					data-testid="btn-anes-none"
					className={`min-h-[34px] px-3 shadow-2xs whitespace-nowrap shrink-0 ${
						selectedDrugKey === "none"
							? "bg-[var(--paper-soft)] border-[var(--ink-secondary,var(--line-strong))] font-bold shadow-xs"
							: "hover:bg-[var(--paper-soft)] hover:border-[var(--line-strong)]"
					}`}
					title="Лечение без анестезии / Интактно"
					leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
				>
					<span>Без анестезии / Интактно</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="destructive"
					size="sm"
					onClick={onAntishockEmergency}
					data-testid="btn-anes-antishock-emergency"
					className="min-h-[34px] px-3 border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 shadow-2xs whitespace-nowrap shrink-0 ml-auto"
					title="Экстренная аптечка «Антишок»: мгновенное открытие протокола неотложной помощи"
					leftIcon={<ShieldAlert className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Антишок</span>
				</DenteButton>
			</div>
		</div>
	);
}
