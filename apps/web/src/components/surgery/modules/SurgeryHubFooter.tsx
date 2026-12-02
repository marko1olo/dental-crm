/**
 * SurgeryHubFooter.tsx — Подвал хирургического хаба у кресла (DENTE CRM).
 * Ровно 1 Primary CTA кнопка (Мандат 8d/8al/8am), телеметрия и печать.
 */

import React from "react";
import { Printer } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { SurgeryScenarioConfig } from "../surgeryCatalogData";

export interface SurgeryHubFooterProps {
	readonly scenarioConfig: SurgeryScenarioConfig;
	readonly selectedTeeth: readonly number[];
	readonly toothFdi: number;
	readonly onPrint: () => void;
	readonly onSave: () => void;
}

export const SurgeryHubFooter: React.FC<SurgeryHubFooterProps> = ({
	scenarioConfig,
	selectedTeeth,
	toothFdi,
	onPrint,
	onSave,
}) => {
	const teethCount = selectedTeeth.length || 1;
	const teethLabel = selectedTeeth.length > 1 ? selectedTeeth.join(", #") : String(toothFdi);
	const totalPriceFormatted = (scenarioConfig.defaultPriceRub * teethCount).toLocaleString("ru-RU");

	return (
		<footer className="surgery-hub-footer">
			<div className="surgery-hub-footer-telemetry text-xs text-[var(--muted)] min-w-0 flex-1 hidden sm:flex items-center gap-2 flex-wrap">
				<span className="font-semibold text-[var(--ink)]">
					{scenarioConfig.titleRu} #{teethLabel}
				</span>
				<span>|</span>
				<span>{totalPriceFormatted} ₽</span>
				<span>|</span>
				<span className="text-[var(--primary)] font-medium">Протокол готов к записи</span>
			</div>
			<div className="surgery-hub-footer-buttons flex items-center gap-2.5 w-full sm:w-auto justify-end">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onPrint}
					leftIcon={<Printer size={15} className="shrink-0" />}
					className="secondary-btn rounded-xl text-xs font-semibold"
					data-testid="btn-print-surgery-hub-footer"
				>
					<span className="hidden sm:inline">Печать документа</span>
					<span className="sm:hidden">Печать</span>
				</DenteButton>
				{/* СТРОГО ЕДИНСТВЕННАЯ PRIMARY CTA КНОПКА var(--primary) (Мандат 8d/8al/8am) */}
				<DenteButton
					variant="primary"
					size="md"
					onClick={onSave}
					className="surgery-primary-cta"
					data-testid="btn-save-chairside-surgery"
				>
					<span className="hidden sm:inline">✓ Зафиксировать операцию и внести в карту приёма</span>
					<span className="sm:hidden">✓ Зафиксировать операцию</span>
				</DenteButton>
			</div>
		</footer>
	);
};
