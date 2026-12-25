import React, { Suspense, useId, useMemo, useState } from "react";
import { lazyWithRetry } from "../../lib/lazyWithRetry";
import { useOrthopedicsChairsideState } from "./chairside/useOrthopedicsChairsideState";
import { useOrthopedicsChairsideActions } from "./chairside/useOrthopedicsChairsideActions";
import { clientLogger } from "../../services/logging/clientLogger";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import type { OrthopedicsChairsidePanelProps } from "./chairside/orthopedicsChairsideTypes";
import { OrthopedicsChairsideTopBar, OrthopedicsChairsideLabOrderBanner, OrthopedicsChairsideFooterBar, type LinkedChairsideLabOrderInfo } from "./OrthopedicsChairsideLabOrderBanner";
import { OrthopedicsProtocolsGrid } from "./OrthopedicsProtocolsGrid";
import { OrthopedicsVitaShadePicker } from "./OrthopedicsVitaShadePicker";
import { OrthopedicsZtlSelectors } from "./OrthopedicsZtlSelectors";
import { OrthopedicPassportA4Modal } from "./OrthopedicPassportA4Modal";
import { DentalLabReadyInClinicModal, type ReadyInClinicLabOrder } from "../lab/DentalLabReadyInClinicModal";
import { STANDARD_ZTL_ORDER_PRESETS, PREPARATION_MARGIN_PRESETS, FIXATION_TYPE_PRESETS, VITA_3D_MASTER_SHADE_GROUPS } from "./orthopedicCatalogData";

const DentalUniversal3DViewer = lazyWithRetry(() =>
	import("../imaging/DentalUniversal3DViewer.js").then((m) => ({
		default: m.DentalUniversal3DViewer,
	})),
);

export { type StandardZtlPreset, STANDARD_ZTL_ORDER_PRESETS, type PreparationMarginPreset, PREPARATION_MARGIN_PRESETS, VITA_3D_MASTER_SHADE_GROUPS } from "./orthopedicCatalogData";
export type { LinkedChairsideLabOrderInfo, OrthopedicsChairsidePanelProps };

export function OrthopedicsChairsidePanel(props: OrthopedicsChairsidePanelProps) {
	const selectId = useId();
	const state = useOrthopedicsChairsideState(props);
	const actions = useOrthopedicsChairsideActions(state, props);
	const hasLinkedOrder = Boolean(props.initialLabOrder);
	const effectiveOrderNum = props.initialLabOrder?.orderNumber || state.labOrderSentNumber || "";
	const effectiveHeadline = `Работа из ЗТЛ доставлена: ${props.initialLabOrder?.workType || "Коронка"} зуб ${props.initialLabOrder?.toothFdi || state.activeTeethInput}`;
	const activePreset = STANDARD_ZTL_ORDER_PRESETS.find((p) => p.id === state.activeZtlPresetId) ?? STANDARD_ZTL_ORDER_PRESETS[0];

	const [is3dViewerOpen, setIs3dViewerOpen] = useState(false);
	const [serverPassportData, setServerPassportData] = useState<Record<string, unknown> | null>(null);
	const [isPassportLoading, setIsPassportLoading] = useState<boolean>(false);

	const handleOpenPassportA4 = async () => {
		const effectiveOrderId = props.initialLabOrder?.id || state.activeOrderId;
		if (effectiveOrderId) {
			try {
				setIsPassportLoading(true);
				const res = await fetch(`/api/lab/orders/${effectiveOrderId}/warranty-passport`, {
					headers: denteClinicalReadHeaders({ "Content-Type": "application/json" }),
				});
				if (res.ok) {
					const rawJson: unknown = await res.json();
					const payload = unwrapApiEnvelope(rawJson);
					const p = isPlainRecord(payload) && isPlainRecord(payload.passport) ? payload.passport : null;
					if (p) {
						const orderNum = typeof p.orderNumber === "string" ? p.orderNumber : undefined;
						const certNum = typeof p.certificateNumber === "string" ? p.certificateNumber : undefined;
						const warrantyMonths = typeof p.warrantyMonths === "number" ? p.warrantyMonths : undefined;
						const warrantyYears = typeof p.warrantyYears === "number" ? p.warrantyYears : undefined;
						setServerPassportData({
							orderNumber: orderNum,
							passportNumber: certNum || (orderNum ? `ГП-${orderNum}` : undefined),
							batchLotNumber: typeof p.batchCode === "string" ? p.batchCode : undefined,
							integritySha256:
								(isPlainRecord(payload) && typeof payload.integritySha256 === "string" ? payload.integritySha256 : undefined) ||
								(typeof p.integritySha256 === "string" ? p.integritySha256 : undefined),
							clinicName: typeof p.clinicName === "string" ? p.clinicName : undefined,
							labName: typeof p.technicianLabName === "string" ? p.technicianLabName : undefined,
							patientName: typeof p.patientFullName === "string" ? p.patientFullName : undefined,
							doctorName: typeof p.doctorFullName === "string" ? p.doctorFullName : undefined,
							technicianName: typeof p.technicianLabName === "string" ? p.technicianLabName : undefined,
							issueDate: typeof p.fixationDate === "string" ? p.fixationDate : undefined,
							toothFdi: typeof p.toothFdi === "string" ? p.toothFdi : undefined,
							constructionName: typeof p.restorationType === "string" ? p.restorationType : undefined,
							material: typeof p.frameworkMaterial === "string" ? p.frameworkMaterial : undefined,
							colorVita: typeof p.shade === "string" ? p.shade : undefined,
							stumpShade: typeof p.shadeStump === "string" ? p.shadeStump : undefined,
							warrantyMonths,
							warrantyLabelRu: warrantyYears !== undefined ? `${warrantyYears} лет (${warrantyMonths ?? warrantyYears * 12} мес.)` : undefined,
						});
					}
				}
			} catch (err) {
				clientLogger.warn("Failed to fetch warranty passport from server", err, { module: "OrthopedicsChairsidePanel" });
			} finally {
				setIsPassportLoading(false);
			}
		}
		state.setIsPassportModalOpen(true);
	};

	const readyOrder = useMemo<ReadyInClinicLabOrder>(() => ({
		id: props.initialLabOrder?.id || state.activeOrderId || undefined,
		orderNumber: effectiveOrderNum,
		patientId: props.patientId,
		patientName: props.patientName || "Пациент",
		patientPhone: props.patientPhone,
		doctorName: props.doctorName,
		doctorId: props.doctorId,
		toothFdi: props.initialLabOrder?.toothFdi || state.activeTeethInput,
		material: state.selectedMaterial,
		colorVita: state.selectedShade,
		constructionType: activePreset?.name ?? "Коронка",
		patientPriceKopecks: state.isWarrantyRework ? 0 : Number(state.grossPriceKopecks),
		isWarrantyRework: state.isWarrantyRework,
	}), [
		props.initialLabOrder,
		state.activeOrderId,
		effectiveOrderNum,
		props.patientId,
		props.patientName,
		props.patientPhone,
		props.doctorName,
		props.doctorId,
		state.activeTeethInput,
		state.selectedMaterial,
		state.selectedShade,
		activePreset,
		state.grossPriceKopecks,
		state.isWarrantyRework,
	]);

	if (state.isPassportModalOpen) {
		return (
			<OrthopedicPassportA4Modal
				embedded={true}
				isOpen={true}
				onClose={() => {
					state.setIsPassportModalOpen(false);
					setServerPassportData(null);
				}}
				passport={{
					orderNumber: effectiveOrderNum,
					passportNumber: effectiveOrderNum ? `ГП-${effectiveOrderNum}` : "",
					patientName: props.patientName || "Пациент",
					doctorName: props.doctorName || "Лечащий врач",
					technicianName: props.initialLabOrder?.technicianName || "",
					toothFdi: state.activeTeethInput,
					constructionName: activePreset?.name ?? "Коронка",
					material: state.selectedMaterial,
					colorVita: state.selectedShade,
					stumpShade: state.selectedStumpShade,
					preparationMarginLabel: PREPARATION_MARGIN_PRESETS.find((m) => m.id === state.preparationMargin)?.labelRu ?? state.preparationMargin,
					fixationTypeLabel: FIXATION_TYPE_PRESETS.find((f) => f.id === state.fixationType)?.labelRu ?? state.fixationType,
					warrantyMonths: activePreset?.warrantyMonths ?? 60,
					warrantyLabelRu: activePreset?.warrantyLabelRu ?? "60 месяцев",
					...(serverPassportData ?? {}),
				}}
			/>
		);
	}

	return (
		<div className={`orthopedics-chairside-panel p-2.5 sm:p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-xs max-w-full overflow-x-clip ${props.className || ""}`} data-testid="orthopedics-chairside-panel">
			{hasLinkedOrder && (
				<OrthopedicsChairsideLabOrderBanner
					readinessHeadline={effectiveHeadline} orderNumber={effectiveOrderNum}
					technicianName={props.initialLabOrder?.technicianName || ""}
					selectedMaterial={state.selectedMaterial} selectedShade={state.selectedShade}
					warrantyPassport={props.initialLabOrder?.warrantyPassport || (effectiveOrderNum ? `ГП-${effectiveOrderNum}` : "")}
					fittingConfirmed={state.fittingConfirmed} onConfirmFitting={() => { state.setFittingConfirmed(true); props.onConfirmFitting?.(props.initialLabOrder?.id); }}
					onOpenPassportA4={handleOpenPassportA4}
				/>
			)}
			<OrthopedicsChairsideTopBar
				selectId={selectId} activeTeethInput={state.activeTeethInput} onChangeActiveTeethInput={state.setActiveTeethInput}
				activeXrayUrl={state.activeXrayUrl} onDetachXray={() => state.setActiveXrayUrl(null)} jawScope={state.jawScope}
				onChangeJawScope={state.setJawScope} selectedMaterial={state.selectedMaterial} onChangeSelectedMaterial={state.setSelectedMaterial}
				is3dViewerOpen={is3dViewerOpen} onToggle3dViewer={() => setIs3dViewerOpen(!is3dViewerOpen)}
			/>
			{is3dViewerOpen && (
				<div className="my-2.5 rounded-xl overflow-hidden border border-[var(--line)] shadow-sm h-[480px]">
					<Suspense
						fallback={
							<div className="flex h-full items-center justify-center bg-[var(--paper-soft)] text-sm text-[var(--ink-muted)]">
								Загрузка 3D-просмотрщика…
							</div>
						}
					>
						<DentalUniversal3DViewer
							patientId={props.patientId}
							patientName={props.patientName}
							toothCode={state.activeTeethInput}
							activeTeeth={state.activeTeethInput.split(/[\s,;-]+/).filter(Boolean)}
							onOpenLabOrder={() => actions.handleImmediateSendToLab()}
							onClose={() => setIs3dViewerOpen(false)}
							className="h-full"
						/>
					</Suspense>
				</div>
			)}
			<OrthopedicsZtlSelectors
				activeZtlPresetId={state.activeZtlPresetId} onSelectZtlPreset={actions.handleSelectZtlPreset}
				preparationMargin={state.preparationMargin} onSelectPreparationMargin={(m) => state.setPreparationMargin(m)}
				selectedStageId={state.selectedStageId} onSelectStage={actions.handleSelectStage}
				stumpShade={state.selectedStumpShade} onSelectStumpShade={state.setSelectedStumpShade}
				fixationType={state.fixationType} onSelectFixationType={state.setFixationType}
				cementBrand={state.cementBrand} onSelectCementBrand={state.setCementBrand}
				hasAntagonists={state.hasAntagonists} onToggleAntagonists={state.setHasAntagonists}
				grossPriceKopecks={state.grossPriceKopecks}
				ztlCostKopecks={state.ztlCostKopecks}
				materialsCostKopecks={state.materialsCostKopecks}
				netMarginKopecks={state.netMarginKopecks}
				marginPercent={state.marginPercent} dueDate={state.dueDate} onChangeDueDate={state.setDueDate}
			/>
			<OrthopedicsVitaShadePicker
				shadeSystem={state.shadeSystem} onShadeSystemChange={state.setShadeSystem}
				selectedShade={state.selectedShade} onSelectShade={state.setSelectedShade}
				selectedStumpShade={state.selectedStumpShade} onSelectStumpShade={state.setSelectedStumpShade} showStumpSelector={true}
			/>
			<OrthopedicsProtocolsGrid appliedProtocolId={state.appliedProtocolId} onApplyProtocol={actions.handleApplyProtocol} />
			<OrthopedicsChairsideFooterBar
				overrideActive={state.overrideActive} overrideReason={state.overrideReason}
				onToggleOverride={() => state.setOverrideActive(!state.overrideActive)}
				onChangeOverrideReason={state.setOverrideReason} isWarrantyRework={state.isWarrantyRework}
				onToggleWarrantyRework={() => state.setIsWarrantyRework(!state.isWarrantyRework)}
				warrantyLiabilityType={state.warrantyLiabilityType} onSelectWarrantyLiability={state.setWarrantyLiabilityType}
				labOrderSentNumber={state.labOrderSentNumber} isLabOrderSending={state.isLabOrderSending}
				onImmediateSendToLab={actions.handleImmediateSendToLab} onOpenLabOrder={() => props.onOpenLabOrder?.()}
				onOpenPassportA4={handleOpenPassportA4}
			/>
			<DentalLabReadyInClinicModal isOpen={state.isReadyInClinicModalOpen} onClose={() => state.setIsReadyInClinicModalOpen(false)} order={readyOrder} />
		</div>
	);
}
