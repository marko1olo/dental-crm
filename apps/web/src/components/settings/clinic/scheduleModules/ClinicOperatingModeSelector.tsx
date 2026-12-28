import React from "react";
import { DenteButton } from "../../../ui";

interface ClinicOperatingModeSelectorProps {
	mode?: string | undefined;
	onSelectMode: (mode: string) => void;
}

const MODES = [
	{
		value: "solo_doctor",
		title: "Частный кабинет / Соло-врач",
		desc: "1 кресло, субаренда или кабинет без обязательного ассистента",
	},
	{
		value: "small_clinic",
		title: "Стандартная клиника",
		desc: "3–5 кресел, сменные ассистенты и администратор на ресепшене",
	},
] as const;

export function ClinicOperatingModeSelector({
	mode,
	onSelectMode,
}: ClinicOperatingModeSelectorProps) {
	const normalizedMode = mode === "one_chair" ? "solo_doctor" : mode;
	return (
		<div>
			<span className="text-xs font-semibold text-[var(--ink-muted)] block mb-2">
				Режим приёма в клинике:
			</span>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="group" aria-label="Режим приёма в клинике">
				{MODES.map((opt) => {
					const isSelected = normalizedMode === opt.value;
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
