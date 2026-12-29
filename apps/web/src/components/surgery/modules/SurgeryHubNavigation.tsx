/**
 * SurgeryHubNavigation.tsx — Навигация по сценариям и табам хирургического хаба (DENTE CRM).
 * Мандаты 8d, 8am, 8ze.
 */

import React from "react";
import { Award, FileText, MessageSquare, Stethoscope } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	SURGERY_SCENARIOS,
	type SurgeryScenarioType,
} from "../surgeryCatalogData";
import type { SurgeryPricelistEntry } from "../surgeryHubApi";

export type SurgeryHubTab = "protocol" | "diary" | "passport" | "memo";

export interface SurgeryHubNavigationProps {
	readonly activeScenario: SurgeryScenarioType;
	readonly onSelectScenario: (scen: SurgeryScenarioType) => void;
	readonly activeTab: SurgeryHubTab;
	readonly onSelectTab: (tab: SurgeryHubTab) => void;
	readonly livePricelistMap?: ReadonlyMap<string, SurgeryPricelistEntry> | undefined;
}

const SURGERY_SCENARIO_ORDER: readonly SurgeryScenarioType[] = [
	"extraction",
	"resection_periostotomy",
	"sinus_gbr",
	"implant",
];

export const SurgeryHubNavigation: React.FC<SurgeryHubNavigationProps> = ({
	activeScenario,
	onSelectScenario,
	activeTab,
	onSelectTab,
	livePricelistMap,
}) => {
	const scenarioKeys = SURGERY_SCENARIO_ORDER;
	const isDemo = isDemoShowcaseMode();

	return (
		<>
			<nav className="surgery-hub-scenarios-nav" role="region" aria-label="Хирургические сценарии">
				{scenarioKeys.map((scenKey) => {
					const sc = SURGERY_SCENARIOS[scenKey];
					const livePrice = livePricelistMap?.get(sc.serviceCode)?.priceRub;
					const displayPrice =
						typeof livePrice === "number" && Number.isFinite(livePrice)
							? livePrice
							: isDemo
								? sc.defaultPriceRub
								: null;
					return (
						<DenteButton
							key={scenKey}
							variant="ghost"
							size="sm"
							onClick={() => onSelectScenario(scenKey)}
							className={`surgery-scenario-chip ${activeScenario === scenKey ? "active" : ""}`}
							data-testid={`scenario-chip-${scenKey}`}
						>
							<span className="block text-xs font-bold leading-tight w-full">{sc.titleRu}</span>
							<span className="block text-[11px] text-[var(--muted)] leading-tight w-full">
								{displayPrice !== null ? `${displayPrice.toLocaleString("ru-RU")} ₽` : "—"}
							</span>
						</DenteButton>
					);
				})}
			</nav>

			<nav className="surgery-hub-tabs-nav" role="tablist">
				<DenteButton
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={activeTab === "protocol"}
					onClick={() => onSelectTab("protocol")}
					leftIcon={<Stethoscope size={14} className="shrink-0" />}
					className={`surgery-hub-tab-btn ${activeTab === "protocol" ? "active" : ""}`}
					data-testid="tab-surgery-protocol"
				>
					<span className="hidden sm:inline">1. Протокол и параметры</span>
					<span className="sm:hidden">1. Протокол</span>
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={activeTab === "diary"}
					onClick={() => onSelectTab("diary")}
					leftIcon={<FileText size={14} className="shrink-0" />}
					className={`surgery-hub-tab-btn ${activeTab === "diary" ? "active" : ""}`}
					data-testid="tab-surgery-diary"
				>
					<span className="hidden sm:inline">2. Медицинская карта приёма</span>
					<span className="sm:hidden">2. Карта</span>
				</DenteButton>
				{activeScenario === "implant" && (
					<DenteButton
						variant="ghost"
						size="sm"
						role="tab"
						aria-selected={activeTab === "passport"}
						aria-label="3. Паспорт имплантата"
						onClick={() => onSelectTab("passport")}
						leftIcon={<Award size={14} className="shrink-0" />}
						className={`surgery-hub-tab-btn ${activeTab === "passport" ? "active" : ""}`}
						data-testid="tab-surgery-passport"
					>
						<span className="hidden sm:inline" aria-hidden="true">3. Паспорт имплантата</span>
						<span className="sm:hidden" aria-hidden="true">3. Паспорт</span>
					</DenteButton>
				)}
				<DenteButton
					variant="ghost"
					size="sm"
					role="tab"
					aria-selected={activeTab === "memo"}
					onClick={() => onSelectTab("memo")}
					leftIcon={<MessageSquare size={14} className="shrink-0" />}
					className={`surgery-hub-tab-btn ${activeTab === "memo" ? "active" : ""}`}
					data-testid="tab-surgery-memo"
				>
					<span className="hidden sm:inline">
						{activeScenario === "implant" ? "4. Памятка пациенту" : "3. Памятка пациенту"}
					</span>
					<span className="sm:hidden">
						{activeScenario === "implant" ? "4. Памятка" : "3. Памятка"}
					</span>
				</DenteButton>
			</nav>
		</>
	);
};
