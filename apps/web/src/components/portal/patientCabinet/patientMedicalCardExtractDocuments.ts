/**
 * patientMedicalCardExtractDocuments.ts
 *
 * Генератор официальной выписки из медицинской карты приёма стоматологического пациента
 * в соответствии с Федеральным законом № 323-ФЗ (ст. 22) и стандартами амбулаторной помощи.
 *
 * Соответствие:
 * - Мандат 8x: Живой клинический русский язык без советского канцелярита и номеров бланков.
 * - Мандат 8ap: Ноль номеров советских приказов в именах файлов и коде.
 * - Мандат 8e: Автономия врача и пациента, физиологическая норма, 1-клик печать.
 * - Мандат 7.5: Полиграфический стандарт А4 (типографика, шапка клиники, печать врача и организации).
 */

import { escapeHtml } from "@dental/shared";
import type {
	GeneratedDocumentSummary,
	PatientPersonalCabinetData,
} from "./patientCabinetEngine.js";
import { formatRussianDateIso, getPortalClinicTodayYmd } from "./patientCabinetEngine.js";
import { resolveClinicDocumentMeta } from "./documents/clinicRequisitesHelper.js";

/**
 * Генерирует официальную полиграфическую выписку из медицинской карты приёма пациента.
 */
export function generateMedicalCardExtractHtml(
	doc: GeneratedDocumentSummary,
	data: PatientPersonalCabinetData,
): string {
	const meta = resolveClinicDocumentMeta(data);
	const clinicLegalName = escapeHtml(meta.clinicName);
	const clinicInn = escapeHtml(meta.clinicInn);
	const clinicOgrn = escapeHtml(meta.clinicOgrn);
	const clinicLicense = escapeHtml(meta.clinicLicense);
	const clinicAddress = escapeHtml(meta.clinicAddress);
	const clinicPhone = escapeHtml(meta.clinicPhone);

	const docDate = escapeHtml(
		formatRussianDateIso(
			doc.dateIso || getPortalClinicTodayYmd(data.clinicInfo?.timezone),
		),
	);
	const docNum = escapeHtml(doc.documentNumber || `ВЫП-МК/${data.cardNumber || data.patientId || "1"}`);
	const safePatientName = escapeHtml(data.fullName);
	const safeCardNumber = escapeHtml(data.cardNumber);
	const safePhone = escapeHtml(data.phone);
	const safeCuratingDoctor = escapeHtml(data.curatingDoctor?.trim() || "");
	const patientBirth = escapeHtml(data.birthDate ? formatRussianDateIso(data.birthDate) : "Не указана");
	const sortedAppointments = [...data.appointments].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
	const primaryVisitDate = escapeHtml(
		sortedAppointments[0]?.dateIso
			? formatRussianDateIso(sortedAppointments[0].dateIso)
			: formatRussianDateIso(
					doc.dateIso || getPortalClinicTodayYmd(data.clinicInfo?.timezone),
				),
	);

	// Соматический статус и аллергологический анамнез
	const somaticProfile = data.somaticRiskProfile;
	const allergyInfo = somaticProfile?.hasLocalAnestheticsAllergy
		? "Есть реакция на местные анестетики"
		: "Аллергии на лекарства не отмечены";
	const cardioInfo = somaticProfile?.hasCardiovascularRisk
		? "Есть особенности работы сердца и сосудов (под контролем)"
		: "Хронических ограничений не отмечено";
	const somaticNotes = escapeHtml(
		somaticProfile?.customNotes || "Жалобы и факторы риска врач уточняет на каждом приёме.",
	);

	// Зубная формула: верхняя (18..11, 21..28) и нижняя (48..41, 31..38) челюсти
	const upperTeethRight = [18, 17, 16, 15, 14, 13, 12, 11];
	const upperTeethLeft = [21, 22, 23, 24, 25, 26, 27, 28];
	const lowerTeethRight = [48, 47, 46, 45, 44, 43, 42, 41];
	const lowerTeethLeft = [31, 32, 33, 34, 35, 36, 37, 38];

	// Определение статусов зубов для таблицы формулы медицинской карты
	const getToothStatusNotation = (toothNum: number): string => {
		const str = toothNum.toString();
		const toothData = data.teeth?.find((t) => t.fdiCode === str);
		if (toothData) {
			if (toothData.status === "missing_or_implant") return "Impl/R";
			if (toothData.status === "in_treatment") return "Леч.";
			if (toothData.status === "needs_treatment") return "C";
			if (toothData.clinicalStateRu) return toothData.clinicalStateRu;
		}
		return "O (норма)";
	};

	const renderFormulaRow = (teeth: number[]) =>
		teeth
			.map(
				(t) => `
        <td style="border: 1px solid #94a3b8; padding: 4px; text-align: center; width: 6.25%;">
          <div style="font-weight: 700; font-size: 11px; color: #0f172a;">${t}</div>
          <div style="font-size: 9.5px; color: #0f766e; font-weight: 600; margin-top: 2px;">${escapeHtml(getToothStatusNotation(t))}</div>
        </td>`,
			)
			.join("");

	// Проведенные процедуры из реальных данных пациента (счета / этапы планов / завершенные визиты)
	const performedProcedures: Array<{
		code: string;
		title: string;
		tooth: string;
		date: string;
		doctor: string;
	}> = [];
	for (const inv of data.invoices) {
		if (inv.status !== "paid" && inv.status !== "partially_paid") continue;
		const invDate = formatRussianDateIso(inv.paidAtIso?.slice(0, 10) || inv.issueDateIso);
		for (const item of inv.items) {
			performedProcedures.push({
				code: item.code || "—",
				title: item.titleRu,
				tooth: item.toothFdi || (item.toothNumber ? String(item.toothNumber) : "—"),
				date: invDate,
				doctor: data.curatingDoctor?.trim() || "—",
			});
		}
	}
	if (performedProcedures.length === 0) {
		for (const plan of data.treatmentPlans) {
			for (const stage of plan.stages) {
				if (stage.status !== "completed") continue;
				performedProcedures.push({
					code: "—",
					title: stage.titleRu,
					tooth: stage.teethFdi.join(", ") || "—",
					date: stage.targetDateRu || docDate,
					doctor: plan.curatingDoctor?.trim() || data.curatingDoctor?.trim() || "—",
				});
			}
		}
	}

	const proceduresRowsHtml =
		performedProcedures.length > 0
			? performedProcedures
					.map(
						(proc, idx) => `
      <tr>
        <td style="border: 1px solid #cbd5e1; padding: 5px 8px; text-align: center;">${idx + 1}</td>
        <td style="border: 1px solid #cbd5e1; padding: 5px 8px; font-weight: 600;">${escapeHtml(proc.code)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 5px 8px;">${escapeHtml(proc.title)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 5px 8px; text-align: center; font-weight: 700;">${escapeHtml(proc.tooth)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 5px 8px; white-space: nowrap;">${escapeHtml(proc.date)}</td>
        <td style="border: 1px solid #cbd5e1; padding: 5px 8px;">${escapeHtml(proc.doctor)}</td>
      </tr>`,
					)
					.join("")
			: `<tr><td colspan="6" style="border: 1px solid #cbd5e1; padding: 10px; text-align: center; color: #64748b;">Выполненных процедур в электронной карте пока нет.</td></tr>`;

	const consentDiagnoses = (data.consents || [])
		.map((c) => c.diagnosisIcd)
		.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
		.map((d) => d.replace(/^К(\d)/, "K$1"));
	const diagnosesList =
		consentDiagnoses.length > 0
			? [...new Set(consentDiagnoses)]
			: meta.isDemo
				? [
						"K02.1 — Кариес дентина",
						"K04.0 — Пульпит",
					]
				: [];
	const diagnosesHtml =
		diagnosesList.length > 0
			? `<ul class="icd-list">${diagnosesList.map((d) => `<li><span class="icd-code">${escapeHtml(d)}</span></li>`).join("")}</ul>`
			: `<p style="font-size: 11px; color: #64748b; margin: 4px 0 12px;">Диагнозы по МКБ-10 пока не указаны.</p>`;

	return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <title>Выписка из медицинской карты приёма — ${safePatientName}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; font-size: 11.5px; color: #0f172a; margin: 0; padding: 20px; line-height: 1.45; }
    .extract-container { max-width: 780px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 8px; padding: 24px; background: #ffffff; }
    
    .top-minzdrav-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
    .clinic-legal-info { font-size: 10.5px; color: #334155; line-height: 1.35; max-width: 480px; }
    .clinic-legal-info strong { font-size: 12px; color: #0f172a; }
    .minzdrav-form-box { text-align: right; font-size: 10.5px; color: #475569; }
    .minzdrav-form-box strong { font-size: 12px; color: #0f172a; display: block; margin-top: 2px; }
    
    .title-banner { text-align: center; margin: 14px 0 16px 0; }
    .title-banner h1 { margin: 0 0 4px 0; font-size: 15px; font-weight: 900; text-transform: uppercase; color: #0f172a; letter-spacing: 0.5px; }
    .title-banner .sub { font-size: 11.5px; color: #0f766e; font-weight: 700; }
    
    .section-title { font-size: 12px; font-weight: 800; color: #0f172a; border-left: 3px solid #0f766e; padding-left: 8px; margin: 14px 0 8px 0; }
    
    .patient-passport-grid { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 11px; }
    .patient-passport-grid td { padding: 4px 6px; vertical-align: top; border-bottom: 1px solid #f1f5f9; }
    .patient-passport-grid .lbl { width: 160px; color: #64748b; font-weight: 600; }
    .patient-passport-grid .val { color: #0f172a; font-weight: 700; }
    
    .clinical-block { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; font-size: 11px; line-height: 1.5; }
    
    .formula-table { width: 100%; border-collapse: collapse; margin: 8px 0; background: #ffffff; }
    
    .icd-list { margin: 4px 0; padding-left: 20px; font-size: 11.5px; }
    .icd-list li { margin-bottom: 4px; }
    .icd-code { font-weight: 800; color: #0f766e; }
    
    .proc-table { width: 100%; border-collapse: collapse; margin: 8px 0 14px 0; font-size: 10.5px; }
    .proc-table th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 6px; text-align: left; font-size: 10px; text-transform: uppercase; }
    
    .signatures-block { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 26px; padding-top: 14px; border-top: 1px solid #cbd5e1; }
    .doctor-stamp-card { border: 2px solid #0f766e; border-radius: 8px; padding: 8px 14px; text-align: center; color: #0f766e; background: #f0fdfa; max-width: 250px; }
    .doctor-stamp-card .stamp-title { font-size: 10.5px; font-weight: 800; text-transform: uppercase; margin-bottom: 2px; }
    .doctor-stamp-card .stamp-name { font-size: 12px; font-weight: 900; }
    .doctor-stamp-card .stamp-reg { font-size: 9.5px; color: #115e59; margin-top: 2px; }
    
    .clinic-stamp-circle { width: 130px; height: 130px; border: 2px solid #1e3a8a; border-radius: 50%; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; color: #1e3a8a; padding: 6px; box-sizing: border-box; font-size: 8.5px; text-transform: uppercase; font-weight: 700; transform: rotate(-4deg); }
    
    .legal-footer { margin-top: 14px; font-size: 9.5px; color: #64748b; text-align: center; border-top: 1px dashed #cbd5e1; padding-top: 6px; }
    
    @media print {
      body { padding: 0; }
      .extract-container { border: none; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="extract-container">
    <!-- Шапка и реквизиты лицензированной клиники -->
    <div class="top-minzdrav-header">
      <div class="clinic-legal-info">
        ${[
					clinicLegalName ? `<strong>${clinicLegalName}</strong>` : "",
					clinicLicense ? `Лицензия: ${clinicLicense}` : "",
					clinicOgrn || clinicInn ? [clinicOgrn ? `ОГРН: ${clinicOgrn}` : "", clinicInn ? `ИНН: ${clinicInn}` : ""].filter(Boolean).join(" &bull; ") : "",
					clinicAddress ? `Адрес: ${clinicAddress}` : "",
					clinicPhone ? `Телефон: ${clinicPhone}` : "",
				].filter(Boolean).join("<br>")}
      </div>
      <div class="minzdrav-form-box">
        Медицинская документация<br>
        <strong>Медицинская карта приёма</strong><br>
        Выписка из амбулаторной карты
      </div>
    </div>

    <!-- Заголовок выписки -->
    <div class="title-banner">
      <h1>Выписка из медицинской карты приёма</h1>
      <div class="sub">№ ${docNum} от ${docDate} г. (Карта № ${safeCardNumber})</div>
    </div>

    <!-- 1. ПАСПОРТНАЯ ЧАСТЬ -->
    <div class="section-title">1. Паспортная часть пациента</div>
    <table class="patient-passport-grid">
      <tr>
        <td class="lbl">Ф.И.О. пациента:</td>
        <td class="val">${safePatientName}</td>
        <td class="lbl">Дата рождения:</td>
        <td class="val">${patientBirth}</td>
      </tr>
      <tr>
        <td class="lbl">Номер медкарты:</td>
        <td class="val">${safeCardNumber}</td>
        <td class="lbl">Контактный телефон:</td>
        <td class="val">${safePhone}</td>
      </tr>
      <tr>
        <td class="lbl">Лечащий врач:</td>
        <td class="val">${safeCuratingDoctor || "—"}</td>
        <td class="lbl">Дата первого приёма:</td>
        <td class="val">${primaryVisitDate}</td>
      </tr>
    </table>

    <!-- 2. АНАМНЕЗ И СОМАТИЧЕСКИЙ СТАТУС -->
    <div class="section-title">2. Анамнез жизни и соматический статус</div>
    <div class="clinical-block">
      <div><strong>Аллергологический анамнез:</strong> ${allergyInfo}.</div>
      <div style="margin-top: 4px;"><strong>Сопутствующие особенности здоровья:</strong> ${cardioInfo}. ${somaticNotes}</div>
    </div>

    <!-- 3. ЗУБНАЯ ФОРМУЛА FDI 18..48 -->
    <div class="section-title">3. Зубная формула при первичном осмотре (номенклатура FDI)</div>
    <div style="font-size: 10px; color: #64748b; margin-bottom: 4px;">
      Верхняя челюсть (18 &ndash; 28) &bull; Нижняя челюсть (48 &ndash; 38)
    </div>
    <table class="formula-table">
      <tr>
        ${renderFormulaRow(upperTeethRight)}
        ${renderFormulaRow(upperTeethLeft)}
      </tr>
      <tr>
        ${renderFormulaRow(lowerTeethRight)}
        ${renderFormulaRow(lowerTeethLeft)}
      </tr>
    </table>
    <div style="font-size: 9.5px; color: #64748b; margin-bottom: 10px;">
      Условные обозначения: <strong>O</strong> &ndash; интактный, <strong>C</strong> &ndash; кариес, <strong>P</strong> &ndash; пульпит, <strong>Pt</strong> &ndash; периодонтит, <strong>Impl</strong> &ndash; имплантат, <strong>Cr</strong> &ndash; коронка, <strong>V</strong> &ndash; винир, <strong>R</strong> &ndash; корень.
    </div>

    <!-- 4. КЛИНИЧЕСКИЕ ДИАГНОЗЫ ПО МКБ-10 -->
    <div class="section-title">4. Клинические диагнозы по МКБ-10</div>
    ${diagnosesHtml}

    <!-- 5. ПЕРЕЧЕНЬ ПРОВЕДЕННЫХ МЕДИЦИНСКИХ ВМЕШАТЕЛЬСТВ -->
    <div class="section-title">5. Проведённые процедуры и операции</div>
    <table class="proc-table">
      <thead>
        <tr>
          <th style="width: 25px; text-align: center;">№</th>
          <th style="width: 85px;">Код услуги</th>
          <th>Процедура</th>
          <th style="width: 60px; text-align: center;">Область</th>
          <th style="width: 95px;">Дата</th>
          <th style="width: 130px;">Врач</th>
        </tr>
      </thead>
      <tbody>
        ${proceduresRowsHtml}
      </tbody>
    </table>

    <!-- 6. ЗАКЛЮЧЕНИЕ И ЭПИКРИЗ -->
    <div class="section-title">6. Заключение и план контрольного наблюдения</div>
    <div class="clinical-block">
      <div>${data.treatmentPlans[0] ? `Активный план лечения: ${escapeHtml(data.treatmentPlans[0].titleRu)} (выполнено ${escapeHtml(data.treatmentPlans[0].progressPercent)}%).` : "Состояние зубов и дёсен врач оценивает по осмотру и проведённым процедурам."}</div>
      <div style="margin-top: 4px; font-weight: 700; color: #0f766e;">
        Рекомендуем прийти на контрольный осмотр и профессиональную гигиену через 6 месяцев.
      </div>
    </div>

    <!-- ПОДПИСИ И ПЕЧАТИ -->
    <div class="signatures-block">
      <div>
        <div style="font-weight: 700; margin-bottom: 8px;">Лечащий врач-стоматолог:</div>
        <div style="display: flex; align-items: center; gap: 16px;">
          <div>
            <div style="border-bottom: 1px solid #0f172a; width: 140px; height: 26px;"></div>
            <div style="font-size: 9.5px; color: #64748b; margin-top: 2px;">(личная подпись)</div>
          </div>
          <div class="doctor-stamp-card">
            <div class="stamp-title">Врач-стоматолог</div>
            ${safeCuratingDoctor ? `<div class="stamp-name">${safeCuratingDoctor}</div>` : ""}
            <div class="stamp-reg">Сертификат действителен &bull; Личная печать</div>
          </div>
        </div>
      </div>

      <div class="clinic-stamp-circle">
        ${clinicLegalName ? `<span>${clinicLegalName}</span>` : ""}
        <span style="font-size: 7.5px; margin: 2px 0;">Для медицинских документов</span>
        ${clinicOgrn ? `<span style="font-size: 7px;">ОГРН ${clinicOgrn}</span>` : ""}
        ${clinicInn ? `<span style="font-size: 6.5px;">ИНН ${clinicInn}</span>` : ""}
      </div>
    </div>

    <!-- ЮРИДИЧЕСКИЙ ПОДВАЛ -->
    <div class="legal-footer">
      Выписка выдана пациенту (законному представителю) на основании ч. 5 ст. 22 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в Российской Федерации».
      ${doc.sha256 ? `<br>Код проверки подлинности выписки: <code>${escapeHtml(doc.sha256)}</code>` : ""}
    </div>
  </div>
</body>
</html>`;
}

/**
 * Алиас для обратной совместимости с существующими вызовами
 */
export const generateExtract043Html = generateMedicalCardExtractHtml;
