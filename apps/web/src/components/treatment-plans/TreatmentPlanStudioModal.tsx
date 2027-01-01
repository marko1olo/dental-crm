/**
 * TreatmentPlanStudioModal.tsx — Интерактивная студия планов лечения и кресельный презентер (SSOT).
 * Мандаты 8b, 8zi: Целевой размер 250–350 строк (Sweet Spot). Консолидированный монолит без микро-шредера.
 * Мандат 8e: Автономия врача — свобода скидок до 100%, автосейв, кнопки НИКОГДА не блокируются (disabled=false).
 * Мандат 8am: Ровно 1 Primary CTA кнопка var(--teal) (#0d9488) на видимый экран, вторичные кнопки в нейтрале.
 * Мандат 8n: Простота для соло-врача и клиники у кресла — выбор из 3 вариантов, генератор по МКБ-10.
 * Мандат 8x & 8ap: Человеческий клинический язык без советского канцелярита в прод-UI.
 * Режимы глубины: Экспресс-смета (чистый 1-экранный интерфейс) и Клинический эксперт (этапы, гарантийный паспорт, фотопротокол).
 * Apple HIG: Сенсорная зона >= 44x44px, Drag Handle 36x5px, нативный Segmented Switcher на смартфонах (390x844).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	BarChart3, Package, UserCheck,
	ShieldCheck, Camera, Save, CreditCard, AlertCircle,
	CheckCircle2, FileText, Presentation,
} from "lucide-react";
import { ClinicBrandingProvider, useClinicBranding } from "../../providers/ClinicBrandingProvider";
import { PatientShowcaseStudio } from "../../features/treatment-plans/showcase";
import {
	buildShowcasePayloadFromStudio,
	fetchShowcasePhotosForPatient,
} from "../../features/treatment-plans/showcase/buildShowcasePayloadFromStudio";
import type { PatientShowcasePhoto } from "../../features/treatment-plans/showcase/types";
import type { TreatmentPlanTier, TreatmentPlanTierId, TreatmentPlanStage } from "./treatmentPlanTypes";
import type { ToothData } from "./types";
import { CANONICAL_CLINICAL_STAGES, buildAdaptiveCanonicalStages } from "./treatmentPlanCatalogData";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../store/appStore";
import { StudioTiersAndStagesTab } from "./studioTabs/StudioTiersAndStagesTab";
import { StudioInstallmentTab } from "./studioTabs/StudioInstallmentTab";
import { StudioClinicalBundlesTab } from "./studioTabs/StudioClinicalBundlesTab";
import type { CatalogServiceLookupItem } from "./treatmentPlanPricingEngine";
import { StudioCuratorAssignmentTab } from "./studioTabs/StudioCuratorAssignmentTab";
import { StudioWarrantyPassportTab } from "./studioTabs/StudioWarrantyPassportTab";
import { StudioPhotoProtocolTab } from "./studioTabs/StudioPhotoProtocolTab";
import {
	useStudioPlanLifecycle,
	type StudioDepthMode,
	type StudioTab,
} from "./studioModules/useStudioPlanLifecycle";
import {
	StudioDoctorDiscountBar,
	StudioModalHeaderActions,
	StudioPriceFreezeBar,
} from "./studioModules/StudioModalHeader";
import { StudioModalFooter } from "./studioModules/StudioModalFooter";
import { TreatmentPlanSignatureModal } from "./TreatmentPlanSignatureModal";
import { sendTreatmentPlanTelegramFollowup } from "./treatmentPlanMessengerHelper";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented, type DenteSegmentedOption } from "../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

if (typeof window !== "undefined") {
	void import("./styles/treatmentPlanStudio.css");
}

export type { StudioDepthMode, StudioTab };

export function mapDashboardServiceCatalogToLookup(
	serviceCatalog: readonly {
		readonly id: string;
		readonly title: string;
		readonly category: string;
		readonly basePriceRub: number;
		readonly active?: boolean | undefined;
		readonly code?: string | undefined;
		readonly standardCode?: string | null | undefined;
		readonly order804nCode?: string | null | undefined;
	}[] | null | undefined,
): readonly CatalogServiceLookupItem[] | undefined {
	if (!serviceCatalog || serviceCatalog.length === 0) return undefined;
	return serviceCatalog.map((item) => ({
		id: item.id,
		title: item.title,
		category: item.category,
		basePriceRub: item.basePriceRub,
		...(item.active !== undefined ? { active: item.active } : {}),
		...(item.code ? { code: item.code } : {}),
		...(item.standardCode ? { serviceCode: item.standardCode } : {}),
		...(item.order804nCode ? { order804nCode: item.order804nCode, code804n: item.order804nCode } : {}),
	}));
}

export interface TreatmentPlanStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientName?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
	readonly doctorFullName?: string | null | undefined;
	readonly doctorSpecialty?: string | null | undefined;
	readonly initialSelectedTierId?: TreatmentPlanTierId | undefined;
	readonly initialDepthMode?: StudioDepthMode | undefined;
	readonly initialStages?: readonly TreatmentPlanStage[] | undefined;
	readonly initialTiers?: readonly TreatmentPlanTier[] | undefined;
	readonly tiers?: readonly TreatmentPlanTier[] | undefined;
	readonly contractNumber?: string | undefined;
	readonly onSelectPlan?: ((plan: TreatmentPlanTier) => void) | undefined;
	readonly onPrintContract?: ((tier: TreatmentPlanTier) => void) | undefined;
	readonly onApprovePlan?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onConfirmSelection?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onApproveAndSign?: ((selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly onSaveDraft?: ((stages: readonly TreatmentPlanStage[], selectedTier: TreatmentPlanTier) => void) | undefined;
	readonly className?: string | undefined;
	readonly teeth?: readonly ToothData[] | undefined;
	readonly isDemoMode?: boolean | undefined;
	readonly initialActiveTab?: StudioTab | undefined;
	readonly planId?: string | null | undefined;
	readonly clinicName?: string | null | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly patientBirthDate?: string | null | undefined;
	readonly catalogPricelist?: readonly CatalogServiceLookupItem[] | undefined;
}

export const StudioApprovalErrorBanner: React.FC<{ readonly message: string }> = ({ message }) => (
	<div
		className="p-3 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] text-xs font-bold flex items-center gap-2"
		role="alert"
	>
		<AlertCircle className="w-4 h-4 text-current shrink-0" />
		<span>{message}</span>
	</div>
);

export const TreatmentPlanStudioModal: React.FC<TreatmentPlanStudioModalProps> = ({
	isOpen,
	onClose,
	patientName: propPatientName,
	patientId: propPatientId,
	organizationId: propOrganizationId,
	patientPhone: propPatientPhone,
	doctorFullName: propDoctorFullName,
	initialSelectedTierId = "optimum",
	initialDepthMode = "express",
	initialActiveTab = "tiers",
	initialStages,
	onApprovePlan,
	onConfirmSelection,
	onApproveAndSign,
	onSaveDraft,
	className = "",
	teeth,
	isDemoMode: explicitDemoMode,
	planId: propPlanId,
	clinicName: propClinicName,
	catalogPricelist: propCatalogPricelist,
}) => {
	const isDemo = explicitDemoMode ?? isDemoShowcaseMode();
	const { branding } = useClinicBranding();
	const patientId = propPatientId ?? undefined;
	const storePatient = useAppStore((s) =>
		patientId
			? s.dashboard?.patients?.find((p) => p.id === patientId)
			: undefined,
	);
	const patientName = propPatientName ?? storePatient?.fullName ?? (isDemo ? "Демо-пациент" : "");
	const patientPhone = propPatientPhone ?? storePatient?.phone ?? undefined;
	const storeDoctorFullName = useAppStore(
		(s) => s.activeDoctorName ?? null,
	);
	const doctorFullName = propDoctorFullName ?? storeDoctorFullName ?? (isDemo ? "Дежурный врач" : "");
	const storeClinicName = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.clinicName ?? null);
	const storeOrganizationId = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null);
	const organizationId = propOrganizationId ?? storeOrganizationId ?? undefined;
	const effectiveClinicTimezone = useEffectiveClinicTimezone();
	const storeServiceCatalog = useAppStore((s) => s.dashboard?.serviceCatalog);
	const catalogPricelist = useMemo<readonly CatalogServiceLookupItem[] | undefined>(() => {
		if (propCatalogPricelist !== undefined) return propCatalogPricelist;
		return mapDashboardServiceCatalogToLookup(storeServiceCatalog);
	}, [propCatalogPricelist, storeServiceCatalog]);
	const effectiveClinicName = propClinicName ?? storeClinicName ?? branding.clinicName;
	const tabsScrollRef = useRef<HTMLDivElement | null>(null);
	const mainRef = useRef<HTMLElement | null>(null);
	const [isCompactMobileFooter, setIsCompactMobileFooter] = useState(false);
	const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);
	const [isSendingTelegram, setIsSendingTelegram] = useState(false);

	useEffect(() => {
		if (!isOpen) {
			setIsSignatureModalOpen(false);
		}
	}, [isOpen, patientId]);

	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia("(max-width: 639px)");
		const sync = () => setIsCompactMobileFooter(mq.matches);
		sync();
		mq.addEventListener?.("change", sync);
		return () => mq.removeEventListener?.("change", sync);
	}, []);

	const {
		depthMode,
		setDepthMode,
		activeTab,
		setActiveTab,
		selectedTierId,
		setSelectedTierId,
		setStages,
		doctorDiscountPercent,
		setDoctorDiscountPercent,
		discountMode,
		discountModeError,
		isUpdatingDiscountMode,
		handleChangeDiscountMode,
		handleRetryDiscountMode,
		isDiscountBarOpen,
		setIsDiscountBarOpen,
		hasSavedServerPlan,
		isPriceFreezeBarOpen,
		setIsPriceFreezeBarOpen,
		priceFreezeStatus,
		priceFreezeError,
		isFreezingPrice,
		selectedFreezePolicy,
		setSelectedFreezePolicy,
		priceFrozenUntilLabel,
		handleFreezePrice,
		handleRefreshPriceFreeze,
		expandedStageId,
		setExpandedStageId,
		approvedSuccessMessage,
		approvalErrorMessage,
		draftSavedNotice,
		exportSuccessNotice,
		computedTiers,
		activeTier,
		sanitizedActiveTitle,
		currentPlanId,
		planStatus,
		savedPlansList,
		handleSelectSavedPlanById,
		handleUpdateStageStatus,
		handleUpdatePlanStatus,
		resetScrollTop,
		handleSelectDiagnosisPreset,
		handleGenerateFromTeeth,
		handleAddCustomStage,
		handleAddBundleToStages,
		handleAddItemToStage,
		handleRemoveItemFromStage,
		handleGenerateStageInvoice,
		handleApprove,
		handleSaveDraft,
		handleExportPdf,
		handleCloseWithReset,
		synthesized3TierPlan,
		isHydratingPlans,
		highlightedTooth,
		setHighlightedTooth,
		studioTeethData,
		handleApplySynthesizedPlan,
		handleSelectSynthesizedVariant,
	} = useStudioPlanLifecycle({
		isOpen,
		onClose,
		patientName,
		patientId,
		organizationId,
		doctorFullName,
		initialSelectedTierId,
		initialDepthMode,
		initialActiveTab,
		initialStages,
		teeth,
		isDemo,
		planId: propPlanId,
		clinicTimezone: effectiveClinicTimezone,
		onApprovePlan,
		onConfirmSelection,
		onApproveAndSign,
		onSaveDraft,
		mainRef,
	});

	const [showcasePhotos, setShowcasePhotos] = useState<readonly PatientShowcasePhoto[]>([]);
	const [installmentMonths, setInstallmentMonths] = useState<3 | 6 | 12 | 24>(12);

	useEffect(() => {
		if (!isOpen || activeTab !== "showcase" || !patientId || patientId === "anonymous") {
			return;
		}
		const controller = new AbortController();
		void fetchShowcasePhotosForPatient(patientId, controller.signal).then((loaded) => {
			if (!controller.signal.aborted) {
				setShowcasePhotos(loaded);
			}
		});
		return () => controller.abort();
	}, [activeTab, isOpen, patientId]);

	useEffect(() => {
		if (!isOpen) return;
		const scroller = tabsScrollRef.current;
		if (!scroller) return;
		const activeBtn = scroller.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
		if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
			activeBtn.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
		}
	}, [isOpen, activeTab, depthMode]);

	if (!isOpen) return null;

	const handleSendTelegramFollowup = async () => {
		const targetPlanId = currentPlanId ?? propPlanId ?? "";
		setIsSendingTelegram(true);
		try {
			const res = await sendTreatmentPlanTelegramFollowup(targetPlanId);
			showToast(
				res.message ??
					(res.ok
						? "Напоминание по плану отправлено в Telegram"
						: "Не удалось отправить напоминание в Telegram"),
				res.ok ? "success" : "warning",
			);
		} finally {
			setIsSendingTelegram(false);
		}
	};

	if (isSignatureModalOpen) {
		return (
			<TreatmentPlanSignatureModal
				isOpen={isSignatureModalOpen}
				tier={activeTier}
				patientName={patientName}
				patientId={patientId ?? ""}
				patientPhone={patientPhone}
				planId={currentPlanId ?? propPlanId ?? undefined}
				doctorFullName={doctorFullName || undefined}
				clinicName={effectiveClinicName || undefined}
				onClose={() => setIsSignatureModalOpen(false)}
				onSignedSuccess={() => {
					setIsSignatureModalOpen(false);
					showToast("План лечения подписан пациентом", "success");
					void handleUpdatePlanStatus("Approved");
				}}
			/>
		);
	}

	const cleanDoctorFullName = doctorFullName.replace(/^(доктор|д-р|врач|dr\.?|د\.?)\.?\s+/iu, "").trim();
	const modalContent = (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleCloseWithReset}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			testId="treatment-plan-studio-modal"
			title="Комплексный план лечения"
			mobileTitle="План лечения"
			subtitle={cleanDoctorFullName ? `${patientName || "Пациент не выбран"} · ${cleanDoctorFullName}` : (patientName || "Пациент не выбран")}
			hideSubtitleOnMobile
			inlineMobileHeaderActions
			headerActions={
				<StudioModalHeaderActions
					depthMode={depthMode}
					setDepthMode={setDepthMode}
					doctorDiscountPercent={doctorDiscountPercent}
					isDiscountBarOpen={isDiscountBarOpen}
					setIsDiscountBarOpen={setIsDiscountBarOpen}
					isPriceFreezeBarOpen={isPriceFreezeBarOpen}
					setIsPriceFreezeBarOpen={setIsPriceFreezeBarOpen}
					priceFreezeStatus={priceFreezeStatus}
					priceFrozenUntilLabel={priceFrozenUntilLabel}
					handleExportPdf={handleExportPdf}
					onOpenSignature={() => {
						if (!patientId) {
							showToast("Выберите пациента в картотеке, чтобы подписать план лечения.", "warning", 4000);
							return;
						}
						setIsSignatureModalOpen(true);
					}}
					onSendTelegramFollowup={() => { void handleSendTelegramFollowup(); }}
					isSendingTelegram={isSendingTelegram}
				/>
			}
			footer={
				<StudioModalFooter
					sanitizedActiveTitle={sanitizedActiveTitle}
					activeTierTotalRub={activeTier.totalRub}
					hasItems={
						activeTier.stages.some((s) => (s.items?.length ?? 0) > 0) ||
						activeTier.totalRub > 0 ||
						computedTiers.some((t) => (t.totalKopecks ?? 0) > 0 || t.totalRub > 0) ||
						Boolean(synthesized3TierPlan)
					}
					handleSaveDraft={handleSaveDraft}
					handleApprove={handleApprove}
					isCompactMobile={isCompactMobileFooter}
				/>
			}
		>
			<div className="space-y-1">
				<StudioPriceFreezeBar
					isOpen={isPriceFreezeBarOpen}
					hasSavedServerPlan={hasSavedServerPlan}
					priceFreezeStatus={priceFreezeStatus}
					priceFrozenUntilLabel={priceFrozenUntilLabel}
					priceFreezeError={priceFreezeError}
					isFreezingPrice={isFreezingPrice}
					selectedPolicy={selectedFreezePolicy}
					onSelectPolicy={setSelectedFreezePolicy}
					onFreezePrice={(policy) => { void handleFreezePrice(policy); }}
					onRefreshStatus={handleRefreshPriceFreeze}
				/>

				<StudioDoctorDiscountBar
					isDiscountBarOpen={isDiscountBarOpen}
					doctorDiscountPercent={doctorDiscountPercent}
					setDoctorDiscountPercent={setDoctorDiscountPercent}
					discountMode={discountMode}
					onChangeDiscountMode={(mode, pct) => { void handleChangeDiscountMode(mode, pct); }}
					onRetryDiscountMode={() => { void handleRetryDiscountMode(); }}
					discountModeError={discountModeError}
					isUpdatingDiscountMode={isUpdatingDiscountMode}
					hasSavedServerPlan={hasSavedServerPlan}
				/>

				{/* 1.1. Вкладки студии: 5 вкладок Экспресс помещаются целиком на 390px без среза; мягкий fade только в Эксперт-режиме (7 вкладок) */}
				<div className="relative shrink-0 overflow-x-clip">
					<div
						ref={tabsScrollRef}
						className={`overflow-x-auto no-scrollbar ${depthMode === "expert" ? "scroll-px-3 pr-7 xl:pr-0" : ""}`}
					>
						<DenteSegmented<StudioTab>
							size="sm"
							fullWidth={depthMode !== "expert"}
							value={activeTab}
							onChange={setActiveTab}
							ariaLabel="Разделы студии планов лечения"
							className={
								depthMode === "expert"
									? "w-max min-w-full"
									: "w-full max-sm:gap-0.5 max-sm:[&_button]:!px-1.5 max-sm:[&_button]:!min-w-0 max-sm:[&_button]:whitespace-nowrap"
							}
							options={([
								{
									value: "tiers",
									label: "Тарифы",
									icon: <BarChart3 className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
									testId: "tab-tiers-stages",
								},
								{
									value: "showcase",
									label: "Витрина",
									icon: <Presentation className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
									testId: "tab-patient-showcase",
								},
								{
									value: "installment",
									label: "Оплата",
									icon: <CreditCard className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
									testId: "tab-installment-calculator",
								},
								...(depthMode === "expert"
									? [
										{
											value: "warranty" as const,
											label: "Гарантия",
											icon: <ShieldCheck className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
											testId: "tab-warranty-passport",
										},
										{
											value: "photo" as const,
											label: "Фото",
											icon: <Camera className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
											testId: "tab-photo-protocol",
										},
									]
									: []),
								{
									value: "bundles",
									label: "Пакеты",
									icon: <Package className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
									testId: "tab-clinical-bundles",
								},
								{
									value: "curator",
									label: "Куратор",
									icon: <UserCheck className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" />,
									testId: "tab-curator-assignment",
								},
							]) satisfies readonly DenteSegmentedOption<StudioTab>[]}
						/>
					</div>
					{depthMode === "expert" && (
						<div
							aria-hidden="true"
							className="pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--paper)] via-[var(--paper)]/80 to-transparent xl:hidden"
						/>
					)}
				</div>

				{/* 2. ОСНОВНОЕ ТЕЛО СТУДИИ */}
				<main ref={mainRef} className="space-y-1.5 sm:space-y-2">
					{/* Индикатор успеха утверждения */}
					{approvedSuccessMessage && (
						<div className="p-3 rounded-xl bg-[var(--teal-soft)] border border-[var(--primary)] text-[var(--primary-text)] text-xs font-bold flex items-center gap-2">
							<CheckCircle2 className="w-4 h-4 shrink-0" />
							<span>{approvedSuccessMessage}</span>
						</div>
					)}

					{/* Индикатор ошибки утверждения */}
					{approvalErrorMessage && (
						<StudioApprovalErrorBanner message={approvalErrorMessage} />
					)}

					{/* Индикатор сохранения черновика */}
					{draftSavedNotice && (
						<div className="p-3 rounded-xl bg-[var(--teal-soft)] border border-[var(--primary)] text-[var(--primary-text)] text-xs font-bold flex items-center gap-2">
							<Save className="w-4 h-4 shrink-0" />
							<span>{draftSavedNotice}</span>
						</div>
					)}

					{/* Индикатор экспорта в PDF */}
					{exportSuccessNotice && (
						<div className="p-3 rounded-xl bg-[var(--teal-soft)] border border-[var(--primary)] text-[var(--primary-text)] text-xs font-bold flex items-center gap-2">
							<FileText className="w-4 h-4 shrink-0" />
							<span>{exportSuccessNotice}</span>
						</div>
					)}

					{/* Вкладка 1: Тарифы и клинические этапы */}
					{activeTab === "tiers" && (
						<StudioTiersAndStagesTab
							computedTiers={computedTiers}
							activeTier={activeTier}
							selectedTierId={selectedTierId}
							onSelectTierId={setSelectedTierId}
							expandedStageId={expandedStageId}
							onToggleExpandStage={(id) => setExpandedStageId(expandedStageId === id ? null : id)}
							onSelectDiagnosisPreset={handleSelectDiagnosisPreset}
							onResetToCanonical={() => {
								if (teeth && teeth.length > 0 && teeth.some((t) => t.state && t.state !== "Healthy")) {
									const adaptive = buildAdaptiveCanonicalStages({
										pathologies: teeth.map((t) => ({
											toothNumber: t.toothNumber,
											state: t.state,
											mobility: t.mobility,
											boneLossLevel: t.boneLossLevel,
										})),
									});
									setStages(adaptive);
								} else {
									setStages(isDemo ? CANONICAL_CLINICAL_STAGES : []);
								}
								resetScrollTop();
							}}
							isExpressMode={depthMode === "express"}
							hideMicroConsumablesForPatient={true}
							onAddItemToStage={handleAddItemToStage}
							onRemoveItemFromStage={handleRemoveItemFromStage}
							onGenerateStageInvoice={handleGenerateStageInvoice}
							onGenerateFromTeeth={handleGenerateFromTeeth}
							onAddCustomStage={handleAddCustomStage}
							patientId={patientId}
							patientName={patientName}
							patientPhone={patientPhone}
							treatmentPlanId={currentPlanId ?? propPlanId ?? undefined}
							selectedTeeth={
								studioTeethData
									.filter((t) => t.state && t.state !== "Healthy")
									.map((t) => t.toothNumber)
							}
							teethData={studioTeethData}
							synthesized3TierPlan={synthesized3TierPlan}
							isHydratingPlans={isHydratingPlans}
							highlightedTooth={highlightedTooth}
							onHighlightTooth={setHighlightedTooth}
							onApplySynthesizedPlan={handleApplySynthesizedPlan}
							onSelectSynthesizedVariant={handleSelectSynthesizedVariant}
							installmentMonths={installmentMonths}
							onChangeInstallmentMonths={setInstallmentMonths}
							planStatus={planStatus}
							onUpdatePlanStatus={(st) => { void handleUpdatePlanStatus(st); }}
							savedPlansList={savedPlansList}
							onSelectSavedPlanById={(id) => { void handleSelectSavedPlanById(id); }}
							onUpdateStageStatus={(stage, st) => { void handleUpdateStageStatus(stage, st); }}
						/>
					)}

					{/* Вкладка 1.5: Витрина пациента (PatientShowcaseStudio) */}
					{activeTab === "showcase" && (
						<ClinicBrandingProvider
							initialBranding={effectiveClinicName ? { clinicName: effectiveClinicName } : undefined}
							mode="staff"
							scopeToContainer
						>
							<PatientShowcaseStudio
								payload={buildShowcasePayloadFromStudio({
									computedTiers,
									selectedTierId,
									stages: activeTier.stages,
									patientName,
									doctorFullName,
									clinicName: effectiveClinicName,
									photos: showcasePhotos,
								})}
								onSelectTier={(tierKey) => setSelectedTierId(tierKey)}
								showTabletHandoffControl
							/>
						</ClinicBrandingProvider>
					)}

					{/* Вкладка 2: Рассрочка 0% и налоговый вычет 13% НДФЛ */}
					{activeTab === "installment" && (
						<StudioInstallmentTab
							activeTier={activeTier}
							patientName={patientName || undefined}
							selectedMonths={installmentMonths}
							onSelectInstallmentMonths={(months) => {
								if (months === 3 || months === 6 || months === 12 || months === 24) {
									setInstallmentMonths(months);
								}
							}}
						/>
					)}

					{/* Вкладка: Гарантийный паспорт (в режиме Эксперт) */}
					{activeTab === "warranty" && (
						<StudioWarrantyPassportTab
							activeTier={activeTier}
							patientName={patientName || undefined}
							doctorFullName={doctorFullName || undefined}
							patientId={patientId || undefined}
							clinicName={effectiveClinicName || undefined}
						/>
					)}

					{/* Вкладка: Фотопротокол До/После (в режиме Эксперт) */}
					{activeTab === "photo" && (
						<StudioPhotoProtocolTab activeTier={activeTier} patientId={patientId} />
					)}

					{/* Вкладка: Клинические пакеты */}
					{activeTab === "bundles" && (
						<StudioClinicalBundlesTab
							onAddBundleToStages={handleAddBundleToStages}
							organizationId={organizationId}
							catalogPricelist={catalogPricelist}
							isDemoMode={isDemo}
						/>
					)}

					{/* Вкладка: Куратор плана */}
					{activeTab === "curator" && (
						<StudioCuratorAssignmentTab
							planId={propPlanId}
							doctorFullName={doctorFullName || undefined}
						/>
					)}
				</main>
			</div>
		</ResponsiveModalSurface>
	);

	return modalContent;
};

export default TreatmentPlanStudioModal;
