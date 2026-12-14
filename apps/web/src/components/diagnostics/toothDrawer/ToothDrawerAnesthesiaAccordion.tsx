import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { DentalSyringe } from "../../icons/DentalIcons";
import { showToast } from "../../GlobalToast";
import { ToothSomaticStatusBanner } from "./ToothSomaticStatusBanner";
import {
	TOOTH_EXPRESS_ANESTHESIA_OPTIONS,
	type WarmAccordionSection,
	type ToothContextDrawerProps,
} from "./toothDrawerTypes";
import { DenteButton } from "../../ui";

interface ToothDrawerAnesthesiaAccordionProps {
	toothNumber: number;
	patient: ToothContextDrawerProps["patient"];
	activeSection: WarmAccordionSection;
	toggleSection: (section: WarmAccordionSection) => void;
	onInsertToProtocol?: ((text: string) => void) | undefined;
	onApplyAnesthesia?: ToothContextDrawerProps["onApplyAnesthesia"];
}

export const ToothDrawerAnesthesiaAccordion: React.FC<ToothDrawerAnesthesiaAccordionProps> = ({
	toothNumber,
	patient,
	activeSection,
	toggleSection,
	onInsertToProtocol,
	onApplyAnesthesia,
}) => {
	const isExpanded = activeSection === "anesthesia";

	const handleApplyPreset = (preset: (typeof TOOTH_EXPRESS_ANESTHESIA_OPTIONS)[number]) => {
		const diaryText = preset.buildDiaryText(toothNumber);
		onInsertToProtocol?.(diaryText);
		onApplyAnesthesia?.(diaryText);
		showToast(`Анестезия (${preset.title}) внесена в протокол`, "success", 2500);
	};

	return (
		<section className="dente-accordion-item">
			<DenteButton
				variant="ghost"
				size="md"
				multiline
				fullWidth
				onClick={() => toggleSection("anesthesia")}
				className={`dente-accordion-trigger justify-between ${isExpanded ? "expanded" : ""}`}
			>
				<div className="flex items-center justify-between gap-2 w-full min-w-0">
					<div className="trigger-left min-w-0 flex-1">
						<div className="flex items-center gap-2 min-w-0">
							<DentalSyringe size={16} className="shrink-0 text-[var(--primary)]" />
							<span className="trigger-title truncate">2. Экспресс-анестезия</span>
						</div>
						<span className="trigger-summary text-[11px] text-[var(--muted)] font-medium pl-6 block sm:inline sm:pl-2 truncate max-w-full" title="Артикаин • Ультракаин • Скандонест • Септанест">
							Артикаин • Ультракаин • Скандонест • Септанест
						</span>
					</div>
					<div className="trigger-right shrink-0">
						{isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
					</div>
				</div>
			</DenteButton>

			{isExpanded && (
				<div className="dente-accordion-content animate-in p-3 flex flex-col gap-2">
					<ToothSomaticStatusBanner patient={patient} onInsertToProtocol={onInsertToProtocol} />

					<div className="flex items-center justify-between text-xs text-[var(--muted)] px-0.5">
						<span>Выбор анестетика:</span>
						<span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Норма</span>
					</div>

					<div className="flex flex-col gap-1.5" data-testid="tooth-express-anesthesia-list">
						{TOOTH_EXPRESS_ANESTHESIA_OPTIONS.map((preset) => (
							<DenteButton
								key={preset.id}
								variant="secondary"
								size="md"
								multiline
								fullWidth
								onClick={() => handleApplyPreset(preset)}
								className="w-full text-left p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:border-[var(--teal)] hover:bg-[var(--line)]/20 transition-all min-h-[48px] group"
								data-testid={`btn-tooth-anes-${preset.id}`}
								title={`${preset.title} — ${preset.subtitle}`}
							>
								<div className="flex items-center justify-between gap-3 w-full min-w-0">
									<div className="flex items-center gap-2.5 min-w-0">
										<div className={`p-1.5 rounded-lg shrink-0 border ${preset.badgeClass}`}>
											<DentalSyringe className="w-4 h-4" />
										</div>
										<div className="min-w-0">
											<div className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--teal)] transition-colors truncate min-w-0">
												{preset.title}
											</div>
											<div className="text-[11px] text-[var(--muted)] truncate min-w-0 mt-0.5">
												{preset.subtitle}
											</div>
										</div>
									</div>
									<span className="px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 bg-[var(--line)]/50 text-[var(--muted)] group-hover:bg-[var(--teal-surface)] group-hover:text-[var(--primary)] transition-colors">
										{preset.tag}
									</span>
								</div>
							</DenteButton>
						))}
					</div>
				</div>
			)}
		</section>
	);
};
