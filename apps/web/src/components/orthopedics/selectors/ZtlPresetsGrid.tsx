import React from "react";
import { Zap, ShieldCheck } from "lucide-react";
import { type StandardZtlPreset, STANDARD_ZTL_ORDER_PRESETS } from "../orthopedicCatalogData.js";
import { DenteButton } from "../../ui/DenteButton.js";

export interface ZtlPresetsGridProps {
	readonly activeZtlPresetId: string;
	readonly onSelectZtlPreset: (preset: StandardZtlPreset) => void;
}

export function ZtlPresetsGrid({ activeZtlPresetId, onSelectZtlPreset }: ZtlPresetsGridProps) {
	return (
		<div className="mb-2.5 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] min-w-0 overflow-hidden">
			<div className="flex flex-wrap items-center justify-between gap-1 mb-2">
				<div className="flex items-center gap-1.5 min-w-0">
					<Zap size={15} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] truncate">
						Стандарты ЗТЛ и гарантия:
					</span>
				</div>
				<span className="text-[11px] text-[var(--ink-muted)] truncate">
					Авторасчет сроков и спецификации
				</span>
			</div>
			<div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
				{STANDARD_ZTL_ORDER_PRESETS.map((preset) => {
					const isSelected = activeZtlPresetId === preset.id;
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="ghost"
							size="md"
							onClick={() => onSelectZtlPreset(preset)}
							className={`min-h-[54px] !h-auto p-2 rounded-lg text-xs font-bold text-left border flex flex-col items-stretch justify-between min-w-0 whitespace-normal [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full ${
								isSelected
									? "bg-[var(--teal-soft)] border-[var(--teal-border)] text-[var(--ink)] ring-1 ring-[var(--teal-ring)] shadow-xs"
									: "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper-subtle)]"
							}`}
							data-testid={`ztl-preset-${preset.id}`}
							title={`${preset.description} · Гарантия: ${preset.warrantyLabelRu}`}
						>
							<div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-1 min-w-0 w-full mb-0.5">
								<span className="text-xs font-bold text-[var(--ink)] leading-snug break-words text-left">
									{preset.name}
								</span>
								<span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--paper-subtle)] text-[var(--ink-muted)] shrink-0 font-semibold">
									{preset.badge}
								</span>
							</div>
							<span className="text-[11px] text-[var(--ink-muted)] leading-tight min-w-0 w-full mb-1 break-words font-normal text-left">
								{preset.material}
							</span>
							<div className="flex items-center gap-1 text-[11px] text-[var(--primary-text)] font-medium min-w-0 w-full mt-auto">
								<ShieldCheck size={12} className="shrink-0" />
								<span className="break-words">{preset.warrantyLabelRu}</span>
							</div>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
