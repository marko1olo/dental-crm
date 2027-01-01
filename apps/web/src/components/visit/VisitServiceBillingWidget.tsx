/**
 * apps/web/src/components/visit/VisitServiceBillingWidget.tsx
 * DENTE Dental CRM — Chairside Visit Service Billing & 54-FZ Cash Register Widget (Mandates 8b, 8d, 8e, 8n).
 * Decomposed into modular subcomponents; compliant with Mandate 8b (<= 120 lines).
 */

import React, { useState, useCallback, useEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { kopecksToRubles, splitKopecks, toExactKopecks, type Kopecks, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { showToast } from "../GlobalToast.js";
import { VisitBillingModals } from "./VisitBillingModals.js";
import { isDemoShowcaseMode, isDemoPatientId } from "../../lib/demoMode.js";
import { printVisitBillingEstimate } from "./visitBillingPrint.js";
import { staffTelemetryService } from "../../services/logging/staffTelemetryService.js";
import { clientLogger } from "../../services/logging/clientLogger";
import { fetchVisitConsumablesApi } from "../../services/visitApi";
import { useAppStore } from "../../store/appStore";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { ChairsideBillingItemRow } from "./ChairsideBillingItemRow.js";
import { useVisitStore } from "../../store/visitStore.js";
import {
	type VisitBillingServiceItem, type VisitBillingTotals, type VisitServiceBillingWidgetProps,
	DEFAULT_CHAIRSIDE_SERVICES, DOCTOR_DISCOUNT_PRESETS, syncBillingItemsToVisitStore,
} from "./visitBillingTypes.js";
export {
	type VisitBillingServiceItem, type VisitBillingTotals, type VisitServiceBillingWidgetProps,
	DEFAULT_CHAIRSIDE_SERVICES, DOCTOR_DISCOUNT_PRESETS, syncBillingItemsToVisitStore,
};
import { useVisitBillingTotals } from "./billing/useVisitBillingTotals.js";
import { useVisitBillingDms } from "./billing/useVisitBillingDms.js";
import { useVisitBillingExternalEvents } from "./billing/useVisitBillingExternalEvents.js";
import { useVisitServiceItemActions } from "./billing/useVisitServiceItemActions.js";
import { VisitBillingHeader } from "./billing/VisitBillingHeader.js";
import { VisitBillingEmptyState } from "./billing/VisitBillingEmptyState.js";
import { VisitBillingTotalsSummary } from "./billing/VisitBillingTotalsSummary.js";
import { VisitBillingActionsFooter } from "./billing/VisitBillingActionsFooter.js";

export interface BundleAllocationInput {
	readonly id: string;
	readonly title: string;
	readonly priceKopecks: number;
	readonly items: readonly unknown[];
}

function readBundleItemProp(rec: object, key: string): unknown {
	return key in rec ? Reflect.get(rec, key) : undefined;
}

function readExplicitNonNegativeKopecks(value: unknown): Kopecks | null {
	if (typeof value === "bigint") {
		return value >= 0n ? toExactKopecks(value) : null;
	}
	if (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0) {
		return toExactKopecks(value);
	}
	return null;
}

export function buildVisitItemsFromBundle(
	bundle: BundleAllocationInput,
	timestampMs: number = Date.now(),
): VisitBillingServiceItem[] {
	const count = bundle.items.length;
	if (count <= 0) {
		return [];
	}

	const rawTotal = bundle.priceKopecks;
	const totalKopecks = toExactKopecks(
		typeof rawTotal === "number" && Number.isFinite(rawTotal) && rawTotal > 0
			? Math.round(rawTotal)
			: 0,
	);

	const explicitPrices: Array<Kopecks | null> = bundle.items.map((it) => {
		if (typeof it !== "object" || it === null) return null;
		return readExplicitNonNegativeKopecks(readBundleItemProp(it, "priceKopecks"));
	});

	let explicitSum = 0;
	let missingCount = 0;
	for (const explicitKop of explicitPrices) {
		if (explicitKop === null) {
			missingCount += 1;
		} else {
			explicitSum += explicitKop;
		}
	}

	const remainingKopecks = toExactKopecks(Math.max(0, totalKopecks - explicitSum));
	const splitShares =
		missingCount > 0 ? splitKopecks(remainingKopecks, missingCount) : [];
	let missingCursor = 0;

	return bundle.items.map((it: unknown, idx: number) => {
		const obj = typeof it === "object" && it !== null ? it : null;
		const rawTitle = obj
			? (readBundleItemProp(obj, "title") ?? readBundleItemProp(obj, "name"))
			: it;
		const title = typeof rawTitle === "string" ? rawTitle : String(rawTitle ?? "");
		const rawCode = obj
			? (readBundleItemProp(obj, "code") ?? readBundleItemProp(obj, "code804n"))
			: undefined;
		const code = typeof rawCode === "string" ? rawCode.trim() : "";
		const explicitKop = explicitPrices[idx] ?? null;
		const allocatedKop =
			explicitKop !== null ? explicitKop : (splitShares[missingCursor++] ?? toExactKopecks(0));
		return {
			id: `bundle-${bundle.id}-${idx}-${timestampMs}`,
			title: title || bundle.title,
			code804n: code,
			quantity: 1,
			unitPriceRub: kopecksToRubles(allocatedKop),
			discountPercent: 0,
			discountRub: 0,
			isWarranty: false,
		};
	});
}

type VisitServiceBillingWidgetExtendedProps = VisitServiceBillingWidgetProps & {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
};

export const VisitServiceBillingWidget: React.FC<VisitServiceBillingWidgetExtendedProps> = ({
	visitId, patientId = "pat-walkin", patientName = "", patientPhone = "",
	patientDepositRub = 0, patientFamilyBalanceRub = 0, doctorName = "",
	cashierName, clinicLegalName = isDemoShowcaseMode() ? "ООО «ДЕНТЕ»" : "", initialServices, onServicesChange,
	onSave, onOpenPayment, onPaymentSuccess, onAddBillingItem,
	dmsGuaranteeLetterId, dmsGuaranteeLetterNumber, dmsInsurerName,
	availableDmsCoverageRub, initialSplitDmsRub, readOnly = false, className = "",
	currencyCode, locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId);
	const storeVisitId = useAppStore((s) => s.dashboard?.activeVisit?.id);
	const effectiveVisitId = visitId ?? storeVisitId ?? undefined;
	const [deductedConsumablesCount, setDeductedConsumablesCount] = useState<number>(0);

	const loadVisitConsumables = useCallback(async (signal?: AbortSignal) => {
		const isUuidVisit =
			typeof effectiveVisitId === "string" &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(effectiveVisitId);
		if (!isUuidVisit || isDemo) {
			setDeductedConsumablesCount(0);
			return;
		}
		try {
			const res = await fetchVisitConsumablesApi(
				effectiveVisitId,
				signal ? { signal } : undefined,
			);
			setDeductedConsumablesCount(res.count);
		} catch (err) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("Не удалось загрузить списанные расходники приёма", err, {
				module: "VisitServiceBillingWidget",
				visitId: effectiveVisitId,
			});
		}
	}, [effectiveVisitId, isDemo]);

	useEffect(() => {
		const controller = new AbortController();
		void loadVisitConsumables(controller.signal);
		return () => controller.abort();
	}, [loadVisitConsumables]);
	const [services, setServices] = useState<VisitBillingServiceItem[]>(() => {
		if (initialServices && initialServices.length > 0) return [...initialServices];
		const storeItems = useVisitStore.getState().completedServices || [];
		if (storeItems.length > 0) {
			return storeItems.map((s, idx) => ({
				id: s.serviceId || `store-svc-${idx}`, code804n: s.code804n?.trim() || "",
				title: s.name || "Стоматологическая услуга",
				toothCode: s.toothCode ?? (s.toothNumber ? String(s.toothNumber) : undefined),
				quantity: s.quantity || 1, unitPriceRub: s.priceRub || 0, discountPercent: 0, discountRub: 0, isWarranty: false,
				...(s.requiresManualPricing === true ? { requiresManualPricing: true } : {}),
			}));
		}
		if (isDemoShowcaseMode() || isDemoPatientId(patientId)) return [...DEFAULT_CHAIRSIDE_SERVICES];
		return [];
	});

	const [globalDiscountPercent, setGlobalDiscountPercent] = useState<number>(0);
	const [isGlobalWarranty100, setIsGlobalWarranty100] = useState<boolean>(false);
	const [globalDiscountReason, setGlobalDiscountReason] = useState<string>("");
	const [isPaymentModalOpen, setIsPaymentModalOpen] = useState<boolean>(false);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const [selectedBomService, setSelectedBomService] = useState<VisitBillingServiceItem | null>(null);
	const [isDmsModalOpen, setIsDmsModalOpen] = useState<boolean>(false);
	const [isPricelistModalOpen, setIsPricelistModalOpen] = useState<boolean>(false);

	const updateServices = useCallback((next: VisitBillingServiceItem[]) => {
		setServices(next); syncBillingItemsToVisitStore(next); onServicesChange?.(next);
	}, [onServicesChange]);

	// Event listener for invoice services managed via clinicEventBus in useVisitBillingExternalEvents
	useVisitBillingExternalEvents({ setServices, onServicesChange, onAddBillingItem });
	const itemActions = useVisitServiceItemActions({ services, updateServices, setServices, onServicesChange, readOnly, visitId, patientId });
	const dms = useVisitBillingDms({ patientId, dmsGuaranteeLetterId, dmsGuaranteeLetterNumber, dmsInsurerName, availableDmsCoverageRub, isDemo });
	const totals = useVisitBillingTotals(services, globalDiscountPercent, isGlobalWarranty100);

	const applyGlobalDiscount = useCallback((percent: number, reason: string) => {
		if (readOnly) return;
		const clamped = Math.max(0, Math.min(100, percent));
		const isWarranty = clamped === 100;
		setGlobalDiscountPercent(clamped); setIsGlobalWarranty100(isWarranty); setGlobalDiscountReason(reason);
		staffTelemetryService.logDiscountApply(patientId, clamped, reason);
		if (isWarranty) showToast(`Применена 100% скидка врача: Гарантийная переделка (${zeroLabel})`, "info", 2500);
		else if (clamped > 0) showToast(`Применена скидка врача ${clamped}% (${reason})`, "info", 2000);
		else showToast("Скидка врача сброшена (0%)", "info", 1500);
	}, [readOnly, patientId, zeroLabel]);

	return (
		<div className={`p-4 rounded-2xl border border-[var(--line,#e2e8f0)] bg-[var(--paper,#ffffff)] text-[var(--ink,#0f172a)] space-y-4 shadow-sm ${className}`} data-testid="visit-service-billing-widget">
			<VisitBillingHeader servicesCount={services.length} doctorName={doctorName} readOnly={readOnly} onAddService={itemActions.handleAddService} onOpenBom={() => setSelectedBomService(services[0] || null)} onPrintEstimate={() => printVisitBillingEstimate({ services, totals, clinicLegalName, patientName, doctorName, currencyCode: effectiveCurrency, locale: effectiveLocale })} onOpenPricelist={() => { const payload: { handled?: boolean } = {}; emitClinicEvent("clinical:open-pricelist", payload); if (!payload.handled) setIsPricelistModalOpen(true); }} />
			{totals.isWarranty100 && (
				<div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 font-bold" data-testid="warranty-100-active-banner">
					<div className="flex items-center gap-2"><ShieldCheck size={16} className="text-emerald-600 shrink-0" /><span>{`Гарантийный приём / 100% скидка врача • К оплате в кассу: ${zeroLabel}`}</span></div>
					<span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">Без фискального трения</span>
				</div>
			)}
			<div className="space-y-2" data-testid="chairside-services-list">
				{services.length === 0 ? <VisitBillingEmptyState readOnly={readOnly} onAddService={itemActions.handleAddService} /> : services.map((item, index) => (
					<ChairsideBillingItemRow key={item.id} item={item} index={index} isWarranty100={totals.isWarranty100} readOnly={readOnly} visitId={effectiveVisitId} deductedConsumablesCount={deductedConsumablesCount} onConsumablesDeducted={() => void loadVisitConsumables()} onToggleWarranty={itemActions.handleToggleWarranty} onQuantityChange={itemActions.handleQuantityChange} onStepPrice={itemActions.handleStepPrice} onPriceChange={itemActions.handlePriceChange} onRemoveService={itemActions.handleRemoveService} onOpenMaterialDeduction={(it) => setSelectedBomService(it)} currencyCode={effectiveCurrency} locale={effectiveLocale} />
				))}
			</div>
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] space-y-3">
				{Boolean(totals.totalLabCostRub && totals.totalLabCostRub > 0) && (
					<span className="sr-only" data-testid="badge-total-lab-cost">Себестоимость ЗТЛ: {formatMajorDisplayMoney(totals.totalLabCostRub, moneyOpts)}</span>
				)}
				<VisitBillingTotalsSummary totals={totals} isGlobalWarranty100={isGlobalWarranty100} globalDiscountPercent={globalDiscountPercent} globalDiscountReason={globalDiscountReason} onApplyGlobalDiscount={applyGlobalDiscount} currencyCode={effectiveCurrency} locale={effectiveLocale} />
				<VisitBillingActionsFooter isSaving={isSaving} totals={totals} readOnly={readOnly} effectiveDmsCoverage={dms.effectiveDmsCoverage} effectiveDmsNumber={dms.effectiveDmsNumber} effectiveDmsInsurer={dms.effectiveDmsInsurer} onSave={async () => { setIsSaving(true); try { onSave?.(services, totals); showToast("Расчёт услуг визита сохранён", "success", 2000); } finally { setIsSaving(false); } }} onPrintEstimate={() => printVisitBillingEstimate({ services, totals, clinicLegalName, patientName, doctorName, currencyCode: effectiveCurrency, locale: effectiveLocale })} onOpenDmsModal={() => setIsDmsModalOpen(true)} onOpenPaymentModal={() => onOpenPayment ? onOpenPayment(totals) : setIsPaymentModalOpen(true)} currencyCode={effectiveCurrency} locale={effectiveLocale} />
			</div>
			<VisitBillingModals isPaymentModalOpen={isPaymentModalOpen} onClosePaymentModal={() => setIsPaymentModalOpen(false)} patientId={patientId} patientName={patientName} patientPhone={patientPhone} visitId={visitId} totals={totals} patientDepositRub={patientDepositRub} patientFamilyBalanceRub={patientFamilyBalanceRub} cashierName={cashierName || doctorName} doctorName={doctorName} clinicLegalName={clinicLegalName} globalDiscountPercent={globalDiscountPercent} globalDiscountReason={globalDiscountReason} effectiveDmsId={dms.effectiveDmsId} effectiveDmsNumber={dms.effectiveDmsNumber} effectiveDmsInsurer={dms.effectiveDmsInsurer} effectiveDmsCoverage={dms.effectiveDmsCoverage} initialSplitDmsRub={initialSplitDmsRub} services={services} onPaymentSuccess={onPaymentSuccess} selectedBomService={selectedBomService} onCloseBomModal={() => setSelectedBomService(null)} isDmsModalOpen={isDmsModalOpen} onCloseDmsModal={() => setIsDmsModalOpen(false)} onSaveDmsLetter={(savedLetter) => { const maxCov = Number(savedLetter.maxCoverageRub || 0); const used = Number(savedLetter.usedAmountRub || 0); dms.setActiveDmsLetter({ id: savedLetter.id || "dms-letter-saved", letterNumber: savedLetter.letterNumber, insurerName: savedLetter.insurerName, availableCoverageRub: Math.max(0, maxCov - used) }); }} isPricelistOpen={isPricelistModalOpen} onClosePricelist={() => setIsPricelistModalOpen(false)} onApplyBundle={(bundle) => { const newItems = buildVisitItemsFromBundle(bundle); if (newItems.length === 0) return; updateServices([...services, ...newItems]); showToast(`Пакет «${bundle.title}» добавлен в смету`, "success", 2500); }} onAddPricelistItem={(item) => { const newItem: VisitBillingServiceItem = { id: `pl-${item.id}-${Date.now()}`, title: item.title, code804n: item.regulatoryCode?.trim() || item.serviceCode?.trim() || "", quantity: 1, unitPriceRub: kopecksToRubles(item.priceKopecks), discountPercent: 0, discountRub: 0, isWarranty: false }; updateServices([...services, newItem]); showToast(`Услуга «${item.title}» добавлена`, "success", 2000); }} />
		</div>
	);
};

export default VisitServiceBillingWidget;
