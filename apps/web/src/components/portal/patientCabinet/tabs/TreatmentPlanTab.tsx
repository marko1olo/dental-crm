import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, Layers, Lock, ReceiptText, RefreshCw, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteInput } from "../../../ui/DenteInput";
import {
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
import {
	calculatePatientTaxDeduction,
	computeNdflRefundSplitKopecks,
	isExpensiveTaxDeductionService,
} from "../patientDentalPassport.js";
import { openPrintWindow } from "../patientCabinetDocuments.js";
import { PatientPlanDentalFormula } from "../PatientPlanDentalFormula.js";
import { activeStaffUiLocaleState } from "../../../../i18n/activeLocaleState.js";
import { isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import {
	approvePortalTreatmentPlanApi,
	requestPortalTreatmentPlanPepApi,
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
	const [selectedTier, setSelectedTier] = useState<"basic" | "standard" | "premium" | null>(
		data.threeTierModel?.selectedTier ?? null,
	);
	const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>({ "stage-0": true });
	const [isPassportExpanded, setIsPassportExpanded] = useState(false);
	const [localApproved, setLocalApproved] = useState<boolean>(!!basePlan?.approvedByPatient);
	const [isPlanPepOpen, setIsPlanPepOpen] = useState(false);
	const [planPepCode, setPlanPepCode] = useState("");
	const [planPepError, setPlanPepError] = useState<string | null>(null);
	const [planPepTargetPhone, setPlanPepTargetPhone] = useState<string | null>(null);
	const [planPepCooldownSec, setPlanPepCooldownSec] = useState(0);
	const [isPlanPepSending, setIsPlanPepSending] = useState(false);
	const [isPlanPepSubmitting, setIsPlanPepSubmitting] = useState(false);
	const planPepSendingRef = useRef(false);
	const planPepSubmittingRef = useRef(false);

	useEffect(() => {
		setIsPlanPepOpen(false);
		setPlanPepCode("");
		setPlanPepError(null);
		setPlanPepTargetPhone(null);
		setPlanPepCooldownSec(0);
	}, [basePlan?.id, data.organizationId, data.patientId]);

	useEffect(() => {
		if (planPepCooldownSec <= 0) return;
		const timer = setTimeout(() => setPlanPepCooldownSec((s) => Math.max(0, s - 1)), 1000);
		return () => clearTimeout(timer);
	}, [planPepCooldownSec]);

	const activeTierObj = useMemo(() => {
		if (!data.threeTierModel || !selectedTier) return undefined;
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

	const currentPlan: PatientTreatmentPlan | undefined = useMemo(() => {
		if (!basePlan) return undefined;
		if (activeTierObj?.stages && activeTierObj.stages.length > 0) {
			const tierCostKop =
				parseStrictRublesToKopecks(activeTierObj.totalCostRub) ??
				parseStrictRublesToKopecks(basePlan.totalCostRub) ??
				toExactKopecks(0);
			const tierStages = activeTierObj.stages;
			const isDefaultTier =
				selectedTier !== null && selectedTier === (data.threeTierModel?.selectedTier ?? null);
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

	const handleRequestPlanPep = async () => {
		if (planPepSendingRef.current) return;
		const token = resolvePortalToken(undefined, data.organizationId, data.patientId);
		if (!basePlan?.id || !token) {
			onShowToast?.("Войдите в личный кабинет, чтобы получить SMS-код для согласования плана");
			return;
		}
		planPepSendingRef.current = true;
		setIsPlanPepOpen(true);
		setPlanPepError(null);
		setIsPlanPepSending(true);
		try {
			const res = await requestPortalTreatmentPlanPepApi(basePlan.id, token);
			setPlanPepTargetPhone(res.targetPhone ?? null);
			setPlanPepCooldownSec(res.cooldownSeconds ?? 60);
			onShowToast?.("Код подтверждения отправлен по SMS");
		} catch (err) {
			clientLogger.warn("[TreatmentPlanTab] Ошибка отправки SMS-кода для согласования плана:", err);
			setPlanPepError(
				err instanceof Error
					? err.message
					: "Не удалось отправить SMS-код — проверьте связь и нажмите «Отправить снова».",
			);
		} finally {
			planPepSendingRef.current = false;
			setIsPlanPepSending(false);
		}
	};

	const handleConfirmPlanPep = async () => {
		if (planPepSubmittingRef.current) return;
		const token = resolvePortalToken(undefined, data.organizationId, data.patientId);
		if (!basePlan?.id || !token) {
			setPlanPepError("Сессия истекла. Войдите в личный кабинет и запросите код снова.");
			return;
		}
		const cleanCode = planPepCode.replace(/\D/g, "").slice(0, 6);
		if (cleanCode.length !== 6) {
			setPlanPepError("Введите 6 цифр из SMS-сообщения.");
			return;
		}
		planPepSubmittingRef.current = true;
		setPlanPepError(null);
		setIsPlanPepSubmitting(true);
		try {
			await approvePortalTreatmentPlanApi(
				basePlan.id,
				{
					pepCode: cleanCode,
					...(selectedTier ? { selectedTier } : {}),
				},
				token,
			);
			const signed = signTreatmentPlanWithPep(currentPlan, data.phone, cleanCode, data.fullName);
			setLocalApproved(true);
			setIsPlanPepOpen(false);
			setPlanPepCode("");
			setPlanPepError(null);
			if (onApproveTreatmentPlan) onApproveTreatmentPlan(signed);
			if (onShowToast) onShowToast("План лечения согласован");
		} catch (err) {
			clientLogger.warn("[TreatmentPlanTab] Ошибка согласования плана на сервере:", err);
			setPlanPepError(
				err instanceof Error
					? err.message
					: "Не удалось подтвердить согласование. Проверьте код и попробуйте снова.",
			);
		} finally {
			planPepSubmittingRef.current = false;
			setIsPlanPepSubmitting(false);
		}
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
	const clinicYear = getPortalClinicYear(data.clinicInfo?.timezone);
	const effectiveCurrency = (
		data.clinicInfo?.currencyCode ??
		activeStaffUiLocaleState.currencyCode ??
		"RUB"
	).trim().toUpperCase();
	const showRussianNdfl = effectiveCurrency === "RUB";

	let planCode01Kop = 0;
	let planCode02Kop = 0;
	for (const stage of currentPlan.stages) {
		const stageKop = parseStrictRublesToKopecks(stage.costRub);
		if (stageKop === null || stageKop <= 0) continue;
		const combinedTitle = `${stage.titleRu} ${stage.procedures.join(" ")}`;
		if (isExpensiveTaxDeductionService(undefined, combinedTitle)) {
			planCode02Kop += stageKop;
		} else {
			planCode01Kop += stageKop;
		}
	}
	const planTaxSplit = computeNdflRefundSplitKopecks(planCode01Kop, planCode02Kop);
	const estimatedTaxRefundRub = Math.round(kopecksToRubles(planTaxSplit.totalRefundKop));
	const paidTaxDeduction = calculatePatientTaxDeduction(
		data.invoices || [],
		clinicYear,
		data.clinicInfo?.timezone,
	);
	const paidTaxRefundRub = Math.round(paidTaxDeduction.totalRefundRub);
	const portalTokenForDownload = resolvePortalToken(undefined, data.organizationId, data.patientId);

	return (
		<div className="pc-tab-content-container max-md:pb-24" data-testid="pc-treatment-plan-tab">
			<TreatmentPlanHeroCard
				currentPlan={currentPlan}
				isPlanApproved={isPlanApproved}
				completedStages={completedStages}
				totalStages={currentPlan.stages.length}
				isPepStepOpen={isPlanPepOpen && !isPlanApproved}
				onApprovePlan={() => {
					void handleRequestPlanPep();
				}}
				onPrintEstimate={() =>
					openPrintWindow(
						generateTreatmentPlanEstimateHtml(
							isPlanApproved ? { ...currentPlan, approvedByPatient: true } : currentPlan,
							data,
						),
					)
				}
				onOpenClinicalScans={onOpenClinicalScans}
				isClinicalScansOpen={isClinicalScansOpen}
			/>
			{isPlanPepOpen && !isPlanApproved && (
				<div
					className="rounded-[var(--pc-radius-md)] border border-[var(--pc-border)] p-4 flex flex-col gap-3"
					style={{ backgroundColor: "var(--paper, var(--pc-surface))" }}
					data-testid="pc-plan-pep-panel"
				>
					<div className="flex items-start gap-2.5">
						<Lock size={18} className="text-[var(--pc-accent-text)] shrink-0 mt-0.5" />
						<div className="min-w-0">
							<strong className="text-sm text-[var(--pc-text-main)] block">
								Подтверждение плана лечения по SMS
							</strong>
							<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)]">
								{isPlanPepSending
									? "Отправляем 6-значный код подтверждения на ваш телефон."
									: `Введите 6-значный код из SMS${planPepTargetPhone ? ` (${planPepTargetPhone})` : ""}, чтобы утвердить план лечения.`}
							</p>
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<DenteInput
							type="text"
							inputMode="numeric"
							autoComplete="one-time-code"
							maxLength={6}
							placeholder="000000"
							aria-label="Код подтверждения из SMS"
							containerClassName="w-36 shrink-0"
							className="font-mono text-center tracking-widest"
							value={planPepCode}
							onChange={(e) => {
								setPlanPepCode(e.target.value.replace(/\D/g, "").slice(0, 6));
								if (planPepError) setPlanPepError(null);
							}}
							data-testid="plan-pep-otp-input"
						/>
						<DenteButton
							variant="primary"
							size="sm"
							onClick={() => {
								void handleConfirmPlanPep();
							}}
							data-testid="plan-pep-confirm-btn"
							leftIcon={<ShieldCheck className="w-3.5 h-3.5 shrink-0" />}
						>
							{isPlanPepSubmitting ? "Проверяем код" : "Подтвердить план"}
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								void handleRequestPlanPep();
							}}
							data-testid="plan-pep-resend-btn"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						>
							{planPepCooldownSec > 0
								? `Повторить (${planPepCooldownSec} сек.)`
								: "Отправить снова"}
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => {
								setIsPlanPepOpen(false);
								setPlanPepCode("");
								setPlanPepError(null);
							}}
							data-testid="plan-pep-cancel-btn"
						>
							Отмена
						</DenteButton>
					</div>
					{planPepError && (
						<p
							className="m-0 text-xs font-medium text-[var(--pc-danger-fg)]"
							role="alert"
							data-testid="plan-pep-otp-error"
						>
							{planPepError}
						</p>
					)}
				</div>
			)}
			<div className="pc-formula-card" data-testid="pc-treatment-formula-section">
				<PatientPlanDentalFormula
					teeth={patientTeeth}
					showHealthIndex={true}
					scans={data.scans}
					onOpenClinicalScans={onOpenClinicalScans}
				/>
			</div>
			<div className={`grid grid-cols-1 ${showRussianNdfl ? "lg:grid-cols-2" : ""} gap-3`}>
				<div className="pc-all-inclusive-banner" data-testid="pc-all-inclusive-banner">
					<div className="pc-ai-icon"><ShieldCheck size={20} /></div>
					<div className="pc-ai-text">
						<strong className="pc-ai-title">Честная стоимость — всё включено</strong>
						<p className="pc-ai-desc">Анестезия, прицельные снимки и стерильный набор включены в цену каждого этапа без доплат.</p>
					</div>
				</div>
				{showRussianNdfl && (
					<div
						className="pc-tax-refund-card rounded-[var(--pc-radius-md)] border border-[var(--pc-border)] p-4 flex flex-col items-start justify-between gap-3"
						data-testid="pc-plan-tax-deduction-card"
						style={{ backgroundColor: "var(--paper, var(--pc-surface))" }}
					>
						<div className="flex items-start gap-2.5 min-w-0 text-left">
							<ReceiptText size={18} className="text-[var(--pc-accent-text)] shrink-0 mt-0.5" />
							<div className="min-w-0">
								<strong className="text-sm text-[var(--pc-text-main)] block">
									Налоговый вычет 13% НДФЛ: до {formatRubles(estimatedTaxRefundRub)}
								</strong>
								<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)]">
									{paidTaxDeduction.totalSpentRub > 0
										? `По оплаченным счетам (${formatRubles(paidTaxDeduction.totalSpentRub)}) доступно к возврату ${formatRubles(paidTaxRefundRub)}.`
										: "Расчёт по этапам плана: обычное лечение (код 01) — лимит 150 000 ₽ в год, дорогостоящее (код 02) — без лимита."}
									{planTaxSplit.isCode01Capped
										? " Лимит кода 01 (19 500 ₽) учтён."
										: ""}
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
								void downloadPatientTaxCertificate1151156(
									data,
									clinicYear,
									portalTokenForDownload,
								);
								if (onShowToast) onShowToast("Справка для налогового вычета готова");
							}}
						>
							Скачать справку
						</DenteButton>
					</div>
				)}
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
