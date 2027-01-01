import { type OdontogramViewMode, rublesToKopecks } from "@dental/shared";
import { X } from "lucide-react";
import React, { useState, useEffect, useCallback } from "react";
import { showToast } from "../../components/GlobalToast";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { pluralizeRu } from "../../lib/russianPlural";
import { DenteButton, DenteMoney } from "../ui";
import { SoundFeedbackService } from "../../services/audio/SoundFeedbackService";
import { useAppStore } from "../../store/appStore";
import { readOptionalStringProp } from "../../utils/typeGuards";
import { WheelerToothArch } from "./WheelerToothArch";
import { OdontogramBatchBar } from "./OdontogramBatchBar";

import { OdontogramLiveInvoice } from "./OdontogramLiveInvoice";
import { OdontogramQuickTextInput } from "./OdontogramQuickTextInput";
import { type CatalogDefectOption, OdontogramStampPalette } from "./OdontogramStampPalette";
import { getToothStateLabelRu, ToothChart, type ToothData, type ToothState } from "./ToothChart";
import {
	resolveClinicProcedureForState,
	type LiveInvoiceCashierExport,
	type LiveInvoiceItem,
} from "./odontogramLiveInvoiceCalculations";

export interface OdontogramActiveViewSlotProps {
	readonly activeMode: OdontogramViewMode;
	readonly sharedViewProps: Record<string, unknown>;
	readonly showPulpAndCanals: boolean;
	readonly onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
		  ) => void)
		| undefined;
	readonly activeStampTool: ToothState | null;
	readonly setActiveStampTool: React.Dispatch<
		React.SetStateAction<ToothState | null>
	>;
	readonly handleQuickTriggerState: (state: ToothState) => void;
	readonly selectedTeeth: number[];
	readonly isLiveInvoiceOpen: boolean;
	readonly setIsLiveInvoiceOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly teethData: readonly ToothData[];
	readonly onSelectTeethGroup?: ((teeth: number[]) => void) | undefined;
	readonly onClearSelection?: (() => void) | undefined;
	readonly onInvertSelection?: (() => void) | undefined;
	readonly isPediatric?: boolean | undefined;
	readonly isMixed?: boolean | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly onGenerateTreatmentPlan?:
		| ((items: LiveInvoiceItem[]) => void)
		| undefined;
	readonly onCreateInvoice?:
		| ((invoice: LiveInvoiceCashierExport) => void)
		| undefined;
}

export type OdontogramQuickBatchEntry = {
	readonly toothNumber: number;
	readonly state: ToothState;
	readonly surfaces?: readonly string[];
};

export function dispatchOdontogramQuickBatch({
	batchOrTargets,
	maybeState,
	maybeSurfaces,
	applyStateChange,
}: {
	readonly batchOrTargets: readonly OdontogramQuickBatchEntry[] | readonly number[];
	readonly maybeState?: ToothState | undefined;
	readonly maybeSurfaces?: readonly string[] | undefined;
	readonly applyStateChange: (
		targets: number[],
		state: ToothState,
		surfaces?: readonly string[] | undefined,
	) => void;
}): void {
	const isBatchObject = (item: unknown): item is OdontogramQuickBatchEntry =>
		isPlainRecord(item) && typeof item.toothNumber === "number" && typeof item.state === "string";
	if (Array.isArray(batchOrTargets) && batchOrTargets.length > 0 && isBatchObject(batchOrTargets[0])) {
		const grouped = new Map<string, { teeth: number[]; state: ToothState; surfaces?: readonly string[] }>();
		for (const entry of batchOrTargets) {
			if (!isBatchObject(entry)) continue;
			const key = `${entry.state}::${(entry.surfaces ?? []).join(",")}`;
			const existing = grouped.get(key);
			if (existing) {
				existing.teeth.push(entry.toothNumber);
			} else {
				grouped.set(key, {
					teeth: [entry.toothNumber],
					state: entry.state,
					...(entry.surfaces ? { surfaces: entry.surfaces } : {}),
				});
			}
		}
		grouped.forEach((group) => {
			applyStateChange(group.teeth, group.state, group.surfaces);
		});
	} else if (Array.isArray(batchOrTargets) && maybeState) {
		const numericTargets = batchOrTargets.filter((item): item is number => typeof item === "number");
		applyStateChange(numericTargets, maybeState, maybeSurfaces);
	}
}

export function formatEstimateToastLabel(
	toothNumbers: readonly number[],
	state: ToothState,
): string {
	const toothNoun = toothNumbers.length === 1 ? "Зуб" : "Зубы";
	return `${toothNoun} ${toothNumbers.join(", ")} (${getToothStateLabelRu(state)})`;
}

export function formatToothStateAppliedToast(
	state: ToothState,
	toothCount: number,
): string {
	return `Статус «${getToothStateLabelRu(state)}» применён к ${toothCount} ${pluralizeRu(toothCount, "зубу", "зубам", "зубам")}`;
}

export const OdontogramActiveViewSlot: React.FC<
	OdontogramActiveViewSlotProps
> = ({
	activeMode,
	sharedViewProps,
	showPulpAndCanals,
	onQuickStateChange,
	activeStampTool,
	setActiveStampTool,
	handleQuickTriggerState,
	selectedTeeth,
	isLiveInvoiceOpen,
	setIsLiveInvoiceOpen,
	teethData,
	onSelectTeethGroup,
	onClearSelection,
	onInvertSelection,
	isPediatric,
	isMixed,
	patientId,
	patientName,
	onGenerateTreatmentPlan,
	onCreateInvoice,
}) => {
	const clinicServiceCatalog = useAppStore((s) => s.dashboard?.serviceCatalog);
	const [liveEstimateToast, setLiveEstimateToast] = useState<{
		toothNumbers: number[];
		state: ToothState;
		title: string;
		priceRub: number;
	} | null>(null);
	const [isToastHovered, setIsToastHovered] = useState(false);

	// Автоматическое скрытие тоста сметы через 5 секунд с паузой при наведении курсора (WCAG 2.2 SC 2.2.1)
	useEffect(() => {
		if (!liveEstimateToast || isToastHovered) return;
		const timer = setTimeout(() => {
			setLiveEstimateToast(null);
		}, 5000);
		return () => clearTimeout(timer);
	}, [liveEstimateToast, isToastHovered]);

	const handleInterceptedQuickStateChange = useCallback(
		(
			targets: number[],
			state: ToothState,
			surfaces?: readonly string[] | undefined,
		) => {
			onQuickStateChange?.(targets, state, surfaces);

			// Реактивное предложение добавить услугу в смету по актуальному прайсу клиники
			const procedure = resolveClinicProcedureForState(state, clinicServiceCatalog);
			if (procedure && targets.length > 0) {
				const totalPrice = procedure.price * targets.length;
				setLiveEstimateToast({
					toothNumbers: [...targets],
					state,
					title: procedure.title,
					priceRub: totalPrice,
				});
			}
		},
		[onQuickStateChange, clinicServiceCatalog],
	);

	const rawSelectTeethGroup = sharedViewProps?.onSelectTeethGroup;
	const sharedSelectTeethGroup =
		typeof rawSelectTeethGroup === "function"
			? (teeth: number[]) => {
					rawSelectTeethGroup(teeth);
				}
			: undefined;
	const rawClearSelection = sharedViewProps?.onClearSelection;
	const sharedClearSelection =
		typeof rawClearSelection === "function"
			? () => {
					rawClearSelection();
				}
			: undefined;
	const rawInvertSelection = sharedViewProps?.onInvertSelection;
	const sharedInvertSelection =
		typeof rawInvertSelection === "function"
			? () => {
					rawInvertSelection();
				}
			: undefined;
	const effectiveIsPediatric = isPediatric ?? Boolean(sharedViewProps?.pediatricMode);
	const effectiveIsMixed =
		!effectiveIsPediatric && (isMixed ?? Boolean(sharedViewProps?.mixedDentition));
	const effectiveDentitionMode: "adult" | "pediatric" | "mixed" | undefined =
		effectiveIsPediatric ? "pediatric" : effectiveIsMixed ? "mixed" : undefined;

	return (
		<div className="flex flex-col lg:flex-row gap-3 w-full items-start relative">
			<div className="odontogram-active-view-slot w-full flex-1 min-w-0 flex flex-col gap-2.5">
				{(activeMode === "anatomical_svg" || activeMode === "classic_gost") && (
					<WheelerToothArch
						{...sharedViewProps}
						teethData={teethData}
						selectedTeeth={selectedTeeth}
						onQuickStateChange={handleInterceptedQuickStateChange}
						activeStamp={activeStampTool}
						mode="interactive"
						dentitionMode={effectiveDentitionMode}
						isPediatric={effectiveIsPediatric}
						isMixed={effectiveIsMixed}
					/>
				)}
				{activeMode === "compact_clinical" && (
					<ToothChart
						{...sharedViewProps}
						useSurfaces={true}
						showPulpAndCanals={showPulpAndCanals}
						showPeriapicalHalos={true}
						showPeriodontalBoneLoss={true}
						hideExpressActions={true}
					/>
				)}

				{/* Контекстный баннер-чип быстрого перехода в смету (Мандат 8ba / WCAG 2.2 SC 2.2.1) */}
				{liveEstimateToast && !isLiveInvoiceOpen && (
					<div
						data-testid="live-estimate-toast"
						onMouseEnter={() => setIsToastHovered(true)}
						onMouseLeave={() => setIsToastHovered(false)}
						className="live-estimate-toast w-full px-3.5 py-2 rounded-xl bg-[var(--paper)] border border-[var(--primary)]/40 shadow-sm flex items-center justify-between gap-3 text-xs animate-in fade-in slide-in-from-top-1 duration-200"
					>
						<div className="flex items-center gap-2 min-w-0">
							<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0 animate-pulse" />
							<span className="text-[var(--ink-muted)]">Добавлено в расчёт:</span>
							<span className="font-semibold text-[var(--ink)] truncate">
								{formatEstimateToastLabel(liveEstimateToast.toothNumbers, liveEstimateToast.state)}
							</span>
							<DenteMoney
								kopecks={rublesToKopecks(liveEstimateToast.priceRub)}
								size="xs"
								className="font-medium text-[var(--primary-text)] shrink-0"
							/>
						</div>
						<div className="flex items-center gap-2 shrink-0">
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								data-testid="live-estimate-open-btn"
								onClick={() => {
									setIsLiveInvoiceOpen(true);
									setLiveEstimateToast(null);
									setIsToastHovered(false);
								}}
							>
								Показать смету
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								aria-label="Закрыть уведомление о смете"
								onClick={() => {
									setLiveEstimateToast(null);
									setIsToastHovered(false);
								}}
								className="px-1.5"
								leftIcon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
							/>
						</div>
					</div>
				)}

				{onQuickStateChange && (
					<div
						data-testid="odontogram-unified-console"
						className="odontogram-unified-console w-full flex flex-col gap-1.5 sm:gap-2.5 pt-1.5 sm:pt-3 max-md:pb-4 border-t border-[var(--line)]"
					>
						<div className="max-md:contents md:order-1 flex flex-col md:flex-row md:flex-wrap md:items-center gap-1.5 md:gap-2 w-full">
							<div className="max-md:order-3 md:shrink-0">
								<OdontogramBatchBar
									selectedTeeth={selectedTeeth}
									onSelectTeethGroup={onSelectTeethGroup ?? sharedSelectTeethGroup}
									onClearSelection={onClearSelection ?? sharedClearSelection}
									onInvertSelection={onInvertSelection ?? sharedInvertSelection}
									onQuickStateChange={handleInterceptedQuickStateChange}
									isPediatric={effectiveIsPediatric}
									isMixed={effectiveIsMixed}
									compact={true}
									className="bg-transparent border-0 p-0 shadow-none sm:w-auto shrink-0"
								/>
							</div>
							<div className="max-md:order-1 md:flex-1 md:min-w-[260px] w-full">
								<OdontogramQuickTextInput
									className="bg-transparent border-0 p-0 shadow-none w-full"
									onApplyBatch={(
										batchOrTargets: readonly { readonly toothNumber: number; readonly state: ToothState; readonly surfaces?: readonly string[] }[] | readonly number[],
										maybeState?: ToothState,
										maybeSurfaces?: readonly string[],
									) => {
										dispatchOdontogramQuickBatch({
											batchOrTargets,
											maybeState,
											maybeSurfaces,
											applyStateChange: handleInterceptedQuickStateChange,
										});
									}}
								/>
							</div>
						</div>
						<div className="hidden md:block md:order-2 w-full h-px bg-[var(--line)]/60" />
						<div className="max-md:order-2 md:order-3 w-full">
							<OdontogramStampPalette
								activeStampTool={activeStampTool}
								setActiveStampTool={setActiveStampTool}
								onQuickStateChange={handleInterceptedQuickStateChange}
								handleQuickTriggerState={(state) => {
									if (selectedTeeth.length > 0) {
										handleInterceptedQuickStateChange(selectedTeeth, state, []);
										SoundFeedbackService.getInstance().playActionSuccess();
										showToast(
											formatToothStateAppliedToast(state, selectedTeeth.length),
											"success",
										);
										return;
									}
									handleQuickTriggerState(state);
								}}
								onApplyCatalogDefect={(defect: CatalogDefectOption) => {
									const procedure = resolveClinicProcedureForState(defect.mappedState, clinicServiceCatalog);
									if (selectedTeeth.length > 0) {
										setLiveEstimateToast({
											toothNumbers: [...selectedTeeth],
											state: defect.mappedState,
											title: procedure?.title ? `${defect.name} — ${procedure.title}` : defect.name,
											priceRub: (procedure?.price ?? 0) * selectedTeeth.length,
										});
									} else {
										showToast(`Выбран штамп: ${defect.name} (${defect.alias})`, "info");
									}
								}}
								selectedTeeth={selectedTeeth}
								compact={true}
								className="bg-transparent border-0 p-0 shadow-none"
							/>
						</div>
					</div>
				)}
			</div>

			{isLiveInvoiceOpen && (
				<OdontogramLiveInvoice
					teethData={teethData}
					clinicServiceCatalog={clinicServiceCatalog}
					isOpen={isLiveInvoiceOpen}
					onClose={() => setIsLiveInvoiceOpen(false)}
					patientId={patientId ?? readOptionalStringProp(sharedViewProps, "patientId")}
					patientName={patientName ?? readOptionalStringProp(sharedViewProps, "patientName")}
					onGenerateTreatmentPlan={onGenerateTreatmentPlan}
					onCreateInvoice={onCreateInvoice}
					className="rounded-2xl border border-[var(--line)] overflow-hidden"
				/>
			)}
		</div>
	);
};
