import { Check, Syringe } from "lucide-react";
import React from "react";
import {
	DENTAL_NEEDLE_OPTIONS,
	type DentalNeedleOption,
	type DentalNeedleType,
} from "../../../../store/doctorPreferencesStore";
import { DenteButton } from "../../../ui";

interface DoctorNeedleSelectorProps {
	selectedNeedleKey: DentalNeedleType;
	onSelectNeedle: (key: DentalNeedleType) => void;
}

export function DoctorNeedleSelector({
	selectedNeedleKey,
	onSelectNeedle,
}: DoctorNeedleSelectorProps) {
	return (
		<div className="space-y-3 pt-2 border-t border-[var(--line)]">
			<div className="flex items-center justify-between">
				<label className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Syringe size={14} className="text-[var(--primary-text)]" />
					<span>Любимый тип карпульных игл:</span>
				</label>
				<span className="text-[11px] text-[var(--muted)]">
					Автоматически списывается со склада в приёме
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
				{DENTAL_NEEDLE_OPTIONS.map((needle: DentalNeedleOption) => {
					const isSelected = selectedNeedleKey === needle.key;
					return (
						<DenteButton
							key={needle.key}
							type="button"
							variant="secondary"
							multiline
							onClick={() => onSelectNeedle(needle.key)}
							className={`w-full min-w-0 h-auto max-md:h-auto p-3 rounded-xl text-left min-h-[96px] ${
								isSelected
									? "bg-[var(--paper)] border-[var(--primary)] shadow-xs ring-2 ring-[var(--teal-ring)]"
									: "bg-[var(--paper)] border-[var(--line)] hover:border-[var(--teal-border)]"
							}`}
							data-testid={`needle-option-${needle.key}`}
						>
							<span className="flex flex-col items-stretch justify-between gap-2 w-full min-w-0">
								<span className="flex items-start justify-between gap-1.5 w-full min-w-0">
									<span className="min-w-0 flex-1">
										<span className="text-xs font-bold text-[var(--ink)] leading-snug block break-words">
											{needle.title}
										</span>
										<span className="text-[10px] text-[var(--muted)] font-normal block mt-0.5">
											{needle.manufacturer}
										</span>
									</span>
									{isSelected ? (
										<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
											<Check size={12} className="stroke-[3]" />
										</span>
									) : (
										<span className="w-5 h-5 rounded-full border border-[var(--line)] shrink-0" />
									)}
								</span>
								<span className="block text-[11px] text-[var(--muted)] font-normal m-0 line-clamp-2 leading-relaxed w-full">
									{needle.description}
								</span>
								<span className="flex items-center justify-between gap-1 flex-wrap pt-1.5 border-t border-[var(--line)]/50 text-[10px] w-full">
									<span className="font-mono font-bold text-[var(--primary-text)]">
										{needle.gauge} • {needle.length}
									</span>
									<span className="font-medium text-[var(--muted)]">{needle.badge}</span>
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
