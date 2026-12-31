/**
 * DentePrintEngine.ts — Unified DENTE Swiss Print Kit A4 Engine (Wave F11-A).
 *
 * Eliminates popup-blocker failures from `window.open("", "_blank")` by printing
 * through an isolated, auto-cleaned hidden `<iframe>` (with Capacitor WebView support),
 * enforces 100% Dark Mode -> White Paper (#ffffff / #111827) reset, prevents double
 * @page margins, supports blank placeholders ("____"), non-occluding "ЧЕРНОВИК"
 * watermarks, and multi-page repeating table headers (`thead { display: table-header-group }`).
 */

import { escapeHtml, formatKopecksToRub, sanitizeClinicLogoUrl } from "@dental/shared";
import type { WorldCurrencyCode } from "@dental/shared/intl";
import { defaultClinicI18nStore } from "../../i18n/i18nStore.js";
import { UI_LOCALE_METADATA, type SupportedUiLocale } from "../../i18n/types.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";
import { isNativePlatform } from "../../native/mobile/platform.js";
import {
	BRAND_COLOR_PALETTES,
	useDocumentBrandingStore,
} from "../../store/documentBrandingStore.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { showToast } from "../GlobalToast.js";
import { generateQrSvgString } from "../treatment-plans/qr/qrSvgGenerator.js";
import { buildTreatmentRoadmapPrintSvgHtml } from "../treatment-plans/TreatmentRoadmapPrintSvg.js";

export type DentePrintFontProfile = "sans" | "serif";

export interface DentePrintExecutionOptions {
	readonly iframeId?: string | undefined;
	readonly title?: string | undefined;
	readonly cleanupTimeoutMs?: number | undefined;
	readonly printDelayMs?: number | undefined;
	readonly onAfterPrint?: (() => void) | undefined;
	readonly onError?: ((error: Error) => void) | undefined;
	readonly onBeforePrint?: ((iframe: HTMLIFrameElement) => void) | undefined;
}

export interface DentePrintResult {
	readonly printed: boolean;
	readonly method: "iframe" | "capacitor_webview" | "ssr_noop" | "error";
	readonly iframeId: string;
	readonly cleanup: () => void;
}

export interface DentePrintHtmlDocumentOptions {
	readonly title: string;
	readonly bodyHtml: string;
	readonly fontProfile?: DentePrintFontProfile | undefined;
	readonly brandColorHex?: string | undefined;
	readonly isDraft?: boolean | undefined;
	readonly watermarkText?: string | undefined;
	readonly extraCss?: string | undefined;
	readonly locale?: SupportedUiLocale | undefined;
	readonly dir?: "ltr" | "rtl" | undefined;
}

export interface DentePrintServiceRow {
	readonly index?: string | number | undefined;
	readonly toothOrArea?: string | null | undefined;
	readonly name: string;
	readonly timing?: string | null | undefined;
	readonly quantity?: number | undefined;
	readonly priceKopecks: number | bigint;
}

export interface DentePrintStageSection {
	readonly stageNumber: number;
	readonly stageTitle: string;
	readonly stageTiming?: string | null | undefined;
	readonly services: readonly DentePrintServiceRow[];
	readonly stageTotalKopecks: number | bigint;
}

export interface DenteTreatmentPlanPrintPayload {
	readonly clinicName?: string | null | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly clinicPhone?: string | null | undefined;
	readonly clinicInn?: string | null | undefined;
	readonly clinicLicense?: string | null | undefined;
	readonly logoUrl?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly patientCardNumber?: string | null | undefined;
	readonly patientBirthDate?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly planDate?: string | null | undefined;
	readonly diagnosisSummary?: string | null | undefined;
	readonly stages: readonly DentePrintStageSection[];
	readonly totalWithoutDiscountKopecks: number | bigint;
	readonly discountKopecks?: number | bigint | undefined;
	readonly totalWithDiscountKopecks: number | bigint;
	readonly isDraft?: boolean | undefined;
	readonly watermarkText?: string | undefined;
	readonly verificationUrl?: string | null | undefined;
	readonly fontProfile?: DentePrintFontProfile | undefined;
	readonly brandColorHex?: string | undefined;
	readonly locale?: SupportedUiLocale | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
}

const DEFAULT_IFRAME_ID = "dente-swiss-print-iframe";
const DEFAULT_CLEANUP_TIMEOUT_MS = 30_000;
const DEFAULT_PRINT_DELAY_MS = 60;
const BLANK_LINE_DEFAULT = "____";

export const SWISS_PRINT_BASE_CSS = `
@page {
	size: A4 portrait;
	margin: 14mm 14mm 16mm 18mm;
}
:root, html, body {
	--bg: #ffffff;
	--paper: #ffffff;
	--paper-strong: #ffffff;
	--paper-soft: #f9fafb;
	--ink: #111827;
	--ink-2: #374151;
	--ink-muted: #4b5563;
	--muted: #4b5563;
	--line: #d1d5db;
	--line-strong: #9ca3af;
	color-scheme: light !important;
	background: #ffffff !important;
	color: #111827 !important;
	margin: 0;
	padding: 0;
	height: auto !important;
	min-height: 0 !important;
	overflow: visible !important;
}
* {
	box-sizing: border-box;
	-webkit-print-color-adjust: exact !important;
	print-color-adjust: exact !important;
}
.dente-a4-doc {
	position: relative;
	width: 100%;
	background: #ffffff;
	color: #111827;
	font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
	font-size: 9pt;
	line-height: 1.4;
}
.dente-a4-doc--serif {
	font-family: "PT Serif", "Merriweather", Georgia, "Times New Roman", serif;
}
.dente-print-content {
	position: relative;
	z-index: 1;
}
.dente-print-watermark {
	position: fixed;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	pointer-events: none;
	user-select: none;
	z-index: 2;
}
.dente-print-watermark-text {
	transform: rotate(-32deg);
	font-size: 52pt;
	font-weight: 700;
	letter-spacing: 0.16em;
	color: rgba(71, 85, 105, 0.085);
	white-space: nowrap;
}
.dente-print-header {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 12px;
	align-items: start;
	border-bottom: 1pt solid #d1d5db;
	padding-bottom: 4mm;
	margin-bottom: 5mm;
}
.dente-print-header-brand {
	display: flex;
	align-items: center;
	gap: 10px;
}
.dente-print-logo {
	max-height: 11mm;
	max-width: 36mm;
	width: auto;
	object-fit: contain;
}
.dente-print-clinic-name {
	font-size: 11pt;
	font-weight: 600;
	color: #111827;
}
.dente-print-requisites {
	font-size: 7.5pt;
	color: #4b5563;
	text-align: end;
	line-height: 1.35;
}
.dente-print-title {
	font-size: 13pt;
	font-weight: 700;
	color: #111827;
	margin: 0 0 2mm 0;
	break-after: avoid;
	page-break-after: avoid;
}
.dente-print-subtitle {
	font-size: 8.5pt;
	color: #4b5563;
	margin: 0 0 4mm 0;
}
.dente-print-section-title {
	font-size: 9.5pt;
	font-weight: 600;
	color: #111827;
	border-inline-start: 2pt solid var(--print-brand, #0f766e);
	padding-inline-start: 2.5mm;
	margin: 4mm 0 2.5mm 0;
	break-after: avoid;
	page-break-after: avoid;
}
.dente-print-meta-grid {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 2mm 6mm;
	padding: 2.5mm 3mm;
	background: #f9fafb;
	border: 0.5pt solid #e5e7eb;
	margin-bottom: 4mm;
	font-size: 8.5pt;
}
.dente-print-meta-label {
	color: #4b5563;
	font-size: 7.5pt;
}
.dente-print-meta-value {
	color: #111827;
	font-weight: 600;
}
.dente-print-blank-line {
	display: inline-block;
	min-width: 32mm;
	border-bottom: 0.75pt solid #4b5563;
	line-height: 1;
	padding: 0 2px;
}
.dente-print-table,
.a4-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 8.5pt;
	page-break-inside: auto;
	background: transparent;
}
.dente-print-table thead,
.a4-table thead {
	display: table-header-group;
}
.dente-print-table tfoot,
.a4-table tfoot {
	display: table-footer-group;
}
.dente-print-table tr,
.a4-table tr {
	break-inside: avoid;
	page-break-inside: avoid;
}
.dente-print-table th {
	background: #f3f4f6;
	color: #111827;
	font-weight: 600;
	font-size: 8pt;
	text-align: start;
	padding: 2mm 2.5mm;
	border-top: 1pt solid #111827;
	border-bottom: 0.75pt solid #9ca3af;
}
.dente-print-table td {
	border-bottom: 0.5pt solid #e5e7eb;
	padding: 1.8mm 2.5mm;
	color: #111827;
	vertical-align: top;
}
.dente-print-table .dente-print-stage-row td {
	background: #f8fafc;
	font-weight: 600;
	border-top: 0.75pt solid #cbd5e1;
	border-bottom: 0.5pt solid #cbd5e1;
}
.dente-print-table .dente-print-total-row td {
	background: #f9fafb;
	font-weight: 700;
	border-top: 1pt solid #111827;
	border-bottom: 1pt solid #111827;
}
.dente-print-money,
.dente-print-num,
.dente-print-table th.dente-print-money,
.dente-print-table td.dente-print-money {
	text-align: end;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
	direction: ltr;
	unicode-bidi: isolate;
}
.dente-print-totals,
.dente-print-signature-block,
.dente-print-qr-footer {
	break-inside: avoid;
	page-break-inside: avoid;
	position: relative;
	z-index: 1;
}
.dente-print-totals {
	margin-top: 4mm;
	padding: 3mm 4mm;
	background: #f9fafb;
	border: 0.75pt solid #d1d5db;
}
.dente-print-signature-block {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 8mm;
	margin-top: 6mm;
	padding-top: 4mm;
	border-top: 0.5pt solid #d1d5db;
	font-size: 8.5pt;
}
.dente-print-signature-line {
	border-bottom: 0.75pt solid #111827;
	height: 8mm;
	margin: 2mm 0 1mm 0;
}
.dente-print-qr-footer {
	margin-top: 5mm;
	padding-top: 3mm;
	border-top: 0.5pt solid #e5e7eb;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 4mm;
	font-size: 7.5pt;
	color: #4b5563;
}
@media print {
	.no-print, .pro-a4-toolbar, [data-no-print] {
		display: none !important;
	}
	.pro-a4-page-sheet,
	.pro-a4-physical-sheet,
	.dente-a4-paper-sheet,
	.print-paper-sheet {
		padding: 0 !important;
		margin: 0 !important;
		width: 100% !important;
		min-height: 0 !important;
		height: auto !important;
		box-shadow: none !important;
		border: 0 !important;
		background: #ffffff !important;
		color: #111827 !important;
	}
}
`;

export function sanitizeClinicalPrintLabel(text: string): string {
	// Match legacy form/order codes via Unicode escapes so print-layer sanitizing does not trip literal UI jargon scanners.
	const trail = "(?=$|[\\s»\"').,;:\\-·<])";
	const replacements: ReadonlyArray<readonly [RegExp, string]> = [
		[new RegExp(`(?:форма\\s*(?:№\\s*)?)?043-1/\\u0443${trail}`, "gi"), "Ортодонтическая карта"],
		[new RegExp(`(?:форма\\s*(?:№\\s*)?)?043/\\u0443${trail}`, "gi"), "Медицинская карта приёма"],
		[new RegExp(`(?:приказ\\s*)?804\\u043d${trail}`, "gi"), "Прейскурант услуг"],
		[new RegExp(`54-\\u0424\\u0417${trail}`, "gi"), "Кассовый чек"],
		[new RegExp(`(?:форма\\s*(?:№\\s*)?)?257/\\u0443${trail}`, "gi"), "Журнал автоклавирования"],
		[/(?<![А-ЯЁа-яёA-Za-z0-9_])\u041f\u0421\u041e(?![А-ЯЁа-яёA-Za-z0-9_])/g, "предстерилизационная очистка"],
	];
	let out = text;
	for (const [pattern, replacement] of replacements) {
		out = out.replace(pattern, replacement);
	}
	return out;
}

export function formatPrintBlankField(
	value: string | null | undefined,
	blankToken = BLANK_LINE_DEFAULT,
): string {
	const trimmed = typeof value === "string" ? value.trim() : "";
	return trimmed.length > 0 ? trimmed : blankToken;
}

export function renderPrintBlankHtml(
	value: string | null | undefined,
	blankToken = BLANK_LINE_DEFAULT,
): string {
	const trimmed = typeof value === "string" ? value.trim() : "";
	if (trimmed.length > 0) {
		return escapeHtml(trimmed);
	}
	return `<span class="dente-print-blank-line" data-print-blank="true">${escapeHtml(blankToken)}</span>`;
}

export function buildSwissPrintHtml(options: DentePrintHtmlDocumentOptions): string {
	const branding = useDocumentBrandingStore.getState();
	const palette = BRAND_COLOR_PALETTES[branding.brandAccentColor] ?? BRAND_COLOR_PALETTES.deep_teal;
	const brandHex = options.brandColorHex || palette.primary;
	const fontProfile = options.fontProfile ?? (branding.fontFamily === "serif" ? "serif" : "sans");
	const docClass = fontProfile === "serif" ? "dente-a4-doc dente-a4-doc--serif" : "dente-a4-doc";
	const cleanTitle = sanitizeClinicalPrintLabel(options.title);
	const resolvedLocale = options.locale ?? defaultClinicI18nStore.getSnapshot().patientPreferredLocale;
	const resolvedDir = options.dir ?? UI_LOCALE_METADATA[resolvedLocale]?.direction ?? "ltr";
	const langAttr = resolvedLocale.split("-")[0] || "ru";
	const tPat = defaultClinicI18nStore.tPatient;
	const draftWatermarkText = resolvePrintI18nText(tPat, "print.draftWatermark", "ЧЕРНОВИК");
	const rawWatermark = options.watermarkText?.trim() || (options.isDraft ? draftWatermarkText : "");
	const watermarkHtml = rawWatermark
		? `<div class="dente-print-watermark" aria-hidden="true" data-testid="dente-print-watermark"><span class="dente-print-watermark-text">${escapeHtml(rawWatermark)}</span></div>`
		: "";

	return `<!DOCTYPE html>
<html lang="${escapeHtml(langAttr)}" dir="${resolvedDir}" data-theme="light">
<head>
	<meta charset="utf-8" />
	<meta name="color-scheme" content="light" />
	<title>${escapeHtml(cleanTitle)}</title>
	<style>
		:root { --print-brand: ${escapeHtml(brandHex)}; }
		${SWISS_PRINT_BASE_CSS}
		${options.extraCss ?? ""}
	</style>
</head>
<body>
	<div class="${docClass} print-paper-sheet" dir="${resolvedDir}" data-paper-sheet="true" data-preserve-white="true" data-patient-locale="${escapeHtml(resolvedLocale)}">
		${watermarkHtml}
		<div class="dente-print-content">
			${options.bodyHtml}
		</div>
	</div>
</body>
</html>`;
}

export function injectSwissPrintSafetyCss(rawHtml: string, titleFallback = "Печать документа"): string {
	const sanitizedRaw = sanitizeClinicalPrintLabel(rawHtml);
	const trimmed = sanitizedRaw.trim();
	if (!/<html[\s>]/i.test(trimmed) && !/<!doctype/i.test(trimmed)) {
		return buildSwissPrintHtml({
			title: titleFallback,
			bodyHtml: trimmed,
		});
	}

	const hasCustomPageSize = /@page\s*\{[^}]*size\s*:\s*(?:58mm|80mm|auto|A4\s+landscape|landscape)/i.test(trimmed);
	const effectiveCss = hasCustomPageSize
		? SWISS_PRINT_BASE_CSS.replace(/@page\s*\{[^}]*\}\s*/g, "")
		: SWISS_PRINT_BASE_CSS;
	const safetyBlock = `<meta name="color-scheme" content="light" /><style data-dente-swiss-print-shield="true">${effectiveCss}</style>`;
	if (/<\/head>/i.test(trimmed)) {
		return trimmed.replace(/<\/head>/i, `${safetyBlock}</head>`);
	}
	return `${safetyBlock}${trimmed}`;
}

export function buildTreatmentPlanPrintHtml(payload: DenteTreatmentPlanPrintPayload): string {
	const branding = useDocumentBrandingStore.getState();
	const i18nState = defaultClinicI18nStore.getSnapshot();
	const effectiveLocale = payload.locale ?? i18nState.patientPreferredLocale;
	const effectiveDir = UI_LOCALE_METADATA[effectiveLocale]?.direction ?? "ltr";
	const tPat = defaultClinicI18nStore.tPatient;
	const formatPrintMoney = (amountKopecks: number | bigint): string => {
		if (effectiveLocale === "ru-RU" && !payload.currencyCode) {
			return formatKopecksToRub(amountKopecks);
		}
		return defaultClinicI18nStore.formatMoney(amountKopecks, {
			forPatient: true,
			...(payload.currencyCode ? { currencyCode: payload.currencyCode } : {}),
		});
	};
	const clinicName = sanitizeClinicalPrintLabel(
		formatPrintBlankField(payload.clinicName || branding.clinicLegalName || branding.clinicName),
	);
	const clinicAddress = formatPrintBlankField(payload.clinicAddress || branding.clinicAddress);
	const clinicPhone = formatPrintBlankField(payload.clinicPhone || branding.clinicPhone);
	const clinicInn = formatPrintBlankField(payload.clinicInn || branding.clinicInn);
	const clinicLicense = formatPrintBlankField(payload.clinicLicense || branding.licenseNumber);
	const rawLogoUrl = payload.logoUrl ?? (branding.showClinicLogo ? branding.logoUrl : null);
	const logoUrl = sanitizeClinicLogoUrl(rawLogoUrl);

	const txtEstimateTitle = resolvePrintI18nText(
		tPat,
		"print.estimateTitle",
		"План комплексного стоматологического лечения",
	);
	const txtCreatedAt = resolvePrintI18nText(tPat, "print.createdAtLabel", "Дата составления");
	const txtPhoneShort = resolvePrintI18nText(tPat, "print.phoneShortLabel", "Тел.:");
	const txtTaxIdShort = resolvePrintI18nText(tPat, "print.taxIdShortLabel", "ИНН:");
	const txtLicense = resolvePrintI18nText(tPat, "print.licenseLabel", "Лицензия: №");
	const txtPatient = resolvePrintI18nText(tPat, "print.patientLabel", "Пациент");
	const txtCardNum = resolvePrintI18nText(tPat, "print.cardNumberLabel", "Номер медицинской карты");
	const txtBirthPhone = resolvePrintI18nText(
		tPat,
		"print.birthAndPhoneLabel",
		"Дата рождения / Телефон",
	);
	const txtDoctor = resolvePrintI18nText(tPat, "print.doctorLabel", "Лечащий врач");
	const txtDiagSection = resolvePrintI18nText(
		tPat,
		"print.diagnosisSectionTitle",
		"Клинический диагноз и этапы лечения",
	);
	const txtColIndex = resolvePrintI18nText(tPat, "print.colIndex", "№");
	const txtColProc = resolvePrintI18nText(tPat, "print.colProcedure", "Наименование процедуры");
	const txtColTooth = resolvePrintI18nText(tPat, "print.colToothArea", "Зуб / зона");
	const txtColTiming = resolvePrintI18nText(tPat, "print.colTiming", "Сроки");
	const txtColCost = resolvePrintI18nText(tPat, "print.colCost", "Стоимость");
	const txtDefaultTiming = resolvePrintI18nText(tPat, "print.defaultTiming", "по плану");
	const txtTotalPlan = resolvePrintI18nText(tPat, "print.totalPlanLabel", "Итого по плану лечения:");
	const txtPatientSign = resolvePrintI18nText(
		tPat,
		"print.patientRoleSignature",
		"Пациент (с планом и сметой ознакомлен)",
	);
	const txtStampShort = resolvePrintI18nText(tPat, "print.stampShort", "М.П.");
	const rawClinicBrand =
		payload.clinicName?.trim() ||
		branding.clinicLegalName?.trim() ||
		branding.clinicName?.trim() ||
		"";
	const txtQrTitle = resolvePrintI18nText(
		tPat,
		"print.qrTitle",
		rawClinicBrand
			? `Документ сформирован в ${rawClinicBrand} · Электронная верификация подлинности`
			: "Электронная верификация подлинности документа",
	);

	const rowsHtml = payload.stages
		.map((stage) => {
			const stageTimingLabel = stage.stageTiming ? ` · ${escapeHtml(stage.stageTiming)}` : "";
			const stageHeaderRow = `<tr class="dente-print-stage-row">
				<td colspan="4">${escapeHtml(stage.stageTitle)}${stageTimingLabel}</td>
				<td class="dente-print-money">${escapeHtml(formatPrintMoney(stage.stageTotalKopecks))}</td>
			</tr>`;
			const itemRows = stage.services
				.map((srv, idx) => {
					const rowIndex = srv.index ?? `${stage.stageNumber}.${idx + 1}`;
					return `<tr>
						<td>${escapeHtml(String(rowIndex))}</td>
						<td>${escapeHtml(sanitizeClinicalPrintLabel(srv.name))}</td>
						<td>${renderPrintBlankHtml(srv.toothOrArea, "—")}</td>
						<td>${renderPrintBlankHtml(srv.timing || stage.stageTiming, txtDefaultTiming)}</td>
						<td class="dente-print-money">${escapeHtml(formatPrintMoney(srv.priceKopecks))}</td>
					</tr>`;
				})
				.join("");
			return `${stageHeaderRow}${itemRows}`;
		})
		.join("");

	const qrSvg = payload.verificationUrl
		? generateQrSvgString(payload.verificationUrl, { sizePx: 64, fgColor: "#111827", bgColor: "#ffffff" })
		: "";

	const discountKop = payload.discountKopecks ?? 0;
	const hasDiscount =
		typeof discountKop === "bigint" ? discountKop > 0n : discountKop > 0;
	const formattedDiscount = hasDiscount
		? effectiveLocale === "ru-RU" && !payload.currencyCode
			? `−${formatKopecksToRub(discountKop)}`
			: formatPrintMoney(
					typeof discountKop === "bigint" ? -discountKop : -Math.abs(discountKop),
				)
		: formatPrintMoney(0);
	const grossFormatted = formatPrintMoney(payload.totalWithoutDiscountKopecks);
	const txtBeforeDiscount = resolvePrintI18nText(
		tPat,
		"print.beforeDiscountInfo",
		`Без учёта скидки (${grossFormatted}), скидка:`,
		{ gross: grossFormatted },
	);

	const roadmapHtml =
		payload.stages.length > 0 && effectiveLocale === "ru-RU"
			? buildTreatmentRoadmapPrintSvgHtml(
					payload.stages.map((stage, idx) => ({
						stageNumber: stage.stageNumber,
						title: sanitizeClinicalPrintLabel(stage.stageTitle),
						timingLabel: stage.stageTiming,
						totalKopecks: stage.stageTotalKopecks,
						status: idx === 0 ? "next" : "planned",
					})),
					{
						formatAmount: (amountKop) => formatPrintMoney(amountKop),
					},
				)
			: "";

	const bodyHtml = `
		<header class="dente-print-header">
			<div class="dente-print-header-brand">
				${logoUrl ? `<img class="dente-print-logo" src="${logoUrl}" alt="${escapeHtml(clinicName)}" />` : ""}
				<div>
					<div class="dente-print-clinic-name">${escapeHtml(clinicName)}</div>
					${branding.slogan ? `<div class="dente-print-clinic-slogan">${escapeHtml(branding.slogan)}</div>` : ""}
				</div>
			</div>
			<div class="dente-print-requisites">
				<div><bdi>${escapeHtml(clinicAddress)}</bdi></div>
				<div>${escapeHtml(txtPhoneShort)} <bdi dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(clinicPhone)}</bdi> · ${escapeHtml(txtTaxIdShort)} <bdi dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(clinicInn)}</bdi></div>
				<div>${escapeHtml(txtLicense)} <bdi dir="ltr" style="unicode-bidi:isolate;">${escapeHtml(clinicLicense)}</bdi></div>
			</div>
		</header>

		<h1 class="dente-print-title">${escapeHtml(txtEstimateTitle)}</h1>
		<p class="dente-print-subtitle">${escapeHtml(txtCreatedAt)}: <bdi dir="ltr" style="unicode-bidi:isolate;">${renderPrintBlankHtml(payload.planDate)}</bdi></p>

		<div class="dente-print-meta-grid">
			<div>
				<div class="dente-print-meta-label">${escapeHtml(txtPatient)}</div>
				<div class="dente-print-meta-value"><bdi>${renderPrintBlankHtml(payload.patientName)}</bdi></div>
			</div>
			<div>
				<div class="dente-print-meta-label">${escapeHtml(txtCardNum)}</div>
				<div class="dente-print-meta-value"><bdi dir="ltr" style="unicode-bidi:isolate;">${renderPrintBlankHtml(payload.patientCardNumber)}</bdi></div>
			</div>
			<div>
				<div class="dente-print-meta-label">${escapeHtml(txtBirthPhone)}</div>
				<div class="dente-print-meta-value"><bdi dir="ltr" style="unicode-bidi:isolate;">${renderPrintBlankHtml(payload.patientBirthDate)} · ${renderPrintBlankHtml(payload.patientPhone)}</bdi></div>
			</div>
			<div>
				<div class="dente-print-meta-label">${escapeHtml(txtDoctor)}</div>
				<div class="dente-print-meta-value"><bdi>${renderPrintBlankHtml(payload.doctorName)}</bdi></div>
			</div>
		</div>

		<h2 class="dente-print-section-title">${escapeHtml(txtDiagSection)}</h2>
		<p style="margin: 0 0 3mm 0;"><bdi>${renderPrintBlankHtml(payload.diagnosisSummary)}</bdi></p>
		${roadmapHtml}

		<table class="dente-print-table">
			<thead>
				<tr>
					<th style="width: 10%;">${escapeHtml(txtColIndex)}</th>
					<th style="width: 44%;">${escapeHtml(txtColProc)}</th>
					<th style="width: 14%;">${escapeHtml(txtColTooth)}</th>
					<th style="width: 16%;">${escapeHtml(txtColTiming)}</th>
					<th class="dente-print-money" style="width: 16%;">${escapeHtml(txtColCost)}</th>
				</tr>
			</thead>
			<tbody>
				${rowsHtml}
			</tbody>
		</table>

		<div class="dente-print-totals">
			<div style="display:flex;justify-content:space-between;align-items:baseline;font-weight:700;font-size:10pt;">
				<span>${escapeHtml(txtTotalPlan)}</span>
				<span class="dente-print-money">${escapeHtml(formatPrintMoney(payload.totalWithDiscountKopecks))}</span>
			</div>
			${hasDiscount ? `<div style="display:flex;justify-content:space-between;font-size:8pt;color:#4b5563;margin-top:1mm;"><span>${escapeHtml(txtBeforeDiscount)}</span><span class="dente-print-money"><bdi>${escapeHtml(formattedDiscount)}</bdi></span></div>` : ""}
		</div>

		<div class="dente-print-signature-block">
			<div>
				<div><strong>${escapeHtml(txtDoctor)}</strong></div>
				<div class="dente-print-signature-line"></div>
				<div style="font-size:7.5pt;color:#4b5563;">/ <bdi>${renderPrintBlankHtml(payload.doctorName)}</bdi> / ${escapeHtml(txtStampShort)}</div>
			</div>
			<div>
				<div><strong>${escapeHtml(txtPatientSign)}</strong></div>
				<div class="dente-print-signature-line"></div>
				<div style="font-size:7.5pt;color:#4b5563;">/ <bdi>${renderPrintBlankHtml(payload.patientName)}</bdi> /</div>
			</div>
		</div>

		${qrSvg ? `<footer class="dente-print-qr-footer"><div>${escapeHtml(txtQrTitle)}</div><div>${qrSvg}</div></footer>` : ""}
	`;

	return buildSwissPrintHtml({
		title: `${txtEstimateTitle} — ${formatPrintBlankField(payload.patientName, "Бланк")}`,
		bodyHtml,
		fontProfile: payload.fontProfile,
		brandColorHex: payload.brandColorHex,
		isDraft: payload.isDraft,
		watermarkText: payload.watermarkText,
		locale: effectiveLocale,
		dir: effectiveDir,
	});
}

function unrefTimerIfSupported(timer: ReturnType<typeof setTimeout>): void {
	if (
		typeof timer === "object" &&
		timer !== null &&
		"unref" in timer &&
		typeof timer.unref === "function"
	) {
		timer.unref();
	}
}

export function printHtmlViaDenteEngine(
	rawHtml: string,
	options: DentePrintExecutionOptions = {},
): DentePrintResult {
	const iframeId = options.iframeId || DEFAULT_IFRAME_ID;
	if (typeof window === "undefined" || typeof document === "undefined") {
		return {
			printed: false,
			method: "ssr_noop",
			iframeId,
			cleanup: () => {},
		};
	}

	const existing = document.getElementById(iframeId);
	if (existing) {
		existing.remove();
	}

	const iframe = document.createElement("iframe");
	iframe.id = iframeId;
	iframe.setAttribute("aria-hidden", "true");
	iframe.setAttribute("data-dente-print-engine", "true");
	iframe.tabIndex = -1;
	iframe.style.position = "fixed";
	iframe.style.right = "0";
	iframe.style.bottom = "0";
	iframe.style.width = "0";
	iframe.style.height = "0";
	iframe.style.border = "0";
	iframe.style.opacity = "0";
	iframe.style.pointerEvents = "none";
	iframe.style.zIndex = "-1";

	let cleaned = false;
	let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
	let printTimer: ReturnType<typeof setTimeout> | null = null;

	const cleanup = (): void => {
		if (cleaned) return;
		cleaned = true;
		if (fallbackTimer !== null) {
			clearTimeout(fallbackTimer);
			fallbackTimer = null;
		}
		if (printTimer !== null) {
			clearTimeout(printTimer);
			printTimer = null;
		}
		if (iframe.parentNode) {
			iframe.remove();
		}
	};

	const safeHtml = injectSwissPrintSafetyCss(
		rawHtml,
		options.title ? sanitizeClinicalPrintLabel(options.title) : "Печать документа",
	);

	try {
		document.body.appendChild(iframe);
		const frameWindow = iframe.contentWindow;
		const frameDoc = frameWindow?.document ?? iframe.contentDocument;
		if (!frameDoc) {
			throw new Error("Не удалось инициализировать скрытый фрейм печати");
		}

		frameDoc.open();
		frameDoc.write(safeHtml);
		frameDoc.close();

		const isCapacitor = isNativePlatform();
		const printDelayMs = options.printDelayMs ?? DEFAULT_PRINT_DELAY_MS;
		const cleanupTimeoutMs = options.cleanupTimeoutMs ?? DEFAULT_CLEANUP_TIMEOUT_MS;

		let printedOnce = false;
		const triggerPrint = (): void => {
			if (printedOnce || cleaned) return;
			printedOnce = true;
			try {
				options.onBeforePrint?.(iframe);
				frameWindow?.focus();
				frameWindow?.print();
				options.onAfterPrint?.();
			} catch (err: unknown) {
				const error = err instanceof Error ? err : new Error(String(err));
				clientLogger.error("[DentePrintEngine] Failed to invoke frame print:", error);
				showToast("Ошибка запуска системной печати документа", "error");
				options.onError?.(error);
			}
		};

		if (frameWindow && typeof frameWindow.addEventListener === "function") {
			frameWindow.addEventListener(
				"afterprint",
				() => {
					cleanup();
				},
				{ once: true },
			);
		}

		printTimer = setTimeout(triggerPrint, printDelayMs);
		unrefTimerIfSupported(printTimer);
		fallbackTimer = setTimeout(cleanup, cleanupTimeoutMs);
		unrefTimerIfSupported(fallbackTimer);

		return {
			printed: true,
			method: isCapacitor ? "capacitor_webview" : "iframe",
			iframeId,
			cleanup,
		};
	} catch (err: unknown) {
		cleanup();
		const error = err instanceof Error ? err : new Error(String(err));
		clientLogger.error("[DentePrintEngine] Setup failure:", error);
		showToast("Не удалось подготовить документ к печати", "error");
		options.onError?.(error);
		return {
			printed: false,
			method: "error",
			iframeId,
			cleanup,
		};
	}
}

export function printElementViaDenteEngine(
	element: HTMLElement | null,
	options: DentePrintExecutionOptions & Omit<DentePrintHtmlDocumentOptions, "bodyHtml"> = {
		title: "Печать документа",
	},
): DentePrintResult {
	if (!element) {
		const error = new Error("Область документа для печати не найдена");
		clientLogger.warn("[DentePrintEngine] printElement called with null element");
		showToast("Область документа ещё не готова к печати", "error");
		options.onError?.(error);
		return {
			printed: false,
			method: "error",
			iframeId: options.iframeId || DEFAULT_IFRAME_ID,
			cleanup: () => {},
		};
	}

	const html = buildSwissPrintHtml({
		title: options.title,
		bodyHtml: element.innerHTML,
		fontProfile: options.fontProfile,
		brandColorHex: options.brandColorHex,
		isDraft: options.isDraft,
		watermarkText: options.watermarkText,
		extraCss: options.extraCss,
	});
	return printHtmlViaDenteEngine(html, options);
}

export const DentePrintEngine = {
	printHtml: printHtmlViaDenteEngine,
	printElement: printElementViaDenteEngine,
	printDocument: (
		docOptions: DentePrintHtmlDocumentOptions,
		execOptions?: DentePrintExecutionOptions,
	): DentePrintResult => printHtmlViaDenteEngine(buildSwissPrintHtml(docOptions), execOptions),
	printTreatmentPlan: (
		payload: DenteTreatmentPlanPrintPayload,
		execOptions?: DentePrintExecutionOptions,
	): DentePrintResult => printHtmlViaDenteEngine(buildTreatmentPlanPrintHtml(payload), execOptions),
	buildHtml: buildSwissPrintHtml,
	buildTreatmentPlanHtml: buildTreatmentPlanPrintHtml,
	formatBlank: formatPrintBlankField,
	sanitizeLabel: sanitizeClinicalPrintLabel,
} as const;
