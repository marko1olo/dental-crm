/**
 * TreatmentPlanContractPrint.tsx — Печатная форма Договора на оказание платных медицинских услуг
 * и комплексного плана лечения (Постановление Правительства РФ № 736, ст. 20 323-ФЗ).
 * Декомпозирован строго по Мандату 8b (лимит <= 120 строк).
 */

import React, { useEffect, useMemo, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { clientLogger } from "../../services/logging/clientLogger";
import { fetchPlanPatientToothStatesApi } from "../../services/treatmentPlansApi";
import type { ToothData, ToothState } from "../odontogram/ToothChart";
import { loadStoredTeethData } from "../odontogram/odontogramStorage";
import { formatWarrantyYearsText, type DigitalSignatureAgreementData, type TreatmentPlanStage, type TreatmentPlanTier } from "./types";
import {
	type Kopecks,
	type WorldCurrencyCode,
	formatShortEntityCode,
	parseKopecks,
	percentageOfKopecks,
	kopecksToRubles,
	rublesToKopecks,
	splitKopecks,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney, formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { calculateChairsideTaxDeduction, NDFL_STANDARD_ANNUAL_LIMIT_KOPECKS } from "./pricingEngine/pricingNdfl";
import { generatePlanVerificationQrPayload } from "./qr/treatmentPlanQrEngine";
import { TreatmentPlanContractPrintHeader } from "./TreatmentPlanContractPrintHeader";
import { TreatmentPlanContractClinicPatientInfo } from "./TreatmentPlanContractClinicPatientInfo";
import { TreatmentPlanContractServicesTable } from "./TreatmentPlanContractServicesTable";
import { TreatmentPlanContractFinancialSummary } from "./TreatmentPlanContractFinancialSummary";
import { TreatmentPlanContractSignatures } from "./TreatmentPlanContractSignatures";
import {
	TreatmentRoadmapPrintSvg,
	mapTreatmentPlanStagesToRoadmap,
} from "./TreatmentRoadmapPrintSvg";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
if (typeof window !== "undefined") {
	void import("../../styles/premium-document-print.css");
}

export interface TreatmentPlanContractPrintProps {
	readonly isOpen: boolean;
	readonly tier: TreatmentPlanTier;
	readonly stages: readonly TreatmentPlanStage[];
	readonly teethData?: readonly ToothData[] | undefined;
	readonly patientName: string;
	readonly patientId: string;
	readonly patientPhone?: string | undefined;
	readonly patientBirthDate?: string | undefined;
	readonly doctorFullName: string;
	readonly clinicName: string;
	readonly clinicLegalName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicLicense?: string | undefined;
	readonly contractNumber?: string | undefined;
	readonly signedAgreement?: DigitalSignatureAgreementData | null | undefined;
	readonly discountPercent?: number | undefined;
	readonly bonusPointsDeductedRub?: number | undefined;
	readonly installmentMonths?: number | undefined;
	readonly planAgeDays?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly onClose: () => void;
}

function toFiniteKopecks(value: number | null | undefined): Kopecks {
	return typeof value === "number" && Number.isFinite(value) ? parseKopecks(value) : (0 as Kopecks);
}

function toPositiveIntegerQuantity(value: number | null | undefined): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 1;
}

export const TreatmentPlanContractPrint: React.FC<TreatmentPlanContractPrintProps> = (props) => {
	const { isOpen, tier, stages, teethData: propTeethData, patientName, patientId, patientPhone = "—", patientBirthDate, doctorFullName, clinicName, clinicLegalName = "", clinicInn = "", clinicOgrn = "", clinicAddress = "", clinicLicense = "", contractNumber, signedAgreement, discountPercent = 0, bonusPointsDeductedRub = 0, installmentMonths = 12, planAgeDays, currencyCode, locale, onClose } = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const displayPatientPhone = patientPhone.trim() || "—";
	const [showMicroConsumables, setShowMicroConsumables] = useState(false);
	const [viewMode, setViewMode] = useState<"patient_friendly" | "official_appendix">("patient_friendly");
	const [isCopiedMessenger, setIsCopiedMessenger] = useState(false);
	const [hydratedTeethData, setHydratedTeethData] = useState<readonly ToothData[]>(() =>
		patientId ? loadStoredTeethData(patientId) ?? [] : [],
	);

	useEffect(() => {
		if (propTeethData) return;
		const cached = patientId ? loadStoredTeethData(patientId) : null;
		if (cached && cached.length > 0) setHydratedTeethData(cached);
		if (!isOpen || !patientId || typeof fetch !== "function") return;
		const controller = new AbortController();
		void fetchPlanPatientToothStatesApi(patientId, { signal: controller.signal })
			.then((rawJson) => {
				const unwrapped = unwrapApiEnvelope(rawJson);
				const payload = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(rawJson) ? rawJson : null;
				if (!payload || !Array.isArray(payload.states)) return;
				const parsed: ToothData[] = [];
				for (const item of payload.states) {
					if (!isPlainRecord(item) || typeof item.toothNumber !== "number" || typeof item.state !== "string") {
						continue;
					}
					const entry: ToothData = {
						toothNumber: item.toothNumber,
						state: item.state as ToothState,
						...(Array.isArray(item.surfaces)
							? { surfaces: item.surfaces.filter((s): s is string => typeof s === "string") }
							: {}),
					};
					parsed.push(entry);
				}
				if (parsed.length > 0) setHydratedTeethData(parsed);
			})
			.catch((err: unknown) => {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[TreatmentPlanContractPrint] Tooth states load failed", err, { module: "TreatmentPlans" });
			});
		return () => controller.abort();
	}, [isOpen, patientId, propTeethData]);

	const effectiveTeethData = propTeethData ?? hydratedTeethData;

	const activeStages = useMemo(() => {
		const withItems = stages.filter((s) => s.items && s.items.length > 0);
		return withItems.length > 0 ? withItems : stages;
	}, [stages]);
	const roadmapStages = useMemo(
		() => mapTreatmentPlanStagesToRoadmap(activeStages),
		[activeStages],
	);
	const allItems = useMemo(() => activeStages.flatMap((s) => s.items), [activeStages]);
	const plannedToothNumbers = useMemo(
		() => Array.from(new Set(allItems.map((it) => Number(it.toothNumber)).filter((n) => Number.isInteger(n) && n >= 11 && n <= 85))),
		[allItems],
	);

	const grossTotalKopecks = allItems.reduce(
		(acc, it) => (acc + toFiniteKopecks(it.unitPriceRub) * toPositiveIntegerQuantity(it.quantity)) as Kopecks,
		0 as Kopecks,
	);
	const grossTotalRub = kopecksToRubles(grossTotalKopecks);
	const discountTotalKopecks = allItems.reduce(
		(acc, it) => (acc + toFiniteKopecks(it.discountRub)) as Kopecks,
		0 as Kopecks,
	);
	const discountTotalRub = kopecksToRubles(discountTotalKopecks);
	const bonusPointsKopecks = toFiniteKopecks(bonusPointsDeductedRub);
	const tierTotalKopecks =
		typeof tier.totalKopecks === "number" && Number.isFinite(tier.totalKopecks)
			? tier.totalKopecks
			: toFiniteKopecks(tier.totalRub);
	const finalTotalKopecks = Math.max(0, tierTotalKopecks - bonusPointsKopecks) as Kopecks;
	const finalTotalRub = kopecksToRubles(finalTotalKopecks);
	const resolvedTz = useEffectiveClinicTimezone();
	const todayYmd = todayDateKeyInTimeZone(resolvedTz);
	const todayRu = new Intl.DateTimeFormat(effectiveLocale, {
		timeZone: resolvedTz,
		day: "numeric",
		month: "long",
		year: "numeric",
	}).format(new Date());
	const patientShortCode = formatShortEntityCode(patientId, 6);
	const displayContractNumber =
		contractNumber ||
		(patientShortCode ? `D-${todayYmd.slice(0, 4)}-${patientShortCode}` : `D-${todayYmd.slice(0, 4)}`);

	useEffect(() => {
		if (!isOpen) {
			setIsCopiedMessenger(false);
		}
	}, [isOpen]);

	const qrPayload = useMemo(() => generatePlanVerificationQrPayload({
		planId: displayContractNumber, planNumber: displayContractNumber, patientId, patientName, doctorFullName, totalAmountRub: finalTotalRub, tierTitle: tier.title, clinicName, clinicInn, clinicLicense, agreedAtIso: signedAgreement?.agreedAtIso || new Date().toISOString(),
	}), [displayContractNumber, patientId, patientName, doctorFullName, finalTotalRub, tier.title, clinicName, clinicInn, clinicLicense, signedAgreement]);

	const handleCopyForMessenger = async () => {
		const visitsText = formatPlural("ru-RU", Math.max(0, Math.round(tier.durationVisits ?? 0)), {
			one: "{count} визит",
			few: "{count} визита",
			many: "{count} визитов",
			other: "{count} визитов",
		});
		const monthly12Kop =
			typeof tier.installments?.[12]?.monthlyPaymentKopecks === "number" &&
			Number.isFinite(tier.installments[12].monthlyPaymentKopecks)
				? tier.installments[12].monthlyPaymentKopecks
				: typeof tier.installments?.[12]?.monthlyPaymentRub === "number" &&
					Number.isFinite(tier.installments[12].monthlyPaymentRub)
					? rublesToKopecks(tier.installments[12].monthlyPaymentRub)
					: splitKopecks(finalTotalKopecks, 12)[0];
		const isHighCostCode02 =
			tier.ndflDetails?.code === "02" || tier.ndflDetails?.isHighCostCode02 === true;
		const fallbackNdfl = calculateChairsideTaxDeduction(finalTotalKopecks, isHighCostCode02);
		const maxCode01RefundKop = percentageOfKopecks(NDFL_STANDARD_ANNUAL_LIMIT_KOPECKS, 1300);
		const rawRefundKop =
			typeof tier.ndflRefundRub === "number" && Number.isFinite(tier.ndflRefundRub)
				? rublesToKopecks(Math.max(0, tier.ndflRefundRub))
				: fallbackNdfl.refundKopecks;
		const ndflRefundKop =
			effectiveCurrency !== "RUB" || finalTotalKopecks <= 0
				? 0
				: isHighCostCode02
					? rawRefundKop
					: Math.min(rawRefundKop, maxCode01RefundKop, fallbackNdfl.refundKopecks);
		const lines = [
			`[Клиника]: ${clinicName}`,
			patientName.trim() ? `[План лечения]: ${patientName.trim()}` : "",
			`[Выбранный вариант]: «${tier.title}»`,
			tier.materialsHeadline ? `[Материалы]: ${tier.materialsHeadline}` : "",
			`[Длительность]: ~${tier.durationWeeks} нед. (${visitsText})`,
			`[Гарантия клиники]: ${tier.warrantyYears === 0 ? "без отдельной гарантии" : formatWarrantyYearsText(tier.warrantyYears ?? 1)}`,
			"",
			"Клинические этапы:",
			...activeStages.map((s, idx) => `  ${idx + 1}. ${s.title}: ${formatMajorDisplayMoney(s.totalRub, moneyOpts)} (~${s.estimatedWeeks} нед.)`),
			"",
			`[Итоговая смета]: ${formatMinorDisplayMoney(finalTotalKopecks, moneyOpts)}`,
			`[Рассрочка клиники 0%]: ${formatMinorDisplayMoney(monthly12Kop, moneyOpts)}/мес (на 12 мес.)`,
			ndflRefundKop > 0 ? `[Налоговый вычет 13%]: до +${formatMinorDisplayMoney(ndflRefundKop, moneyOpts)} к возврату` : "",
			doctorFullName.trim() ? `[Лечащий врач]: ${doctorFullName.trim()}` : "",
			"Подготовлено в соответствии с клиническими рекомендациями и протоколами СтАР.",
		].filter(Boolean);
		const copied = await copyToClinicClipboard(lines.join("\n"));
		setIsCopiedMessenger(copied);
		if (copied) {
			showToast("Смета скопирована для отправки в мессенджер", "success");
		} else {
			showToast("Не удалось скопировать смету в буфер обмена", "warning");
		}
	};

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			title="Договор на оказание медицинских услуг и утверждённая смета"
			mobileTitle="Договор и смета"
			subtitle="Официальный бланк клиники (Клинические протоколы СтАР)"
			testId="treatment-plan-contract-print-modal"
			headerActions={
				<TreatmentPlanContractPrintHeader
					viewMode={viewMode}
					setViewMode={setViewMode}
					isCopiedMessenger={isCopiedMessenger}
					onCopyForMessenger={handleCopyForMessenger}
					onClose={onClose}
					actionsOnly
				/>
			}
		>
			<div className="relative p-4 sm:p-8 overflow-y-auto print:p-0 print:overflow-visible print:text-black print:bg-white bg-[var(--paper)] text-[var(--ink)] text-xs leading-relaxed space-y-6 premium-doc-sheet print-paper-sheet" data-paper-sheet>
				<div
					className="doc-watermark"
					aria-hidden="true"
					style={{
						position: "absolute",
						top: "50%",
						left: "50%",
						transform: "translate(-50%, -50%) rotate(-32deg)",
						fontSize: signedAgreement ? "50pt" : "64pt",
						fontWeight: 900,
						color: signedAgreement ? "#059669" : "#0f172a",
						opacity: 0.06,
						letterSpacing: "0.12em",
						pointerEvents: "none",
						zIndex: 0,
						whiteSpace: "nowrap",
						userSelect: "none",
					}}
				>
					{signedAgreement ? "Подписано" : "Черновик"}
				</div>
				<TreatmentPlanContractClinicPatientInfo clinicName={clinicName} clinicLegalName={clinicLegalName} clinicInn={clinicInn} clinicOgrn={clinicOgrn} clinicAddress={clinicAddress} clinicLicense={clinicLicense} displayContractNumber={displayContractNumber} todayRu={todayRu} qrPayload={qrPayload} doctorFullName={doctorFullName} patientName={patientName} patientBirthDate={patientBirthDate} patientId={patientId} patientPhone={displayPatientPhone} tier={tier} teethData={effectiveTeethData} plannedToothNumbers={plannedToothNumbers} />
				{viewMode === "patient_friendly" ? (
					<TreatmentRoadmapPrintSvg
						stages={roadmapStages}
						formatAmount={(kop) => formatMinorDisplayMoney(kop, moneyOpts)}
					/>
				) : null}
				<TreatmentPlanContractServicesTable activeStages={activeStages} allItemsCount={allItems.length} viewMode={viewMode} showMicroConsumables={showMicroConsumables} setShowMicroConsumables={setShowMicroConsumables} currencyCode={effectiveCurrency} locale={effectiveLocale} />
				<TreatmentPlanContractFinancialSummary tier={tier} activeStages={activeStages} grossTotalRub={grossTotalRub} discountPercent={discountPercent} discountTotalRub={discountTotalRub} bonusPointsDeductedRub={bonusPointsDeductedRub} finalTotalKopecks={finalTotalKopecks} finalTotalRub={finalTotalRub} installmentMonths={installmentMonths} planAgeDays={planAgeDays} currencyCode={effectiveCurrency} locale={effectiveLocale} />
				<TreatmentPlanContractSignatures tier={tier} doctorFullName={doctorFullName} qrPayload={qrPayload} signedAgreement={signedAgreement} patientName={patientName} clinicTimezone={resolvedTz} locale={effectiveLocale} />
			</div>
		</ResponsiveModalSurface>
	);
};

export default TreatmentPlanContractPrint;
