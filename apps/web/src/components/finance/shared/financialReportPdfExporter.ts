import { rublesToKopecks, type ManagerialPnlReport } from "@dental/shared";
import type { WorldCurrencyCode } from "@dental/shared/intl";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { activeStaffUiLocaleState } from "../../../i18n/activeLocaleState.js";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../../i18n/formatDisplayMoney.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { ClinicAnalyticsSSOT } from "../../analytics/analyticsCatalogData";
import type {
	AssistantPayrollItem,
	DoctorPayrollItem,
} from "../../analytics/doctorPayrollExportUtils";

const CP1251_EXTRA_GLYPHS: Readonly<Record<string, number>> = {
	"Ё": 0xa8,
	"ё": 0xb8,
	"№": 0xb9,
	"—": 0x97,
	"–": 0x96,
	"«": 0xab,
	"»": 0xbb,
	"•": 0x95,
};

const CYRILLIC_UPPER_AGL: readonly string[] = [
	"/afii10017", "/afii10018", "/afii10019", "/afii10020", "/afii10021", "/afii10022",
	"/afii10024", "/afii10025", "/afii10026", "/afii10027", "/afii10028", "/afii10029",
	"/afii10030", "/afii10031", "/afii10032", "/afii10033", "/afii10034", "/afii10035",
	"/afii10036", "/afii10037", "/afii10038", "/afii10039", "/afii10040", "/afii10041",
	"/afii10042", "/afii10043", "/afii10044", "/afii10045", "/afii10046", "/afii10047",
	"/afii10048", "/afii10049",
];

const CYRILLIC_LOWER_AGL: readonly string[] = [
	"/afii10065", "/afii10066", "/afii10067", "/afii10068", "/afii10069", "/afii10070",
	"/afii10072", "/afii10073", "/afii10074", "/afii10075", "/afii10076", "/afii10077",
	"/afii10078", "/afii10079", "/afii10080", "/afii10081", "/afii10082", "/afii10083",
	"/afii10084", "/afii10085", "/afii10086", "/afii10087", "/afii10088", "/afii10089",
	"/afii10090", "/afii10091", "/afii10092", "/afii10093", "/afii10094", "/afii10095",
	"/afii10096", "/afii10097",
];

function buildCyrillicEncodingDifferences(): string {
	return [
		"149 /bullet /endash /emdash",
		"168 /afii10023",
		"171 /guillemotleft",
		"184 /afii10071 /afii61352",
		"187 /guillemotright",
		`192 ${CYRILLIC_UPPER_AGL.join(" ")} ${CYRILLIC_LOWER_AGL.join(" ")}`,
	].join(" ");
}

function buildCyrillicToUnicodeCmap(): string {
	return [
		"/CIDInit /ProcSet findresource begin",
		"12 dict begin",
		"begincmap",
		"/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
		"/CMapName /Adobe-Identity-UCS def",
		"/CMapType 2 def",
		"1 begincodespacerange",
		"<00> <FF>",
		"endcodespacerange",
		"8 beginbfchar",
		"<95> <2022>",
		"<96> <2013>",
		"<97> <2014>",
		"<A8> <0401>",
		"<AB> <00AB>",
		"<B8> <0451>",
		"<B9> <2116>",
		"<BB> <00BB>",
		"endbfchar",
		"2 beginbfrange",
		"<20> <7E> <0020>",
		"<C0> <FF> <0410>",
		"endbfrange",
		"endcmap",
		"CMapName currentdict /CMap defineresource pop",
		"end",
		"end",
	].join("\n");
}

const EXTENDED_CYRILLIC_TRANSLIT: Readonly<Record<string, string>> = {
	// Kazakh extended Cyrillic
	"Қ": "Q",
	"қ": "q",
	"Ғ": "G",
	"ғ": "g",
	"Ң": "N",
	"ң": "n",
	"Ө": "O",
	"ө": "o",
	"Ұ": "U",
	"ұ": "u",
	"Ү": "U",
	"ү": "u",
	"Һ": "H",
	"һ": "h",
	"Ә": "A",
	"ә": "a",
	"І": "I",
	"і": "i",
	// Uzbek extended Cyrillic (Ғ/ғ and Қ/қ shared above)
	"Ў": "O'",
	"ў": "o'",
	"Ҳ": "H",
	"ҳ": "h",
};

const EXTENDED_CYRILLIC_RE = /[ҚқҒғҢңӨөҰұҮүҺһӘәІіЎўҲҳ]/g;
const BIDI_AND_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g;
const ARABIC_INDIC_DIGIT_RE = /[\u0660-\u0669\u06F0-\u06F9]/g;

/**
 * Normalizes Unicode currency tokens, bidi marks, typography, and Kazakh/Uzbek
 * extended Cyrillic letters into CP1251-safe readable equivalents (zero "?" fallbacks).
 * Note: For native Arabic RTL (`ar-AE`) PDF shaping, prefer HTML→Print A4 via DentePrintEngine.
 */
export function normalizeTextForPdf(raw: string, locale?: string | undefined): string {
	const resolvedLocale = (locale ?? activeStaffUiLocaleState.current ?? "ru-RU").trim().toLowerCase();
	const rubToken = resolvedLocale.startsWith("ru") ? "руб." : "RUB";
	return raw
		.replace(BIDI_AND_ZERO_WIDTH_RE, "")
		.replace(ARABIC_INDIC_DIGIT_RE, (ch) => {
			const cp = ch.codePointAt(0) ?? 0;
			return String(cp >= 0x06f0 ? cp - 0x06f0 : cp - 0x0660);
		})
		.replace(/\u066b/g, ",")
		.replace(/\u066c/g, " ")
		.replace(/\u060c/g, ",")
		.replace(/\u061b/g, ";")
		.replace(/\u062f\.\u0625\.?/g, "AED")
		.replace(/(\d)\s+\u0635(?=$|[\s,;.)])/g, "$1 AM")
		.replace(/(\d)\s+\u0645(?=$|[\s,;.)])/g, "$1 PM")
		.replace(/сўм/gi, "UZS")
		.replace(/so[\u02bb\u02bc'`ʼ]m/gi, "UZS")
		.replace(/zł/gi, "PLN")
		.replace(/CA\$/g, "CAD")
		.replace(/₽/g, rubToken)
		.replace(/₸/g, "KZT")
		.replace(/€/g, "EUR")
		.replace(/£/g, "GBP")
		.replace(/\$/g, "USD")
		.replace(/֏/g, "AMD")
		.replace(/₼/g, "AZN")
		.replace(/₾/g, "GEL")
		.replace(/₺/g, "TRY")
		.replace(/₴/g, "UAH")
		.replace(/₪/g, "ILS")
		.replace(/¥/g, "JPY")
		.replace(/₩/g, "KRW")
		.replace(EXTENDED_CYRILLIC_RE, (ch) => EXTENDED_CYRILLIC_TRANSLIT[ch] ?? ch)
		.replace(/[\u00A0\u202F\u2009\u2007]/g, " ")
		.replace(/·/g, "•")
		.replace(/…/g, "...")
		.replace(/[“”„]/g, '"')
		.replace(/[‘’‚ʼʻ`]/g, "'")
		.replace(/−/g, "-")
		.replace(/✓/g, "+")
		.replace(/✕/g, "x");
}

function asciiToBytes(text: string): Uint8Array {
	const bytes = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i += 1) {
		bytes[i] = text.charCodeAt(i) & 0xff;
	}
	return bytes;
}

export function encodeCp1251Literal(raw: string, locale?: string | undefined): Uint8Array {
	const text = normalizeTextForPdf(raw, locale);
	const out: number[] = [];
	for (const ch of text) {
		const cp = ch.codePointAt(0);
		if (cp === undefined) continue;
		if (cp === 0x28 || cp === 0x29 || cp === 0x5c) {
			out.push(0x5c, cp);
			continue;
		}
		if (cp >= 0x20 && cp <= 0x7e) {
			out.push(cp);
			continue;
		}
		if (cp >= 0x0410 && cp <= 0x044f) {
			out.push(0xc0 + (cp - 0x0410));
			continue;
		}
		const mapped = CP1251_EXTRA_GLYPHS[ch];
		if (mapped !== undefined) {
			out.push(mapped);
			continue;
		}
		out.push(0x3f);
	}
	return Uint8Array.from(out);
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
	let totalLength = 0;
	for (const chunk of chunks) {
		totalLength += chunk.length;
	}
	const out = new Uint8Array(totalLength);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}

function estimateTextWidthPt(raw: string, fontSize: number, locale?: string | undefined): number {
	const text = normalizeTextForPdf(raw, locale);
	let units = 0;
	for (const ch of text) {
		if (ch === " ") units += 0.278;
		else if (ch === "." || ch === "," || ch === ":" || ch === ";") units += 0.278;
		else if (ch === "-" || ch === "–") units += 0.34;
		else if (ch === "%" || ch === "№") units += 0.85;
		else if (/[0-9]/.test(ch)) units += 0.556;
		else if (/[А-ЯA-Z]/.test(ch)) units += 0.66;
		else units += 0.54;
	}
	return units * fontSize;
}

function truncatePdfText(text: string | null | undefined, maxChars: number): string {
	const clean = String(text ?? "").replace(/\s+/g, " ").trim();
	return clean.length > maxChars ? `${clean.slice(0, Math.max(1, maxChars - 3))}...` : clean;
}

export type PdfFontAlias = "F1" | "F2";

export interface PdfDrawOperation {
	readonly type: "rect" | "line" | "text";
	readonly x: number;
	readonly y: number;
	readonly w?: number | undefined;
	readonly h?: number | undefined;
	readonly x2?: number | undefined;
	readonly y2?: number | undefined;
	readonly r?: number | undefined;
	readonly g?: number | undefined;
	readonly b?: number | undefined;
	readonly lineWidth?: number | undefined;
	readonly font?: PdfFontAlias | undefined;
	readonly size?: number | undefined;
	readonly text?: string | undefined;
	readonly align?: "left" | "right" | undefined;
}

function serializePageContentStream(
	ops: readonly PdfDrawOperation[],
	locale?: string | undefined,
): Uint8Array {
	const streamParts: Uint8Array[] = [];
	for (const op of ops) {
		if (op.type === "rect" && op.w !== undefined && op.h !== undefined) {
			const r = (op.r ?? 0.95).toFixed(3);
			const g = (op.g ?? 0.96).toFixed(3);
			const b = (op.b ?? 0.97).toFixed(3);
			streamParts.push(
				asciiToBytes(
					`q ${r} ${g} ${b} rg ${op.x.toFixed(1)} ${op.y.toFixed(1)} ${op.w.toFixed(1)} ${op.h.toFixed(1)} re f Q\n`,
				),
			);
		} else if (op.type === "line" && op.x2 !== undefined && op.y2 !== undefined) {
			const r = (op.r ?? 0.82).toFixed(3);
			const g = (op.g ?? 0.85).toFixed(3);
			const b = (op.b ?? 0.89).toFixed(3);
			const lw = (op.lineWidth ?? 0.75).toFixed(2);
			streamParts.push(
				asciiToBytes(
					`q ${r} ${g} ${b} RG ${lw} w ${op.x.toFixed(1)} ${op.y.toFixed(1)} m ${op.x2.toFixed(1)} ${op.y2.toFixed(1)} l S Q\n`,
				),
			);
		} else if (op.type === "text" && op.text !== undefined) {
			const font = op.font ?? "F1";
			const size = op.size ?? 10;
			const r = (op.r ?? 0.06).toFixed(3);
			const g = (op.g ?? 0.09).toFixed(3);
			const b = (op.b ?? 0.16).toFixed(3);
			const drawX =
				op.align === "right"
					? Math.max(24, op.x - estimateTextWidthPt(op.text, size, locale))
					: op.x;
			streamParts.push(
				asciiToBytes(
					`BT ${r} ${g} ${b} rg /${font} ${size} Tf ${drawX.toFixed(1)} ${op.y.toFixed(1)} Td (`,
				),
			);
			streamParts.push(encodeCp1251Literal(op.text, locale));
			streamParts.push(asciiToBytes(") Tj ET\n"));
		}
	}
	return concatUint8Arrays(streamParts);
}

/**
 * Builds deterministic multi-page A4 %PDF-1.4 document with CP1251 + /ToUnicode Cyrillic encoding.
 */
export function buildCyrillicMultiPagePdf(
	pages: readonly (readonly PdfDrawOperation[])[],
	locale?: string | undefined,
): Uint8Array {
	const safePages = pages.length > 0 ? pages : [[]];
	const differences = buildCyrillicEncodingDifferences();
	const toUnicodeCmap = buildCyrillicToUnicodeCmap();

	const pageObjectIds: number[] = [];
	for (let i = 0; i < safePages.length; i += 1) {
		pageObjectIds.push(7 + i * 2);
	}

	const objects: Uint8Array[] = [
		asciiToBytes("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
		asciiToBytes(
			`2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${safePages.length} >>\nendobj\n`,
		),
		asciiToBytes(
			"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding 5 0 R /ToUnicode 6 0 R >>\nendobj\n",
		),
		asciiToBytes(
			"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding 5 0 R /ToUnicode 6 0 R >>\nendobj\n",
		),
		asciiToBytes(
			`5 0 obj\n<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [${differences}] >>\nendobj\n`,
		),
		asciiToBytes(
			`6 0 obj\n<< /Length ${toUnicodeCmap.length} >>\nstream\n${toUnicodeCmap}\nendstream\nendobj\n`,
		),
	];

	for (let i = 0; i < safePages.length; i += 1) {
		const pageObjId = 7 + i * 2;
		const contentObjId = 8 + i * 2;
		const contentStream = serializePageContentStream(safePages[i] ?? [], locale);
		objects.push(
			asciiToBytes(
				`${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
			),
		);
		objects.push(
			concatUint8Arrays([
				asciiToBytes(`${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n`),
				contentStream,
				asciiToBytes("\nendstream\nendobj\n"),
			]),
		);
	}

	const header = Uint8Array.from([
		0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
	]);
	const parts: Uint8Array[] = [header];
	let offset = header.length;
	const offsets: number[] = [0];

	for (const obj of objects) {
		offsets.push(offset);
		parts.push(obj);
		offset += obj.length;
	}

	const xrefLines: string[] = [
		"xref",
		`0 ${objects.length + 1}`,
		"0000000000 65535 f ",
	];
	for (let i = 1; i < offsets.length; i += 1) {
		xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n `);
	}
	xrefLines.push(
		"trailer",
		`<< /Size ${objects.length + 1} /Root 1 0 R >>`,
		"startxref",
		`${offset}`,
		"%%EOF",
		"",
	);
	parts.push(asciiToBytes(xrefLines.join("\n")));
	return concatUint8Arrays(parts);
}

export interface FinancialPdfKpiItem {
	readonly label: string;
	readonly value: string;
}

export interface FinancialPdfTableColumn {
	readonly label: string;
	readonly x: number;
	readonly align?: "left" | "right" | undefined;
	readonly maxChars: number;
}

export interface FinancialPdfTableRow {
	readonly cells: readonly string[];
	readonly isTotal?: boolean | undefined;
	readonly isSection?: boolean | undefined;
}

export interface FinancialPdfReportInput {
	readonly title: string;
	readonly subtitle: string;
	readonly clinicName: string;
	readonly periodLabel: string;
	readonly generatedAtLabel?: string | undefined;
	readonly kpis?: readonly FinancialPdfKpiItem[] | undefined;
	readonly columns: readonly FinancialPdfTableColumn[];
	readonly rows: readonly FinancialPdfTableRow[];
	readonly footerNote?: string | undefined;
	readonly filename: string;
	readonly locale?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

const A4_WIDTH = 595;
const A4_HEIGHT = 842;
const MARGIN_X = 36;
const CONTENT_RIGHT_X = A4_WIDTH - MARGIN_X;
const BOTTOM_MARGIN_Y = 54;

function formatPdfTimestamp(
	date: Date,
	locale: string,
	clinicTimezone?: string | null | undefined,
): string {
	const tzCandidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	const tz = tzCandidate && isValidIanaTimeZone(tzCandidate) ? tzCandidate : DEFAULT_CLINIC_TIMEZONE;
	try {
		return new Intl.DateTimeFormat(locale, {
			timeZone: tz,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		}).format(date);
	} catch (err: unknown) {
		clientLogger.warn("[financialReportPdfExporter] Invalid locale for timestamp, falling back to ru-RU", err, {
			module: "financialReportPdfExporter",
			locale,
		});
		return new Intl.DateTimeFormat("ru-RU", {
			timeZone: tz,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
		}).format(date);
	}
}

export function buildFinancialReportPdfBytes(input: FinancialPdfReportInput): Uint8Array {
	const pages: PdfDrawOperation[][] = [];
	let currentOps: PdfDrawOperation[] = [];
	const resolvedLocale = input.locale?.trim() || activeStaffUiLocaleState.current || "ru-RU";

	const generatedLabel =
		input.generatedAtLabel ??
		formatPdfTimestamp(new Date(), resolvedLocale, input.clinicTimezone);

	const trimmedClinicName = input.clinicName.trim();
	const drawHeaderBanner = (isContinuation: boolean): number => {
		currentOps.push({
			type: "rect",
			x: 0,
			y: A4_HEIGHT - 8,
			w: A4_WIDTH,
			h: 8,
			r: 0.051,
			g: 0.58,
			b: 0.533,
		});
		currentOps.push({
			type: "text",
			x: MARGIN_X,
			y: A4_HEIGHT - 30,
			font: "F2",
			size: isContinuation ? 12 : 15,
			text: truncatePdfText(input.title, 72),
			r: 0.06,
			g: 0.09,
			b: 0.16,
		});
		if (trimmedClinicName) {
			currentOps.push({
				type: "text",
				x: CONTENT_RIGHT_X,
				y: A4_HEIGHT - 30,
				font: "F1",
				size: 9,
				align: "right",
				text: truncatePdfText(trimmedClinicName, 40),
				r: 0.32,
				g: 0.37,
				b: 0.45,
			});
		}
		currentOps.push({
			type: "text",
			x: MARGIN_X,
			y: A4_HEIGHT - 46,
			font: "F1",
			size: 9,
			text: truncatePdfText(`${input.subtitle} • Период: ${input.periodLabel}`, 85),
			r: 0.32,
			g: 0.37,
			b: 0.45,
		});
		currentOps.push({
			type: "text",
			x: CONTENT_RIGHT_X,
			y: A4_HEIGHT - 46,
			font: "F1",
			size: 8.5,
			align: "right",
			text: `Сформировано: ${generatedLabel}`,
			r: 0.42,
			g: 0.47,
			b: 0.55,
		});
		currentOps.push({
			type: "line",
			x: MARGIN_X,
			y: A4_HEIGHT - 56,
			x2: CONTENT_RIGHT_X,
			y2: A4_HEIGHT - 56,
			lineWidth: 0.75,
			r: 0.85,
			g: 0.88,
			b: 0.91,
		});
		return A4_HEIGHT - 74;
	};

	const drawTableHeader = (startY: number): number => {
		currentOps.push({
			type: "rect",
			x: MARGIN_X,
			y: startY - 14,
			w: CONTENT_RIGHT_X - MARGIN_X,
			h: 20,
			r: 0.94,
			g: 0.96,
			b: 0.98,
		});
		for (const col of input.columns) {
			currentOps.push({
				type: "text",
				x: col.x,
				y: startY - 7,
				font: "F2",
				size: 8.5,
				align: col.align,
				text: truncatePdfText(col.label, col.maxChars),
				r: 0.2,
				g: 0.25,
				b: 0.33,
			});
		}
		currentOps.push({
			type: "line",
			x: MARGIN_X,
			y: startY - 15,
			x2: CONTENT_RIGHT_X,
			y2: startY - 15,
			lineWidth: 0.75,
			r: 0.78,
			g: 0.82,
			b: 0.87,
		});
		return startY - 28;
	};

	let y = drawHeaderBanner(false);

	if (input.kpis && input.kpis.length > 0) {
		const kpiItems = input.kpis.slice(0, 4);
		const colGap = 8;
		const totalWidth = CONTENT_RIGHT_X - MARGIN_X;
		const cardWidth = (totalWidth - colGap * (kpiItems.length - 1)) / kpiItems.length;
		const cardHeight = 40;
		for (let i = 0; i < kpiItems.length; i += 1) {
			const item = kpiItems[i];
			if (!item) continue;
			const cardX = MARGIN_X + i * (cardWidth + colGap);
			currentOps.push({
				type: "rect",
				x: cardX,
				y: y - cardHeight + 10,
				w: cardWidth,
				h: cardHeight,
				r: 0.97,
				g: 0.98,
				b: 0.99,
			});
			currentOps.push({
				type: "text",
				x: cardX + 8,
				y: y - 4,
				font: "F1",
				size: 7.5,
				text: truncatePdfText(item.label, 24),
				r: 0.4,
				g: 0.45,
				b: 0.53,
			});
			currentOps.push({
				type: "text",
				x: cardX + 8,
				y: y - 20,
				font: "F2",
				size: 11,
				text: truncatePdfText(item.value, 20),
				r: 0.06,
				g: 0.09,
				b: 0.16,
			});
		}
		y -= cardHeight + 12;
	}

	y = drawTableHeader(y);

	const rowHeight = 18;
	for (const row of input.rows) {
		if (y < BOTTOM_MARGIN_Y) {
			pages.push(currentOps);
			currentOps = [];
			const nextY = drawHeaderBanner(true);
			y = drawTableHeader(nextY);
		}

		if (row.isSection) {
			currentOps.push({
				type: "rect",
				x: MARGIN_X,
				y: y - 4,
				w: CONTENT_RIGHT_X - MARGIN_X,
				h: 16,
				r: 0.96,
				g: 0.97,
				b: 0.98,
			});
			const firstCol = input.columns[0];
			currentOps.push({
				type: "text",
				x: (firstCol?.x ?? MARGIN_X) + 2,
				y: y + 1,
				font: "F2",
				size: 8.5,
				text: truncatePdfText(row.cells[0] ?? "", 85),
				r: 0.051,
				g: 0.58,
				b: 0.533,
			});
			y -= rowHeight;
			continue;
		}

		if (row.isTotal) {
			currentOps.push({
				type: "rect",
				x: MARGIN_X,
				y: y - 4,
				w: CONTENT_RIGHT_X - MARGIN_X,
				h: 17,
				r: 0.93,
				g: 0.97,
				b: 0.96,
			});
		}

		for (let idx = 0; idx < input.columns.length; idx += 1) {
			const col = input.columns[idx];
			if (!col) continue;
			const cellText = row.cells[idx] ?? "";
			currentOps.push({
				type: "text",
				x: col.x,
				y: y + 1,
				font: row.isTotal ? "F2" : "F1",
				size: 8.5,
				align: col.align,
				text: truncatePdfText(cellText, col.maxChars),
				r: 0.08,
				g: 0.11,
				b: 0.18,
			});
		}

		currentOps.push({
			type: "line",
			x: MARGIN_X,
			y: y - 4,
			x2: CONTENT_RIGHT_X,
			y2: y - 4,
			lineWidth: 0.4,
			r: 0.9,
			g: 0.92,
			b: 0.94,
		});
		y -= rowHeight;
	}

	if (input.footerNote) {
		if (y < BOTTOM_MARGIN_Y + 14) {
			pages.push(currentOps);
			currentOps = [];
			y = drawHeaderBanner(true);
		}
		currentOps.push({
			type: "text",
			x: MARGIN_X,
			y: y - 6,
			font: "F1",
			size: 8,
			text: truncatePdfText(input.footerNote, 96),
			r: 0.4,
			g: 0.45,
			b: 0.52,
		});
	}

	pages.push(currentOps);

	const totalPages = pages.length;
	for (let p = 0; p < totalPages; p += 1) {
		const pageOps = pages[p];
		if (!pageOps) continue;
		pageOps.push({
			type: "line",
			x: MARGIN_X,
			y: 34,
			x2: CONTENT_RIGHT_X,
			y2: 34,
			lineWidth: 0.5,
			r: 0.86,
			g: 0.89,
			b: 0.92,
		});
		pageOps.push({
			type: "text",
			x: MARGIN_X,
			y: 20,
			font: "F1",
			size: 8,
			text: trimmedClinicName
				? `${truncatePdfText(trimmedClinicName, 45)} • Финансовый отчет`
				: "Финансовый отчет",
			r: 0.45,
			g: 0.5,
			b: 0.56,
		});
		pageOps.push({
			type: "text",
			x: CONTENT_RIGHT_X,
			y: 20,
			font: "F1",
			size: 8,
			align: "right",
			text: `Стр. ${p + 1} из ${totalPages}`,
			r: 0.45,
			g: 0.5,
			b: 0.56,
		});
	}

	return buildCyrillicMultiPagePdf(pages, resolvedLocale);
}

export function triggerPdfDownload(bytes: Uint8Array, filename: string): void {
	if (typeof document === "undefined") return;
	const copy = new Uint8Array(bytes.length);
	copy.set(bytes);
	const blob = new Blob([copy.buffer], { type: "application/pdf" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	try {
		link.href = url;
		link.setAttribute("download", filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
		document.body.appendChild(link);
		link.click();
	} finally {
		if (link.parentNode) {
			link.parentNode.removeChild(link);
		}
		URL.revokeObjectURL(url);
	}
}

export function downloadFinancialReportPdf(input: FinancialPdfReportInput): Uint8Array {
	const bytes = buildFinancialReportPdfBytes(input);
	triggerPdfDownload(bytes, input.filename);
	return bytes;
}

export function resolvePdfTodayYmd(clinicTimezone?: string | null, now: Date = new Date()): string {
	const candidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	return getClinicTodayYmd(tz, now);
}

function resolvePdfMoneyContext(): {
	readonly currencyCode: WorldCurrencyCode;
	readonly locale: string;
} {
	return {
		currencyCode: activeStaffUiLocaleState.currencyCode ?? "RUB",
		locale: activeStaffUiLocaleState.current || "ru-RU",
	};
}

function moneyKopecksPdf(kopecks: number | bigint | null | undefined): string {
	const { currencyCode, locale } = resolvePdfMoneyContext();
	const safe =
		typeof kopecks === "bigint"
			? kopecks
			: typeof kopecks === "number" && Number.isFinite(kopecks)
				? Math.round(kopecks)
				: 0;
	return normalizeTextForPdf(formatMinorDisplayMoney(safe, { currencyCode, locale }), locale);
}

function moneyRubPdf(rub: number | null | undefined): string {
	const { currencyCode, locale } = resolvePdfMoneyContext();
	const safe = typeof rub === "number" && Number.isFinite(rub) ? rub : 0;
	return normalizeTextForPdf(formatMajorDisplayMoney(safe, { currencyCode, locale }), locale);
}

export function exportExecutiveAnalyticsPdf(
	data: ClinicAnalyticsSSOT,
	clinicName = "",
	clinicTimezone?: string | null,
): Uint8Array {
	const rows: FinancialPdfTableRow[] = [
		{ cells: ["Способы оплаты кассы", "", ""], isSection: true },
		...data.paymentBreakdown.methods.map((m) => ({
			cells: [m.label, `${m.percent}%`, moneyKopecksPdf(m.amountKopecks)],
		})),
		{ cells: ["Итого по способам оплаты", "100%", moneyKopecksPdf(data.paymentBreakdown.totalKopecks)], isTotal: true },
		...(data.serviceStructure.length > 0
			? [
					{ cells: ["Структура услуг по направлениям", "", ""], isSection: true },
					...data.serviceStructure.map((s) => ({
						cells: [s.category, `${s.count} усл. / ${s.sharePercent}%`, moneyKopecksPdf(s.revenueKopecks)],
					})),
				]
			: []),
		...(data.doctors.length > 0
			? [
					{ cells: ["Рейтинг врачей за период", "", ""], isSection: true },
					...data.doctors.map((d) => ({
						cells: [
							`${d.name} (${d.specialty})`,
							`${d.visitsCount} виз. / Повт. ${d.rebookingPercent === null ? "—" : `${d.rebookingPercent}%`}`,
							moneyKopecksPdf(d.revenueKopecks),
						],
					})),
				]
			: []),
	];

	return downloadFinancialReportPdf({
		title: "Управленческая аналитика клиники",
		subtitle: "Выручка кассы, загрузка кресел и эффективность врачей",
		clinicName,
		periodLabel: data.periodLabel,
		filename: `Аналитика_${data.period}_${resolvePdfTodayYmd(clinicTimezone)}.pdf`,
		clinicTimezone,
		kpis: [
			{ label: "Выручка кассы", value: moneyKopecksPdf(data.revenueKopecks) },
			{ label: "Средний чек", value: moneyKopecksPdf(data.averageCheckKopecks) },
			{ label: "Загрузка кресел", value: data.chairOccupancyPercent === null ? "—" : `${data.chairOccupancyPercent}%` },
			{ label: "Повторная явка", value: `${data.rebookingRatePercent}%` },
		],
		columns: [
			{ label: "Показатель / Направление", x: MARGIN_X + 4, align: "left", maxChars: 42 },
			{ label: "Объем / Доля", x: 395, align: "right", maxChars: 22 },
			{ label: "Сумма", x: CONTENT_RIGHT_X - 4, align: "right", maxChars: 20 },
		],
		rows,
		footerNote: `Всего визитов: ${data.totalVisitsCount}, завершено: ${data.completedVisitsCount}, неявок: ${data.noShowVisitsCount}.`,
	});
}

export function exportManagerialPnlPdf(
	report: ManagerialPnlReport,
	periodLabel?: string | undefined,
): Uint8Array {
	const resolvedPeriod = periodLabel || `${report.period.from} — ${report.period.to}`;
	const fmtPctPdf = (val: number | null | undefined): string =>
		val === null || val === undefined || !Number.isFinite(val) ? "—" : `${String(val).replace(".", ",")}%`;
	const costNatureLabelsRu: Readonly<Record<ManagerialPnlReport["statutoryExpenses"][number]["costNature"], string>> = {
		direct_cogs: "Прямая себестоимость",
		opex: "Операционные расходы",
		taxes: "Налоги и сборы",
	};
	const rows: FinancialPdfTableRow[] = [
		{ cells: ["Доходы клиники", "", ""], isSection: true },
		{ cells: ["Валовая выручка", report.grossRevenueRub > 0 ? "100%" : "—", moneyRubPdf(report.grossRevenueRub)] },
		...report.departmentRevenue.map((d) => ({
			cells: [`  • ${d.titleRu}`, `${fmtPctPdf(d.sharePct)} (маржа ${moneyRubPdf(d.marginRub)})`, moneyRubPdf(d.revenueRub)],
		})),
		{ cells: ["Прямая себестоимость и расходы", "", ""], isSection: true },
		{ cells: ["Зуботехническая лаборатория", "", moneyRubPdf(report.directLabCostRub)] },
		{ cells: ["Расходные материалы", "", moneyRubPdf(report.directMaterialsCostRub)] },
		{ cells: ["Сдельный ФОТ врачей", "", moneyRubPdf(report.directDoctorPieceRateRub)] },
		{ cells: ["Итого прямая себестоимость", "", moneyRubPdf(report.totalCogsRub)], isTotal: true },
		{ cells: ["Валовая прибыль", `Маржа ${fmtPctPdf(report.grossMarginPct)}`, moneyRubPdf(report.grossProfitRub)], isTotal: true },
		{ cells: ["Операционные расходы (OPEX) и налоги", "", ""], isSection: true },
		{ cells: ["ФОТ административного персонала", "", moneyRubPdf(report.adminStaffPayrollRub)] },
		...report.statutoryExpenses.map((e) => ({
			cells: [`  • ${e.titleRu}`, `${costNatureLabelsRu[e.costNature]} (${fmtPctPdf(e.shareOfExpensesPct)})`, moneyRubPdf(e.amountRub)],
		})),
		{ cells: ["Налоги клиники", "", moneyRubPdf(report.taxesRub)] },
		{ cells: ["Чистая прибыль (Net)", `Маржа ${fmtPctPdf(report.netMarginPct)}`, moneyRubPdf(report.netProfitRub)], isTotal: true },
	];

	return downloadFinancialReportPdf({
		title: "Отчет о прибылях и убытках (P&L)",
		subtitle: "Управленческий баланс доходов, себестоимости и операционных расходов",
		clinicName: report.clinicName || "",
		periodLabel: resolvedPeriod,
		filename: `PnL_Отчет_${report.period.from}_${report.period.to}.pdf`,
		kpis: [
			{ label: "Валовая выручка", value: moneyRubPdf(report.grossRevenueRub) },
			{ label: "Валовая прибыль", value: moneyRubPdf(report.grossProfitRub) },
			{ label: "EBITDA", value: moneyRubPdf(report.ebitdaRub) },
			{ label: "Чистая прибыль", value: moneyRubPdf(report.netProfitRub) },
		],
		columns: [
			{ label: "Статья доходов / расходов", x: MARGIN_X + 4, align: "left", maxChars: 42 },
			{ label: "Доля / Примечание", x: 395, align: "right", maxChars: 24 },
			{ label: "Сумма", x: CONTENT_RIGHT_X - 4, align: "right", maxChars: 20 },
		],
		rows,
		footerNote: "Управленческий баланс сформирован на основании кассовых поступлений и статей OPEX.",
	});
}

export function exportDoctorPayrollReportPdf(
	doctors: readonly DoctorPayrollItem[],
	assistants: readonly AssistantPayrollItem[],
	roleTab: "doctors" | "assistants",
	periodLabel: string,
	clinicName = "",
	clinicTimezone?: string | null,
): Uint8Array {
	if (roleTab === "assistants") {
		let totalGrossKop = 0;
		let totalNdflKop = 0;
		let totalNetKop = 0;
		const rows: FinancialPdfTableRow[] = assistants.map((a) => {
			const grossKop = a.grossPayoutKopecks || rublesToKopecks(a.grossPayoutRub);
			const ndflKop = a.ndflTaxKopecks || rublesToKopecks(a.ndflTaxRub);
			const netKop = a.payoutKopecks || rublesToKopecks(a.payoutRub);
			totalGrossKop += grossKop;
			totalNdflKop += ndflKop;
			totalNetKop += netKop;
			return {
				cells: [
					`${a.assistantName} (${a.role})`,
					`${a.shiftsCount} см. / ${a.hoursWorked} ч`,
					moneyKopecksPdf(ndflKop),
					moneyKopecksPdf(netKop),
				],
			};
		});
		rows.push({
			cells: [
				`Итого по ассистентам (${assistants.length} сотр.)`,
				moneyKopecksPdf(totalGrossKop),
				moneyKopecksPdf(totalNdflKop),
				moneyKopecksPdf(totalNetKop),
			],
			isTotal: true,
		});
		return downloadFinancialReportPdf({
			title: "Расчетная ведомость ФОТ ассистентов",
			subtitle: "Смены, часы работы, НДФЛ и сумма к выплате",
			clinicName,
			periodLabel,
			filename: `Ведомость_ассистенты_${resolvePdfTodayYmd(clinicTimezone)}.pdf`,
			clinicTimezone,
			kpis: [
				{ label: "Сотрудников", value: String(assistants.length) },
				{ label: "Начислено (Gross)", value: moneyKopecksPdf(totalGrossKop) },
				{ label: "Удержано НДФЛ", value: moneyKopecksPdf(totalNdflKop) },
				{ label: "К выплате (Net)", value: moneyKopecksPdf(totalNetKop) },
			],
			columns: [
				{ label: "Сотрудник / Должность", x: MARGIN_X + 4, align: "left", maxChars: 34 },
				{ label: "Смены / Часы", x: 315, align: "right", maxChars: 16 },
				{ label: "НДФЛ", x: 435, align: "right", maxChars: 18 },
				{ label: "К выплате", x: CONTENT_RIGHT_X - 4, align: "right", maxChars: 18 },
			],
			rows,
		});
	}

	let totalRevKop = 0;
	let totalPayoutKop = 0;
	let totalVisits = 0;
	const rows: FinancialPdfTableRow[] = doctors.map((doc) => {
		const revKop = doc.servicesRenderedKopecks || rublesToKopecks(doc.servicesRenderedRub);
		const payKop = doc.payoutKopecks || rublesToKopecks(doc.payoutRub);
		totalRevKop += revKop;
		totalPayoutKop += payKop;
		totalVisits += doc.appointmentsCompleted;
		return {
			cells: [
				`${doc.doctorName} (${doc.specialty})`,
				`${doc.appointmentsCompleted} виз. / ${doc.commissionPercent}%`,
				moneyKopecksPdf(revKop),
				moneyKopecksPdf(payKop),
			],
		};
	});

	rows.push({
		cells: [
			`Итого по врачам (${doctors.length} спец.)`,
			`${totalVisits} виз.`,
			moneyKopecksPdf(totalRevKop),
			moneyKopecksPdf(totalPayoutKop),
		],
		isTotal: true,
	});

	return downloadFinancialReportPdf({
		title: "Расчетная ведомость ФОТ врачей",
		subtitle: "Начисления, закрытые визиты и выработка по специалистам",
		clinicName,
		periodLabel,
		filename: `Ведомость_врачи_${resolvePdfTodayYmd(clinicTimezone)}.pdf`,
		clinicTimezone,
		kpis: [
			{ label: "Врачей в ведомости", value: String(doctors.length) },
			{ label: "Закрыто визитов", value: String(totalVisits) },
			{ label: "Общая выработка", value: moneyKopecksPdf(totalRevKop) },
			{ label: "К выплате (ФОТ)", value: moneyKopecksPdf(totalPayoutKop) },
		],
		columns: [
			{ label: "Врач / Специальность", x: MARGIN_X + 4, align: "left", maxChars: 34 },
			{ label: "Визиты / Ставка", x: 315, align: "right", maxChars: 16 },
			{ label: "Выработка", x: 435, align: "right", maxChars: 18 },
			{ label: "К выплате", x: CONTENT_RIGHT_X - 4, align: "right", maxChars: 18 },
		],
		rows,
		footerNote: "Ведомость носит расчетный характер и сформирована по данным закрытых визитов.",
	});
}

export interface ExecutiveSummaryPdfSectionInput {
	readonly periodLabel: string;
	readonly totalRevenueRub: number;
	readonly visitsTotal: number;
	readonly rows: readonly {
		readonly bucket: string;
		readonly revenueRub: number;
		readonly paymentCount: number;
		readonly payingPatients: number;
	}[];
	readonly doctors: readonly {
		readonly doctorName: string;
		readonly revenueRub: number;
		readonly appointmentsCompleted: number;
	}[];
	readonly clinicName?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

/**
 * Generates and downloads A4 PDF for the Executive Financial Summary tab.
 */
export function exportExecutiveSummaryReportPdf(input: ExecutiveSummaryPdfSectionInput): Uint8Array {
	const totalRevKop = rublesToKopecks(input.totalRevenueRub);
	const rows: FinancialPdfTableRow[] = [];

	if (input.rows.length > 0) {
		rows.push({
			cells: ["Динамика выручки по датам", "", "", ""],
			isSection: true,
		});
		for (const pt of input.rows) {
			rows.push({
				cells: [
					pt.bucket,
					String(pt.paymentCount),
					String(pt.payingPatients),
					moneyKopecksPdf(rublesToKopecks(pt.revenueRub)),
				],
			});
		}
	}

	if (input.doctors.length > 0) {
		rows.push({
			cells: ["Выработка по врачам", "", "", ""],
			isSection: true,
		});
		for (const doc of input.doctors) {
			rows.push({
				cells: [
					doc.doctorName,
					String(doc.appointmentsCompleted),
					"—",
					moneyKopecksPdf(rublesToKopecks(doc.revenueRub)),
				],
			});
		}
	}

	rows.push({
		cells: [
			"Итого выручка за период",
			String(input.visitsTotal),
			"—",
			moneyKopecksPdf(totalRevKop),
		],
		isTotal: true,
	});

	return downloadFinancialReportPdf({
		title: "Финансовая сводка клиники",
		subtitle: "Кассовая выручка, динамика поступлений и выработка врачей",
		clinicName: input.clinicName || "",
		periodLabel: input.periodLabel,
		filename: `Финансы_${resolvePdfTodayYmd(input.clinicTimezone)}.pdf`,
		clinicTimezone: input.clinicTimezone,
		kpis: [
			{ label: "Выручка кассы", value: moneyKopecksPdf(totalRevKop) },
			{ label: "Записей / визитов", value: String(input.visitsTotal) },
			{ label: "Периодов с оплатой", value: String(input.rows.length) },
		],
		columns: [
			{ label: "Показатель / Дата", x: MARGIN_X + 4, align: "left", maxChars: 34 },
			{ label: "Операций", x: 315, align: "right", maxChars: 14 },
			{ label: "Пациентов", x: 420, align: "right", maxChars: 14 },
			{ label: "Сумма", x: CONTENT_RIGHT_X - 4, align: "right", maxChars: 18 },
		],
		rows,
	});
}
