/**
 * SurgeryHubFooter.tsx — Подвал хирургического хаба у кресла (DENTE CRM).
 * Ровно 1 Primary CTA кнопка (Мандат 8d/8al/8am), телеметрия и печать.
 */

import React from "react";
import { Check, Printer } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import type { SurgeryScenarioConfig } from "../surgeryCatalogData";

export interface SurgeryHubFooterProps {
	readonly scenarioConfig: SurgeryScenarioConfig;
	readonly selectedTeeth: readonly number[];
	readonly toothFdi: number | null;
	readonly livePriceRub?: number | null | undefined;
	readonly activeTab?: "protocol" | "diary" | "passport" | "memo" | undefined;
	readonly isReadyToRecord?: boolean | undefined;
	readonly onPrint: () => void;
	readonly onSave: () => void;
}

export const SurgeryHubFooter: React.FC<SurgeryHubFooterProps> = ({
	scenarioConfig,
	selectedTeeth,
	toothFdi,
	livePriceRub,
	activeTab,
	isReadyToRecord = true,
	onPrint,
	onSave,
}) => {
	const teethCount = selectedTeeth.length || 1;
	const validTeeth = selectedTeeth.filter((t) => Number.isFinite(t) && t > 0);
	const teethSuffix =
		validTeeth.length > 1
			? ` #${validTeeth.join(", #")}`
			: validTeeth.length === 1
				? ` #${validTeeth[0]}`
				: toothFdi !== null && toothFdi > 0
					? ` #${toothFdi}`
					: "";
	const resolvedUnitPriceRub =
		typeof livePriceRub === "number" && Number.isFinite(livePriceRub)
			? livePriceRub
			: isDemoShowcaseMode()
				? scenarioConfig.defaultPriceRub
				: null;
	const totalPriceFormatted =
		resolvedUnitPriceRub !== null
			? `${(resolvedUnitPriceRub * teethCount).toLocaleString("ru-RU")} ₽`
			: "—";
	const printLabelDesktop =
		activeTab === "memo"
			? "Печать памятки"
			: activeTab === "passport"
				? "Распечатать паспорт"
				: "Печать документа";
	const printLabelMobile = activeTab === "memo" ? "Памятка" : "Печать";

	return (
		<footer className="surgery-hub-footer">
			<div className="surgery-hub-footer-telemetry text-xs text-[var(--muted)] min-w-0 flex-1 hidden sm:flex items-center gap-2 flex-wrap">
				<span className="font-semibold text-[var(--ink)]">
					{scenarioConfig.titleRu}
					{teethSuffix}
				</span>
				<span aria-hidden="true">·</span>
				<span>{totalPriceFormatted}</span>
				<span aria-hidden="true">·</span>
				{isReadyToRecord ? (
					<span className="text-[var(--primary-text)] font-medium">Протокол готов к записи</span>
				) : (
					<span className="text-[var(--muted)]">Выберите зуб и параметры для записи</span>
				)}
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
					<span className="hidden sm:inline">{printLabelDesktop}</span>
					<span className="sm:hidden">{printLabelMobile}</span>
				</DenteButton>
				{/* СТРОГО ЕДИНСТВЕННАЯ PRIMARY CTA КНОПКА var(--primary) (Мандат 8d/8al/8am) */}
				<DenteButton
					variant="primary"
					size="md"
					onClick={onSave}
					leftIcon={<Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
					className="surgery-primary-cta"
					data-testid="btn-save-chairside-surgery"
				>
					Зафиксировать операцию
				</DenteButton>
			</div>
		</footer>
	);
};
