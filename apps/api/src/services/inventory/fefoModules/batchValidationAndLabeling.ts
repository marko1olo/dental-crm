/**
 * @file batchValidationAndLabeling.ts
 * Валидация серийных партий, кодов маркировки и штрихкодов (Мандат 8b).
 */

import { resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { resolveUnknownExpirationPlaceholder, normalizeDateToIso } from "../fefo/dateUtils.js";

export interface BatchIdentification {
	readonly batchNumber: string;
	readonly expirationDate: string;
	readonly expirationUnknown: boolean;
	readonly manufactureDate: string | null;
	readonly barcode: string | null;
	readonly isMarkedItem: boolean;
}

/**
 * Валидирует и нормализует параметры приходуемой партии материалов.
 * Поддерживает DataMatrix коды маркировки, стандартные серии и EAN-13 штрихкоды.
 */
export function validateAndNormalizeBatch(input: {
	readonly rawBatchNumber?: string | null;
	readonly rawExpirationDate?: string | null;
	readonly rawManufactureDate?: string | null;
	readonly rawBarcode?: string | null;
	readonly timeZone?: string | null;
	readonly now?: Date;
}): BatchIdentification {
	const trimmedBarcode = input.rawBarcode?.trim() || null;

	// Распознавание кода маркировки DataMatrix (Честный Знак: GTIN + Serial)
	const isDataMatrix = Boolean(
		trimmedBarcode &&
			(trimmedBarcode.startsWith("01") || trimmedBarcode.includes("\u001d")),
	);

	let inferredBatch = input.rawBatchNumber?.trim();
	if (!inferredBatch && isDataMatrix && trimmedBarcode) {
		// Извлечение серийного номера из маркировочной строки при необходимости
		const serialMatch = trimmedBarcode.match(/21([A-Za-z0-9_-]{6,13})/);
		if (serialMatch?.[1]) {
			inferredBatch = `MARK-${serialMatch[1]}`;
		}
	}

	const now = input.now ?? new Date();
	const resolvedTz = resolveValidIanaTimeZone(input.timeZone, DEFAULT_CLINIC_TIMEZONE);
	// PG18 schema constraint: stock_batches.batch_number (text NOT NULL) stores "" when omitted;
	// stock_batches.expiration_date (date NOT NULL) uses a TZ-aware fallback without DDL changes.
	const batchNumber = inferredBatch || "";

	const normalizedExplicitExpiry = normalizeDateToIso(input.rawExpirationDate);
	const expirationUnknown = !normalizedExplicitExpiry;
	const expirationDate =
		normalizedExplicitExpiry ||
		resolveUnknownExpirationPlaceholder(resolvedTz, now);
	const manufactureDate = normalizeDateToIso(input.rawManufactureDate);

	return {
		batchNumber,
		expirationDate,
		expirationUnknown,
		manufactureDate,
		barcode: trimmedBarcode,
		isMarkedItem: isDataMatrix,
	};
}
