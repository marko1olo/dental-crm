import React from "react";
import { CLINIC_PROFILE_ARCHETYPE_LIST } from "../../../../lib/clinicProfileCatalog";
import { DenteButton } from "../../../ui";

interface ClinicOperatingModeSelectorProps {
	mode?: string | undefined;
	onSelectMode: (mode: string) => void;
}

const MODES = CLINIC_PROFILE_ARCHETYPE_LIST.map((meta) => ({
	value: meta.clinicMode,
	title: meta.title,
	desc: meta.modeDescription,
}));

export function ClinicOperatingModeSelector({
	mode,
	onSelectMode,
}: ClinicOperatingModeSelectorProps) {
	const isOneChairCustomMode = mode === "one_chair";
	return (
		<div>
			<span className="text-xs font-semibold text-[var(--ink-muted)] block mb-2">
				Стартовый режим приёма:
			</span>
			{isOneChairCustomMode && (
				<p
					data-testid="clinic-operating-mode-one-chair-note"
					className="text-xs text-[var(--ink-muted)] mb-2 m-0"
				>
					Текущий режим: 1 кресло с командой (не совпадает со стартовыми шаблонами ниже).
				</p>
			)}
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="group" aria-label="Стартовый режим приёма">
				{MODES.map((opt) => {
					const isSelected = mode === opt.value;
					return (
						<DenteButton
							key={opt.value}
							type="button"
							variant="secondary"
							multiline={true}
							aria-pressed={isSelected}
							data-testid={`clinic-operating-mode-${opt.value}`}
							onClick={() => onSelectMode(opt.value)}
							className={`h-auto p-0 rounded-xl text-left overflow-hidden flex-col items-stretch justify-start whitespace-normal transition-colors ${
								isSelected
									? "bg-[var(--primary-soft)] hover:bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)] text-[var(--primary-text)] shadow-xs"
									: "bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
							}`}
						>
							<span className="flex flex-col items-stretch w-full">
								<span
									className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 w-full ${
										isSelected
											? "border-[var(--primary)]/25 bg-transparent"
											: "border-[var(--line)] bg-[var(--paper-soft)]"
									}`}
								>
									<strong
										className={`text-xs font-bold ${
											isSelected ? "text-[var(--primary-text)]" : "text-[var(--ink)]"
										}`}
									>
										{opt.title}
									</strong>
									{isSelected && (
										<span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--paper)] text-[var(--primary-text)] border border-[var(--primary)]/40 shrink-0">
											Выбран
										</span>
									)}
								</span>
								<span
									className={`block px-3.5 py-2.5 text-xs leading-relaxed w-full font-normal ${
										isSelected ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"
									}`}
								>
									{opt.desc}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
