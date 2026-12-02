import React from "react";
import { Check } from "lucide-react";
import type { FranklRating } from "@dental/shared";
import { DenteButton } from "../../ui/DenteButton";
import { FRANKL_EXPRESS_ITEMS } from "./constants";
import type { FranklExpressItem } from "./types";

export interface PediatricBehaviorCardProps {
	readonly franklRating: FranklRating;
	readonly activeFrankl: FranklExpressItem;
	readonly onSelectFrankl: (rating: FranklRating) => void;
}

export const PediatricBehaviorCard: React.FC<PediatricBehaviorCardProps> = ({
	franklRating,
	activeFrankl,
	onSelectFrankl,
}) => {
	return (
		<div className="mb-4">
			<div className="mb-2 flex items-center justify-between gap-2 min-w-0">
				<span className="text-xs font-semibold text-[var(--ink-muted,#64748b)] shrink-0">
					Шкала поведения Франкла (экспресс-выбор):
				</span>
				<span className="text-xs font-medium text-[var(--ink-muted,#64748b)] truncate min-w-0">
					{activeFrankl.clinicalTacticRu}
				</span>
			</div>
			<div
				className="grid grid-cols-2 gap-2 sm:grid-cols-4"
				data-testid="frankl-express-grid"
			>
				{FRANKL_EXPRESS_ITEMS.map((item) => {
					const isCurrent = franklRating === item.rating;
					const ItemIcon = item.icon;
					return (
						<DenteButton
							key={item.rating}
							variant="secondary"
							size="md"
							onClick={() => onSelectFrankl(item.rating)}
							className={`!min-h-[52px] sm:!min-h-[36px] sm:!h-9 max-h-none sm:max-h-9 justify-between rounded-xl px-2.5 py-1 text-left select-none [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between ${
								isCurrent
									? item.activeClass
									: "hover:bg-[var(--paper-soft,#f8fafc)]"
							}`}
							title={`${item.titleRu}: ${item.descriptionRu}`}
							data-testid={`frankl-express-btn-${item.rating}`}
						>
							<span className="flex items-center gap-2 min-w-0">
								<span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] shrink-0">
									<ItemIcon className="h-3.5 w-3.5" />
								</span>
								<span className="min-w-0 flex-1">
									<span className="block text-xs font-extrabold font-mono whitespace-nowrap">
										Рейтинг {item.symbol}
									</span>
									<span className="text-[10px] text-[var(--ink-muted,#64748b)] truncate hidden sm:block">
										{item.rating === 1
											? "Негативное (--)"
											: item.rating === 2
												? "Насторожен (-)"
												: item.rating === 3
													? "Позитивное (+)"
													: "Партнерство (++)"}
									</span>
								</span>
							</span>
							{isCurrent && (
								<Check className="h-4 w-4 shrink-0 text-[var(--success)] ml-1" />
							)}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
