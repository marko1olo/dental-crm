import React from "react";
import {
	Camera,
	Clock,
	Scissors,
	Shield,
	Sparkles,
	Stethoscope,
	Syringe,
	Zap,
} from "lucide-react";
import { money } from "../../AppHelpers";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import {
	resolveExpressServicesAgainstCatalog,
	type ChairsideExpressService,
} from "./completedServicesPlan";
import { DenteButton } from "../ui";

export function getExpressIcon(id: string) {
	switch (id) {
		case "intraoral_xray":
			return <Camera className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "local_anesthesia_articaine":
		case "conduction_anesthesia":
			return <Syringe className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "consultation_inspection":
			return <Stethoscope className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "cofferdam_isolation":
			return <Shield className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "suture_removal":
			return <Scissors className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "temp_filling":
			return <Clock className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "dental_deposits_removal_1_tooth":
			return <Sparkles className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		case "optg_panoramic":
			return <Camera className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
		default:
			return <Zap className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />;
	}
}

export interface ChairsideExpressGridProps {
	selectedTooth: string | null;
	onAddExpressService: (service: ChairsideExpressService) => void;
	catalog?: readonly unknown[] | undefined;
	isDemoMode?: boolean | undefined;
}

export const ChairsideExpressGrid: React.FC<ChairsideExpressGridProps> = ({
	selectedTooth,
	onAddExpressService,
	catalog,
	isDemoMode,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const effectiveCatalog =
		Array.isArray(catalog) && catalog.length > 0
			? catalog
			: Array.isArray(appLogic?.dashboard?.serviceCatalog)
				? appLogic.dashboard.serviceCatalog
				: [];
	const expressServices = React.useMemo(
		() =>
			resolveExpressServicesAgainstCatalog(
				effectiveCatalog,
				isDemoMode !== undefined ? { isDemoMode } : undefined,
			),
		[effectiveCatalog, isDemoMode],
	);

	return (
		<div className="mb-3 p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
			<div className="flex items-center justify-between gap-2 mb-2">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Zap className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					Экспресс-услуги у кресла:
				</span>
				<span className="text-[11px] text-[var(--ink-muted)]">
					{selectedTooth
						? `привязка к зубу ${selectedTooth}`
						: "без привязки к зубу"}
				</span>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
				{expressServices.map((s) => {
					const isUnpriced = s.requiresManualPricing || s.priceRub === null;
					const priceLabel = isUnpriced ? "цена не указана" : money(s.priceRub);
					return (
						<DenteButton
							key={s.id}
							type="button"
							variant="secondary"
							size="md"
							multiline
							onClick={() => onAddExpressService(s)}
							className="flex-col items-stretch justify-between h-auto p-2 rounded-md hover:border-[var(--primary)] hover:bg-[var(--paper-soft)] text-left group min-h-[48px]"
							title={`${s.title} (${priceLabel})${selectedTooth ? ` (зуб ${selectedTooth})` : ""}`}
						>
							<div className="w-full flex items-start justify-between gap-1.5">
								<div className="flex items-center gap-1.5 flex-1 min-w-0">
									{getExpressIcon(s.id)}
									<div className="flex flex-col min-w-0">
										<span className="text-xs font-medium text-[var(--ink)] group-hover:text-[var(--primary-text)] truncate">
											{s.title}
										</span>
										{s.code804n ? (
											<span className="text-[10px] text-[var(--ink-muted)] font-mono">
												{s.code804n}
											</span>
										) : null}
									</div>
								</div>
								<span
									className={`dente-money text-xs font-bold font-sans tabular-nums shrink-0 ${
										isUnpriced ? "text-[var(--muted)]" : "text-[var(--ink)]"
									}`}
									aria-label={isUnpriced ? "Цена не задана" : undefined}
									title={isUnpriced ? "Цена не задана в прейскуранте — можно указать в счёте" : undefined}
								>
									{isUnpriced ? "—" : money(s.priceRub)}
								</span>
							</div>
							{selectedTooth ? (
								<div className="w-full flex items-center justify-end mt-1 text-[10px] text-[var(--ink-muted)]">
									<span className="text-[var(--primary-text)] font-medium">
										+ зуб {selectedTooth}
									</span>
								</div>
							) : null}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
