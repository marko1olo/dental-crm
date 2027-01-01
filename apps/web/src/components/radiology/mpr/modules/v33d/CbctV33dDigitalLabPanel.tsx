import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	evaluateMultiImplantBiomechanics,
	type MultiImplantBiomechanicsReport,
	type MultiImplantFixtureInput,
} from "@dental/shared/radiology";
import { ChevronDown, ChevronRight, Box } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../../../ui";
import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import type { DentalArchCurve } from "../../../dentalCurveEngine";
import type { RegisteredStlMeshOverlay } from "../../../stlRegistrationWorkerBridge";
import { CbctV33dGuideSubpanel } from "./CbctV33dGuideSubpanel";
import { CbctV33dMultiImplantSubpanel } from "./CbctV33dMultiImplantSubpanel";
import {
	CbctV33dEndoSubpanel,
	CbctV33dSinusSubpanel,
} from "./CbctV33dSinusEndoSubpanel";
import {
	CbctV33dStlSubpanel,
	type StlRegistrationSummary,
} from "./CbctV33dStlSubpanel";
import {
	radiology3dApiClient,
	type DigitalPlanSummaryResponse,
} from "./radiology3dApiClient";
import { clientLogger } from "../../../../../services/logging/clientLogger";

export type V33dPanelTab = "stl" | "allon4" | "sinus" | "endo" | "guide";

export interface CbctV33dDigitalLabPanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly studyId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly jawType: "maxilla" | "mandible";
	readonly activeToothFdi: number;
	readonly crosshairMm: Point3D;
	readonly boneClass?: "D1" | "D2" | "D3" | "D4" | undefined;
	readonly selectedBrand?: string | undefined;
	readonly selectedDiameterMm?: number | undefined;
	readonly selectedLengthMm?: number | undefined;
	readonly onJumpCrosshairMm?: ((next: Point3D) => void) | undefined;
	readonly onStlOverlayReady?:
		| ((overlay: RegisteredStlMeshOverlay | null) => void)
		| undefined;
	readonly isMobileSheet?: boolean | undefined;
	readonly onMobilePrimaryAction?:
		| ((label: string, trigger: () => void) => void)
		| undefined;
	readonly hideOuterAccordion?: boolean | undefined;
	readonly excludeEndoTab?: boolean | undefined;
	readonly defaultTab?: V33dPanelTab | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly onSwitchJaw?: ((jaw: "maxilla" | "mandible") => void) | undefined;
	readonly onSelectTooth?: ((fdi: number) => void) | undefined;
	readonly onSyncMultiImplants?: ((implants: readonly MultiImplantFixtureInput[]) => void) | undefined;
}

const TAB_PRIMARY_LABELS: Record<V33dPanelTab, string> = {
	stl: "Сохранить совмещение",
	allon4: "Сохранить план опор",
	sinus: "Сохранить расчёт графта",
	endo: "Навигационный разбор корня",
	guide: "Отправить шаблон в ЗТЛ",
};

export const CbctV33dDigitalLabPanel: React.FC<
	CbctV33dDigitalLabPanelProps
> = ({
	volume,
	studyId,
	patientId,
	jawType,
	activeToothFdi,
	crosshairMm,
	boneClass,
	selectedBrand = "universal",
	selectedDiameterMm = 4.0,
	selectedLengthMm = 11.5,
	onJumpCrosshairMm,
	onStlOverlayReady,
	isMobileSheet = false,
	onMobilePrimaryAction,
	hideOuterAccordion = false,
	excludeEndoTab = false,
	defaultTab = "stl",
	archCurve,
	onSwitchJaw,
	onSelectTooth,
	onSyncMultiImplants,
}) => {
	const [isExpanded, setIsExpanded] = useState(true);
	const [activeTab, setActiveTab] = useState<V33dPanelTab>(defaultTab);
	const [stlSummary, setStlSummary] =
		useState<StlRegistrationSummary | null>(null);
	const [showContoursOnMpr, setShowContoursOnMpr] = useState(true);
	const [lastOverlay, setLastOverlay] =
		useState<RegisteredStlMeshOverlay | null>(null);
	const [multiPlanId, setMultiPlanId] = useState<string | undefined>(undefined);
	const [customImplants, setCustomImplants] = useState<
		MultiImplantFixtureInput[] | null
	>(null);
	const [hydratedPlan, setHydratedPlan] =
		useState<DigitalPlanSummaryResponse | null>(null);
	const [planLoadError, setPlanLoadError] = useState<string | null>(null);
	const [planReloadNonce, setPlanReloadNonce] = useState(0);
	const planReqSeqRef = useRef(0);
	const primaryTriggerRef = useRef<() => void>(() => {});
	const handleRegisterPrimary = useCallback((fn: () => void) => {
		primaryTriggerRef.current = fn;
	}, []);

	useEffect(() => {
		const seq = ++planReqSeqRef.current;
		setStlSummary(null);
		setLastOverlay(null);
		setMultiPlanId(undefined);
		setCustomImplants(null);
		setHydratedPlan(null);
		setPlanLoadError(null);
		if (!studyId) return;
		let cancelled = false;
		radiology3dApiClient
			.getDigitalPlan(studyId)
			.then((plan) => {
				if (cancelled || seq !== planReqSeqRef.current) return;
				setHydratedPlan(plan);
			})
			.catch((err: unknown) => {
				if (cancelled || seq !== planReqSeqRef.current) return;
				clientLogger.warn(
					"[CbctV33dDigitalLabPanel] Failed to hydrate saved digital plan",
					err,
					{ studyId },
				);
				setPlanLoadError(
					"Не удалось загрузить сохранённый 3D-план. Повторите попытку.",
				);
			});
		return () => {
			cancelled = true;
		};
	}, [studyId, planReloadNonce]);

	const effectiveStlRegistrationId =
		stlSummary?.id ?? hydratedPlan?.stlRegistrations[0]?.id;
	const effectiveStlMatrix4x4 =
		stlSummary?.rigidMatrix4x4 ??
		(hydratedPlan?.stlRegistrations[0]?.rigidMatrix4x4.length === 16
			? hydratedPlan.stlRegistrations[0].rigidMatrix4x4
			: undefined);
	const effectiveMultiPlanId =
		multiPlanId ?? hydratedPlan?.multiImplantPlan?.id;
	const savedPlanSummaryParts = useMemo(() => {
		if (!hydratedPlan) return [];
		const parts: string[] = [];
		const firstStl = hydratedPlan.stlRegistrations[0];
		if (firstStl) {
			const rms = Number.parseFloat(firstStl.rmsErrorMm);
			parts.push(
				Number.isFinite(rms)
					? `скан (${rms.toFixed(2)} мм)`
					: "скан",
			);
		}
		if (hydratedPlan.multiImplantPlan) {
			const ap = Number.parseFloat(hydratedPlan.multiImplantPlan.apSpreadMm);
			parts.push(
				Number.isFinite(ap)
					? `опоры (${ap.toFixed(1)} мм)`
					: "опоры",
			);
		}
		const firstSinus = hydratedPlan.sinusGbrAssessments[0];
		if (firstSinus) {
			const vol = Number.parseFloat(firstSinus.estimatedGraftVolumeCm3);
			parts.push(
				Number.isFinite(vol)
					? `пазуха (${vol.toFixed(2)} см³)`
					: "пазуха",
			);
		}
		if (hydratedPlan.surgicalGuideExports.length > 0) {
			parts.push(`шаблонов: ${hydratedPlan.surgicalGuideExports.length}`);
		}
		return parts;
	}, [hydratedPlan]);

	useEffect(() => {
		if (isMobileSheet && onMobilePrimaryAction) {
			onMobilePrimaryAction(TAB_PRIMARY_LABELS[activeTab], () =>
				primaryTriggerRef.current(),
			);
		}
	}, [activeTab, isMobileSheet, onMobilePrimaryAction]);

	const effectiveImplants = useMemo<MultiImplantFixtureInput[]>(() => {
		if (customImplants && customImplants.length > 0) return customImplants;
		const zDir = jawType === "maxilla" ? 1 : -1;
		return [
			{
				id: `active-${activeToothFdi}`,
				toothFdi: activeToothFdi,
				brand: selectedBrand,
				diameterMm: selectedDiameterMm,
				lengthMm: selectedLengthMm,
				platformMm: [crosshairMm.x, crosshairMm.y, crosshairMm.z],
				apexMm: [
					crosshairMm.x,
					crosshairMm.y,
					crosshairMm.z + zDir * selectedLengthMm,
				],
				sleeveOffsetMm: 9,
				sleeveOuterDiameterMm: 5,
				sleeveHeightMm: 4.5,
				prostheticConnection: "conical_hex",
			},
		];
	}, [
		customImplants,
		activeToothFdi,
		selectedBrand,
		selectedDiameterMm,
		selectedLengthMm,
		crosshairMm,
		jawType,
	]);

	const biomechanics: MultiImplantBiomechanicsReport = useMemo(
		() =>
			evaluateMultiImplantBiomechanics({
				protocolType:
					effectiveImplants.length >= 6
						? "all_on_6"
						: effectiveImplants.length >= 4
							? "all_on_4"
							: "single_implant",
				jaw: jawType,
				implants: effectiveImplants,
			}),
		[effectiveImplants, jawType],
	);

	const showAccordionHeader = !hideOuterAccordion;
	const visibleTabs = useMemo(() => {
		const base = [
			{ value: "stl" as const, label: "Скан" },
			{ value: "allon4" as const, label: "Опоры" },
			{ value: "sinus" as const, label: "Пазуха" },
			{ value: "endo" as const, label: "Эндо" },
			{ value: "guide" as const, label: "Шаблон" },
		];
		return excludeEndoTab ? base.filter((t) => t.value !== "endo") : base;
	}, [excludeEndoTab]);

	return (
		<section
			className={hideOuterAccordion ? "overflow-hidden" : "rounded-lg border border-[var(--line)] bg-[var(--paper)] shadow-xs overflow-hidden"}
			data-testid="cbct-v33d-digital-lab-panel"
		>
			{showAccordionHeader && (
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					onClick={() => setIsExpanded((v) => !v)}
					className="justify-between px-2.5 py-2 max-md:min-h-[44px] text-left bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] rounded-none"
				>
					<span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
						<Box className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />
						<span>Цифровая 3D-лаборатория</span>
					</span>
					{isExpanded ? (
						<ChevronDown className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
					) : (
						<ChevronRight className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
					)}
				</DenteButton>
			)}

			{(isExpanded || hideOuterAccordion) && (
				<div className={hideOuterAccordion ? "flex flex-col gap-2.5" : "p-2.5 flex flex-col gap-2.5 border-t border-[var(--line)]"}>
					<div data-testid="cbct-v33d-tab-list">
						<DenteSegmented<V33dPanelTab>
							size="sm"
							fullWidth
							ariaLabel="Раздел цифровой стоматологии"
							value={activeTab}
							onChange={setActiveTab}
							options={visibleTabs}
							className="[&_button]:max-md:min-h-[44px] [&_button]:px-1"
						/>
					</div>

					{planLoadError && (
						<div
							className="flex items-center justify-between gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-1.5 text-xs text-[var(--danger)]"
							data-testid="cbct-v33d-plan-load-error"
						>
							<span className="min-w-0">{planLoadError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setPlanReloadNonce((n) => n + 1)}
								className="shrink-0 max-md:min-h-[44px]"
							>
								<span>Повторить</span>
							</DenteButton>
						</div>
					)}

					{savedPlanSummaryParts.length > 0 && (
						<div
							className="rounded-lg bg-[var(--paper-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ink-muted)]"
							data-testid="cbct-v33d-saved-plan-summary"
						>
							<span className="font-medium text-[var(--ink)]">Сохранённый план:</span>{" "}
							{savedPlanSummaryParts.join(" · ")}
						</div>
					)}

					{activeTab === "stl" && (
						<CbctV33dStlSubpanel
							volume={volume}
							studyId={studyId}
							patientId={patientId}
							defaultJaw={jawType}
							showContoursOnMpr={showContoursOnMpr}
							hidePrimaryButton={isMobileSheet}
							onRegisterPrimaryAction={handleRegisterPrimary}
							onToggleContoursOnMpr={() => {
								const next = !showContoursOnMpr;
								setShowContoursOnMpr(next);
								onStlOverlayReady?.(next ? lastOverlay : null);
							}}
							onRegistered={(sum, overlay) => {
								setStlSummary(sum);
								setLastOverlay(overlay);
								onStlOverlayReady?.(showContoursOnMpr ? overlay : null);
							}}
						/>
					)}

					{activeTab === "allon4" && (
						<CbctV33dMultiImplantSubpanel
							volume={volume}
							studyId={studyId}
							patientId={patientId}
							jaw={jawType}
							archCurve={archCurve}
							stlRegistrationId={effectiveStlRegistrationId}
							implants={effectiveImplants}
							onUpdateImplants={(next) => {
								setCustomImplants(next);
								onSyncMultiImplants?.(next);
							}}
							onPlanSaved={(planId) => setMultiPlanId(planId)}
							hidePrimaryButton={isMobileSheet}
							onRegisterPrimaryAction={handleRegisterPrimary}
						/>
					)}

					{activeTab === "sinus" && (
						<CbctV33dSinusSubpanel
							volume={volume}
							studyId={studyId}
							patientId={patientId}
							crosshairMm={crosshairMm}
							jawType={jawType}
							onSwitchJaw={onSwitchJaw}
							onSelectTooth={onSelectTooth}
							hidePrimaryButton={isMobileSheet}
							onRegisterPrimaryAction={handleRegisterPrimary}
						/>
					)}

					{activeTab === "endo" && (
						<CbctV33dEndoSubpanel
							volume={volume}
							studyId={studyId}
							patientId={patientId}
							activeToothFdi={activeToothFdi}
							crosshairMm={crosshairMm}
							onJumpCrosshairMm={onJumpCrosshairMm}
							hidePrimaryButton={isMobileSheet}
							onRegisterPrimaryAction={handleRegisterPrimary}
						/>
					)}

					{activeTab === "guide" && (
						<CbctV33dGuideSubpanel
							studyId={studyId}
							studyTitle={volume?.id ?? "КЛКТ-исследование"}
							patientId={patientId}
							boneClass={boneClass}
							multiImplantPlanId={effectiveMultiPlanId}
							stlRegistrationId={effectiveStlRegistrationId}
							registrationMatrix4x4={effectiveStlMatrix4x4}
							implants={effectiveImplants}
							biomechanics={biomechanics}
							hidePrimaryButton={isMobileSheet}
							onRegisterPrimaryAction={handleRegisterPrimary}
						/>
					)}
				</div>
			)}
		</section>
	);
};
