import React from "react";
import { Activity, Sparkles, Sliders } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface VisitSurgeryHeaderProps {
	readonly effectiveTooth: number | null;
	readonly isSterileGloveMode: boolean;
	readonly onToggleSterileMode: () => void;
	readonly onOpenImplantModal: () => void;
}

export const VisitSurgeryHeader: React.FC<VisitSurgeryHeaderProps> = ({
	effectiveTooth,
	isSterileGloveMode,
	onToggleSterileMode,
	onOpenImplantModal,
}) => {
	return (
		<header className="visit-surgery-header">
			<div className="flex items-center gap-3">
				<div className="w-10 h-10 rounded-xl bg-[var(--paper-soft)] text-[var(--primary)] flex items-center justify-center border border-[var(--line)] shrink-0">
					<Activity size={22} />
				</div>
				<div>
					<h3 className="text-base font-semibold text-[var(--ink)] flex items-center gap-2">
						<span>Хирургический протокол и имплантологический кокпит</span>
						{effectiveTooth !== null && (
							<span className="text-xs px-2.5 py-0.5 rounded-lg font-medium bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--line)]">
								{`Зуб #${effectiveTooth}`}
							</span>
						)}
					</h3>
					<p className="text-xs text-[var(--muted)]">
						Клинические протоколы хирургического приёма
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant={isSterileGloveMode ? "primary" : "secondary"}
					size="sm"
					onClick={onToggleSterileMode}
					className="visit-surgery-btn-action text-xs"
					title="Переключить режим крупных кнопок для работы в стерильных перчатках"
					data-testid="btn-toggle-visit-sterile-mode"
					leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
				>
					<span>{isSterileGloveMode ? "Стерильный режим" : "Обычный режим"}</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenImplantModal}
					className="visit-surgery-btn-action text-xs hover:border-[var(--primary)]"
					data-testid="btn-open-implant-passport-modal"
					leftIcon={<Sliders className="w-4 h-4 shrink-0" />}
				>
					<span>Паспорт имплантата</span>
				</DenteButton>
			</div>
		</header>
	);
};
