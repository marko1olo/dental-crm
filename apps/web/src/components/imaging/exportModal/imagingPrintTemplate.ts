/**
 * imagingPrintTemplate.ts — Шаблон и окно печати протокола рентгенодиагностики
 * Mandate 8b: строго <= 120 строк.
 */

import { escapeHtml, isDangerousPrintUri, sanitizeClinicLogoUrl } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";

export interface PrintStudyParams {
	imageUrl: string;
	studyTitle?: string | null | undefined;
	toothCode?: string | null | undefined;
	patientName?: string | null | undefined;
	doctorName?: string | null | undefined;
	clinicName?: string | null | undefined;
	clinicTimezone?: string | null | undefined;
	measurementsCount?: number | undefined;
	filterStyle?: string | undefined;
	rotationDeg?: number | undefined;
}

const SAFE_BLOB_IMAGE_URL_RE =
	/^blob:(?:https?:\/\/[^\s"'<>\\]+|null\/[^\s"'<>\\]+|[A-Za-z0-9._~-]+(?:\/[^\s"'<>\\]*)?)$/i;

const SAFE_CSS_FILTER_TOKEN =
	"(?:(?:brightness|contrast|invert|grayscale|saturate|sepia)\\(\\s*\\d{1,4}(?:\\.\\d+)?%?\\s*\\)|hue-rotate\\(\\s*-?\\d{1,4}(?:\\.\\d+)?deg\\s*\\)|blur\\(\\s*\\d{1,3}(?:\\.\\d+)?px\\s*\\))";
const SAFE_CSS_FILTER_RE = new RegExp(`^${SAFE_CSS_FILTER_TOKEN}(?:\\s+${SAFE_CSS_FILTER_TOKEN})*$`, "i");

export function sanitizePrintStudyImageUrl(rawUrl: string | null | undefined): string | null {
	if (typeof rawUrl !== "string") return null;
	const trimmed = rawUrl.trim();
	if (!trimmed || /[\x00-\x20\x7F"'<>\\]/.test(trimmed) || isDangerousPrintUri(trimmed)) return null;
	const viaShared = sanitizeClinicLogoUrl(trimmed);
	if (viaShared) return viaShared;
	return SAFE_BLOB_IMAGE_URL_RE.test(trimmed) ? escapeHtml(trimmed) : null;
}

function buildXrayImageInlineStyle(filterStyle?: string | null, rotationDeg?: number): string {
	const declarations: string[] = [];
	if (typeof filterStyle === "string" && SAFE_CSS_FILTER_RE.test(filterStyle.trim())) {
		declarations.push(`filter:${filterStyle.trim()}`);
	}
	if (typeof rotationDeg === "number" && Number.isFinite(rotationDeg)) {
		const normalizedDeg = ((rotationDeg % 360) + 360) % 360;
		if (normalizedDeg !== 0) declarations.push(`transform:rotate(${normalizedDeg}deg)`);
	}
	return declarations.length > 0 ? ` style="${escapeHtml(declarations.join(";"))}"` : "";
}

export function printStudyForPatient(params: PrintStudyParams): void {
	if (typeof window === "undefined") return;
	const safeImageUrl = sanitizePrintStudyImageUrl(params.imageUrl);
	if (!safeImageUrl) {
		showToast("Не удалось подготовить снимок к печати — недопустимая ссылка на файл", "error");
		return;
	}

	const resolvedTz = resolveClinicTimeZone(params.clinicTimezone);
	const dateStr = escapeHtml(formatInClinicTz(new Date(), resolvedTz, "DD.MM.YYYY HH:mm"));
	const clinicNameRaw = (params.clinicName ?? "").trim();
	const headerBrandHtml = clinicNameRaw
		? `<div class="clinic-title">${escapeHtml(clinicNameRaw)}</div><div class="clinic-sub">Протокол лучевой диагностики</div>`
		: `<div class="clinic-title">Протокол лучевой диагностики</div>`;
	const toothCodeRaw = (params.toothCode ?? "").trim();
	const toothText = toothCodeRaw ? `Зуб #${escapeHtml(toothCodeRaw)}` : "Рентген-диагностика";
	const titleText = escapeHtml((params.studyTitle ?? "").trim() || "Прицельный снимок RVG");
	const patientRaw = (params.patientName ?? "").trim() || "—";
	const patientHtml = escapeHtml(patientRaw);
	const doctorHtml = escapeHtml((params.doctorName ?? "").trim());
	const measurementsHtml =
		typeof params.measurementsCount === "number" && Number.isFinite(params.measurementsCount) && params.measurementsCount > 0
			? `<div><strong>Измерений:</strong> ${Math.trunc(params.measurementsCount)}</div>`
			: "";
	const imageStyleAttr = buildXrayImageInlineStyle(params.filterStyle, params.rotationDeg);

	const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">
<title>Рентген-снимок — ${patientHtml}</title>
<style>
  @page { size: A4 portrait; margin: 14mm 14mm 16mm 18mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; background: #ffffff; margin: 0; padding: 0; }
  .header { border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; }
  .clinic-title { font-size: 18px; font-weight: 800; color: #0f766e; }
  .clinic-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
  .study-meta { font-size: 12px; text-align: right; color: #3f544f; }
  .patient-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; margin-bottom: 20px; display: flex; justify-content: space-between; font-size: 13px; }
  .image-wrapper { text-align: center; background: #000000; border-radius: 8px; padding: 12px; margin-bottom: 24px; overflow: hidden; }
  .xray-img { max-width: 100%; max-height: 480px; object-fit: contain; border-radius: 4px; }
  .footer { border-top: 1px solid #e2e8f0; padding-top: 14px; display: flex; justify-content: space-between; font-size: 12px; color: #64748b; }
  .signature-line { border-bottom: 1px dashed #94a3b8; width: 180px; display: inline-block; margin-left: 8px; }
  @media print { .no-print { display: none; } }
</style></head><body>
  <div class="header">
    <div>${headerBrandHtml}</div>
    <div class="study-meta"><div><strong>Дата:</strong> ${dateStr}</div><div><strong>Исследование:</strong> ${titleText}</div>${measurementsHtml}</div>
  </div>
  <div class="patient-card"><div><strong>Пациент:</strong> ${patientHtml}</div><div><strong>Область:</strong> <span style="color:#0f766e;font-weight:bold;">${toothText}</span></div></div>
  <div class="image-wrapper"><img src="${safeImageUrl}" class="xray-img"${imageStyleAttr} alt="Рентген-снимок"></div>
  <div class="footer"><div>Медицинская карта приёма амбулаторного стоматологического пациента</div><div>Врач: ${doctorHtml ? `<strong>${doctorHtml}</strong> ` : ""}<span class="signature-line"></span></div></div>
</body></html>`;

	DentePrintEngine.printHtml(html, {
		iframeId: "dente-imaging-study-print-iframe",
		title: `Рентген-снимок — ${patientRaw}`,
	});
	showToast("Готовим лист к печати", "info");
}
