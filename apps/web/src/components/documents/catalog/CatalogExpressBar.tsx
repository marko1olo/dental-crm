import { Printer, Receipt } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface CatalogExpressBarProps {
	onFastPrintPrimaryIntake: () => void;
	onOpenTax: () => void;
}

export function CatalogExpressBar({
	onFastPrintPrimaryIntake,
	onOpenTax,
}: CatalogExpressBarProps): React.JSX.Element {
	return (
		<div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/5 flex-wrap">
			<div className="flex items-center gap-2">
				<span className="font-bold text-xs text-[var(--primary)]">
					Экспресс-оформление пациента:
				</span>
				<span className="text-xs text-[var(--ink-muted)]">
					Формирование комплекта для ручной или электронной подписи без лишних
					переходов
				</span>
			</div>
			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="btn-fast-print-intake-package-instant"
					onClick={onFastPrintPrimaryIntake}
					className="border-[var(--primary)] text-[var(--primary)]"
					title="Распечатать сразу весь пакет первичного приёма: Договор, ИДС и Согласие на обработку персданных"
					leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
				>
					Печать первичного пакета документов
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="btn-catalog-open-tax-quick"
					onClick={onOpenTax}
					title="Справка об оплате медицинских услуг для налогового вычета (13% НДФЛ)"
					leftIcon={<Receipt className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />}
				>
					Справка для налогового вычета (13% НДФЛ)
				</DenteButton>
			</div>
		</div>
	);
}
