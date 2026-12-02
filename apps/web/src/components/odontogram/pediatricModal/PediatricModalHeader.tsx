import React from "react";
import { Sparkles, X } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
import type { ModalTab } from "./types";

export interface PediatricModalHeaderProps {
	activeTab: ModalTab;
	onTabChange: (tab: ModalTab) => void;
	onClose: () => void;
}

export const PediatricModalHeader: React.FC<PediatricModalHeaderProps> = ({
	activeTab,
	onTabChange,
	onClose,
}) => {
	return (
		<>
			{/* Modal Header */}
			<div className="flex items-start justify-between gap-3 p-4 sm:p-6 sm:px-8 border-b border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] bg-[var(--odontogram-surface,var(--paper-soft,#f8fafc))] shrink-0">
				<div className="flex items-center gap-3 min-w-0">
					<div className="flex items-center justify-center w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-[var(--teal-surface,rgba(20,184,166,0.12))] text-[var(--primary-text,var(--primary))] border border-[var(--primary)]/25 shrink-0 shadow-inner">
						<Sparkles className="w-5 h-5 sm:w-6 sm:h-6" />
					</div>
					<div className="min-w-0">
						<h2
							id="pediatric-modal-title"
							className="text-sm sm:text-lg lg:text-xl font-black tracking-tight text-[var(--odontogram-ink,var(--ink,#0f172a))] whitespace-normal break-words"
						>
							Детский и сменный прикус: сроки смены и Cariogram
						</h2>
						<p className="text-xs sm:text-sm text-[var(--odontogram-ink-muted,var(--muted,#64748b))] font-medium mt-0.5 whitespace-normal break-words">
							Физиологическая резорбция корней (0–100%), эксфолиация и оценка кариесогенного риска по Douglas Bratthall (ВОЗ)
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="!px-2 shrink-0"
					aria-label="Закрыть модальное окно"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>

			{/* Navigation Tabs */}
			<div className="px-3 sm:px-4 py-1.5 border-b border-[var(--odontogram-border-subtle,var(--line,#e2e8f0))] bg-[var(--odontogram-surface,var(--paper-soft,#f8fafc))] shrink-0 w-full overflow-x-auto no-scrollbar">
				<DenteSegmented<ModalTab>
					size="sm"
					value={activeTab}
					onChange={onTabChange}
					ariaLabel="Разделы детского прикуса"
					options={[
						{
							value: "timeline",
							label: "Сроки смены (6–12 лет)",
							shortLabel: "Сроки смены",
						},
						{
							value: "cariogram",
							label: "Cariogram (Риск кариеса)",
							shortLabel: "Cariogram",
						},
						{
							value: "resorption",
							label: "Резорбция корней (0–100%)",
							shortLabel: "Резорбция",
						},
						{
							value: "frankl",
							label: "Шкала Frankl",
						},
					]}
				/>
			</div>
		</>
	);
};
