import React from "react";
import { Boxes, ChevronDown, Search, Tag, Zap } from "lucide-react";
import type { ServiceCatalogItem } from "@dental/shared";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import {
	type ClinicalServiceBundle,
	CompletedServicesChecklist,
} from "../CompletedServicesChecklist";
import { resolveClinicalServiceBundlesAgainstCatalog } from "../clinicalServiceBundles";
import { VisitServiceBillingWidget } from "../VisitServiceBillingWidget";
import { appendClinicalText, type EmkSectionProps } from "./EmkTypes";
import { showToast } from "../../GlobalToast";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";

type LiveCatalogItemLike = ServiceCatalogItem & {
	code804n?: string;
	priceRub?: number;
};

export interface EmkServicesSectionProps extends EmkSectionProps {
	visitId?: string | undefined;
	onOpenPriceSearchModal?: (() => void) | undefined;
	activePatient?: {
		id?: string | undefined;
		fullName?: string | undefined;
		phone?: string | null | undefined;
		balanceRub?: number | undefined;
		[key: string]: unknown;
	} | null | undefined;
	activeDoctorName?: string | undefined;
	clinicLegalName?: string | undefined;
}

const BASE_QUICK_PRICE_SERVICES = [
	{ id: "srv-cons", title: "Консультация врача-стоматолога", shortLabel: "Консультация", basePriceRub: 1500, code804n: "B01.065.001" },
	{ id: "srv-caries", title: "Лечение кариеса с постановкой световой пломбы", shortLabel: "Кариес (пломба)", basePriceRub: 4500, code804n: "A16.07.002" },
	{ id: "srv-anes", title: "Анестезия инфильтрационная / проводниковая", shortLabel: "Анестезия", basePriceRub: 800, code804n: "B01.003.004.005" },
	{ id: "srv-hygiene", title: "Комплексная профессиональная гигиена (ультразвук и воздушно-абразивная чистка)", shortLabel: "Профгигиена", basePriceRub: 5500, code804n: "A16.07.051" },
	{ id: "srv-xray", title: "Внутриротовая прицельная радиовизиография", shortLabel: "Снимок (визиограф)", basePriceRub: 600, code804n: "A06.07.003" },
	{ id: "srv-optg", title: "Панорамная томография (ОПТГ)", shortLabel: "ОПТГ", basePriceRub: 1800, code804n: "A06.07.004" },
] as const;

export function EmkServicesSection({
	visitId,
	visitNoteForm,
	updateVisitNoteField,
	isLocked,
	activeTooth,
	onOpenPriceSearchModal = () => {},
	activePatient,
	activeDoctorName,
	clinicLegalName,
}: EmkServicesSectionProps) {
	const appLogic = useOptionalAppLogicContext();
	const liveCatalog = React.useMemo(
		() =>
			Array.isArray(appLogic?.dashboard?.serviceCatalog)
				? (appLogic.dashboard.serviceCatalog as LiveCatalogItemLike[])
				: ([] as LiveCatalogItemLike[]),
		[appLogic?.dashboard?.serviceCatalog],
	);

	const defaultPriceServices = React.useMemo(() => {
		return BASE_QUICK_PRICE_SERVICES.map((srv) => {
			if (liveCatalog.length === 0) return { ...srv };
			const codeUpper = srv.code804n.toUpperCase();
			const match = liveCatalog.find((c) => {
				if (c?.active === false) return false;
				const cCode = String(c?.code || c?.code804n || "").trim().toUpperCase();
				if (cCode === codeUpper) return true;
				if (srv.id === "srv-caries" && (cCode === "A16.07.002.010" || cCode === "A16.07.002.011")) {
					return true;
				}
				return false;
			});
			if (match) {
				const liveRub = Number(match.basePriceRub ?? match.priceRub);
				if (Number.isFinite(liveRub) && liveRub > 0) {
					return {
						...srv,
						id: String(match.id || srv.id),
						title: String(match.title || srv.title),
						basePriceRub: liveRub,
						code804n: String(match.code || match.code804n || srv.code804n),
					};
				}
			}
			return { ...srv };
		});
	}, [liveCatalog]);

	const resolvedClinicalBundles = React.useMemo(
		() => resolveClinicalServiceBundlesAgainstCatalog(liveCatalog),
		[liveCatalog],
	);

	const handleAddServiceToPlan = (srv: typeof defaultPriceServices[0]) => {
		const curr = String(visitNoteForm?.treatmentPlan || "");
		const targetTooth = activeTooth ? ` (зуб ${activeTooth})` : "";
		const line = `• [${srv.code804n}] ${srv.title}${targetTooth} — 1 усл. (${srv.basePriceRub} ₽)`;
		updateVisitNoteField?.("treatmentPlan", appendClinicalText(curr, line, "\n"));

		// Мгновенная передача в кассовый счёт визита без блокирующих диалогов (Мандаты 8e, 8n, 8v)
		if (typeof window !== "undefined") {
			emitClinicEvent("billing:add-services-to-invoice", {
						services: [
							{
								serviceId: srv.id,
								title: srv.title,
								unitPriceRub: srv.basePriceRub,
								quantity: 1,
								code804n: srv.code804n,
								toothCode: activeTooth ? String(activeTooth) : undefined,
							},
						],
					});
		}

		showToast(`Услуга «${srv.shortLabel}» добавлена в протокол и счёт`, "success", 2000);
	};

	const handleAddBundleToPlan = (bundle: ClinicalServiceBundle) => {
		const curr = String(visitNoteForm?.treatmentPlan || "");
		const targetTooth = activeTooth ? ` (зуб ${activeTooth})` : "";
		const lines = bundle.services
			.map(
				(s) =>
					`• [${s.code804n}] ${s.title}${targetTooth} — 1 усл. (${
						s.requiresManualPricing ? "цена не указана" : `${s.priceRub} ₽`
					})`,
			)
			.join("\n");
		updateVisitNoteField?.("treatmentPlan", appendClinicalText(curr, `\nПакет «${bundle.title}»:\n${lines}`, "\n"));

		// Мгновенная передача пакета услуг в кассовый счёт визита (Мандаты 8e, 8n, 8v)
		if (typeof window !== "undefined") {
			emitClinicEvent("billing:add-services-to-invoice", {
						services: bundle.services.map((s) => ({
							serviceId: s.code804n,
							title: s.title,
							...(s.requiresManualPricing
								? { requiresManualPricing: true }
								: { unitPriceRub: s.priceRub }),
							quantity: 1,
							code804n: s.code804n,
							toothCode: activeTooth ? String(activeTooth) : undefined,
						})),
					});
		}

		showToast(
			bundle.requiresManualPricing
				? `Пакет «${bundle.shortLabel}» добавлен в протокол и счёт — цены не заданы`
				: `Пакет «${bundle.shortLabel}» добавлен в протокол и счёт`,
			bundle.requiresManualPricing ? "info" : "success",
			2000,
		);
	};

	return (
		<div className="flex flex-col gap-3 min-w-0 max-w-full">
			<details className="group border-t border-[var(--line)] pt-2 bg-transparent overflow-hidden">
				<summary className="flex items-center justify-between py-2 px-1 cursor-pointer font-bold text-xs sm:text-sm select-none list-none text-[var(--ink)] hover:bg-[var(--paper-soft)] rounded-lg transition-colors">
					<div className="flex items-center gap-2">
						<Tag className="w-4 h-4 text-[var(--teal)]" />
						<span>Подбор услуг из прайса клиники (в протокол и счет)</span>
					</div>
					<ChevronDown
						size={16}
						className="text-[var(--muted)] transition-transform duration-200 group-open:rotate-180"
					/>
				</summary>
				<div className="py-2.5 px-1 flex flex-col gap-2.5 border-t border-[var(--line)]/50">
					<div className="flex items-center justify-between gap-2 flex-wrap">
						<span className="text-xs text-[var(--ink-muted)]">Быстрое добавление услуг в дневник приёма:</span>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={onOpenPriceSearchModal}
							className="primary-button"
							data-testid="btn-open-price-search-treatment-plan"
							leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>+ Каталог прайса</span>
						</DenteButton>
					</div>

					<div className="dente-filter-chips">
						{defaultPriceServices.map((srv) => (
							<DenteButton
								key={srv.id}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleAddServiceToPlan(srv)}
								className="dente-filter-chip"
								title={`Добавить «${srv.title}» (${srv.basePriceRub.toLocaleString("ru-RU")} ₽) в протокол`}
								data-testid={`fast-price-chip-${srv.id}`}
							>
								<span className="text-[var(--teal)] font-extrabold">+</span>
								<span>{srv.shortLabel}</span>
								<span className="dente-money text-[10px] font-sans tabular-nums px-1.5 py-0.2 rounded bg-[var(--ok-bg)] text-[var(--ok-fg)] font-bold">
									{srv.basePriceRub.toLocaleString("ru-RU")} ₽
								</span>
							</DenteButton>
						))}
					</div>

					{/* Быстрые клинические пакеты */}
					<div className="pt-2.5 border-t border-[var(--line)]">
						<div className="flex items-center justify-between gap-1 mb-1.5">
							<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
								<Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
								Стандартные клинические пакеты:
							</span>
							<span className="text-[10px] text-[var(--ink-muted)]">Каталог услуг</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
							{resolvedClinicalBundles.map((bundle) => (
								<DenteButton
									key={bundle.id}
									type="button"
									variant="secondary"
									size="md"
									onClick={() => handleAddBundleToPlan(bundle)}
									className="h-auto justify-between p-2 hover:border-[var(--teal)] hover:bg-[var(--paper-soft)] text-left shadow-2xs touch-manipulation group"
									data-testid={`clinical-bundle-btn-${bundle.id}`}
								>
									<div className="flex flex-col min-w-0 pr-1">
										<span className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--primary-text)] dark:group-hover:text-[var(--teal)] truncate">
											{bundle.shortLabel}
										</span>
										<span className="text-[10px] text-[var(--ink-muted)] truncate">{bundle.badge}</span>
									</div>
									<span
										className={`dente-money text-xs font-bold font-sans tabular-nums px-2 py-0.5 rounded shrink-0 ${
											bundle.requiresManualPricing
												? "bg-[var(--paper-soft)] text-[var(--muted)]"
												: "bg-[var(--teal-soft)] text-[var(--primary-text)] dark:text-[var(--teal)]"
										}`}
										title={bundle.requiresManualPricing ? "Цена не задана в прейскуранте — можно указать в счёте" : undefined}
										aria-label={bundle.requiresManualPricing ? "Цена не задана" : undefined}
									>
										{bundle.requiresManualPricing ? "—" : `${bundle.totalPriceRub.toLocaleString("ru-RU")} ₽`}
									</span>
								</DenteButton>
							))}
						</div>
					</div>
				</div>
			</details>

			<CompletedServicesChecklist />

			{/* Автоматическое списание ТМЦ по услугам (Мандаты 8e, 8n, 8v, 8z) */}
			<div
				className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1.5 text-xs shadow-2xs"
				data-testid="emk-services-bom-tracking"
			>
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
						<Boxes size={14} className="text-[var(--teal)] shrink-0" />
						<span>Списание материалов по услуге</span>
					</div>
					<span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/40 font-semibold">
						Автосписание материалов
					</span>
				</div>
				<p className="text-[11px] text-[var(--muted)] leading-relaxed">
					Расходные материалы (композит, карпулы анестетика, иглы, боры, штифты) автоматически списываются со склада по каталогу услуг без лишних окон. При отмене или удалении услуги со счёта остатки автоматически возвращаются на склад.
				</p>
			</div>

			<div className="mt-2">
				<VisitServiceBillingWidget
					visitId={visitId || (typeof visitNoteForm?.visitId === "string" ? visitNoteForm.visitId : undefined)}
					patientId={activePatient?.id}
					patientName={activePatient?.fullName}
					patientPhone={activePatient?.phone || undefined}
					patientDepositRub={activePatient?.balanceRub}
					doctorName={activeDoctorName || ""}
					clinicLegalName={clinicLegalName}
				/>
			</div>
		</div>
	);
}
