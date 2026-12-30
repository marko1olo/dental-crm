/**
 * CLINICAL DENTAL WARRANTY ENGINE — ID & CRYPTO UTILITIES
 * Mandate 8b: strict file length budget <= 120 lines.
 */

import { generateQrCodeSvg, generateUuidV7, sha256Hex } from "@dental/shared";
import { getClinicYear } from "@dental/shared/time/clinicTime";

export { generateQrCodeSvg, generateUuidV7, sha256Hex };

let certificateSequenceCounter = 0;

/**
 * Генерация уникального детерминированного серийного номера гарантийного паспорта
 * Формат: WAR-ГГГГ-NNNNN
 */
export function generateCertificateId(
	prefix = "WAR",
	seqNumber?: number | string | null | undefined,
	options?: {
		readonly clinicTimezone?: string | undefined;
		readonly referenceDate?: Date | string | undefined;
	},
): string {
	const year = getClinicYear(options?.clinicTimezone, options?.referenceDate);
	let seqStr: string;
	if (seqNumber !== undefined && seqNumber !== null && String(seqNumber).trim() !== "") {
		const numOnly = String(seqNumber).replace(/\D/g, "");
		seqStr = (numOnly || "1").padStart(5, "0").slice(-5);
	} else {
		certificateSequenceCounter = (certificateSequenceCounter + 1) % 100000;
		if (certificateSequenceCounter === 0) certificateSequenceCounter = 1;
		seqStr = String(certificateSequenceCounter).padStart(5, "0");
	}
	return `${prefix}-${year}-${seqStr}`;
}

/**
 * Алиас для криптографического SHA-256 хеширования гарантийных бланков и актов
 */
export function generateSha256(inputString: string): string {
	return sha256Hex(inputString);
}

let remediationOrderCounter = 0;

/**
 * Генерация регламентного номера наряда на гарантийную переделку/рекламацию
 * Формат: ГП-ГГГГ-NNNN
 */
export function generateRemediationOrderNumber(
	year?: number,
	seq?: number | string | null | undefined,
	options?: {
		readonly clinicTimezone?: string | undefined;
		readonly referenceDate?: Date | string | undefined;
	},
): string {
	const effectiveYear = year ?? getClinicYear(options?.clinicTimezone, options?.referenceDate);
	let seqStr: string;
	if (seq !== undefined && seq !== null && String(seq).trim() !== "") {
		const numOnly = String(seq).replace(/\D/g, "");
		seqStr = (numOnly || "1").padStart(4, "0").slice(-4);
	} else {
		remediationOrderCounter = (remediationOrderCounter + 1) % 10000;
		if (remediationOrderCounter === 0) remediationOrderCounter = 1;
		seqStr = String(remediationOrderCounter).padStart(4, "0");
	}
	return `ГП-${effectiveYear}-${seqStr}`;
}
