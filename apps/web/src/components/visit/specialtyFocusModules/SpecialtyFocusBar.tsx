import React from "react";
import { ChevronDown, FileText } from "lucide-react";
import { DenteButton } from "../../ui";
import { SpecialtyFocusBarCompact } from "./SpecialtyFocusBarCompact";

export interface SpecialtyFocusOption {
	readonly specialty: string;
	readonly title: string;
	readonly hint?: string | undefined;
}

export interface SpecialtyFocusDoctor {
	readonly fullName?: string | null | undefined;
	readonly id?: string | null | undefined;
}

export interface SpecialtyFocusChair {
	readonly name?: string | null | undefined;
	readonly id?: string | null | undefined;
}

export interface SpecialtyFocusBarProps {
	compact?: boolean | undefined;
	isChildDentition: boolean;
	isSurgery: boolean;
	activeTooth: number | null;
	isProtocolDrawerOpen: boolean;
	setIsProtocolDrawerOpen: (valOrFn: boolean | ((prev: boolean) => boolean)) => void;
	currentSpecialtyLabel: string;
	activeDoctor?: SpecialtyFocusDoctor | null | undefined;
	activeChair?: SpecialtyFocusChair | null | undefined;
	focusOptions: readonly SpecialtyFocusOption[];
	selectedSpecialty: string;
	setSelectedSpecialty?: ((spec: string) => void) | undefined;
	setSelectedProtocolId?: ((id: string | null) => void) | undefined;
}

export function SpecialtyFocusBar({
	compact = false, isChildDentition, isSurgery, activeTooth,
	isProtocolDrawerOpen, setIsProtocolDrawerOpen, currentSpecialtyLabel,
	activeDoctor, activeChair, focusOptions, selectedSpecialty,
	setSelectedSpecialty, setSelectedProtocolId,
}: SpecialtyFocusBarProps) {
	const specialtyName = isChildDentition ? "Детство" : isSurgery ? "Хирургия" : "Терапия";

	if (compact) {
		return (
			<SpecialtyFocusBarCompact
				specialtyName={specialtyName}
				activeTooth={activeTooth}
				isProtocolDrawerOpen={isProtocolDrawerOpen}
				setIsProtocolDrawerOpen={setIsProtocolDrawerOpen}
			/>
		);
	}

	return (
		<section
			data-testid="visit-specialty-focus"
			className="specialty-focus-bar bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] flex items-center justify-between gap-1.5 shrink-0 select-none rounded-lg px-2.5 min-h-[30px] h-[30px] text-xs shadow-2xs"
			aria-label="Фокус специальности приема"
		>
			<div className="flex items-center gap-1.5 min-w-0">
				<span className="text-[11px] font-semibold text-[var(--muted)] shrink-0 hidden sm:inline">Фокус:</span>
				<strong className="font-semibold text-xs text-[var(--ink)] whitespace-nowrap shrink-0">{currentSpecialtyLabel}</strong>
				<span className="text-xs text-[var(--muted)] hidden lg:inline shrink-0">
					({activeDoctor?.fullName?.split(" ")[0] ?? "Врач"} · {activeChair?.name ?? "кресло"})
				</span>
			</div>
			<div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap scrollbar-none">
				{focusOptions.length > 0 && (
					<div
						className="inline-flex items-center p-[2px] rounded-[7px] bg-[var(--paper-soft)] border border-[var(--line-subtle)] gap-[2px] shadow-2xs shrink-0"
						role="tablist"
						aria-label="Направления специализаций"
					>
						{focusOptions.map((option) => {
							const isActive = selectedSpecialty === option.specialty;
							return (
								<DenteButton
									className={`h-6 px-2 rounded-[5px] text-[11px] whitespace-nowrap ${
										isActive ? "bg-[var(--primary)] text-[var(--primary-fg)] font-semibold shadow-xs" : "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/60 font-medium"
									}`}
									type="button"
									variant="ghost"
									size="sm"
									role="tab"
									key={option.specialty}
									aria-selected={isActive}
									onClick={() => {
										if (setSelectedSpecialty) setSelectedSpecialty(option.specialty);
										if (setSelectedProtocolId) setSelectedProtocolId(null);
									}}
									title={option.hint}
								>
									<span>{option.title}</span>
								</DenteButton>
							);
						})}
					</div>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => setIsProtocolDrawerOpen((prev: boolean) => !prev)}
					className="h-6 px-2.5 font-bold hover:border-[var(--teal-border)] hover:text-[var(--teal-text)]"
					leftIcon={<FileText className="w-3 h-3 shrink-0 text-[var(--teal-text)]" />}
					rightIcon={<ChevronDown className={`w-3 h-3 shrink-0 transform transition-transform ${isProtocolDrawerOpen ? "rotate-180" : ""}`} />}
					title="Развернуть специализированный бланк приема"
					data-testid="toggle-specialty-protocol-drawer"
				>
					<span>
						<span className="hidden sm:inline">Бланк: </span>
						{specialtyName}
					</span>
				</DenteButton>
			</div>
		</section>
	);
}
