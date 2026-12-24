import {
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";

let _classBWasteActCounter = 1;

/**
 * Deterministic generator for statutory Class B waste act numbers, seal numbers, and barcodes.
 */
export function generateDeterministicWasteActIdentifiers(
	actDateIso: string,
	customSeq?: number,
	clinicTimezone?: string | null,
	referenceDate?: Date | string,
): {
	readonly actNumber: string;
	readonly sealNumber: string;
	readonly barcode: string;
} {
	const trimmed = typeof actDateIso === "string" ? actDateIso.trim() : "";
	let year: number;
	let month: string;
	let day: string;

	const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (ymd) {
		year = Number.parseInt(ymd[1] ?? "", 10);
		month = ymd[2] ?? "01";
		day = ymd[3] ?? "01";
	} else {
		const tz = resolveClinicTimeZone(clinicTimezone);
		const candidate = trimmed ? new Date(trimmed) : undefined;
		const fallbackRef = referenceDate !== undefined ? new Date(referenceDate) : new Date();
		const validInstant =
			candidate && !Number.isNaN(candidate.getTime())
				? candidate
				: Number.isNaN(fallbackRef.getTime())
					? new Date()
					: fallbackRef;
		const parts = getClinicWallClockParts(validInstant, tz);
		year = parts.year;
		month = String(parts.month).padStart(2, "0");
		day = String(parts.day).padStart(2, "0");
	}
	const seq = customSeq ?? _classBWasteActCounter++;
	const seqPadded = String(seq).padStart(4, "0");

	return {
		actNumber: `АКТ-ОТХОД-Б-${year}${month}${day}-${seqPadded}`,
		sealNumber: `ПЛ-Б-${year}-${seqPadded}`,
		barcode: `WASTE-CLASS_B-DENT-${year}${month}${day}-${seqPadded}`,
	};
}
