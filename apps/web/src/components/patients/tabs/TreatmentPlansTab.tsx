/**
 * TreatmentPlansTab.tsx — Интерактивная вкладка планов лечения и 3-уровневых смет в карточке пациента
 *
 * Архитектурные инварианты:
 * 1. 3-Tier альтернативы: «Эконом», «Оптимум» (рекомендация клиники), «Премиум» с мгновенным переключением.
 * 2. Честный Empty State при отсутствии планов: «У пациента нет сохраненных планов лечения» с Primary CTA «+ Составить план лечения».
 * 3. Мандат 8e: Автономия врача — скидки от 0% до 100% без паролей, печать в любой момент (Черновик/Утверждено).
 * 4. Мандат 8x & 8ap: Ноль бюрократического канцелярита и советских приказов.
 * 5. Apple HIG: Сенсорная зона >= 44px, форматирование копеек в рубли, ровно 1 Primary CTA.
 * 6. Мандат 8b/8zi: Золотой стандарт размера файла (200-300 строк). Декомпозирован по протоколу /decomposer.
 */

import React, { useState, useCallback, useEffect, useMemo } from "react";
import {
	Plus,
	Printer,
	Sparkles,
	CheckCircle2,
	Percent,
	ChevronDown,
	CreditCard,
	Copy,
	ClipboardList,
	RefreshCw,
	AlertCircle,
	FileText,
	Presentation,
} from "lucide-react";
import type { StaffRole, Synthesize3TierPlanResponse } from "@dental/shared";
import {
	calculatePercentDiscountKopecks,
	formatShortEntityCode,
	kopecksToRubles,
	resolveClinicTimeZone,
	rublesToKopecks,
} from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { TreatmentPlanItem } from "../../treatment-plans/types";
import type { AnyTreatmentPlanItem } from "../plansList/treatmentPlansListTypes";
import { TreatmentPlansList } from "../TreatmentPlansList";
import type { TreatmentPlansListProps } from "../plansList/treatmentPlansListTypes";
import type { PatientGeneralInfo } from "./PatientGeneralInfoTab";
import { ThreeTierComparisonPanel, synthesizeThreeTierPlanApi } from "../../treatment-plans/threeTier";
import { StageMaterialsSummarySection } from "../../treatment-plans/StageMaterialsAccordionSection";
import type { InventoryItemLookup } from "../../treatment-plans/materialEngine/inventoryMatching";
import { useClinicBranding } from "../../../providers/ClinicBrandingProvider";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../../store/appStore";
import { TreatmentPlanContractPrint } from "../../treatment-plans/TreatmentPlanContractPrint";
import { TreatmentPlanCompletedActPrint } from "../../treatment-plans/completedActPrint";
import {
	type TierCategory,
	type TreatmentTierOption,
	type PatientTreatmentPlanStageDto,
	type PatientTreatmentPlanItemDto,
	type PatientTreatmentPlanDto,
	DEMO_CANONICAL_TREATMENT_PLAN,
} from "./treatmentPlans/treatmentPlansTabConstants";
import { TreatmentPlansDoctorDiscountModal } from "./treatmentPlans/TreatmentPlansDoctorDiscountModal";
import { TreatmentPlansSavedListSelector } from "./treatmentPlans/TreatmentPlansSavedListSelector";
import { useTreatmentPlansHydration } from "./treatmentPlans/useTreatmentPlansHydration";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteDropdownMenu, type DenteDropdownMenuItem } from "../../ui";
import { CopilotContextActionButton } from "../../copilot/CopilotContextActionButton";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

// Re-export constants and types for complete backward compatibility
export {
	DEMO_CANONICAL_TREATMENT_PLAN,
	type TierCategory,
	type TreatmentTierOption,
	type PatientTreatmentPlanStageDto,
	type PatientTreatmentPlanItemDto,
	type PatientTreatmentPlanDto,
	type TreatmentPlanItem,
};

function toTierCategory(tierId: string): TierCategory {
	if (tierId === "economy" || tierId === "premium") return tierId;
	return "optimum";
}

export function formatTreatmentPlanContractNumber(
	patientId: string | null | undefined,
	clinicTimezone?: string | null | undefined,
	referenceDate: Date | string | number = new Date(),
): string {
	const year = getClinicWallClockParts(referenceDate, resolveClinicTimeZone(clinicTimezone)).year;
	const patientCode = formatShortEntityCode(patientId, 6);
	return patientCode ? `D-${year}-${patientCode}` : `D-${year}`;
}

export interface TreatmentPlansTabProps {
	patient?: PatientGeneralInfo | null | undefined;
	patientId?: string | undefined;
	items?: readonly AnyTreatmentPlanItem[] | undefined;
	plans?: PatientTreatmentPlanDto[] | undefined;
	tiers?: TreatmentTierOption[] | undefined;
	onOpenPlanPresenter?: ((planId?: string | undefined, tierId?: TierCategory | undefined) => void) | undefined;
	onSendToCheckout?: ((tierId: string, amountRub: number, amountKopecks?: number | undefined) => void) | undefined;
	onPrintPlan?: ((isDraft: boolean) => void) | undefined;
	userRole?: StaffRole | undefined;
	clinicMode?: string | null | undefined;
	canViewMaterialsEconomics?: boolean | undefined;
	inventoryItems?: readonly InventoryItemLookup[] | undefined;
	initialMaterialsExpanded?: boolean | undefined;
	className?: string | undefined;
}

export type PlanOptionsViewportTier = "mobile" | "tablet" | "desktop";

export interface BuildPlanOptionsMenuItemsParams {
	readonly viewportTier: PlanOptionsViewportTier;
	readonly effectiveItemsCount: number;
	readonly isProceduresListExpanded: boolean;
	readonly doctorDiscountPercent: number;
	readonly hasSendToCheckout: boolean;
	readonly copiedFeedback: boolean;
	readonly onToggleProceduresList: () => void;
	readonly onOpenDiscounts: () => void;
	readonly onPrintPlan: (isDraft: boolean) => void;
	readonly onSendToCheckout: () => void;
	readonly onOpenActPrint: () => void;
	readonly onCopySummary: () => void;
}

export function buildPlanOptionsMenuItems(
	params: BuildPlanOptionsMenuItemsParams,
): DenteDropdownMenuItem[] {
	const items: DenteDropdownMenuItem[] = [];
	if (params.viewportTier === "mobile") {
		items.push(
			{
				id: "toggle-procedures",
				label: params.isProceduresListExpanded
					? `Скрыть позиции (${params.effectiveItemsCount})`
					: `Позиции (${params.effectiveItemsCount})`,
				icon: <ChevronDown className={`w-4 h-4 text-current shrink-0 transition-transform ${params.isProceduresListExpanded ? "rotate-180" : ""}`} />,
				testId: "btn-toggle-procedures-list-mobile",
				onSelect: params.onToggleProceduresList,
			},
			{
				id: "discount",
				label: params.doctorDiscountPercent > 0 ? `Скидка ${params.doctorDiscountPercent}%` : "Скидка врача",
				icon: <Percent className="w-4 h-4 text-[var(--success)] shrink-0" />,
				onSelect: params.onOpenDiscounts,
			},
			{
				id: "print-estimate",
				label: "Печать сметы",
				icon: <Printer className="w-4 h-4 text-current shrink-0" />,
				onSelect: () => params.onPrintPlan(false),
			},
		);
		if (params.hasSendToCheckout) {
			items.push({
				id: "checkout",
				label: "В кассу",
				icon: <CreditCard className="w-4 h-4 text-current shrink-0" />,
				onSelect: params.onSendToCheckout,
			});
		}
	}
	if (params.viewportTier !== "desktop") {
		items.push({
			id: "print-draft",
			label: "Печать черновика",
			icon: <FileText className="w-4 h-4 text-current shrink-0" />,
			onSelect: () => params.onPrintPlan(true),
		});
	}
	items.push(
		{
			id: "print-act",
			label: "Акт работ",
			icon: <ClipboardList className="w-4 h-4 text-current shrink-0" />,
			testId: "btn-print-act",
			onSelect: params.onOpenActPrint,
		},
		{
			id: "copy-summary",
			label: params.copiedFeedback ? "Скопировано!" : "В мессенджер",
			icon: <Copy className="w-4 h-4 text-current shrink-0" />,
			testId: "btn-copy-plan-summary",
			onSelect: params.onCopySummary,
		},
	);
	return items;
}

export const TreatmentPlansTab: React.FC<TreatmentPlansTabProps> = React.memo(
	function TreatmentPlansTab({
		patient,
		patientId: propPatientId,
		items: propItems,
		plans: propPlans,
		tiers: propTiers,
		onOpenPlanPresenter,
		onSendToCheckout,
		onPrintPlan,
		userRole,
		clinicMode,
		canViewMaterialsEconomics,
		inventoryItems,
		initialMaterialsExpanded = false,
		className = "",
	}) {
		const { branding } = useClinicBranding();
		const clinicTimezone = useEffectiveClinicTimezone();
		const clinicDisplayName = branding.clinicName;
		const {
			effectivePatientId,
			loadedPlans,
			selectedPlanId,
			setSelectedPlanId,
			isLoading,
			fetchError,
			setReloadTrigger,
			activePlan,
			effectiveItems,
			planStages,
			canonicalTiers,
			effectiveTiers,
			hasActivePlans,
			activeTierData,
			activeCanonicalTier,
			completedActData,
			selectedTier,
			setSelectedTier,
			doctorDiscountPercent,
			setDoctorDiscountPercent,
			discountedTotalRub,
		} = useTreatmentPlansHydration({
			patient,
			patientId: propPatientId,
			items: propItems,
			plans: propPlans,
			tiers: propTiers,
			clinicName: clinicDisplayName,
			clinicTimezone,
		});

		const activeDoctorName = useAppStore(
			(s) => s.activeDoctorName ?? "",
		);

		const [isDiscountsModalOpen, setIsDiscountsModalOpen] = useState<boolean>(false);
		const [copiedFeedback, setCopiedFeedback] = useState<boolean>(false);
		const [isContractPrintOpen, setIsContractPrintOpen] = useState<boolean>(false);
		const [isActPrintOpen, setIsActPrintOpen] = useState<boolean>(false);
		const [isProceduresListExpanded, setIsProceduresListExpanded] = useState<boolean>(false);
		const [isActionsMenuOpen, setIsActionsMenuOpen] = useState<boolean>(false);
		const [menuViewportTier, setMenuViewportTier] = useState<PlanOptionsViewportTier>("desktop");
		const [, setIsPrintDraft] = useState<boolean>(false);
		const [synthesized3TierPlan, setSynthesized3TierPlan] = useState<Synthesize3TierPlanResponse | null>(null);
		const isEmbeddedInPatientModal = Boolean(onOpenPlanPresenter && onSendToCheckout);

		useEffect(() => {
			if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
			const mqMobile = window.matchMedia("(max-width: 639.98px)");
			const mqTablet = window.matchMedia("(max-width: 1023.98px)");
			const syncTier = () => {
				if (mqMobile.matches) setMenuViewportTier("mobile");
				else if (mqTablet.matches) setMenuViewportTier("tablet");
				else setMenuViewportTier("desktop");
			};
			syncTier();
			mqMobile.addEventListener?.("change", syncTier);
			mqTablet.addEventListener?.("change", syncTier);
			return () => {
				mqMobile.removeEventListener?.("change", syncTier);
				mqTablet.removeEventListener?.("change", syncTier);
			};
		}, []);

		const tiersHaveIdenticalTotals = useMemo(() => {
			if (canonicalTiers.length < 2) return false;
			const first = canonicalTiers[0]?.totalRub ?? 0;
			return canonicalTiers.every((t) => t.totalRub === first);
		}, [canonicalTiers]);

		useEffect(() => {
			setSynthesized3TierPlan(null);
			if (
				typeof window === "undefined" ||
				!effectivePatientId ||
				(propTiers && propTiers.length > 0) ||
				(propItems && propItems.length > 0) ||
				!hasActivePlans ||
				!tiersHaveIdenticalTotals
			) {
				return;
			}
			const controller = new AbortController();
			const summaryParts = effectiveItems
				.map((it) => it.name)
				.filter((n): n is string => Boolean(n && n.trim()))
				.slice(0, 6);
			const voiceSummary =
				summaryParts.length > 0
					? summaryParts.join(", ")
					: "профессиональная гигиена, лечение кариеса, эндодонтия, имплантация и коронка";

			void synthesizeThreeTierPlanApi(
				{
					patientId: effectivePatientId,
					voiceSummary,
					installmentMonths: 12,
				},
				{ signal: controller.signal },
			)
				.then((result) => {
					const hasSynthesizedContent = Boolean(
						result?.tiers?.some(
							(tier) =>
								Number(tier.totalKopecks) > 0 ||
								tier.stages.some((stage) => stage.items.length > 0),
						),
					);
					if (!controller.signal.aborted && hasSynthesizedContent) {
						setSynthesized3TierPlan(result);
					}
				})
				.catch((err: unknown) => {
					if (err instanceof Error && err.name === "AbortError") return;
					clientLogger.warn("[TreatmentPlansTab] 3-tier catalog synthesis skipped", err, {
						module: "TreatmentPlansTab",
					});
				});

			return () => {
				controller.abort();
			};
		}, [effectivePatientId, selectedPlanId, propTiers, propItems, hasActivePlans, tiersHaveIdenticalTotals, effectiveItems]);

		const activeSynthVariant = useMemo(
			() =>
				selectedTier
					? (synthesized3TierPlan?.tiers.find((t) => t.tierId === selectedTier) ?? null)
					: null,
			[synthesized3TierPlan, selectedTier],
		);
		const displayPlanTitle = activeSynthVariant
			? activeSynthVariant.labelRu.replace(/^★\s*/, "")
			: (activeTierData?.title ?? activePlan?.name ?? "План лечения");
		const displayTotalRub = useMemo(() => {
			if (!activeSynthVariant || Number(activeSynthVariant.totalKopecks) <= 0) {
				return discountedTotalRub;
			}
			const rawKopecks = Number(activeSynthVariant.totalKopecks);
			const clamped = Math.min(100, Math.max(0, doctorDiscountPercent));
			const discountKopecks = calculatePercentDiscountKopecks(rawKopecks, clamped);
			const afterDiscountKopecks = Math.max(0, rawKopecks - discountKopecks);
			return kopecksToRubles(afterDiscountKopecks);
		}, [activeSynthVariant, discountedTotalRub, doctorDiscountPercent]);

		const handleCopyTierSummary = useCallback(async () => {
			const clinicLine = clinicDisplayName ? `\n${clinicDisplayName}` : "";
			const warrantyLine = activeTierData ? `\nГарантия: ${activeTierData.warrantyYears} года` : "";
			const text = `План лечения: «${displayPlanTitle}»\nСтоимость: ${displayTotalRub.toLocaleString("ru-RU")} ₽${warrantyLine}${clinicLine}`;
			const ok = await copyToClinicClipboard(text);
			if (ok) {
				setCopiedFeedback(true);
				setTimeout(() => setCopiedFeedback(false), 2000);
			} else {
				showToast(
					"Не удалось скопировать расчёт — выделите и скопируйте вручную",
					"warning",
				);
			}
		}, [activeTierData, displayPlanTitle, displayTotalRub, clinicDisplayName]);

		const handlePrint = useCallback(
			(isDraft: boolean) => {
				setIsPrintDraft(isDraft);
				setIsContractPrintOpen(true);
				if (onPrintPlan) {
					onPrintPlan(isDraft);
				}
			},
			[onPrintPlan],
		);

		const handleOpenPresenter = useCallback(
			(planId?: string, tier?: TierCategory | null) => {
				const resolvedTier = tier ?? selectedTier ?? undefined;
				if (onOpenPlanPresenter) {
					onOpenPlanPresenter(planId ?? activePlan?.id, resolvedTier);
				} else if (typeof window !== "undefined") {
					const targetId = planId ?? activePlan?.id;
					emitClinicEvent("desktop:open-treatment-plan", {
								planId: targetId,
								patientId: effectivePatientId,
								patientName: patient?.fullName,
								tier: resolvedTier,
							});
				}
			},
			[onOpenPlanPresenter, activePlan?.id, selectedTier, effectivePatientId, patient?.fullName],
		);

		// Индикатор загрузки планов лечения
		if (isLoading && loadedPlans.length === 0) {
			return (
				<div
					className={`treatment-plans-tab flex flex-col items-center justify-center p-8 sm:p-12 text-center rounded-2xl border border-[var(--line)] bg-[var(--paper)] ${className}`}
					data-testid="treatment-plans-tab-loading"
				>
					<div className="w-12 h-12 rounded-2xl bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center mb-3">
						<RefreshCw className="w-6 h-6 animate-spin text-[var(--teal-text)]" />
					</div>
					<h3 className="text-sm font-bold text-[var(--ink)] mb-1">
						Загружаем планы лечения
					</h3>
					<p className="text-xs text-[var(--muted)]">
						Синхронизация с историей приёма и базой данных
					</p>
				</div>
			);
		}

		// Состояние ошибки загрузки с кнопкой повтора
		if (fetchError && loadedPlans.length === 0) {
			return (
				<div
					className={`treatment-plans-tab flex flex-col items-center justify-center p-8 text-center rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] ${className}`}
					data-testid="treatment-plans-tab-error"
				>
					<div className="w-12 h-12 rounded-2xl bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-center mb-3">
						<AlertCircle className="w-6 h-6" />
					</div>
					<h3 className="text-sm font-bold text-[var(--ink)] mb-1">
						Не удалось загрузить планы лечения
					</h3>
					<p className="text-xs text-[var(--muted)] max-w-sm mb-4">
						{fetchError}
					</p>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setReloadTrigger((n) => n + 1)}
						className="max-sm:min-h-[44px] rounded-xl shadow-xs"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Повторить попытку</span>
					</DenteButton>
				</div>
			);
		}

		// Честный Empty State при отсутствии сохраненных планов
		if (!hasActivePlans) {
			return (
				<div
					className={`treatment-plans-tab flex flex-col items-center justify-center p-8 sm:p-12 text-center rounded-2xl border border-[var(--line)] bg-[var(--paper)] ${className}`}
					data-testid="treatment-plans-tab-empty"
				>
					<div className="w-14 h-14 rounded-2xl bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center mb-4">
						<ClipboardList className="w-7 h-7" />
					</div>
					<h3 className="text-base sm:text-lg font-bold text-[var(--ink)] mb-1">
						У пациента нет сохраненных планов лечения
					</h3>
					<p className="text-xs sm:text-sm text-[var(--muted)] max-w-md mb-6">
						Составьте комплексный план терапии, хирургии или ортопедии с 3 альтернативными сметами для пациента
					</p>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={() => handleOpenPresenter(undefined, undefined)}
						className="max-sm:min-h-[44px] px-6 rounded-xl shadow-sm"
						data-testid="btn-create-treatment-plan"
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
					>
						<span>Составить план лечения</span>
					</DenteButton>
				</div>
			);
		}

		return (
			<div
				className={`treatment-plans-tab flex flex-col gap-2 w-full pb-2 text-[var(--ink)] ${className}`}
				data-testid="treatment-plans-tab"
			>
				{/* 0. СЕЛЕКТОР СОХРАНЕННЫХ ПЛАНОВ ПАЦИЕНТА */}
				<TreatmentPlansSavedListSelector
					loadedPlans={loadedPlans}
					selectedPlanId={selectedPlanId}
					onSelectPlan={(id) => setSelectedPlanId(id)}
					onNewPlan={() => handleOpenPresenter(undefined, selectedTier)}
				/>

				{/* 1. ВЕРХНИЙ БЛОК: ИТОГОВАЯ СМЕТА, ДЕЙСТВИЯ И 3-TIER АЛЬТЕРНАТИВЫ (без лишней внешней рамки) */}
				{hasActivePlans && (
					<div className="space-y-1.5 sm:space-y-2">
						<div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 min-w-0">
							<div className="flex items-center gap-2 min-w-0 flex-1 lg:min-w-[200px]">
								<div className="hidden sm:block p-2 rounded-xl bg-[var(--teal-soft)] text-[var(--teal-text)] shrink-0">
									<Sparkles className="w-4 h-4" />
								</div>
								<div className="min-w-0 flex-1">
									<h3 className="text-sm font-bold m-0 text-[var(--ink)] sm:whitespace-normal break-words lg:truncate">
										{effectiveTiers.length > 1 ? "Варианты плана лечения" : "План лечения пациента"}
									</h3>
									<p className="hidden sm:block text-xs text-[var(--muted)] m-0 break-words">
										{activeTierData ? (
											<>
												Итоговая смета («{displayPlanTitle}»):{" "}
												<strong className="text-[var(--ink)] font-bold whitespace-nowrap">
													{`${displayTotalRub.toLocaleString("ru-RU")}\u00A0₽`}
												</strong>
												{doctorDiscountPercent > 0 && (
													<span className="ml-1.5 text-[11px] font-bold text-[var(--success)]">
														(-{doctorDiscountPercent}%)
													</span>
												)}
											</>
										) : (
											"Выберите вариант тарифа ниже, чтобы зафиксировать итоговую смету"
										)}
									</p>
								</div>
							</div>

							{/* Единая спокойная панель действий (при встраивании в карту «Ассистент» уже есть в шапке карты) */}
							<div className="flex flex-wrap items-center justify-start lg:justify-end gap-1 lg:gap-1.5 min-w-0 lg:shrink-0">
								{!isEmbeddedInPatientModal && (
									<CopilotContextActionButton
										variant="secondary"
										size="sm"
										label="Ассистент"
										iconOnlyOnMobile
										title="Помощь ассистента со структурой плана лечения и объяснением этапов"
										prompt={`Помоги структурировать план лечения «${displayPlanTitle}» (${displayTotalRub.toLocaleString("ru-RU")} ₽, позиций: ${effectiveItems.length})${patient?.fullName ? ` для пациента ${patient.fullName}` : ""} и подготовить понятное объяснение этапов для пациента.`}
										sourceView="pipeline"
										focusedEntity={{
											kind: "treatment_plan",
											id: activePlan?.id ?? selectedPlanId ?? effectivePatientId ?? null,
											label: displayPlanTitle,
											summary: `${selectedTier ? `Тариф: ${selectedTier}, ` : ""}сумма: ${displayTotalRub.toLocaleString("ru-RU")} ₽, позиций: ${effectiveItems.length}`,
										}}
										data-testid="btn-treatment-plan-ask-copilot"
									/>
								)}

								{/* MOBILE ALTERNATIVE: btn-plan-more-actions ("Скидка врача") */}
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setIsDiscountsModalOpen(true)}
									className="!hidden sm:!inline-flex"
									data-testid="btn-open-doctor-discounts"
									title="Скидка врача от 0% до 100%"
									leftIcon={<Percent className="w-3.5 h-3.5 shrink-0 text-[var(--success)]" />}
								>
									<span>{doctorDiscountPercent > 0 ? `Скидка ${doctorDiscountPercent}%` : "Скидка"}</span>
								</DenteButton>

								{/* MOBILE ALTERNATIVE: btn-plan-more-actions ("Печать сметы") */}
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => handlePrint(false)}
									className="!hidden sm:!inline-flex"
									data-testid="btn-print-treatment-plan"
									title="Печать плана лечения и сметы"
									leftIcon={<Printer className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" />}
								>
									<span>Печать</span>
								</DenteButton>

								{/* MOBILE ALTERNATIVE: btn-plan-more-actions ("Печать черновика") */}
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => handlePrint(true)}
									className="!hidden lg:!inline-flex text-[var(--muted)] hover:text-[var(--ink)]"
									data-testid="btn-print-draft-plan"
									title="Печать со штампом Черновик"
									leftIcon={<FileText className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" />}
								>
									<span>Черновик</span>
								</DenteButton>

								{/* MOBILE ALTERNATIVE: btn-plan-more-actions ("В кассу") */}
								{onSendToCheckout && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => onSendToCheckout(selectedTier ?? "", displayTotalRub, rublesToKopecks(displayTotalRub))}
										className="!hidden sm:!inline-flex rounded-xl"
										data-testid="btn-send-to-checkout"
										title="Передать смету в кассу для формирования чека"
										leftIcon={<CreditCard className="w-3.5 h-3.5 shrink-0 text-[var(--muted)]" />}
									>
										<span>В кассу</span>
									</DenteButton>
								)}

								<DenteButton
									type="button"
									variant={isEmbeddedInPatientModal ? "secondary" : "primary"}
									size="sm"
									onClick={() => handleOpenPresenter(activePlan?.id, selectedTier)}
									className={`max-sm:min-h-[44px] max-sm:!px-2.5 sm:px-2.5 lg:px-3.5 rounded-xl ${!isEmbeddedInPatientModal ? "primary-button" : ""}`}
									data-testid="btn-primary-plan-action"
									leftIcon={<Presentation className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />}
								>
									<span className="whitespace-nowrap">Презентация</span>
								</DenteButton>

								<DenteDropdownMenu
									align="end"
									title="Опции плана"
									open={isActionsMenuOpen}
									onOpenChange={setIsActionsMenuOpen}
									testId="plan-options-portal-menu"
									trigger={
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											aria-haspopup="menu"
											aria-expanded={isActionsMenuOpen}
											className="max-sm:min-h-[44px] max-sm:!px-2"
											data-testid="btn-plan-more-actions"
											rightIcon={<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />}
										>
											<span>Опции плана</span>
										</DenteButton>
									}
									items={buildPlanOptionsMenuItems({
										viewportTier: menuViewportTier,
										effectiveItemsCount: effectiveItems.length,
										isProceduresListExpanded,
										doctorDiscountPercent,
										hasSendToCheckout: Boolean(onSendToCheckout),
										copiedFeedback,
										onToggleProceduresList: () => setIsProceduresListExpanded((prev) => !prev),
										onOpenDiscounts: () => setIsDiscountsModalOpen(true),
										onPrintPlan: handlePrint,
										onSendToCheckout: () => {
											onSendToCheckout?.(selectedTier ?? "", displayTotalRub, rublesToKopecks(displayTotalRub));
										},
										onOpenActPrint: () => setIsActPrintOpen(true),
										onCopySummary: () => {
											void handleCopyTierSummary();
										},
									})}
								/>
							</div>
						</div>

						{/* 2. СВОДКА ПРОЦЕДУР ПЛАНА (на mobile раскрывается кнопкой в шапке, чтобы не теснить 3-tier) */}
						<div className={`${isProceduresListExpanded ? "block" : "hidden sm:block"} pt-2 border-t border-[var(--line)]`}>
							<div className="hidden sm:flex items-center justify-between flex-wrap gap-2">
								<h4 className="text-xs font-semibold text-[var(--muted)] m-0">
									Позиции процедур ({effectiveItems.length})
								</h4>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setIsProceduresListExpanded((prev) => !prev)}
									data-testid="btn-toggle-procedures-list"
									rightIcon={<ChevronDown className={`w-3.5 h-3.5 text-[var(--muted)] shrink-0 transition-transform ${isProceduresListExpanded ? "rotate-180" : ""}`} />}
								>
									<span>{isProceduresListExpanded ? "Скрыть позиции" : "Показать позиции"}</span>
								</DenteButton>
							</div>
							{isProceduresListExpanded && (
								<div className="sm:mt-2.5">
									<TreatmentPlansList
										items={effectiveItems}
										onOpenPlan={(planId) => handleOpenPresenter(planId, selectedTier)}
										onNewPlanItem={() => handleOpenPresenter(activePlan?.id, selectedTier)}
									/>
								</div>
							)}
						</div>

						{/* 3-тарифный презентер планов лечения */}
						{(synthesized3TierPlan || canonicalTiers.length > 0) && (
							<div data-testid="tier-cards-selector" className="w-full">
								<ThreeTierComparisonPanel
									data={synthesized3TierPlan}
									tiers={canonicalTiers}
									selectedTierId={selectedTier}
									onSelectTier={(tierId) => setSelectedTier(toTierCategory(tierId))}
									onOpenCatalogPicker={() => handleOpenPresenter(activePlan?.id, selectedTier)}
									hideMobileThumbBar={true}
								/>
							</div>
						)}

						{/* Себестоимость и расход материалов по этапам (только для ролей с analytics.pnl) */}
						<StageMaterialsSummarySection
							stages={activeCanonicalTier.stages.length > 0 ? activeCanonicalTier.stages : planStages}
							userRole={userRole}
							clinicMode={clinicMode}
							canViewMaterialsEconomics={canViewMaterialsEconomics}
							inventoryItems={inventoryItems}
							initialExpanded={initialMaterialsExpanded}
						/>
					</div>
				)}

				{/* 3. МОДАЛКА СКИДОК ЛЕЧАЩЕГО ВРАЧА (0% - 100% ПО МАНДАТУ 8e) */}
				<TreatmentPlansDoctorDiscountModal
					isOpen={isDiscountsModalOpen}
					onClose={() => setIsDiscountsModalOpen(false)}
					currentDiscountPercent={doctorDiscountPercent}
					onApplyDiscount={(percent) => setDoctorDiscountPercent(percent)}
				/>

				{/* 4. МОНТИРОВАНИЕ ПЕЧАТНЫХ БЛАНКОВ (МАНДАТ 8aq) */}
				<TreatmentPlanContractPrint
					isOpen={isContractPrintOpen}
					tier={activeCanonicalTier}
					stages={planStages}
					patientName={patient?.fullName?.trim() || ""}
					patientId={effectivePatientId || ""}
					patientPhone={patient?.phone ?? undefined}
					patientBirthDate={patient?.birthDate ?? undefined}
					doctorFullName={activeDoctorName.trim() || ""}
					clinicName={clinicDisplayName}
					contractNumber={formatTreatmentPlanContractNumber(effectivePatientId, clinicTimezone)}
					discountPercent={doctorDiscountPercent}
					onClose={() => setIsContractPrintOpen(false)}
				/>

				<TreatmentPlanCompletedActPrint
					isOpen={isActPrintOpen}
					actData={completedActData}
					onClose={() => setIsActPrintOpen(false)}
				/>
			</div>
		);
	},
);

TreatmentPlansTab.displayName = "TreatmentPlansTab";
export default TreatmentPlansTab;
