import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import {
	type FranklRating,
	FRANKL_RATINGS,
	FRANKL_SCALE_DEFINITIONS,
	getFranklVectorIcon,
} from "./franklTypes";

interface FranklCompactToolbarProps {
	readonly rating: FranklRating;
	readonly readOnly?: boolean | undefined;
	readonly onChange?: ((rating: FranklRating) => void) | undefined;
	readonly onQuickSelect?: ((rating: FranklRating, note?: string) => void) | undefined;
	readonly className?: string | undefined;
}

export const FranklCompactToolbar: React.FC<FranklCompactToolbarProps> = ({
	rating,
	readOnly = false,
	onChange,
	onQuickSelect,
	className = "",
}) => {
	return (
		<div
			role="toolbar"
			aria-label="Шкала поведения Франкла"
			className={`inline-flex items-center gap-1 p-0.5 sm:p-1 rounded-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] min-h-[44px] sm:min-h-[36px] sm:h-9 select-none shrink-0 ${className}`.trim()}
			data-testid="frankl-compact-toolbar"
		>
			<span className="text-xs font-semibold text-[var(--ink-muted,#64748b)] px-1.5 hidden md:inline shrink-0">
				Франкл:
			</span>
			{FRANKL_RATINGS.map((r) => {
				const def = FRANKL_SCALE_DEFINITIONS[r];
				const isSelected = rating === r;
				const RatingIcon = getFranklVectorIcon(r);
				return (
					<DenteButton
						key={r}
						variant="ghost"
						size="sm"
						onClick={() => {
							if (!readOnly) {
								onChange?.(r);
								onQuickSelect?.(r);
							}
						}}
						className={`px-2.5 sm:px-2 font-bold font-mono select-none ${
							isSelected
								? "shadow-xs ring-1 ring-black/10 dark:ring-white/10"
								: "opacity-75 hover:opacity-100 border-transparent"
						}`}
						style={{
							backgroundColor: isSelected ? def.badgeBg : undefined,
							borderColor: isSelected ? def.badgeBorder : "transparent",
							color: isSelected ? def.badgeColor : undefined,
						}}
						title={`${def.symbol} — ${def.nameRu}: ${def.descriptionRu}`}
						data-testid={`btn-frankl-${r}`}
					>
						<span data-testid={`frankl-toolbar-btn-${r}`} className="contents">
							<RatingIcon className="w-3.5 h-3.5 shrink-0" />
							<span>{def.symbol}</span>
							{isSelected && <Check className="w-3 h-3 shrink-0 ml-0.5" />}
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
};
