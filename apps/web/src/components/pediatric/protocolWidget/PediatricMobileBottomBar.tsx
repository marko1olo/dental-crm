import React from "react";
import { Award, Coins, FileText, Printer } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { PediatricProtocolDefinition } from "./types";

export interface PediatricMobileBottomBarProps {
	readonly currentTooth: number;
	readonly activePreset: PediatricProtocolDefinition;
	readonly diagnosisIcd10: string;
	readonly servicesCount: number;
	readonly onInsertToClinicalNote?: () => void;
	readonly onAddServicesToInvoice: () => void;
	readonly onOpenMemoModal: () => void;
	readonly onOpenDiplomaModal: () => void;
}

export const PediatricMobileBottomBar: React.FC<
	PediatricMobileBottomBarProps
> = ({
	currentTooth,
	activePreset,
	diagnosisIcd10,
	servicesCount,
	onInsertToClinicalNote,
	onAddServicesToInvoice,
	onOpenMemoModal,
	onOpenDiplomaModal,
}) => {
	const handleApply = onInsertToClinicalNote || (() => {});

	return (
		<div
			className="md:hidden fixed bottom-[calc(56px+env(safe-area-inset-bottom,0px))] left-0 right-0 z-[60] max-w-[100vw] overflow-x-clip backdrop-blur-xl bg-[var(--paper-strong)]/95 border-t border-[var(--line)] p-2.5 pb-2 shadow-[0_-4px_24px_rgba(0,0,0,0.22)] flex flex-col gap-1.5"
			data-testid="pediatric-mobile-bottom-bar"
		>
			{/* Верхняя строка мобильного бара: сводка диагноза + зуба */}
			<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] px-0.5">
				<span className="font-bold text-[var(--ink)] truncate">
					Зуб {currentTooth} • {activePreset.shortLabelRu}
				</span>
				<span className="font-mono text-xs font-extrabold text-[var(--primary-text)] shrink-0 ml-2">
					{diagnosisIcd10}
				</span>
			</div>

			{/* Главная кнопка действия (Primary CTA): ровно ОДНА Primary CTA кнопка (высота >= 52px, Мандат 8am/8ze) */}
			<DenteButton
				variant="primary"
				size="lg"
				fullWidth
				onClick={handleApply}
				leftIcon={<FileText className="h-5 w-5 shrink-0 text-[var(--primary-fg)]" />}
				className="rounded-2xl font-extrabold shadow-md select-none"
				data-testid="pediatric-mobile-btn-apply"
				title="Внести протокол в медицинскую карту"
				aria-label="Внести в карту"
			>
				Внести протокол в карту
			</DenteButton>

			{/* Быстрые вторичные действия в зоне большого пальца: плитки >= 44x44px */}
			<div className="grid grid-cols-3 gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onAddServicesToInvoice}
					leftIcon={<Coins className="h-4 w-4 shrink-0 text-[var(--primary-text)]" />}
					className="rounded-xl px-2 text-xs font-bold select-none"
					data-testid="pediatric-mobile-btn-invoice"
					title="Добавить услуги в смету"
				>
					В смету ({servicesCount})
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onOpenMemoModal}
					leftIcon={<Printer className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />}
					className="rounded-xl px-2 text-xs font-bold select-none"
					data-testid="pediatric-mobile-btn-memo"
					title="Печать памятки родителям"
				>
					Памятка
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onOpenDiplomaModal}
					leftIcon={<Award className="h-4 w-4 shrink-0 text-[var(--warning)]" />}
					className="rounded-xl px-2 text-xs font-bold select-none"
					data-testid="pediatric-mobile-btn-diploma"
					title="Печать диплома за храбрость"
				>
					Диплом
				</DenteButton>
			</div>
		</div>
	);
};
