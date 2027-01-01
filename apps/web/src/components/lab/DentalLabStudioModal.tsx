/**
 * apps/web/src/components/lab/DentalLabStudioModal.tsx
 *
 * DENTE Dental CRM — Каноническая студия зуботехнической лаборатории и заказ-нарядов (SSOT).
 * Единый мастер-компонент: 3 сквозные вкладки (1. Новый заказ-наряд, 2. Реестр нарядов, 3. Печатный бланк),
 * экспресс-наряд у кресла, зубы FDI 11–48, палитра VITA A1–D4 + Bleach, 5 этапов, себестоимость в копейках.
 */

import React from "react";
if (typeof document !== "undefined") { void import("./styles/dentalLabStudio.css"); }
import {
	addCalendarMonthsYmd,
	calculateWarrantyTerms,
	formatShortEntityCode,
	resolveClinicDisplayName,
	todayDateKeyInTimeZone,
	type DsdAnalysisData,
} from "@dental/shared";
import { SEED_LAB_ORDERS, type DentalLabOrderEntry } from "./dentalLabCatalogData";
import { DentalLabStudioPrintTab } from "./printBlankModules/DentalLabStudioPrintTab";
import { DentalLabCreateOrderSection } from "./DentalLabCreateOrderSection";
import { DentalLabReadyInClinicModal } from "./DentalLabReadyInClinicModal";
import { IntraoralScan3DViewerModal } from "../radiology/IntraoralScan3DViewerModal";
import {
	OrthopedicPassportA4Modal,
	type ProstheticWarrantyPassportWithNullableProtocol,
} from "../orthopedics/OrthopedicPassportA4Modal";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import type { DentalLabOrderData } from "./labMath";
import {
	useDentalLabStudioState,
	type LabFilterTab,
	type LabStudioMainTab,
} from "./studio/useDentalLabStudioState";
import { DentalLabStudioHeader } from "./studio/DentalLabStudioHeader";
import { DentalLabRegistryPanel } from "./studio/DentalLabRegistryPanel";
import { LabExchangeCadRevisionsPanel } from "./LabExchangeCadRevisionsPanel";

export type { LabFilterTab, LabStudioMainTab };
export { buildLabOrderMessengerSummary, type LabOrderMessengerParams } from "./dentalLabDefinitions";
export * from "./dentalLabCatalogData";
export * from "./labMath";
export type { DentalLabOrderData } from "./labMath";

export interface DentalLabStudioModalProps {
	readonly isOpen: boolean; readonly onClose: () => void;
	readonly initialToothFdi?: string | number | undefined; readonly patientName?: string | undefined; readonly doctorName?: string | undefined;
	readonly patientId?: string | undefined; readonly doctorId?: string | undefined;
	readonly initialTab?: LabStudioMainTab | "main" | "shades" | "stages" | "print" | undefined;
	readonly onOrderCreated?: ((order: DentalLabOrderEntry) => void) | undefined;
	readonly onOrderSaved?: ((order?: DentalLabOrderData | DentalLabOrderEntry) => void) | undefined;
	readonly onSaveOrder?: ((order?: DentalLabOrderData | DentalLabOrderEntry) => void) | undefined;
	readonly initialOrder?: DentalLabOrderData | DentalLabOrderEntry | null | undefined;
	readonly editingOrder?: DentalLabOrderData | DentalLabOrderEntry | null | undefined;
	readonly treatmentPlanId?: string | undefined; readonly stageId?: string | undefined;
	readonly stageNumber?: number | undefined; readonly stageTitle?: string | undefined;
	readonly stageTotalRub?: number | undefined; readonly initialTeeth?: number[] | undefined;
	readonly initialMaterial?: string | undefined; readonly initialShade?: string | undefined;
	readonly initialNotes?: string | undefined; readonly dsdAnalysis?: Partial<DsdAnalysisData> | undefined;
	readonly scheduledVisitDate?: string | undefined; readonly patientChartNumber?: string | undefined;
	readonly currentToothNumber?: string | number | undefined;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildFallbackLabPassportCodes(
	orderId: string | null | undefined,
	fixationDateKey: string,
): { readonly orderNumber: string; readonly batchCode: string } {
	const orderSuffix = formatShortEntityCode(orderId, 8);
	const batchSuffix = formatShortEntityCode(orderId, 6);
	const year = fixationDateKey.slice(0, 4);
	return {
		orderNumber: orderSuffix ? `ЗТЛ-${orderSuffix}` : "Б/Н",
		batchCode: batchSuffix ? `LOT-${year}-${batchSuffix}` : `LOT-${year}-Б/Н`,
	};
}

export function buildFallbackDentalLabPassport(params: {
	readonly orderId: string | null | undefined;
	readonly orderNumber?: string | number | null | undefined;
	readonly fixationDateKey: string;
	readonly patientFullName: string;
	readonly doctorFullName: string;
	readonly clinicName: string;
	readonly technicianLabName: string | null;
	readonly toothFdi: string;
	readonly materialTitle: string | null | undefined;
	readonly shade: string;
}): ProstheticWarrantyPassportWithNullableProtocol {
	const fallbackCodes = buildFallbackLabPassportCodes(params.orderId, params.fixationDateKey);
	const resolvedMaterialTitle = params.materialTitle?.trim() || "Материал не выбран";
	const warrantyTerms = calculateWarrantyTerms(resolvedMaterialTitle, resolvedMaterialTitle);
	return {
		orderNumber: String(params.orderNumber || fallbackCodes.orderNumber),
		batchCode: fallbackCodes.batchCode,
		patientFullName: params.patientFullName,
		clinicName: params.clinicName,
		doctorFullName: params.doctorFullName,
		technicianLabName: params.technicianLabName,
		toothFdi: params.toothFdi,
		restorationType: resolvedMaterialTitle,
		frameworkMaterial: resolvedMaterialTitle,
		shade: params.shade,
		shadeStump: null,
		cementationProtocol: null,
		warrantyYears: warrantyTerms.warrantyYears,
		warrantyMonths: warrantyTerms.warrantyMonths,
		fixationDate: params.fixationDateKey,
		expirationDate: addCalendarMonthsYmd(params.fixationDateKey, warrantyTerms.warrantyMonths),
		gostStandard: "ГОСТ Р 51087-97 / ГОСТ 31576-2012 / Клинические рекомендации СтАР",
		sanpinDisinfectionMark: "СанПиН 3.3686-21: Оттиски, прикусные блоки и конструкции дезинфицированы",
	};
}

export const DentalLabStudioModal: React.FC<DentalLabStudioModalProps> = (props) => {
	const { isOpen, onClose, initialToothFdi, currentToothNumber } = props;
	const state = useDentalLabStudioState({ ...props, initialToothFdi });
	const [cadStreamPreviewUrl, setCadStreamPreviewUrl] = React.useState<string | null>(null);
	const [cadStreamPreviewTitle, setCadStreamPreviewTitle] = React.useState<string | null>(null);
	const cadStreamPreviewUrlRef = React.useRef<string | null>(null);
	cadStreamPreviewUrlRef.current = cadStreamPreviewUrl;

	const replaceCadStreamPreviewUrl = React.useCallback((nextUrl: string | null) => {
		const prevUrl = cadStreamPreviewUrlRef.current;
		if (prevUrl && prevUrl !== nextUrl && prevUrl.startsWith("blob:")) {
			URL.revokeObjectURL(prevUrl);
		}
		cadStreamPreviewUrlRef.current = nextUrl;
		setCadStreamPreviewUrl(nextUrl);
	}, []);

	React.useEffect(() => {
		return () => {
			if (cadStreamPreviewUrlRef.current && cadStreamPreviewUrlRef.current.startsWith("blob:")) {
				URL.revokeObjectURL(cadStreamPreviewUrlRef.current);
				cadStreamPreviewUrlRef.current = null;
			}
		};
	}, []);

	const activeRevisionOrder = React.useMemo(() => {
		if (state.targetOrder?.id && UUID_PATTERN.test(state.targetOrder.id)) {
			return state.targetOrder;
		}
		const activeUuidOrder = state.filteredOrders.find(
			(ord) => UUID_PATTERN.test(ord.id) && ord.stage !== "seated" && ord.stage !== "cancelled",
		);
		return activeUuidOrder ?? state.filteredOrders.find((ord) => UUID_PATTERN.test(ord.id)) ?? null;
	}, [state.targetOrder, state.filteredOrders]);

	if (!isOpen || (!state.hasDentalLab && !isDemoShowcaseMode())) return null;

	if (state.isReadyInClinicOpen && state.readyInClinicOrder) {
		return <DentalLabReadyInClinicModal isOpen={true} onClose={() => state.setIsReadyInClinicOpen(false)} order={state.readyInClinicOrder} />;
	}
	if (cadStreamPreviewUrl) {
		return (
			<IntraoralScan3DViewerModal
				isOpen={true}
				onClose={() => {
					replaceCadStreamPreviewUrl(null);
					setCadStreamPreviewTitle(null);
				}}
				modelUrl={cadStreamPreviewUrl}
				patientName={state.targetOrder?.patientName || state.currentPatientName}
				toothCode={state.targetOrder?.teeth?.[0] || state.selectedTeeth[0]}
				orderId={state.targetOrder?.id}
				scanTitle={cadStreamPreviewTitle || "3D-модель наряда ЗТЛ"}
			/>
		);
	}
	if (state.is3DViewerOpen) {
		return (
			<IntraoralScan3DViewerModal
				isOpen={true}
				onClose={() => state.setIs3DViewerOpen(false)}
				modelUrl={state.scanViewerOrder?.attachedImageUrl || undefined}
				patientName={state.scanViewerOrder?.patientName || state.currentPatientName}
				toothCode={state.scanViewerOrder?.teeth?.[0] || state.selectedTeeth[0]}
				orderId={state.scanViewerOrder?.id}
				scanTitle={state.scanViewerOrder ? `3D-скан челюсти: ${state.scanViewerOrder.orderNumber} (${state.scanViewerOrder.patientName})` : `3D-скан челюсти: ${state.currentPatientName}`}
			/>
		);
	}
	if (state.isPassportModalOpen && state.targetOrder) {
		const fixationDateKey = todayDateKeyInTimeZone(state.clinicTimezone);
		return (
			<OrthopedicPassportA4Modal
				isOpen={true}
				onClose={() => { state.setIsPassportModalOpen(false); state.setLivePassport(null); }}
				passport={state.livePassport || buildFallbackDentalLabPassport({
					orderId: state.targetOrder.id,
					orderNumber: state.targetOrder.orderNumber,
					fixationDateKey,
					patientFullName: state.currentPatientName,
					clinicName: resolveClinicDisplayName("", {
						isDemo: isDemoShowcaseMode(),
						demoFallback: "Стоматологическая клиника (демо)",
						fallback: "Наименование клиники не указано",
					}),
					doctorFullName: state.effectiveDoctorName,
					technicianLabName: state.selectedLab.trim() || null,
					toothFdi:
						Array.isArray(state.selectedTeeth) && state.selectedTeeth.length > 0
							? state.selectedTeeth.join(", ")
							: currentToothNumber
								? String(currentToothNumber)
								: "—",
					materialTitle: state.selectedMaterial?.titleRu,
					shade: state.selectedShade,
				})}
			/>
		);
	}

	const renderRegistry = (sectionClassName: string, listClassName: string) => (
		<DentalLabRegistryPanel
			sectionClassName={sectionClassName} listClassName={listClassName} activeMainTab={state.activeMainTab}
			activeFilter={state.activeFilter} onChangeFilter={state.setActiveFilter}
			searchQuery={state.searchQuery} onSearchChange={state.setSearchQuery}
			filteredOrders={state.filteredOrders} onMarkInClinic={state.handleMarkInClinic}
			onCallPatient={state.handleCallPatient} onPrintOrder={state.handlePrintOrder}
			onAdvanceStage={state.handleAdvanceStage} onView3DScan={state.handleView3DScan}
			clinicTimezone={state.clinicTimezone}
		/>
	);

	return (
		<div
			data-testid="dental-lab-studio-modal-root"
			className="dental-lab-modal-backdrop"
			onClick={(e) => { if (e.target === e.currentTarget) state.handleCloseModal(); }}
		>
			<div
				className="dental-lab-modal-container max-sm:rounded-t-[24px]"
				data-testid="dental-lab-order-drawer"
				data-dente-modal-surface="true"
				role="dialog"
				aria-modal="true"
			>
				<DentalLabStudioHeader
					currentPatientName={state.currentPatientName} effectiveDoctorName={state.effectiveDoctorName}
					isInstalled={state.isInstalled} targetOrder={state.targetOrder}
					onOpenPassport={(ord) => void state.handleOpenPassport(ord)}
					onClose={state.handleCloseModal} activeMainTab={state.activeMainTab}
					onChangeTab={state.setActiveMainTab} feedbackToast={state.feedbackToast}
					onDismissToast={() => state.setFeedbackToast(null)}
				/>
				{state.activeMainTab === "print_blank" ? (
					<DentalLabStudioPrintTab
						currentPrintOrder={state.currentPrintOrder}
						printMaterial={state.printMaterial}
						onBackToRegistry={() => state.setActiveMainTab("registry")}
					/>
				) : state.activeMainTab === "registry" ? (
					<div className="w-full p-4 overflow-y-auto flex-1 min-h-0 space-y-4">
						{activeRevisionOrder?.id && (
							<LabExchangeCadRevisionsPanel
								orderId={activeRevisionOrder.id}
								orderNumber={
									activeRevisionOrder.orderNumber !== undefined
										? String(activeRevisionOrder.orderNumber)
										: undefined
								}
								revokePreviewUrlOnUnmount={false}
								onPreviewCadObjectUrl={(url, fileName) => {
									replaceCadStreamPreviewUrl(url);
									setCadStreamPreviewTitle(
										fileName ? `3D-модель: ${fileName}` : "3D-модель наряда ЗТЛ",
									);
								}}
							/>
						)}
						{renderRegistry("dental-lab-right-column w-full border-0 p-0", "space-y-3")}
					</div>
				) : (
					<div className="dental-lab-body-grid">
						<DentalLabCreateOrderSection
							activeMainTab={state.activeMainTab} patientInput={state.patientInput} setPatientInput={state.setPatientInput}
							availablePatients={state.availablePatients} selectedTeeth={state.selectedTeeth} setSelectedTeeth={state.setSelectedTeeth}
							toggleTooth={state.toggleTooth} selectedMaterialId={state.selectedMaterialId} setSelectedMaterialId={state.setSelectedMaterialId}
							selectedShade={state.selectedShade} setSelectedShade={state.setSelectedShade} selectedLab={state.selectedLab}
							setSelectedLab={state.setSelectedLab} allLaboratories={state.allLaboratories} customLabs={state.customLabs}
							setCustomLabs={state.setCustomLabs} effectiveDueDate={state.effectiveDueDate} setCustomDueDate={state.setCustomDueDate}
							isUrgent={state.isUrgent} setIsUrgent={state.setIsUrgent} isWarrantyRework={state.isWarrantyRework}
							setIsWarrantyRework={state.setIsWarrantyRework} onOpen3DScan={state.handleOpenNewOrder3DScan}
							notes={state.notes} setNotes={state.setNotes} teethCount={state.teethCount}
							totalLabCostKopecks={state.totalLabCostKopecks} totalPatientPriceKopecks={state.totalPatientPriceKopecks}
							netClinicRevenueKopecks={state.netClinicRevenueKopecks} handleCreateOrder={state.handleCreateOrder}
							handlePrintA5Blank={state.handlePrintA5Blank} handleCourierBlank={state.handleCourierBlank}
						/>
						{renderRegistry("dental-lab-right-column mobile-hidden flex-1 min-h-0", "space-y-3 overflow-y-auto flex-1 min-h-0 pr-1")}
					</div>
				)}
			</div>
		</div>
	);
};

export default DentalLabStudioModal;
