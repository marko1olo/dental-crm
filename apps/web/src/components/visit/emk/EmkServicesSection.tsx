import React from "react";
import { Boxes, ChevronDown, Search, Tag, Zap } from "lucide-react";
import { kopecksToRubles, type ServiceCatalogItem, type WorldCurrencyCode } from "@dental/shared";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { requireSafeKopecksNumber } from "../../../utils/strictNumberParsing";
import {
	type ClinicalServiceBundle,
	CompletedServicesChecklist,
} from "../CompletedServicesChecklist";
import { PRICE_UNKNOWN_TEXT } from "../completedServicesPricing";
import { resolveClinicalServiceBundlesAgainstCatalog } from "../clinicalServiceBundles";
import { VisitServiceBillingWidget } from "../VisitServiceBillingWidget";
import { appendClinicalText, type EmkSectionProps } from "./EmkTypes";
import { showToast } from "../../GlobalToast";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";

type LiveCatalogItemLike = ServiceCatalogItem & {
	code804n?: string;
	order804nCode?: string;
	serviceCode?: string;
	priceRub?: number;
	priceKopecks?: bigint | number | string | null;
};

export interface EmkServicesSectionProps extends EmkSectionProps {
	visitId?: string | undefined;
	onOpenPriceSearchModal?: (() => void) | undefined;
	isDemoMode?: boolean | undefined;
	activePatient?: {
		id?: string | undefined;
		fullName?: string | undefined;
		phone?: string | null | undefined;
		balanceRub?: number | undefined;
		[key: string]: unknown;
	} | null | undefined;
	activeDoctorName?: string | undefined;
	clinicLegalName?: string | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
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
	isDemoMode: explicitDemoMode,
	activePatient,
	activeDoctorName,
	clinicLegalName,
	currencyCode,
	locale,
}: EmkServicesSectionProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const isDemo = isDemoShowcaseMode(explicitDemoMode);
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
			const codeUpper = srv.code804n.toUpperCase();
			const match =
				liveCatalog.length > 0
					? liveCatalog.find((c) => {
							if (c?.active === false) return false;
							const codes = [c?.code, c?.code804n, c?.order804nCode, c?.serviceCode]
								.map((x) => String(x || "").trim().toUpperCase())
								.filter(Boolean);
							if (codes.includes(codeUpper)) return true;
							if (
								srv.id === "srv-caries" &&
								codes.some((code) => code === "A16.07.002.010" || code === "A16.07.002.011")
							) {
								return true;
							}
							return false;
						})
					: undefined;
			if (match) {
				const rawRub = Number(match.basePriceRub ?? match.priceRub);
				let kopecksRub: number | null = null;
				if (typeof match.priceKopecks === "bigint" && match.priceKopecks > 0n) {
					kopecksRub = kopecksToRubles(
						requireSafeKopecksNumber(match.priceKopecks, "serviceCatalog.priceKopecks"),
					);
				} else if (
					typeof match.priceKopecks === "number" &&
					Number.isFinite(match.priceKopecks) &&
					match.priceKopecks > 0
				) {
					kopecksRub = kopecksToRubles(Math.round(match.priceKopecks));
				}
				const liveRub =
					Number.isFinite(rawRub) && rawRub > 0 ? rawRub : kopecksRub;
				if (liveRub !== null && liveRub > 0) {
					return {
						...srv,
						id: String(match.id || srv.id),
						title: String(match.title || srv.title),
						basePriceRub: liveRub as number | null,
						code804n: String(match.code || match.code804n || match.order804nCode || srv.code804n),
						requiresManualPricing: false,
					};
				}
			}
			if (isDemo) {
				return {
					...srv,
					basePriceRub: srv.basePriceRub as number | null,
					requiresManualPricing: false,
				};
			}
			return {
				...srv,
				basePriceRub: null as number | null,
				requiresManualPricing: true,
			};
		});
	}, [liveCatalog, isDemo]);

	const resolvedClinicalBundles = React.useMemo(
		() => resolveClinicalServiceBundlesAgainstCatalog(liveCatalog, { isDemoMode: isDemo }),
		[liveCatalog, isDemo],
	);

	const handleAddServiceToPlan = (srv: typeof defaultPriceServices[0]) => {
		const curr = String(visitNoteForm?.treatmentPlan || "");
		const targetTooth = activeTooth ? ` (зуб ${activeTooth})` : "";
		const isUnpriced = srv.requiresManualPricing || srv.basePriceRub === null;
		const line = `• [${srv.code804n}] ${srv.title}${targetTooth} — 1 усл. (${
			isUnpriced ? PRICE_UNKNOWN_TEXT : formatMajorDisplayMoney(srv.basePriceRub, moneyOpts)
		})`;
		updateVisitNoteField?.("treatmentPlan", appendClinicalText(curr, line, "\n"));

		// Мгновенная передача в кассовый счёт визита без блокирующих диалогов (Мандаты 8e, 8n, 8v)
		if (typeof window !== "undefined") {
			emitClinicEvent("billing:add-services-to-invoice", {
						services: [
							{
								serviceId: srv.id,
								title: srv.title,
								...(isUnpriced
									? { requiresManualPricing: true }
									: { unitPriceRub: srv.basePriceRub }),
								quantity: 1,
								code804n: srv.code804n,
								toothCode: activeTooth ? String(activeTooth) : undefined,
							},
						],
					});
		}

		showToast(
			isUnpriced
				? `Услуга «${srv.shortLabel}» добавлена в протокол и счёт — цена не задана`
				: `Услуга «${srv.shortLabel}» добавлена в протокол и счёт`,
			isUnpriced ? "info" : "success",
			2000,
		);
	};

	const handleAddBundleToPlan = (bundle: ClinicalServiceBundle) => {
		const curr = String(visitNoteForm?.treatmentPlan || "");
		const targetTooth = activeTooth ? ` (зуб ${activeTooth})` : "";
		const lines = bundle.services
			.map(
				(s) =>
					`• [${s.code804n}] ${s.title}${targetTooth} — 1 усл. (${
						s.requiresManualPricing ? "цена не указана" : formatMajorDisplayMoney(s.priceRub, moneyOpts)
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
						<Tag className="w-4 h-4 text-[var(--teal-text)]" />
						<span>Подбор услуг из прайса клиники (в протокол и счёт)</span>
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
						{defaultPriceServices.map((srv) => {
							const isUnpriced = srv.requiresManualPricing || srv.basePriceRub === null;
							return (
								<DenteButton
									key={srv.id}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleAddServiceToPlan(srv)}
									className="dente-filter-chip"
									title={`Добавить «${srv.title}» (${isUnpriced ? PRICE_UNKNOWN_TEXT : formatMajorDisplayMoney(srv.basePriceRub, moneyOpts)}) в протокол`}
									data-testid={`fast-price-chip-${srv.id}`}
								>
									<span className="text-[var(--teal-text)] font-extrabold">+</span>
									<span>{srv.shortLabel}</span>
									<span
										className={`dente-money text-[10px] font-sans tabular-nums px-1.5 py-0.2 rounded font-bold ${
											isUnpriced
												? "bg-[var(--paper-soft)] text-[var(--muted)]"
												: "bg-[var(--ok-bg)] text-[var(--ok-fg)]"
										}`}
										aria-label={isUnpriced ? "Цена не задана" : undefined}
										title={isUnpriced ? "Цена не задана в прейскуранте — можно указать в счёте" : undefined}
									>
										{isUnpriced ? "—" : formatMajorDisplayMoney(srv.basePriceRub, moneyOpts)}
									</span>
								</DenteButton>
							);
						})}
					</div>

					{/* Быстрые клинические пакеты */}
					<div className="pt-2.5 border-t border-[var(--line)]">
						<div className="flex items-center justify-between gap-1 mb-1.5">
							<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
								<Zap className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0" />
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
									multiline
									onClick={() => handleAddBundleToPlan(bundle)}
									className="justify-between p-2 hover:border-[var(--teal)] hover:bg-[var(--paper-soft)] text-left shadow-2xs touch-manipulation group"
									data-testid={`clinical-bundle-btn-${bundle.id}`}
								>
									<span className="flex items-center justify-between gap-2 w-full min-w-0">
										<span className="flex flex-col min-w-0 pr-1">
											<span className="text-xs font-bold text-[var(--ink)] group-hover:text-[var(--teal-text)] break-words">
												{bundle.shortLabel}
											</span>
											<span className="text-[10px] text-[var(--ink-muted)] break-words">{bundle.badge}</span>
										</span>
										<span
											className={`dente-money text-xs font-bold font-sans tabular-nums px-2 py-0.5 rounded shrink-0 ${
												bundle.requiresManualPricing
													? "bg-[var(--paper-soft)] text-[var(--muted)]"
													: "bg-[var(--teal-soft)] text-[var(--teal-text)]"
											}`}
											title={bundle.requiresManualPricing ? "Цена не задана в прейскуранте — можно указать в счёте" : undefined}
											aria-label={bundle.requiresManualPricing ? "Цена не задана" : undefined}
										>
											{bundle.requiresManualPricing ? "—" : formatMajorDisplayMoney(bundle.totalPriceRub, moneyOpts)}
										</span>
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
						<Boxes size={14} className="text-[var(--teal-text)] shrink-0" />
						<span>Списание материалов по услуге</span>
					</div>
					<span className="text-[10px] font-sans px-2 py-0.5 rounded-md bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] font-semibold whitespace-nowrap shrink-0">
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
					currencyCode={effectiveCurrency}
					locale={effectiveLocale}
				/>
			</div>
		</div>
	);
}
