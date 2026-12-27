import React from "react";
import { Plus } from "lucide-react";
import type { CatalogServiceLookupItem } from "../treatmentPlanPricingEngine";
import { DenteButton } from "../../ui/DenteButton";

export interface SplitCatalogServiceRowProps {
	readonly service: CatalogServiceLookupItem;
	readonly inStageCount: number;
	readonly onAddService: (service: CatalogServiceLookupItem) => void;
}

export const SplitCatalogServiceRow: React.FC<SplitCatalogServiceRowProps> = ({
	service,
	inStageCount,
	onAddService,
}) => {
	const itemCode = service.serviceCode || service.code || service.order804nCode || service.id;

	return (
		<div
			onClick={() => onAddService(service)}
			className="split-service-row"
			data-testid={`split-catalog-service-${service.id}`}
			role="button"
			tabIndex={0}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onAddService(service);
				}
			}}
		>
			<div className="split-service-meta">
				<div className="split-service-badges">
					<span className="split-service-code font-mono">
						{itemCode}
					</span>
					{inStageCount > 0 && (
						<span className="split-service-in-stage-badge" title="Уже добавлено в текущий этап">
							в этапе: {inStageCount}
						</span>
					)}
				</div>
				<div className="split-service-name">
					{service.title}
				</div>
			</div>
			<div className="split-service-action-wrap">
				<span className="split-service-price dente-money font-sans tabular-nums">
					{(service.basePriceRub || 0).toLocaleString("ru-RU")} ₽
				</span>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={(e) => {
						e.stopPropagation();
						onAddService(service);
					}}
					className="split-service-add-btn sm:!h-7 sm:!w-7 !px-0"
					title={`Добавить «${service.title}» в активный этап`}
					aria-label={`Добавить «${service.title}»`}
					data-testid={`quick-add-${service.id}`}
					leftIcon={<Plus className="w-3.5 h-3.5" />}
				/>
			</div>
		</div>
	);
};
