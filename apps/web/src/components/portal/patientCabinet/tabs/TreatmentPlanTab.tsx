import React, { useMemo, useState } from "react";
import { Download, Layers, ReceiptText, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import {
	calculatePercentDiscountKopecks,
	kopecksAdd,
	kopecksToRubles,
	parseStrictRublesToKopecks,
	toExactKopecks,
	type Kopecks,
} from "@dental/shared";
import type { PatientDentalPassport, PatientPersonalCabinetData, PatientTreatmentPlan, TreatmentPlanStage } from "../patientCabinetEngine.js";
import {
	computePatientTeethFromStages,
	DEFAULT_PATIENT_TEETH,
	downloadPatientTaxCertificate1151156,
	formatRubles,
	generateTreatmentPlanEstimateHtml,
	getPortalClinicYear,
	signTreatmentPlanWithPep,
} from "../patientCabinetEngine.js";
import { openPrintWindow } from "../patientCabinetDocuments.js";
import { PatientPlanDentalFormula } from "../PatientPlanDentalFormula.js";
import { isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import {
	approvePortalTreatmentPlanApi,
	resolvePortalToken,
	selectPortalTreatmentPlanTierApi,
} from "../../../../services/portalApi.js";
import { PATIENT_CABINET_PRESET_ALEXEY } from "../patientCabinetPresets.js";
import { TreatmentPlanEmptyState } from "./treatmentPlan/TreatmentPlanEmptyState.js";
import { TreatmentPlanHeroCard } from "./treatmentPlan/TreatmentPlanHeroCard.js";
import { TreatmentPlanTierSelector } from "./treatmentPlan/TreatmentPlanTierSelector.js";
import { TreatmentPlanStageCard } from "./treatmentPlan/TreatmentPlanStageCard.js";
import { TreatmentPlanPassportAccordion } from "./treatmentPlan/TreatmentPlanPassportAccordion.js";
import { TreatmentPlanFloatingBar } from "./treatmentPlan/TreatmentPlanFloatingBar.js";

export interface TreatmentPlanTabProps {
	readonly data: PatientPersonalCabinetData; readonly dentalPassport: PatientDentalPassport;
	readonly onPayStageWithSbp: (stage: TreatmentPlanStage) => void; readonly onBookAppointment: () => void;
	readonly onApproveTreatmentPlan?: ((plan: PatientTreatmentPlan) => void) | undefined; readonly onShowToast?: ((msg: string) => void) | undefined;
	readonly onOpenClinicalScans?: (() => void) | undefined; readonly isClinicalScansOpen?: boolean | undefined;
}

export const TreatmentPlanTab: React.FC<TreatmentPlanTabProps> = ({
	data, dentalPassport, onPayStageWithSbp, onBookAppointment,
	onApproveTreatmentPlan, onShowToast, onOpenClinicalScans, isClinicalScansOpen,
}) => {
	const isDemo = isDemoShowcaseMode();
	const basePlan = data.treatmentPlans[0] ?? (isDemo ? PATIENT_CABINET_PRESET_ALEXEY.treatmentPlans[0] : undefined);
	const [selectedTier, setSelectedTier] = useState<"basic" | "standard" | "premium">(data.threeTierModel?.selectedTier || "standard");
	const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>({ "stage-0": true });
	const [isPassportExpanded, setIsPassportExpanded] = useState(false);
	const [localApproved, setLocalApproved] = useState<boolean>(!!basePlan?.approvedByPatient);

	const activeTierObj = useMemo(() => {
		if (!data.threeTierModel) return undefined;
		if (Array.isArray(data.threeTierModel.tiers)) {
			return data.threeTierModel.tiers.find((t) => t.tierId === selectedTier);
		}
		return undefined;
	}, [data.threeTierModel, selectedTier]);

	const invoiceBelongsToPlan = (
		inv: PatientPersonalCabinetData["invoices"][number],
		planId: string,
	): boolean => {
		const invPlanId = Reflect.get(inv, "treatmentPlanId") ?? Reflect.get(inv, "planId");
		return typeof invPlanId === "string" && invPlanId.trim().length > 0 && invPlanId.trim() === planId;
	};

	const planPaidKopecks: Kopecks = useMemo(() => {
		if (!basePlan) return toExactKopecks(0);
		let total = toExactKopecks(0);
		for (const inv of data.invoices || []) {
			if (!invoiceBelongsToPlan(inv, basePlan.id)) continue;
			const invKop = parseStrictRublesToKopecks(inv.paidAmountRub);
			if (invKop !== null && invKop > 0) {
				total = kopecksAdd(total, invKop);
			}
		}
		if (total > 0) return total;
		const basePaidKop = parseStrictRublesToKopecks(basePlan.paidCostRub);
		return basePaidKop !== null && basePaidKop > 0 ? basePaidKop : toExactKopecks(0);
	}, [data.invoices, basePlan]);

	const eligibleTaxPaidKopecks: Kopecks = useMemo(() => {
		let total = toExactKopecks(0);
		for (const inv of data.invoices || []) {
			const invKop = parseStrictRublesToKopecks(inv.paidAmountRub);
			if (invKop !== null && invKop > 0) {
				total = kopecksAdd(total, invKop);
			}
		}
		return total;
	}, [data.invoices]);

	const paidInvoicesRub = kopecksToRubles(eligibleTaxPaidKopecks);

	const currentPlan: PatientTreatmentPlan | undefined = useMemo(() => {
		if (!basePlan) return undefined;
		if (activeTierObj?.stages && activeTierObj.stages.length > 0) {
			const tierCostKop =
				parseStrictRublesToKopecks(activeTierObj.totalCostRub) ??
				parseStrictRublesToKopecks(basePlan.totalCostRub) ??
				toExactKopecks(0);
			const tierStages = activeTierObj.stages;
			const isDefaultTier = selectedTier === (data.threeTierModel?.selectedTier || "standard");
			let completedStagesKop = toExactKopecks(0);
			for (const s of tierStages) {
				if (s.status !== "completed") continue;
				const stageKop = parseStrictRublesToKopecks(s.costRub);
				if (stageKop !== null && stageKop > 0) {
					completedStagesKop = kopecksAdd(completedStagesKop, stageKop);
				}
			}
			const paidKop =
				isDefaultTier && planPaidKopecks > 0
					? planPaidKopecks
					: completedStagesKop;
			const remainingKop = tierCostKop > paidKop ? tierCostKop - paidKop : 0;
			return {
				...basePlan,
				titleRu: `${basePlan.titleRu}`,
				totalCostRub: kopecksToRubles(tierCostKop),
				paidCostRub: kopecksToRubles(paidKop),
				remainingDueRub: kopecksToRubles(remainingKop),
				progressPercent:
					tierStages.length > 0
						? Math.round(
								(tierStages.filter((s) => s.status === "completed").length /
									tierStages.length) *
									100,
							)
						: basePlan.progressPercent,
				stages: [...tierStages],
			};
		}
		return basePlan;
	}, [basePlan, activeTierObj, selectedTier, data.threeTierModel?.selectedTier, planPaidKopecks]);

	const isPlanApproved = !!currentPlan?.approvedByPatient || localApproved;

	const patientTeeth = useMemo(() => {
		if (data.teeth && data.teeth.length > 0) return data.teeth;
		if (currentPlan) return computePatientTeethFromStages(currentPlan.stages, data.warranties);
		return isDemo ? DEFAULT_PATIENT_TEETH : [];
	}, [data.teeth, currentPlan, data.warranties, isDemo]);

	if (!currentPlan) return <TreatmentPlanEmptyState curatingDoctor={data.curatingDoctor} onBookAppointment={onBookAppointment} />;

	const handleApprovePlan = () => {
		const token = resolvePortalToken(undefined, data.organizationId, data.patientId);
		const pepTrace = `ПЭП-63ФЗ-ВЕРИФИЦИРОВАНО:${Date.now()}`;
		const signed = signTreatmentPlanWithPep(currentPlan, data.phone, pepTrace, data.fullName);
		if (basePlan?.id && token) {
			void approvePortalTreatmentPlanApi(basePlan.id, { pepCode: pepTrace, selectedTier }, token)
				.then(() => {
					setLocalApproved(true);
					if (onApproveTreatmentPlan) onApproveTreatmentPlan(signed);
					if (onShowToast) onShowToast("План лечения согласован");
				})
				.catch((err) => {
					clientLogger.warn("[TreatmentPlanTab] Ошибка согласования плана на сервере:", err);
					onShowToast?.(
						err instanceof Error ? err.message : "Сетевая ошибка при сохранении согласования плана",
					);
				});
			return;
		}
		setLocalApproved(true);
		if (onApproveTreatmentPlan) onApproveTreatmentPlan(signed);
		if (onShowToast) onShowToast("План лечения согласован");
	};

	const handleSelectTier = (tier: "basic" | "standard" | "premium") => {
		setSelectedTier(tier);
		const tierName = tier === "basic" ? "Эконом" : tier === "premium" ? "Премиум" : "Оптимум";
		const token = resolvePortalToken(undefined, data.organizationId, data.patientId);
		if (basePlan?.id && token) {
			void selectPortalTreatmentPlanTierApi(basePlan.id, tier, token)
				.then(() => {
					onShowToast?.(`Выбран тариф «${tierName}». План лечения пересчитан.`);
				})
				.catch((err) => {
					clientLogger.warn("[TreatmentPlanTab] Ошибка сохранения тарифа на сервере:", err);
					onShowToast?.(
						err instanceof Error ? err.message : "Сетевая ошибка при сохранении выбранного тарифа",
					);
				});
			return;
		}
		if (onShowToast) {
			onShowToast(`Выбран тариф «${tierName}». План лечения пересчитан.`);
		}
	};

	const completedStages = currentPlan.stages.filter((s) => s.status === "completed").length;
	const nextStage = currentPlan.stages.find((s) => s.status !== "completed");
	const totalPlanKopecks = parseStrictRublesToKopecks(currentPlan.totalCostRub) ?? toExactKopecks(0);
	const estimatedTaxRefundRub = Math.round(
		kopecksToRubles(calculatePercentDiscountKopecks(totalPlanKopecks, 13)),
	);
	const paidTaxRefundRub = Math.round(
		kopecksToRubles(calculatePercentDiscountKopecks(eligibleTaxPaidKopecks, 13)),
	);

	return (
		<div className="pc-tab-content-container max-md:pb-24" data-testid="pc-treatment-plan-tab">
			<TreatmentPlanHeroCard currentPlan={currentPlan} isPlanApproved={isPlanApproved} completedStages={completedStages} totalStages={currentPlan.stages.length} onApprovePlan={handleApprovePlan} onPrintEstimate={() => openPrintWindow(generateTreatmentPlanEstimateHtml(isPlanApproved ? { ...currentPlan, approvedByPatient: true } : currentPlan, data))} onOpenClinicalScans={onOpenClinicalScans} isClinicalScansOpen={isClinicalScansOpen} />
			<div className="pc-formula-card" data-testid="pc-treatment-formula-section">
				<PatientPlanDentalFormula
					teeth={patientTeeth}
					showHealthIndex={true}
					scans={data.scans}
					onOpenClinicalScans={onOpenClinicalScans}
				/>
			</div>
			<div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
				<div className="pc-all-inclusive-banner" data-testid="pc-all-inclusive-banner">
					<div className="pc-ai-icon"><ShieldCheck size={20} /></div>
					<div className="pc-ai-text">
						<strong className="pc-ai-title">Честная стоимость — всё включено</strong>
						<p className="pc-ai-desc">Анестезия, прицельные снимки и стерильный набор включены в цену каждого этапа без доплат.</p>
					</div>
				</div>
				<div
					className="pc-tax-refund-card rounded-[var(--pc-radius-md)] border border-[var(--pc-border)] p-4 flex flex-col items-start justify-between gap-3"
					data-testid="pc-plan-tax-deduction-card"
					style={{ backgroundColor: "var(--paper)" }}
				>
					<div className="flex items-start gap-2.5 min-w-0 text-left">
						<ReceiptText size={18} className="text-[var(--pc-accent-text)] shrink-0 mt-0.5" />
						<div className="min-w-0">
							<strong className="text-sm text-[var(--pc-text-main)] block">
								Налоговый вычет 13% НДФЛ: до {formatRubles(estimatedTaxRefundRub)}
							</strong>
							<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)]">
								{paidInvoicesRub > 0
									? `По оплаченным счетам (${formatRubles(paidInvoicesRub)}) уже доступно к возврату ${formatRubles(paidTaxRefundRub)}.`
									: "Прогноз по всему плану. Справка формируется по оплаченным счетам."}
							</p>
						</div>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						className="shrink-0"
						data-testid="pc-plan-tax-1click-btn"
						leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
						onClick={() => {
							downloadPatientTaxCertificate1151156(
								data,
								getPortalClinicYear(data.clinicInfo?.timezone),
							);
							if (onShowToast) onShowToast("Справка для налогового вычета (13% НДФЛ) сформирована!");
						}}
					>
						Скачать справку
					</DenteButton>
				</div>
			</div>
			{data.threeTierModel && <TreatmentPlanTierSelector threeTierModel={data.threeTierModel} selectedTier={selectedTier} onSelectTier={handleSelectTier} />}
			<div className="pc-stages-container">
				<div className="pc-section-header-row"><h4 className="pc-section-title"><Layers size={18} className="pc-icon-primary" /><span>Этапы комплексного плана лечения ({currentPlan.stages.length})</span></h4><span className="pc-section-hint">Оплата происходит поэтапно по факту выполнения</span></div>
				<div className="pc-stages-list">
					{currentPlan.stages.map((stage, idx) => (
						<TreatmentPlanStageCard key={stage.id || `stage-${idx}`} stage={stage} idx={idx} isExpanded={!!expandedStages[stage.id || `stage-${idx}`]} onToggle={() => setExpandedStages((p) => ({ ...p, [stage.id || `stage-${idx}`]: !p[stage.id || `stage-${idx}`] }))} onPayStageWithSbp={onPayStageWithSbp} onBookAppointment={onBookAppointment} />
					))}
				</div>
			</div>
			<TreatmentPlanPassportAccordion dentalPassport={dentalPassport} isPassportExpanded={isPassportExpanded} onTogglePassport={() => setIsPassportExpanded(!isPassportExpanded)} />
			<TreatmentPlanFloatingBar nextStageTitle={nextStage?.titleRu} isPlanApproved={isPlanApproved} onBookAppointment={onBookAppointment} />
		</div>
	);
};
export default TreatmentPlanTab;
