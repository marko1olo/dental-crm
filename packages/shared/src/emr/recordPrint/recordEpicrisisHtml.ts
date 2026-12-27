import type { ClinicalEpicrisisData, ClinicalPassportData, MedicalRecordPrintConfig } from "./recordDataTypes.js";
import { escapeHtml, formatRecordDateDisplay } from "./recordMathFormatting.js";

function hasRealUkepSignature(
	sig: MedicalRecordPrintConfig["ukepSignature"],
): sig is NonNullable<MedicalRecordPrintConfig["ukepSignature"]> {
	return Boolean(
		sig &&
			sig.certSerial.trim().length > 0 &&
			sig.ownerFullName.trim().length > 0 &&
			sig.validFromDisplay.trim().length > 0 &&
			sig.validToDisplay.trim().length > 0 &&
			sig.issuerName.trim().length > 0,
	);
}

/** Рендерер 5-й секции: Эпикриз, план наблюдения, УКЭП и подписи */
export function renderEpicrisisAndSignaturesHtml(
	epicrisis: ClinicalEpicrisisData,
	passport: ClinicalPassportData,
	generalTreatmentPlan: string,
	cfg: MedicalRecordPrintConfig,
): string {
	const ukepBlockHtml = !cfg.includeUkepStamp
		? ""
		: hasRealUkepSignature(cfg.ukepSignature)
			? `
    <div class="ukep-stamp-card">
      <div style="font-weight:800; letter-spacing:0.02em; margin-bottom:2px;">
        Документ подписан усиленной квалифицированной электронной подписью (УКЭП)
      </div>
      <div>Сертификат: <strong>${escapeHtml(cfg.ukepSignature.certSerial.trim())}</strong> | Владелец: <strong>${escapeHtml(cfg.ukepSignature.ownerFullName.trim())}</strong></div>
      <div>Действителен: с ${escapeHtml(formatRecordDateDisplay(cfg.ukepSignature.validFromDisplay))} по ${escapeHtml(formatRecordDateDisplay(cfg.ukepSignature.validToDisplay))} | УЦ: ${escapeHtml(cfg.ukepSignature.issuerName.trim())}</div>
    </div>
  `
			: `
    <div class="ukep-unsigned-note" style="margin-top:8px; padding:5pt 7pt; border:0.75pt dashed #64748b; border-radius:4px; font-size:8pt; color:#475569; page-break-inside:avoid; break-inside:avoid;">
      Электронная подпись не прикреплена — при необходимости документ подписывается вручную.
    </div>
  `;

	return `
  <!-- Общий план лечения -->
  <div class="section-title">План обследования и комплексного лечения</div>
  <div style="border: 0.5pt solid #94a3b8; padding: 4px 6px; font-size: 7.5pt; line-height: 1.25; background: #ffffff; margin-bottom: 5px;">
    ${escapeHtml(generalTreatmentPlan || "Комплексная санация полости рта согласно клиническим рекомендациям СтАР.")}
  </div>

  <!-- 5. Эпикриз и контрольное наблюдение -->
  <div class="section-title">5. Эпикриз, результаты лечения и план контрольного наблюдения</div>
  <table class="data-table">
    <tr>
      <td style="width:25%;"><strong>Сводка лечения (Эпикриз):</strong></td>
      <td colspan="3">${escapeHtml(epicrisis.treatmentSummary)}</td>
    </tr>
    <tr>
      <td><strong>Исход лечения:</strong></td>
      <td><strong>${escapeHtml(epicrisis.treatmentOutcomeLabel || "Полное выздоровление / стойкая ремиссия")}</strong></td>
      <td style="width:20%;"><strong>Группа контрольного наблюдения:</strong></td>
      <td><strong>${escapeHtml(epicrisis.dispensaryGroupLabel || "Д-I (Практически здоров)")}</strong></td>
    </tr>
    <tr>
      <td><strong>Контрольный осмотр через:</strong></td>
      <td><strong>${epicrisis.plannedRecallIntervalMonths} мес.</strong></td>
      <td><strong>Дата завершения:</strong></td>
      <td>${escapeHtml(formatRecordDateDisplay(epicrisis.dateCompleted || passport.cardOpenedDate))}</td>
    </tr>
    <tr>
      <td><strong>Профилактический план:</strong></td>
      <td colspan="3">${escapeHtml(epicrisis.preventivePlanRecommendations)}</td>
    </tr>
  </table>

  <!-- Электронная цифровая подпись УКЭП / ЕГИСЗ отметка -->
  ${ukepBlockHtml}

  <!-- Блок подписей сторон -->
  <div class="signature-row">
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-caption">
        Лечащий врач: <strong>${escapeHtml(passport.attendingDoctorFullName)}</strong>
        ${cfg.includeDoctorStampSeal ? '<span class="stamp-seal">М.П.</span>' : ""}
      </div>
    </div>
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-caption">
        Пациент: <strong>${escapeHtml(passport.patientFullName)}</strong> (с планом и лечением ознакомлен)
      </div>
    </div>
  </div>`;
}
