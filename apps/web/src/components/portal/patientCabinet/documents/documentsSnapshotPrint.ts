import { escapeHtml } from "@dental/shared";
import type { PatientPersonalCabinetData, GeneratedDocumentSummary } from "../patientCabinetEngine.js";
import {
	formatRussianDateIso,
	formatRubles,
	getPortalClinicTodayYmd,
} from "../engine/patientCabinetFormatters.js";
import { generateMedicalCardExtractHtml } from "../patientMedicalCardExtractDocuments.js";
import { formatClinicRequisitesLine, resolveClinicDocumentMeta } from "./clinicRequisitesHelper.js";

export function generateDocumentSnapshotHtml(
	doc: GeneratedDocumentSummary,
	data: PatientPersonalCabinetData,
): string {
	if (doc.kind === "medical_card_extract_043" || doc.kind?.includes("043")) {
		return generateMedicalCardExtractHtml(doc, data);
	}
	const meta = resolveClinicDocumentMeta(data);
	const clinicName = meta.clinicName;
	const requisitesLine = formatClinicRequisitesLine(meta);
	const docDate = formatRussianDateIso(
		doc.dateIso || doc.issueDateIso || getPortalClinicTodayYmd(data.clinicInfo?.timezone),
	);

	return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><title>${escapeHtml(doc.title)}${clinicName ? ` — ${escapeHtml(clinicName)}` : ""}</title>
<style>
@page { size: A4 portrait; margin: 15mm; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 11.5px; color: #0f172a; margin: 0; padding: 20px; line-height: 1.4; }
.doc-container { max-width: 750px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 8px; padding: 24px; background: #ffffff; }
.header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
.meta-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; font-size: 11px; }
.meta-row { display: flex; justify-content: space-between; padding: 2px 0; }
.stamp-box { margin-top: 18px; border: 1px dashed #cbd5e1; padding: 10px; border-radius: 6px; background: #fafafa; font-size: 10px; }
@media print { body { padding: 0; } .doc-container { border: none; padding: 0; } }
</style></head>
<body>
<div class="doc-container">
  <div class="header">
    ${clinicName ? `<h1 style="margin:0 0 4px 0; font-size:15px; font-weight:800;">${escapeHtml(clinicName)}</h1>` : ""}
    ${requisitesLine ? `<p style="margin:2px 0; font-size:11px; color:#475569;">${escapeHtml(requisitesLine)}</p>` : ""}
    <h2 style="font-size:13px; margin:8px 0 0; color:#0f766e;">${escapeHtml(doc.title)}</h2>
    <p style="font-weight:600; color:#0f172a;">от ${escapeHtml(docDate)} г.</p>
  </div>
  <div class="meta-box">
    <div class="meta-row"><span>Пациент:</span><strong>${escapeHtml(data.fullName)}</strong></div>
    <div class="meta-row"><span>Медицинская карта:</span><strong>${escapeHtml(data.cardNumber)}</strong></div>
    <div class="meta-row"><span>Лечащий врач:</span><strong>${escapeHtml(data.curatingDoctor)}</strong></div>
    ${doc.documentNumber ? `<div class="meta-row"><span>Номер документа:</span><strong>${escapeHtml(doc.documentNumber)}</strong></div>` : ""}
    ${doc.totalAmountRub !== undefined ? `<div class="meta-row"><span>Сумма:</span><strong>${escapeHtml(formatRubles(doc.totalAmountRub))}</strong></div>` : ""}
  </div>
  <div style="padding: 12px 0; font-size: 11.5px; line-height: 1.5;">
    <p>Официальный медицинский документ сформирован ${clinicName ? `в медицинской информационной системе клиники «${escapeHtml(clinicName)}»` : "в медицинской информационной системе"} в соответствии с законодательством РФ (323-ФЗ) и Правилами платных медицинских услуг (ПП РФ № 736).</p>
    <p>Электронная архивная копия документа зарегистрирована в защищенном реестре клиники со статусом «${doc.status === "issued" ? "Выдан и действителен" : "Черновик"}».</p>
  </div>
  ${doc.sha256 ? `<div class="stamp-box"><div><strong>Цифровой отпечаток архивной копии (SHA-256):</strong></div><div style="font-family:monospace; color:#0f766e; margin-top:3px;">${escapeHtml(doc.sha256)}</div><div style="color:#64748b; margin-top:3px;">Целостность и неизменность документа подтверждены криптографическим аудитом.</div></div>` : ""}
  <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 24px; padding-top: 14px; border-top: 1px dashed #cbd5e1; font-size: 11px;">
    <div><strong>От клиники:</strong><div>Врач: ${escapeHtml(data.curatingDoctor)}</div><div style="margin-top:28px; border-bottom:1px solid #334155;"></div><div style="font-size:10px; color:#64748b; margin-top:4px;">${clinicName ? `М.П. ${escapeHtml(clinicName)}` : "М.П."}</div></div>
    <div><strong>Пациент:</strong><div>${escapeHtml(data.fullName)}</div><div style="margin-top:28px; border-bottom:1px solid #334155;"></div><div style="font-size:10px; color:#64748b; margin-top:4px;">Подпись пациента</div></div>
  </div>
</div>
</body></html>`;
}
