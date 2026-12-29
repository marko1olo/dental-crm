/**
 * labBarcodeQr.ts — Vector Code 128 (ISO/IEC 15417) & QR Code (ISO/IEC 18004) Generators
 * for Dental Lab Orders & Statutory Form ZTL-1.
 */

import { escapeHtml, formatShortEntityCode, generateQrCodeSvg as sharedGenerateQrCodeSvg, isValidUuid, type QrSvgOptions } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";

// Canonical Code 128 (ISO/IEC 15417) Patterns for Symbol Indexes 0 to 106
const CODE128_PATTERNS = [
	"212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
	"221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
	"221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
	"212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
	"231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
	"231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
	"314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
	"112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
	"111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
	"214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
	"114131", "311141", "411131", "211412", "211214", "211232", "2331112",
] as const;

const CYRILLIC_TO_LATIN_MAP: Record<string, string> = {
	А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "E", Ж: "ZH", З: "Z",
	И: "I", Й: "Y", К: "K", Л: "L", М: "M", Н: "N", О: "O", П: "P", Р: "R",
	С: "S", Т: "T", У: "U", Ф: "F", Х: "KH", Ц: "TS", Ч: "CH", Ш: "SH", Щ: "SHCH",
	Ъ: "", Ы: "Y", Ь: "", Э: "E", Ю: "YU", Я: "YA",
	а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
	и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
	с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
	ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/**
 * Честная транслитерация кириллицы (ГОСТ 7.79 / ISO 9) для ASCII-кодирования штрихкодов сканеров.
 */
export function transliterateCyrillicToAscii(text: string): string {
	return text
		.replace(/ЗТЛ/gi, "ZTL")
		.replace(/ЛО/gi, "LO")
		.replace(/НАРЯД/gi, "NARYAD")
		.split("")
		.map((char) => CYRILLIC_TO_LATIN_MAP[char] ?? char)
		.join("");
}

/**
 * Generates an SVG vector barcode for the lab work order using canonical Code 128 (ISO/IEC 15417).
 */
export function generateBarcodeSvg(data: string, width = 240, height = 50): string {
	const rawText = (data || "").trim() || "ZTL-ORDER";
	// Честная транслитерация кириллицы без слепого затирания букв дефисами
	const transliterated = transliterateCyrillicToAscii(rawText);
	const barData = transliterated
		.replace(/[^\x20-\x7E]/g, "-")
		.slice(0, 24) || "ZTL-ORDER";

	const symbols: number[] = [];
	let checksum = 104; // Start Code B (symbol index 104)

	for (let i = 0; i < barData.length; i++) {
		const code = barData.charCodeAt(i);
		const sym = code >= 32 && code <= 126 ? code - 32 : 0;
		symbols.push(sym);
		checksum += (i + 1) * sym;
	}
	checksum %= 103;

	const sequence = [104, ...symbols, checksum, 106];
	let x = 10;
	let bars = "";
	const barHeight = 35;

	for (const symIndex of sequence) {
		const pattern = CODE128_PATTERNS[symIndex];
		if (!pattern) continue;
		for (let p = 0; p < pattern.length; p++) {
			const width = Number(pattern[p]);
			const isBar = p % 2 === 0;
			if (isBar) {
				bars += `<rect x="${x}" y="5" width="${width}" height="${barHeight}" fill="#0f172a"/>`;
			}
			x += width;
		}
	}
	const safeLabel = escapeHtml(rawText);
	const totalWidth = Math.max(x + 10, 160);
	return `<svg viewBox="0 0 ${totalWidth} 50" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg" class="w-full h-12" style="max-width: 100%; height: auto;"><rect width="100%" height="100%" fill="#ffffff"/>${bars}<text x="${totalWidth / 2}" y="47" font-size="7.5" font-weight="700" font-family="monospace" text-anchor="middle" fill="#0f172a">${safeLabel}</text></svg>`;
}

/**
 * Generates an ISO/IEC 18004 Reed-Solomon QR Code vector SVG for the lab work order.
 * Strictly zero fake Math.sin generators — uses canonical Galois Field GF(256) Reed-Solomon engine.
 */
export function generateQrCodeSvg(text: string, options?: number | QrSvgOptions): string {
	const safeText = text || "DENTE-ZTL";
	const opts = typeof options === "number" ? { size: options, margin: 2 } : (options ?? { margin: 2 });
	return sharedGenerateQrCodeSvg(safeText, opts);
}

export function formatGostOrderNumber(
	token?: string,
	date?: Date,
	clinicTimezone?: string | null,
): string {
	const d = date || new Date();
	const candidate = clinicTimezone?.trim();
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const ymd = formatDateIsoInTimeZone(d, tz);
	const year = ymd.slice(2, 4);
	const month = ymd.slice(5, 7);
	const rawToken = (token ?? "").trim();
	let shortToken: string;
	if (!rawToken) {
		shortToken = "000000";
	} else if (isValidUuid(rawToken)) {
		shortToken = formatShortEntityCode(rawToken, 6);
	} else if (rawToken.length > 32 && rawToken.split(".").length === 2) {
		// HMAC-SHA256 guest portal tokens (`base64url(payload).base64url(sig)`) share the same JSON header
		// (`eyJvcm...`), so derive the short display code from trailing signature entropy instead of the prefix.
		const sigPart = rawToken.slice(rawToken.lastIndexOf(".") + 1).replace(/[^a-zA-Z0-9]/g, "");
		shortToken = (sigPart || rawToken.replace(/[^a-zA-Z0-9]/g, "")).slice(-6).toUpperCase();
	} else {
		shortToken = rawToken.slice(0, 6).toUpperCase();
	}
	return `ЗТЛ-${year}${month}-${shortToken}`;
}
