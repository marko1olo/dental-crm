import { Receipt } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface CatalogExpressBarProps {
	onFastPrintPrimaryIntake: () => void;
	onOpenTax: () => void;
}

export function CatalogExpressBar({
	onOpenTax,
}: CatalogExpressBarProps): React.JSX.Element {
	return (
		<div className="flex items-center justify-between gap-2 py-1 flex-wrap">
			<span className="text-xs text-[var(--ink-muted)]">
				Выберите готовый шаблон для оформления или печати
			</span>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="btn-catalog-open-tax-quick"
				onClick={onOpenTax}
				title="Справка об оплате медицинских услуг для налогового вычета (13% НДФЛ)"
				leftIcon={<Receipt className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />}
			>
				Справка для налогового вычета (13% НДФЛ)
			</DenteButton>
		</div>
	);
}
