import type { AcceptanceWaybillDocument } from "../acceptanceWaybillsTypes.js";
import { getCanonicalDentalSuppliers } from "./acceptanceCanonicalSuppliers.js";
import { getInventoryClinicTodayYmd } from "../clinicDateHelpers.js";
import { calculateWaybillTotals, generateDeterministicWaybillItemId } from "./acceptanceWaybillMath.js";
import { getSampleDentalWaybillItems } from "./acceptanceWaybillSampleItems.js";

let _waybillSequenceCounter = 1;

/**
 * Детерминированный генератор номера приходной накладной (ПН-ГГММДД-NNNN).
 */
export function generateDeterministicWaybillNumber(
	receiptDateIso?: string,
	sequence?: number,
	clinicTimezone?: string | null,
): string {
	const rawDate = receiptDateIso
		? getInventoryClinicTodayYmd(clinicTimezone, receiptDateIso)
		: getInventoryClinicTodayYmd(clinicTimezone);
	const dateCode = rawDate.replace(/-/g, "").slice(2);
	const seq = sequence ?? _waybillSequenceCounter++;
	return `ПН-${dateCode}-${String(seq).padStart(4, "0")}`;
}

function getDefaultDentalSupplier(allowDemoFallback: boolean = false) {
	const supplier = getCanonicalDentalSuppliers(allowDemoFallback)[0];
	if (supplier) return supplier;
	return {
		id: "supp-custom",
		name: "",
		inn: "",
		isPreferred: false,
	};
}

/**
 * Инициализирует пустой черновик накладной.
 */
export function createDraftAcceptanceWaybill(
	options?: Partial<AcceptanceWaybillDocument> & { readonly clinicTimezone?: string | null | undefined },
): AcceptanceWaybillDocument {
	const defaultSupplier = getDefaultDentalSupplier(false);
	const today = getInventoryClinicTodayYmd(options?.clinicTimezone);
	const docNum = options?.waybillNumber || generateDeterministicWaybillNumber(options?.receiptDate || today, undefined, options?.clinicTimezone);
	const items = options?.items || [];
	const totals = calculateWaybillTotals(items);

	return {
		id: options?.id || generateDeterministicWaybillItemId("wb"),
		waybillNumber: docNum,
		receiptDate: options?.receiptDate || today,
		supplier: options?.supplier || defaultSupplier,
		warehouseId: options?.warehouseId || undefined,
		warehouseName: options?.warehouseName || "Центральный склад клиники",
		status: options?.status || "draft",
		items,
		totals,
		notes: options?.notes || "Оприходование материалов от стоматологического поставщика",
		receiverFullName: options?.receiverFullName || "Васильев О.П.",
		receiverPosition: options?.receiverPosition || "Ответственный за снабжение",
		postedAt: options?.postedAt || undefined,
		postedBy: options?.postedBy || undefined,
	};
}

/**
 * Генерирует эталонную образцовую накладную от «ООО Стомторг».
 */
export function createSampleDentalWaybill(
	clinicTimezone?: string | null,
): AcceptanceWaybillDocument {
	const today = getInventoryClinicTodayYmd(clinicTimezone);
	const supplier = getDefaultDentalSupplier(true);
	const items = getSampleDentalWaybillItems(today);
	const totals = calculateWaybillTotals(items);

	return {
		id: `wb_sample_${Date.now()}`,
		waybillNumber: "СТ-88412",
		receiptDate: today,
		supplier,
		warehouseId: "wh_main",
		warehouseName: "Главный склад расходных материалов",
		status: "draft",
		items,
		totals,
		notes: "Поставка материалов по договору снабжения №СТ/2026-08 от 12.01.2026",
		receiverFullName: "Васильев О.П.",
		receiverPosition: "Заведующий складом",
	};
}
