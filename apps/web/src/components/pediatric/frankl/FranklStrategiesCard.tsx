import React from "react";
import { Check, Heart, Info, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import {
	type FranklRating,
	type FranklRatingDefinition,
	getFranklVectorIcon,
} from "./franklTypes";
import { FranklRatingButtonsGrid } from "./FranklRatingButtonsGrid";
import { FranklManagementStrategiesAccordion } from "./FranklManagementStrategiesAccordion";

interface FranklStrategiesCardProps {
	readonly rating: FranklRating;
	readonly activeDef: FranklRatingDefinition;
	readonly readOnly?: boolean | undefined;
	readonly showStrategies?: boolean | undefined;
	readonly onChange?: ((rating: FranklRating) => void) | undefined;
	readonly onQuickSelect?: ((rating: FranklRating, note?: string) => void) | undefined;
	readonly className?: string | undefined;
}

export const FranklStrategiesCard: React.FC<FranklStrategiesCardProps> = ({
	rating,
	activeDef,
	readOnly = false,
	showStrategies = true,
	onChange,
	onQuickSelect,
	className = "",
}) => {
	const ActiveIcon = getFranklVectorIcon(rating);

	return (
		<div
			className={`frankl-behavior-card p-4 sm:p-5 rounded-2xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] space-y-4 ${className}`.trim()}
			data-testid="frankl-behavior-card"
			data-rating={rating}
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<Heart className="w-4 h-4 text-[var(--danger,#ef4444)] shrink-0" />
						<span className="text-xs sm:text-sm font-bold text-[var(--muted,#64748b)] truncate">
							Шкала поведения Франкла (Frankl Scale)
						</span>
					</div>
					<h3 className="text-sm sm:text-base font-extrabold text-[var(--ink,#0f172a)] truncate">
						Психоэмоциональный статус ребенка на приеме
					</h3>
				</div>

				<div
					className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black border shadow-xs shrink-0"
					style={{
						backgroundColor: activeDef.badgeBg,
						color: activeDef.badgeColor,
						borderColor: activeDef.badgeBorder,
					}}
				>
					<ActiveIcon className="w-4 h-4 shrink-0" />
					<span>{activeDef.nameRu}</span>
				</div>
			</div>

			{!readOnly && (
				<DenteButton
					variant="secondary"
					size="lg"
					fullWidth
					onClick={() => {
						onChange?.(4);
						onQuickSelect?.(4, "Пресет: Поведение позитивное (Frankl 4/4), адаптация успешна, лечение без удержания");
					}}
					className={`!h-auto min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl justify-between gap-2 font-bold text-xs sm:text-sm select-none whitespace-normal [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between [&>span]:gap-2 ${
						rating === 4
							? "bg-[var(--success-soft)] border-[var(--success-line,var(--success))] text-[var(--success-ink,var(--success))] shadow-xs ring-2 ring-[var(--success)]/20"
							: "hover:border-[var(--primary)]"
					}`}
					title="Пресет: Поведение позитивное (Frankl 4/4), адаптация успешна, лечение без удержания"
					data-testid="frankl-one-click-btn"
				>
					<span className="flex items-center gap-2 text-left min-w-0">
						<Zap className="w-4 h-4 text-[var(--success)] shrink-0" />
						<span className="truncate sm:whitespace-normal">
							Поведение позитивное (Frankl 4/4): адаптация успешна, лечение без удержания
						</span>
					</span>
					{rating === 4 ? (
						<span className="inline-flex items-center gap-1 text-xs font-black text-[var(--success-ink,var(--success))] shrink-0 bg-[var(--success-soft)] px-2 py-0.5 rounded-md border border-[var(--success-line,var(--success))]">
							<Check className="w-3.5 h-3.5 text-[var(--success)]" />
							Применено
						</span>
					) : (
						<span className="text-xs text-[var(--ink-muted,#64748b)] font-medium shrink-0">Выбрать</span>
					)}
				</DenteButton>
			)}

			{!readOnly && <FranklRatingButtonsGrid rating={rating} onChange={onChange} />}

			<div className="p-3.5 rounded-xl bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] space-y-1.5 shadow-xs">
				<div className="flex items-start gap-2 text-xs sm:text-sm text-[var(--ink,#0f172a)] font-medium min-w-0">
					<Info className="w-4 h-4 text-[var(--primary,#0d9488)] shrink-0 mt-0.5" />
					<div className="min-w-0">
						<strong className="font-bold text-[var(--ink,#0f172a)]">Клиническая картина: </strong>
						<span>{activeDef.clinicalSignsRu}</span>
					</div>
				</div>
			</div>

			{showStrategies && (
				<FranklManagementStrategiesAccordion strategies={activeDef.managementStrategiesRu} />
			)}
		</div>
	);
};
