/**
 * cbctCompareExport.ts — Безопасный экспорт сравнения двух КТ («PDF», «PNG», «CSV»)
 * с честным обезличиванием «Без имени пациента» и защитой CSV от инъекции формул (`=+-@`).
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Владислав Фисенко, Юрий Понык (разработчики программ Oraxis)
 * Source reference: Oraxis CT 0.4.9 / 0.4.12 (`compare.pyd`, `report`),
 * license SHA-256: `af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5`.
 * Full MIT notice with decompilation permission: `research/oraxis_ct_reference/ORAXIS_MIT_LICENSE.txt`.
 *
 * Переиспользует SSOT: `escapeHtml`, `sanitizeReportImageUrl`, `buildSwissPrintHtml`,
 * `printHtmlViaDenteEngine`, `triggerBinaryDownload`, `formatInClinicTz`.
 */

import { escapeHtml } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	buildSwissPrintHtml,
	printHtmlViaDenteEngine,
} from "../../../print/DentePrintEngine";
import { sanitizeReportImageUrl } from "../../cbctReportHtmlTemplate";
import { triggerBinaryDownload } from "../../radiologyDicomExporter";
import type { VolumeCompareCheckWarning } from "../cbctVolumeCompare";
import type {
	CompareBoneShiftSummary,
	CompareToothDisplacement,
} from "./cbctCompareWheelerBridge";
import {
	formatRmseBadgeRu,
	type CompareRegistrationState,
} from "./cbctCompareEngine";

const CSV_FORMULA_TRIGGER_RE = /^\s*[=+\-@\t\r]/;

const PROTECTED_CLINICAL_TERMS = new Set([
	"кость",
	"костная",
	"зуб",
	"зубы",
	"коронка",
	"корень",
	"верхушка",
	"апекс",
	"наклон",
	"подбородок",
	"мыщелок",
	"мыщелки",
	"верхняя",
	"нижняя",
	"челюсть",
	"сравнение",
	"точность",
	"низкая",
	"без",
	"имени",
	"пациента",
	"скрыто",
	"наложение",
	"шторка",
	"рядом",
	"по",
	"очереди",
]);

export interface CompareExportPiiContext {
	readonly patientName?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly beforeStudyId?: string | null | undefined;
	readonly afterStudyId?: string | null | undefined;
	readonly beforeSeriesUid?: string | null | undefined;
	readonly afterSeriesUid?: string | null | undefined;
}

export interface CompareExportPayload extends CompareExportPiiContext {
	readonly anonymize: boolean;
	readonly beforeStudyDate?: string | null | undefined;
	readonly afterStudyDate?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly registrationState: CompareRegistrationState;
	readonly rmseMm: number | null;
	readonly viewModeLabelRu: string;
	readonly warnings: readonly VolumeCompareCheckWarning[];
	readonly boneShiftSummary: CompareBoneShiftSummary;
	readonly toothDisplacements: readonly CompareToothDisplacement[];
	readonly snapshotDataUrl?: string | null | undefined;
}

export interface ComparePrintResult {
	readonly ok: boolean;
	readonly messageRu: string;
}

function escapeRegExp(literal: string): string {
	return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildDateVariants(rawDate: string | null | undefined): string[] {
	const trimmed = rawDate?.trim();
	if (!trimmed) return [];
	const variants = new Set<string>([trimmed]);
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
	if (isoMatch) {
		const [, y, m, d] = isoMatch;
		variants.add(`${y}-${m}-${d}`);
		variants.add(`${y}${m}${d}`);
		variants.add(`${d}.${m}.${y}`);
	}
	const compactMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
	if (compactMatch) {
		const [, y, m, d] = compactMatch;
		variants.add(`${y}-${m}-${d}`);
		variants.add(`${d}.${m}.${y}`);
	}
	const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
	if (ruMatch) {
		const [, d, m, y] = ruMatch;
		variants.add(`${y}-${m}-${d}`);
		variants.add(`${y}${m}${d}`);
	}
	return Array.from(variants);
}

/**
 * Полностью вырезает ФИО (и отдельные слова имени), дату рождения (в разных форматах)
 * и идентификаторы пациента/исследований/серий при включённом режиме «Без имени пациента».
 */
export function scrubPiiText(
	raw: string,
	pii: CompareExportPiiContext,
	anonymize: boolean,
): string {
	if (!anonymize || !raw) return raw;
	let out = raw;

	const fullName = pii.patientName?.trim();
	if (fullName && fullName.length >= 2) {
		out = out.replace(new RegExp(escapeRegExp(fullName), "gi"), "[скрыто]");
		const tokens = fullName
			.split(/[\s^,.;:()]+/)
			.map((t) => t.trim())
			.filter((t) => t.length >= 3 && !PROTECTED_CLINICAL_TERMS.has(t.toLowerCase()));
		for (const token of tokens) {
			out = out.replace(new RegExp(escapeRegExp(token), "gi"), "[скрыто]");
		}
	}

	const birthVariants = buildDateVariants(pii.birthDate);
	for (const v of birthVariants) {
		if (v.length >= 6) {
			out = out.replace(new RegExp(escapeRegExp(v), "gi"), "[скрыто]");
		}
	}

	const ids = [
		pii.patientId,
		pii.beforeStudyId,
		pii.afterStudyId,
		pii.beforeSeriesUid,
		pii.afterSeriesUid,
	];
	for (const id of ids) {
		const clean = id?.trim();
		if (clean && clean.length >= 3) {
			out = out.replace(new RegExp(escapeRegExp(clean), "gi"), "[скрыто]");
		}
	}

	return out;
}

/**
 * Экранирует ячейку CSV по RFC 4180 и нейтрализует формулы (`=`, `+`, `-`, `@`, `\t`, `\r`),
 * добавляя префикс `'` для защиты от выполнения команд в табличных редакторах.
 */
export function sanitizeCsvCell(raw: string | number | null | undefined): string {
	if (raw === null || raw === undefined) return "";
	let text = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : String(raw);
	text = text.replace(/\r?\n/g, " ");
	if (CSV_FORMULA_TRIGGER_RE.test(text)) {
		text = `'${text}`;
	}
	if (text.includes(";") || text.includes(",") || text.includes('"')) {
		return `"${text.replace(/"/g, '""')}"`;
	}
	return text;
}

export function buildCompareExportFilename(
	ext: "pdf" | "png" | "csv",
	anonymize: boolean,
	studyHint?: string | null | undefined,
): string {
	if (anonymize) {
		return `cbct_compare_bez_imeni.${ext}`;
	}
	const safeStem = (studyHint ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.slice(0, 24);
	return safeStem ? `cbct_compare_${safeStem}.${ext}` : `cbct_compare.${ext}`;
}

function formatNumRu(val: number | null | undefined, digits = 2): string {
	if (typeof val !== "number" || !Number.isFinite(val)) return "";
	return val.toFixed(digits).replace(".", ",");
}

function resolveTz(rawTz: string | null | undefined): string {
	const trimmed = rawTz?.trim() ?? "";
	return trimmed && isValidIanaTimeZone(trimmed) ? trimmed : DEFAULT_CLINIC_TIMEZONE;
}

function formatExportTimestamp(clinicTimezone: string | null | undefined): string {
	return formatInClinicTz(new Date(), resolveTz(clinicTimezone), "DD.MM.YYYY HH:mm");
}

function resolvePatientHeaderText(payload: CompareExportPayload): string {
	if (payload.anonymize) return "Без имени пациента";
	const clean = payload.patientName?.trim();
	return clean || "Не указан";
}

function resolveStudyRefText(id: string | null | undefined, anonymize: boolean): string {
	if (anonymize) return "Скрыто";
	const clean = id?.trim();
	return clean || "—";
}

/**
 * Формирует безопасный CSV (разделитель `;` для русского Excel) со сводкой совмещения,
 * предупреждений, сдвига костей и смещения каждого зуба FDI.
 */
export function buildCompareCsv(payload: CompareExportPayload): string {
	const lines: string[] = [];

	const pushRow = (cols: ReadonlyArray<string | number | null | undefined>) => {
		lines.push(cols.map((c) => sanitizeCsvCell(typeof c === "string" ? scrubPiiText(c, payload, payload.anonymize) : c)).join(";"));
	};

	pushRow(["Раздел", "Показатель", "Значение", "Детали"]);
	pushRow(["Исследование", "Пациент", resolvePatientHeaderText(payload), ""]);
	if (!payload.anonymize && payload.birthDate?.trim()) {
		pushRow(["Исследование", "Дата рождения", payload.birthDate.trim(), ""]);
	}
	if (!payload.anonymize && payload.patientId?.trim()) {
		pushRow(["Исследование", "Номер карты", payload.patientId.trim(), ""]);
	}
	pushRow(["Исследование", "Первая КТ (до)", resolveStudyRefText(payload.beforeStudyId, payload.anonymize), payload.anonymize ? "Скрыто" : (payload.beforeStudyDate ?? "")]);
	pushRow(["Исследование", "Вторая КТ (после)", resolveStudyRefText(payload.afterStudyId, payload.anonymize), payload.anonymize ? "Скрыто" : (payload.afterStudyDate ?? "")]);
	pushRow(["Совмещение", "Статус и точность", formatRmseBadgeRu(payload.registrationState, payload.rmseMm), payload.viewModeLabelRu]);
	pushRow(["Совмещение", "RMSE (мм)", payload.registrationState === "done" && payload.rmseMm !== null ? formatNumRu(payload.rmseMm, 2) : "", ""]);

	for (const warn of payload.warnings) {
		pushRow(["Проверка", warn.code, warn.severity === "warn" ? "Внимание" : "К сведению", warn.messageRu]);
	}

	for (const row of payload.boneShiftSummary.rows) {
		pushRow([
			"Кости",
			row.labelRu,
			row.available && row.shiftMm !== null ? `${formatNumRu(row.shiftMm, 1)} мм` : "Не размечено",
			row.directionRu ?? row.noteRu ?? "",
		]);
	}

	if (payload.toothDisplacements.length > 0) {
		lines.push(
			[
				"Зуб FDI",
				"Коронка (мм)",
				"Верхушка корня (мм)",
				"Наклон (град)",
				"Точность",
				"Сводка",
			]
				.map(sanitizeCsvCell)
				.join(";"),
		);
		for (const t of payload.toothDisplacements) {
			pushRow([
				t.toothFdi,
				formatNumRu(t.crownShiftMm, 2),
				formatNumRu(t.apexShiftMm, 2),
				formatNumRu(t.tiltDeg, 1),
				t.isLowConfidence ? "Низкая точность" : "Норма",
				t.summaryRu,
			]);
		}
	}

	return lines.join("\n");
}

const COMPARE_PRINT_CSS = `
@page { size: A4 portrait; margin: 12mm; }
.cmp-head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 12px; }
.cmp-head h1 { font-size: 16pt; margin: 0; color: #0f172a; }
.cmp-meta { font-size: 9.5pt; color: #475569; margin-top: 2px; }
.cmp-badge { font-size: 9pt; font-weight: 600; padding: 3px 8px; border-radius: 999px; border: 1px solid #0d9488; color: #0f766e; background: #f0fdfa; }
.cmp-snap { margin: 10px 0 12px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; background: #000000; text-align: center; }
.cmp-snap img { max-width: 100%; max-height: 92mm; object-fit: contain; display: block; margin: 0 auto; }
.cmp-sec { margin-top: 10px; }
.cmp-sec h2 { font-size: 11pt; margin: 0 0 6px; color: #0f172a; }
.cmp-table { width: 100%; border-collapse: collapse; font-size: 9pt; }
.cmp-table th { text-align: left; padding: 5px 7px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; color: #334155; }
.cmp-table td { padding: 4px 7px; border-bottom: 1px solid #e2e8f0; color: #0f172a; vertical-align: top; }
.cmp-warn { background: #fffbeb; border: 1px solid #fcd34d; color: #92400e; border-radius: 6px; padding: 6px 8px; margin: 6px 0; font-size: 9pt; }
.cmp-empty { color: #64748b; font-size: 9pt; margin: 4px 0; }
.cmp-low { color: #b45309; font-weight: 600; }
.cmp-foot { margin-top: 14px; border-top: 1px solid #e2e8f0; padding-top: 6px; font-size: 8.5pt; color: #64748b; display: flex; justify-content: space-between; }
`;

/**
 * Формирует HTML-отчёт А4 для печати/PDF с полным `escapeHtml` и защитой от утечки ПДн.
 */
export function buildCompareReportHtml(payload: CompareExportPayload): string {
	const esc = (raw: string | null | undefined): string =>
		escapeHtml(scrubPiiText(raw ?? "", payload, payload.anonymize));
	const rmseLabel = formatRmseBadgeRu(payload.registrationState, payload.rmseMm);
	const patientText = resolvePatientHeaderText(payload);
	const safeSnapshot = sanitizeReportImageUrl(payload.snapshotDataUrl);

	const warnHtml = payload.warnings.length > 0
		? payload.warnings
				.map((w) => `<div class="cmp-warn">${esc(w.messageRu)}</div>`)
				.join("\n")
		: "";

	const boneRowsHtml = payload.boneShiftSummary.rows
		.map(
			(row) => `<tr>
				<td>${esc(row.labelRu)}</td>
				<td>${row.available && row.shiftMm !== null ? `${esc(formatNumRu(row.shiftMm, 1))} мм` : "Не размечено"}</td>
				<td>${esc(row.directionRu ?? row.noteRu ?? "—")}</td>
			</tr>`,
		)
		.join("\n");

	const toothHtml = payload.toothDisplacements.length > 0
		? `<table class="cmp-table">
				<thead><tr><th>Зуб FDI</th><th>Коронка</th><th>Верхушка корня</th><th>Наклон</th><th>Точность</th></tr></thead>
				<tbody>
					${payload.toothDisplacements
						.map(
							(t) => `<tr>
								<td><strong>${t.toothFdi}</strong></td>
								<td>${esc(formatNumRu(t.crownShiftMm, 2))} мм</td>
								<td>${esc(formatNumRu(t.apexShiftMm, 2))} мм</td>
								<td>${esc(formatNumRu(t.tiltDeg, 1))}°</td>
								<td class="${t.isLowConfidence ? "cmp-low" : ""}">${t.isLowConfidence ? "Низкая точность" : "Уверенно"}</td>
							</tr>`,
						)
						.join("\n")}
				</tbody>
			</table>`
		: `<p class="cmp-empty">Смещения зубов не рассчитаны — на обоих снимках не отмечены общие оси зубов.</p>`;

	const metaLines: string[] = [`Пациент: ${esc(patientText)}`];
	if (!payload.anonymize && payload.birthDate?.trim()) {
		metaLines.push(`Дата рождения: ${esc(payload.birthDate.trim())}`);
	}
	if (!payload.anonymize && payload.patientId?.trim()) {
		metaLines.push(`Карта: ${esc(payload.patientId.trim())}`);
	}
	if (!payload.anonymize && payload.beforeStudyDate && payload.afterStudyDate) {
		metaLines.push(`Снимки: ${esc(payload.beforeStudyDate)} → ${esc(payload.afterStudyDate)}`);
	}

	const bodyHtml = `
		<div class="cmp-head">
			<div>
				<h1>Сравнение двух КТ «До и после»</h1>
				<div class="cmp-meta">${metaLines.join(" · ")}</div>
			</div>
			<span class="cmp-badge">${esc(rmseLabel)}</span>
		</div>
		${warnHtml}
		${
			safeSnapshot
				? `<div class="cmp-snap"><img src="${escapeHtml(safeSnapshot)}" alt="Сравнение срезов КТ" /></div>`
				: ""
		}
		<div class="cmp-sec">
			<h2>Сдвиг костей</h2>
			<table class="cmp-table">
				<thead><tr><th>Ориентир</th><th>Сдвиг</th><th>Направление / пояснение</th></tr></thead>
				<tbody>${boneRowsHtml}</tbody>
			</table>
		</div>
		<div class="cmp-sec">
			<h2>Смещение зубов по формуле FDI</h2>
			${toothHtml}
		</div>
		<div class="cmp-foot">
			<span>Режим: ${esc(payload.viewModeLabelRu)}</span>
			<span>Сформировано: ${esc(formatExportTimestamp(payload.clinicTimezone))}</span>
		</div>
	`;

	const title = payload.anonymize
		? "Сравнение КТ (без имени пациента)"
		: `Сравнение КТ — ${patientText}`;

	return buildSwissPrintHtml({
		title,
		bodyHtml,
		extraCss: COMPARE_PRINT_CSS,
	});
}

export function exportComparePdf(payload: CompareExportPayload): ComparePrintResult {
	const html = buildCompareReportHtml(payload);
	const cleanPatientName = payload.patientName?.trim() ?? "";
	const res = printHtmlViaDenteEngine(html, {
		iframeId: "dente-cbct-compare-print-iframe",
		title: payload.anonymize || !cleanPatientName ? "Сравнение КТ" : `Сравнение КТ — ${cleanPatientName}`,
	});
	if (!res.printed) {
		return {
			ok: false,
			messageRu:
				res.method === "ssr_noop"
					? "Печать доступна только в окне браузера."
					: "Не удалось открыть печать отчёта. Попробуйте ещё раз.",
		};
	}
	return { ok: true, messageRu: "Отчёт сравнения передан на печать." };
}

export function exportCompareCsv(payload: CompareExportPayload): { readonly filename: string; readonly bytes: number } {
	const csv = `\uFEFF${buildCompareCsv(payload)}`;
	const filename = buildCompareExportFilename("csv", payload.anonymize, payload.afterStudyId ?? payload.beforeStudyId);
	const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
	triggerBinaryDownload(blob, filename, "text/csv;charset=utf-8;");
	return { filename, bytes: blob.size };
}

export function exportComparePngFromDataUrl(
	dataUrl: string,
	anonymize: boolean,
	studyHint?: string | null | undefined,
): boolean {
	const safeUrl = sanitizeReportImageUrl(dataUrl);
	if (!safeUrl || typeof document === "undefined") return false;
	const filename = buildCompareExportFilename("png", anonymize, studyHint);
	const link = document.createElement("a");
	link.href = safeUrl;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	return true;
}
