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
	return (
		<div>
			<span className="text-xs font-semibold text-[var(--ink-muted)] block mb-2">
				Режим приёма в клинике:
			</span>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				{MODES.map((opt) => {
					const isSelected = mode === opt.value;
					return (
						<DenteButton
							key={opt.value}
							type="button"
							variant="secondary"
							multiline={true}
							onClick={() => onSelectMode(opt.value)}
							className={`h-auto p-0 rounded-xl text-left overflow-hidden flex-col items-stretch justify-start whitespace-normal ${
								isSelected
									? "bg-[var(--paper)] border-2 border-[var(--primary)] text-[var(--ink)] shadow-xs"
									: "bg-[var(--paper)] border-[var(--line)] text-[var(--ink-muted)] hover:border-[var(--line-strong)]"
							}`}
							style={
								isSelected
									? { borderColor: "var(--primary)", borderWidth: "2px" }
									: undefined
							}
						>
							<span className="flex flex-col items-stretch w-full">
								<span className="px-3.5 py-2.5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 w-full">
									<strong className="text-xs font-bold text-[var(--ink)]">{opt.title}</strong>
									{isSelected && (
										<span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--primary)]/10 text-[var(--primary-text)] border border-[var(--primary)]/20 shrink-0">
											Активен
										</span>
									)}
								</span>
								<span className="block px-3.5 py-2.5 text-xs text-[var(--ink-muted)] leading-relaxed w-full font-normal">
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
