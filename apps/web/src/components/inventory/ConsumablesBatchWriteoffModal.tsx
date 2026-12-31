/**
 * apps/web/src/components/inventory/ConsumablesBatchWriteoffModal.tsx
 *
 * Каноническая SSOT-модалка пакетного списания расходных материалов за смену/день по техкартам процедур.
 * Декомпозированный фасад в соответствии с:
 * - Мандат 8e (Автономия врача: кнопка списания активна ВСЕГДА, ноль блокировок),
 * - Мандат 8n (Суверенитет соло-практики: пакетное списание, фоновый Soft Negative Stock при дефиците),
 * - Мандат 8am (Ровно 1 Primary CTA кнопка var(--teal), второстепенные — secondary),
 * - Мандат 8ze (Apple HIG: на смартфонах нативный Bottom Sheet, drag handle 36x5px, touch target >= 44px),
 * - Мандат 8x (Никакого птичьего языка и канцелярита, только живая клиническая терминология),
 * - Мандат 8b/8zi (Sweet Spot 140–180 строк, модульная архитектура writeoff/).
 */

import React from "react";
import { ResponsiveModalSurface } from "../ui/index.js";
import { emitClinicEvent } from "../../lib/clinicEventBus.js";
import { ClinicalWriteoffQuickStrip } from "./writeoff/ClinicalWriteoffQuickStrip.js";
import {
	type ShiftConsumableItem,
	type ShiftBatchWriteoffData,
	useConsumablesBatchWriteoff,
} from "./writeoff/useConsumablesBatchWriteoff.js";
import { BatchWriteoffShiftStats } from "./writeoff/BatchWriteoffShiftStats.js";
import { BatchWriteoffConsumablesTable } from "./writeoff/BatchWriteoffConsumablesTable.js";
import { BatchWriteoffFooterActions } from "./writeoff/BatchWriteoffFooterActions.js";
import type { ClinicalWriteoffDocument } from "./writeoff/clinicalWriteoffEngine.js";

export type { ShiftConsumableItem, ShiftBatchWriteoffData };

export interface ClinicalServiceItem {
	readonly id?: string | undefined;
	readonly serviceId?: string | undefined;
	readonly serviceCode?: string | undefined;
	readonly serviceName?: string | undefined;
	readonly serviceTitle?: string | undefined;
	readonly toothNumber?: number | string | null | undefined;
	readonly quantity?: number | undefined;
}

export interface ConsumablesBatchWriteoffModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly organizationId?: string | undefined;
	readonly onWriteoffCompleted?: (() => void | Promise<void>) | undefined;
	readonly onDeductionComplete?: ((items?: readonly ConsumablesDeductionModalItem[] | ShiftBatchWriteoffData) => void | Promise<void>) | undefined;
	readonly onConfirmDeduction?: ((items?: readonly ConsumablesDeductionModalItem[] | ShiftBatchWriteoffData) => void | Promise<void>) | undefined;
	readonly onConfirmWriteoff?: ((doc?: ShiftBatchWriteoffData | readonly ConsumablesDeductionModalItem[] | ClinicalWriteoffDocument) => void | Promise<void>) | undefined;
	readonly warehouseItems?: readonly unknown[] | undefined;
	readonly currentStockMap?: Record<string, number> | undefined;
	readonly getHeaders?: ((extra?: Record<string, string> | undefined) => Record<string, string>) | undefined;
	readonly activeTab?: string | undefined;
	readonly onTabChange?: ((tab: string) => void) | undefined;
	readonly procedureTitle?: string | undefined;
	readonly serviceName?: string | undefined;
	readonly initialTechMapCodes?: readonly string[] | undefined;
	readonly serviceCode?: string | undefined;
	readonly statutoryCode?: string | undefined;
	/** @deprecated use serviceCode or statutoryCode (Мандат 8x) */
	readonly service804nCode?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly patientName?: string | undefined;
	readonly toothNumber?: number | string | null | undefined;
	readonly visitId?: string | undefined;
	readonly isDeducting?: boolean | undefined;
	readonly initialServices?: readonly ClinicalServiceItem[] | undefined;
	readonly stockBatches?: readonly unknown[] | undefined;
	readonly doctorFullName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientBirthDate?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly assistantFullName?: string | undefined;
	readonly cabinetId?: string | undefined;
	readonly defaultFormType?: string | undefined;
	readonly confirmTestId?: string | undefined;
	readonly confirmLabel?: string | undefined;
	readonly initialShiftData?: ShiftBatchWriteoffData | undefined;
	readonly onGenerateSupplierOrder?: (() => void) | undefined;
}

export function navigateToInventorySupply(
	onClose: () => void,
	customHandler?: (() => void) | undefined,
): void {
	if (customHandler) {
		customHandler();
		return;
	}
	onClose();
	emitClinicEvent("workspace:navigate", { view: "warehouse", subTab: "supply" });
}

export const ConsumablesBatchWriteoffModal: React.FC<ConsumablesBatchWriteoffModalProps> = ({
	isOpen,
	onClose,
	organizationId = "",
	onWriteoffCompleted,
	onDeductionComplete,
	onConfirmDeduction,
	onConfirmWriteoff,
	patientName,
	initialServices,
	procedureTitle,
	serviceName,
	initialTechMapCodes,
	serviceCode,
	statutoryCode,
	service804nCode,
	doctorName,
	doctorFullName,
	toothNumber,
	stockBatches,
	warehouseItems,
	getHeaders,
	confirmTestId,
	confirmLabel,
	initialShiftData,
	onGenerateSupplierOrder,
}) => {
	const effectiveDoctor = doctorFullName || doctorName;
	const firstService = Array.isArray(initialServices) && initialServices.length > 0 ? initialServices[0] : null;
	const effectiveTooth = toothNumber ?? firstService?.toothNumber;
	const effectiveTitle = procedureTitle || serviceName || firstService?.serviceTitle || firstService?.serviceName;
	const effectiveConfirm = onConfirmWriteoff || onConfirmDeduction;
	const effectiveDeductionComplete = onDeductionComplete || onConfirmDeduction;

	const {
		data,
		isSubmitting,
		hasOverdraft,
		handleToggleOmit,
		handleAdjustQuantity,
		handleConfirmWriteoff,
		handlePrintAct,
		handleQuickCarpules,
		handleQuickAnesthesiaPackage,
		handleQuickTherapy,
		handleQuickSurgery,
		handleQuickHygiene,
	} = useConsumablesBatchWriteoff({
		isOpen,
		organizationId,
		initialShiftData,
		getHeaders,
		stockBatches,
		warehouseItems,
		onWriteoffCompleted,
		onDeductionComplete: effectiveDeductionComplete,
		onConfirmWriteoff: effectiveConfirm,
		onClose,
	});

	if (!isOpen) return null;

	const effectiveServiceCode = serviceCode || statutoryCode || service804nCode;
	const isClinicalMode = Boolean(patientName || initialServices || effectiveTitle || effectiveServiceCode);
	const isEmptyServices = Boolean(initialServices && initialServices.length === 0);
	const subtitle = effectiveTitle
		? `${effectiveTitle} • Расходные материалы приёма${patientName ? ` • ${patientName}` : ""}${effectiveTooth ? ` • Зуб №${effectiveTooth}` : ""}${effectiveDoctor ? ` • Врач: ${effectiveDoctor}` : ""}`
		: patientName
			? `Пациент: ${patientName}${effectiveDoctor ? ` • Врач: ${effectiveDoctor}` : ""}${effectiveTooth ? ` • Зуб №${effectiveTooth}` : ""}`
			: effectiveDoctor
				? `Врач: ${effectiveDoctor}${effectiveTooth ? ` • Зуб №${effectiveTooth}` : ""}`
				: `Автоматический расчет по ${data.shiftStats.completedVisitsCount} завершенным приёмам`;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={isClinicalMode ? "Клиническое списание материалов (Расходные материалы приёма)" : "Списание расходников за смену"}
			subtitle={subtitle}
			size="lg"
			testId={isClinicalMode ? "clinical-writeoff-modal" : "consumables-batch-writeoff-modal"}
			closeOnBackdrop={!isSubmitting}
			headerActions={
				<span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
					{isClinicalMode ? "Норма расхода (по техкартам)" : "Списание по техкартам"}
				</span>
			}
			footer={
				<BatchWriteoffFooterActions
					isSubmitting={isSubmitting}
					onPrintAct={handlePrintAct}
					onCancel={onClose}
					onConfirm={handleConfirmWriteoff}
					confirmTestId={confirmTestId || (isClinicalMode ? "btn-confirm-deduction" : "batch-writeoff-submit-button")}
					confirmLabel={confirmLabel || (isClinicalMode ? "Списать материалы в наряд" : "✓ Списать расходники смены")}
				/>
			}
		>
			<div data-testid="consumables-deduction-modal" data-cy="clinical-writeoff-dialog">
				{isEmptyServices ? (
					<div data-testid="cw-empty-services" className="p-8 text-center text-sm text-[var(--muted)] bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]">
						В текущем приёме нет выполненных клинических услуг
					</div>
				) : (
					<div className="space-y-3.5">
						{/* Выполненные клинические услуги приёма при наличии */}
						{Array.isArray(initialServices) && initialServices.length > 0 && (
							<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] space-y-1.5 text-xs">
								<div className="font-semibold text-[var(--ink)] flex items-center justify-between">
									<span>Выполненные клинические услуги</span>
									{effectiveDoctor && <span className="text-[var(--muted)]">{effectiveDoctor}</span>}
								</div>
								{initialServices.map((srv, idx) => (
									<div key={srv.id || idx} className="flex items-center justify-between text-[var(--ink)]">
										<div className="flex items-center gap-1.5">
											{srv.serviceCode && <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--line)]/50">{srv.serviceCode}</span>}
											<span>{srv.serviceTitle || srv.serviceName || "Стоматологическая услуга"}</span>
										</div>
										{srv.toothNumber && <span className="font-semibold text-[var(--primary-text)]">Зуб №{srv.toothNumber}</span>}
									</div>
								))}
							</div>
						)}

						{/* Экспресс-списание по техкартам и процедурам */}
						<ClinicalWriteoffQuickStrip
							onQuickCarpuleWriteoff={handleQuickCarpules}
							onQuickAnesthesiaPackageWriteoff={handleQuickAnesthesiaPackage}
							onQuickTherapyWriteoff={handleQuickTherapy}
							onQuickSurgeryWriteoff={handleQuickSurgery}
							onQuickHygieneWriteoff={handleQuickHygiene}
						/>

						{/* Сводные показатели смены и предупреждение о мягком овердрафте */}
						<BatchWriteoffShiftStats
							date={data.date}
							shiftStats={data.shiftStats}
							hasOverdraft={hasOverdraft}
							onGenerateSupplierOrder={() => navigateToInventorySupply(onClose, onGenerateSupplierOrder)}
						/>

						{/* Таблица списываемых материалов */}
						<BatchWriteoffConsumablesTable
							consumables={data.consumablesSummary}
							onToggleOmit={handleToggleOmit}
							onAdjustQuantity={handleAdjustQuantity}
						/>
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

// Канонические SSOT алиасы (Мандаты 8b, 8e, 8n, 8s: ликвидация дублирующих файлов-пустышек)
export { ConsumablesBatchWriteoffModal as BatchWriteoffModal };
export { ConsumablesBatchWriteoffModal as WarehouseBatchWriteoffModal };
export { ConsumablesBatchWriteoffModal as ShiftBatchWriteoffModal };
export { ConsumablesBatchWriteoffModal as ShiftBatchDeductionModal };
export { ConsumablesBatchWriteoffModal as ConsumablesDeductionModal };
export { ConsumablesBatchWriteoffModal as ProcedureMaterialDeductionModal };
export type BatchWriteoffModalProps = ConsumablesBatchWriteoffModalProps;
export type WarehouseBatchWriteoffModalProps = ConsumablesBatchWriteoffModalProps;
export type ShiftBatchWriteoffModalProps = ConsumablesBatchWriteoffModalProps;
export type ShiftBatchDeductionModalProps = ConsumablesBatchWriteoffModalProps;
export type ConsumablesDeductionModalProps = ConsumablesBatchWriteoffModalProps;
export type ProcedureMaterialDeductionModalProps = ConsumablesBatchWriteoffModalProps;
export type ShiftBatchSummaryData = ShiftBatchWriteoffData;
export type ShiftBatchSummaryItem = ShiftConsumableItem;

export interface ConsumablesDeductionModalItem {
	readonly id: string;
	readonly inventoryItemId: string;
	readonly itemName: string;
	readonly category: string;
	readonly unit: string;
	readonly standardQty: number;
	readonly deductedQty: number;
	readonly currentStock: number;
	readonly unitCostRub: number;
	readonly isOverdraft: boolean;
	readonly isMandatory: boolean;
}

export const formatCategoryRu = (cat?: string): string => cat || "Расходный";
export const formatUnitRu = (unit?: string): string => unit || "шт.";

export type ClinicalWriteoffModalProps = ConsumablesBatchWriteoffModalProps;
export const ClinicalWriteoffModal = ConsumablesBatchWriteoffModal;

export const DEFAULT_CLINICAL_SERVICES = [
	{ id: "srv-01", serviceCode: "A16.07.002", serviceName: "Лечение кариеса", toothNumber: "16" },
	{ id: "srv-02", serviceCode: "B01.003.004", serviceName: "Местная анестезия", toothNumber: "16" },
];

export default ConsumablesBatchWriteoffModal;
