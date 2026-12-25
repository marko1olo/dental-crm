/**
 * cbctTrgPrintReport.ts — Подготовка и печать отчёта А4 «ТРГ из КТ».
 *
 * Переиспользует канонический движок печати `DentePrintEngine` (скрытый iframe без
 * блокировок попапов, сброс тёмной темы в белую бумагу), `escapeHtml`/`sanitizeImageDataUrl`
 * из `@dental/shared` и `formatInClinicTz` из `@dental/shared/time/clinicTime`.
 */

import { escapeHtml, sanitizeImageDataUrl } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	buildSwissPrintHtml,
	printHtmlViaDenteEngine,
} from "../../../print/DentePrintEngine";
import { formatRuNumber } from "./cbctTrgProjection";

export interface TrgReportFrameEntry {
	readonly titleRu: string;
	readonly dataUrl: string;
	readonly scaleLabelRu: string;
	readonly scaleBarWidthPercent: number;
	readonly slabRangeLabelRu: string;
	readonly sideBadgeRu: string;
}

export interface TrgPrintReportInput {
	readonly patientName: string;
	readonly studyDateIso?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly halfDiscrepancyMm: number;
	readonly yawDeg: number;
	readonly rollDeg: number;
	readonly tiltDeg: number;
	readonly density: number;
	readonly fovNoteRu?: string | null | undefined;
	readonly frames: readonly TrgReportFrameEntry[];
}

export interface TrgPrintReportResult {
	readonly ok: boolean;
	readonly messageRu: string;
}

const TRG_PRINT_EXTRA_CSS = `
@page { size: A4 landscape; margin: 12mm; }
.trg-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 12px; }
.trg-header h1 { font-size: 16pt; margin: 0; font-weight: 700; color: #0f172a; }
.trg-header .trg-sub { font-size: 9.5pt; color: #475569; margin-top: 2px; }
.trg-metrics { display: flex; flex-wrap: wrap; gap: 14px; font-size: 9.5pt; margin-bottom: 10px; color: #334155; }
.trg-metrics strong { color: #0f172a; }
.trg-fov-note { font-size: 9pt; color: #92400e; background: #fef3c7; border: 1px solid #fcd34d; border-radius: 6px; padding: 6px 10px; margin-bottom: 10px; }
.trg-grid { display: grid; gap: 10px; }
.trg-grid--1 { grid-template-columns: 1fr; }
.trg-grid--2 { grid-template-columns: repeat(2, 1fr); }
.trg-grid--3 { grid-template-columns: repeat(3, 1fr); }
.trg-frame-card { margin: 0; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; break-inside: avoid; }
.trg-frame-head { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; font-size: 9.5pt; font-weight: 600; }
.trg-badge { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 8.5pt; color: #0f766e; }
.trg-frame-img-wrap { position: relative; background: #000000; display: flex; align-items: center; justify-content: center; padding: 6px; min-height: 200px; }
.trg-frame-img-wrap img { max-width: 100%; max-height: 112mm; object-fit: contain; display: block; }
.trg-scale-bar { position: absolute; right: 10px; bottom: 10px; border-bottom: 2px solid #ffffff; color: #ffffff; font-family: ui-monospace, monospace; font-size: 8pt; text-align: center; padding-bottom: 2px; text-shadow: 0 1px 2px #000000; }
.trg-frame-meta { padding: 5px 10px; font-size: 8.5pt; color: #475569; border-top: 1px solid #e2e8f0; }
.trg-footer { margin-top: 12px; font-size: 8.5pt; color: #64748b; display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 6px; }
`;

function resolveClinicTimezone(rawTz?: string): string {
	if (rawTz && isValidIanaTimeZone(rawTz)) {
		return rawTz;
	}
	return DEFAULT_CLINIC_TIMEZONE;
}

function formatReportDate(iso: string | undefined, timezone: string): string {
	const parsed = iso ? new Date(iso) : new Date();
	const target = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
	return formatInClinicTz(target, timezone, "DD.MM.YYYY");
}

function isRasterDataUrl(rawUrl: string): boolean {
	return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(rawUrl.trim());
}

export function buildTrgPrintReportHtml(input: TrgPrintReportInput): string {
	const safePatient = escapeHtml(input.patientName.trim() || "Пациент не указан");
	const tz = resolveClinicTimezone(input.clinicTimezone);
	const safeDate = escapeHtml(formatReportDate(input.studyDateIso, tz));
	const discrepancyStr = escapeHtml(formatRuNumber(input.halfDiscrepancyMm, 1));
	const yawStr = escapeHtml(formatRuNumber(input.yawDeg, 1));
	const rollStr = escapeHtml(formatRuNumber(input.rollDeg, 1));
	const tiltStr = escapeHtml(formatRuNumber(input.tiltDeg, 1));
	const densityStr = escapeHtml(formatRuNumber(input.density, 2));
	const fovBlock = input.fovNoteRu
		? `<div class="trg-fov-note">${escapeHtml(input.fovNoteRu)}</div>`
		: "";

	const frameCards = input.frames
		.map((frame) => {
			if (!isRasterDataUrl(frame.dataUrl)) return "";
			const safeSrc = sanitizeImageDataUrl(frame.dataUrl);
			if (!safeSrc) return "";
			const barWidthPct = Math.max(4, Math.min(45, frame.scaleBarWidthPercent));
			return `<figure class="trg-frame-card">
				<figcaption class="trg-frame-head">
					<span>${escapeHtml(frame.titleRu)}</span>
					<span class="trg-badge">${escapeHtml(frame.sideBadgeRu)}</span>
				</figcaption>
				<div class="trg-frame-img-wrap">
					<img src="${safeSrc}" alt="${escapeHtml(frame.titleRu)}" />
					${frame.scaleLabelRu ? `<div class="trg-scale-bar" style="width:${barWidthPct.toFixed(1)}%"><span>${escapeHtml(frame.scaleLabelRu)}</span></div>` : ""}
				</div>
				<div class="trg-frame-meta">${escapeHtml(frame.slabRangeLabelRu)}</div>
			</figure>`;
		})
		.filter(Boolean)
		.join("\n");

	const cols = Math.max(1, Math.min(3, input.frames.length));
	const bodyHtml = `
		<div class="trg-header">
			<div>
				<h1>Телерентгенограмма (ТРГ) из КТ</h1>
				<div class="trg-sub">Пациент: ${safePatient}</div>
			</div>
			<div class="trg-sub">Дата: ${safeDate}</div>
		</div>
		<div class="trg-metrics">
			<span>Расхождение половин: <strong>${discrepancyStr} мм</strong></span>
			<span>Поворот: <strong>${yawStr}°</strong></span>
			<span>Крен: <strong>${rollStr}°</strong></span>
			<span>Наклон: <strong>${tiltStr}°</strong></span>
			<span>Плотность: <strong>${densityStr}</strong></span>
		</div>
		${fovBlock}
		<div class="trg-grid trg-grid--${cols}">${frameCards}</div>
		<div class="trg-footer">
			<span>Масштаб проекций калиброван по шагу вокселей КТ</span>
			<span>ТРГ из КТ</span>
		</div>
	`;

	return buildSwissPrintHtml({
		title: input.patientName.trim() ? `Отчёт ТРГ из КТ — ${input.patientName.trim()}` : "Отчёт ТРГ из КТ",
		bodyHtml,
		extraCss: TRG_PRINT_EXTRA_CSS,
	});
}

export function printTrgReportA4(input: TrgPrintReportInput): TrgPrintReportResult {
	if (input.frames.length === 0) {
		return {
			ok: false,
			messageRu: "Нет готовых проекций для печати. Дождитесь загрузки снимка КТ.",
		};
	}

	const html = buildTrgPrintReportHtml(input);
	const res = printHtmlViaDenteEngine(html, {
		iframeId: "dente-trg-print-iframe",
		title: "Отчёт ТРГ из КТ",
	});

	if (!res.printed) {
		return {
			ok: false,
			messageRu:
				res.method === "ssr_noop"
					? "Печать доступна только в окне браузера."
					: "Не удалось отправить отчёт на печать. Повторите попытку.",
		};
	}

	return {
		ok: true,
		messageRu: "Отчёт ТРГ отправлен на печать.",
	};
}
