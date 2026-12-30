import React from "react";
import { Award, ChevronDown, ChevronUp, Sparkles, Zap } from "lucide-react";
import { ToothDeciduous } from "../../icons/DentalIcons";
import { DenteButton } from "../../ui/DenteButton";
import type { FranklExpressItem } from "./types";

export * from "./PediatricProtocolDesktopActionBar";

export interface PediatricProtocolTopBarProps {
	readonly currentTooth: number;
	readonly anatomicalToothName: string;
	readonly activeFrankl: FranklExpressItem;
	readonly showDetailsAccordion: boolean;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onApplyAdaptationVisit: () => void;
	readonly onOpenDiplomaModal: () => void;
	readonly onCycleFrankl: () => void;
	readonly onToggleDetailsAccordion: () => void;
}

export const PediatricProtocolTopBar: React.FC<PediatricProtocolTopBarProps> = ({
	currentTooth, anatomicalToothName, activeFrankl, showDetailsAccordion,
	onApplyPhysiologicalNorm, onApplyAdaptationVisit, onOpenDiplomaModal,
	onCycleFrankl, onToggleDetailsAccordion,
}) => {
	const compactAnatomicalName = React.useMemo(() => (
		anatomicalToothName.replace("Верхний правый ", "В/П ").replace("Верхний левый ", "В/Л ")
			.replace("Нижний левый ", "Н/Л ").replace("Нижний правый ", "Н/П ")
			.replace("первый постоянный моляр", "1-й моляр").replace("второй постоянный моляр", "2-й моляр")
			.replace("первый моляр", "1-й моляр").replace("второй моляр", "2-й моляр")
			.replace("центральный резец", "центр. резец").replace("боковой резец", "бок. резец")
	), [anatomicalToothName]);

	return (
		<div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5 min-h-[36px]">
			<div className="flex items-center gap-2 min-w-0">
				<div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] shrink-0">
					<ToothDeciduous className="h-4 w-4" />
				</div>
				<div className="flex items-center gap-1.5 min-w-0">
					<span className="text-xs font-semibold text-[var(--ink-muted)] hidden sm:inline shrink-0">
						Детский приём у кресла:
					</span>
					<span className="inline-flex items-center gap-1 rounded-md bg-[var(--teal-surface)] border border-[var(--teal-border)] px-2 py-0.5 text-xs font-mono font-bold text-[var(--primary-text)] shrink-0">
						Зуб {currentTooth}
					</span>
					<h2 className="text-xs sm:text-base font-extrabold text-[var(--ink)] truncate">
						<span className="sm:hidden">{compactAnatomicalName}</span>
						<span className="hidden sm:inline">{anatomicalToothName}</span>
					</h2>
				</div>
			</div>

			<div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0 overflow-x-auto no-scrollbar max-w-full py-0.5 snap-x snap-mandatory pr-3">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onApplyPhysiologicalNorm}
					leftIcon={<Zap className="h-3.5 w-3.5 text-[var(--success-ink)] shrink-0" />}
					className="min-h-[48px] sm:min-h-[32px] sm:h-8 border-[var(--success-line)] bg-[var(--success-soft)] text-[var(--success-ink)] hover:opacity-90 snap-start"
					title="Временный прикус интактен / физиологическая стираемость / тремы и диастемы"
					data-testid="pediatric-one-click-norm-btn"
				>
					<span className="hidden sm:inline">Норма прикуса</span>
					<span className="sm:hidden">Норма</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onApplyAdaptationVisit}
					leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--primary-text)] shrink-0" />}
					className="min-h-[48px] sm:min-h-[32px] sm:h-8 bg-[var(--paper-soft)] hover:bg-[var(--paper)]"
					title="Адаптационный визит без сверления (Tell-Show-Do, игра, подарок)"
					data-testid="pediatric-one-click-adaptation-btn"
				>
					Адаптация
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenDiplomaModal}
					leftIcon={<Award className="h-3.5 w-3.5 text-[var(--warning-ink)] shrink-0" />}
					className="min-h-[48px] sm:min-h-[32px] sm:h-8 border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] hover:opacity-90"
					title="Диплом за храбрость маленькому пациенту (печать грамоты)"
					data-testid="pediatric-toolbar-diploma-btn"
				>
					<span className="hidden sm:inline">Диплом за храбрость</span>
					<span className="sm:hidden">Диплом</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onCycleFrankl}
					leftIcon={<activeFrankl.icon className="h-3.5 w-3.5 shrink-0" />}
					className={`min-h-[48px] sm:min-h-[32px] sm:h-8 font-bold ${activeFrankl.badgeClass}`}
					title={`Шкала Франкла: ${activeFrankl.titleRu}. Нажмите для быстрой смены`}
					data-testid="frankl-status-indicator"
				>
					<span className="font-mono">Франкл {activeFrankl.symbol}</span>
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onToggleDetailsAccordion}
					rightIcon={showDetailsAccordion ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
					className="min-h-[48px] sm:min-h-[32px] sm:h-8 bg-[var(--paper-soft)] hover:bg-[var(--paper)] font-semibold"
					title="Показать / скрыть подробности протокола"
					data-testid="pediatric-details-accordion-btn"
				>
					<span className="hidden md:inline">Параметры</span>
				</DenteButton>
			</div>
		</div>
	);
};
