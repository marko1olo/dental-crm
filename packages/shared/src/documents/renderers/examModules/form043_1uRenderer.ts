import { escapeHtml, CLINICAL_DOCUMENT_PRINT_STYLES } from "../sharedStyles.js";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "../../../time/clinicTime.js";

export interface OrthodonticCardRenderPayload {
	readonly organization?: { readonly fullName?: string | null; readonly address?: string | null; readonly ogrn?: string | null; readonly inn?: string | null } | undefined;
	readonly clinicLegalName?: string | null | undefined;
	readonly clinic?: { readonly name?: string | null; readonly address?: string | null } | undefined;
	readonly clinicAddress?: string | null | undefined;
	readonly clinicOgrn?: string | null | undefined;
	readonly clinicInn?: string | null | undefined;
	readonly clinicLicenseNumber?: string | null | undefined;
	readonly patient?: {
		readonly medicalCardNumber?: string | null | undefined;
		readonly cardOpenedAt?: string | null | undefined;
		readonly fullName?: string | null | undefined;
		readonly birthDate?: string | null | undefined;
		readonly gender?: string | null | undefined;
		readonly phone?: string | null | undefined;
		readonly address?: string | null | undefined;
	} | undefined;
	readonly medicalCardNumber?: string | null | undefined;
	readonly cardOpenedDate?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly patientBirthDate?: string | null | undefined;
	readonly patientSex?: string | null | undefined;
	readonly patientPhone?: string | null | undefined;
	readonly patientAddress?: string | null | undefined;
	readonly legalRepresentativeFullName?: string | null | undefined;
	readonly treatingOrthodontist?: { readonly fullName?: string | null } | undefined;
	readonly doctor?: { readonly fullName?: string | null } | undefined;
	readonly orthodontistFullName?: string | null | undefined;
	readonly treatmentPlan?: {
		readonly applianceType?: string | null | undefined;
		readonly applianceName?: string | null | undefined;
		readonly diagnosis?: string | null | undefined;
		readonly estimatedDurationMonths?: number | null | undefined;
		readonly treatmentStages?: readonly string[] | string | null | undefined;
		readonly retentionProtocol?: string | null | undefined;
		readonly retentionPlan?: string | null | undefined;
	} | null | undefined;
	readonly appliancePlan?: {
		readonly applianceType?: string | null | undefined;
		readonly applianceName?: string | null | undefined;
		readonly diagnosis?: string | null | undefined;
		readonly estimatedDurationMonths?: number | null | undefined;
		readonly treatmentStages?: readonly string[] | string | null | undefined;
		readonly retentionProtocol?: string | null | undefined;
		readonly retentionPlan?: string | null | undefined;
	} | null | undefined;
	readonly orthodonticDiagnosis?: string | null | undefined;
	readonly morphometry?: {
		readonly faceType?: string | null | undefined;
		readonly facialType?: string | null | undefined;
		readonly profile?: string | null | undefined;
		readonly profileType?: string | null | undefined;
		readonly smileLine?: string | null | undefined;
	} | null | undefined;
	readonly anthropometry?: {
		readonly faceType?: string | null | undefined;
		readonly facialType?: string | null | undefined;
		readonly profile?: string | null | undefined;
		readonly profileType?: string | null | undefined;
		readonly smileLine?: string | null | undefined;
		readonly nasolabialAngleDegrees?: number | null | undefined;
		readonly photoProtocolCompleted?: boolean | null | undefined;
	} | null | undefined;
	readonly cephalometry?: {
		readonly sna?: number | string | null | undefined;
		readonly snaAngle?: number | string | null | undefined;
		readonly snb?: number | string | null | undefined;
		readonly snbAngle?: number | string | null | undefined;
		readonly anb?: number | string | null | undefined;
		readonly anbAngle?: number | string | null | undefined;
		readonly wits?: number | string | null | undefined;
		readonly witsAppraisalMm?: number | string | null | undefined;
		readonly fma?: number | string | null | undefined;
		readonly fmaAngle?: number | string | null | undefined;
	} | null | undefined;
	readonly indices?: {
		readonly tonn?: { readonly ratio?: number | string | null | undefined; readonly interpretation?: string | null | undefined } | null | undefined;
		readonly pont?: { readonly premolarsExpectedWidthMm?: number | string | null | undefined; readonly molarsExpectedWidthMm?: number | string | null | undefined; readonly interpretation?: string | null | undefined } | null | undefined;
		readonly bolton?: { readonly anteriorRatio?: number | string | null | undefined; readonly interpretation?: string | null | undefined } | null | undefined;
	} | null | undefined;
	readonly tonnIndexNotes?: string | null | undefined;
	readonly pontIndexNotes?: string | null | undefined;
	readonly boltonIndexNotes?: string | null | undefined;
	readonly korkhausIndexNotes?: string | null | undefined;
	readonly isClosed?: boolean | undefined;
	readonly status?: string | undefined;
	readonly watermarkText?: string | null | undefined;
	readonly [key: string]: unknown;
}

const FACIAL_TYPE_PRINT_LABELS: Record<string, string> = {
	leptoprosopic: "Лептопрозопический (узкий)",
	mesoprosopic: "Мезопрозопический (гармоничный)",
	euryprosopic: "Эурипрозопический (широкий)",
};

const PROFILE_PRINT_LABELS: Record<string, string> = {
	straight: "Прямой",
	convex: "Выпуклый",
	concave: "Вогнутый",
};

const APPLIANCE_PRINT_LABELS: Record<string, string> = {
	metal_braces_standard: "Металлическая лигатурная брекет-система",
	metal_braces_self_ligating: "Металлическая самолигирующая брекет-система",
	ceramic_braces_aesthetic: "Керамическая эстетическая брекет-система",
	lingual_braces: "Лингвальная брекет-система",
	clear_aligners: "Прозрачные элайнеры (каппы)",
	rapid_palatal_expander_haas: "Несъёмный нёбный расширитель (Haas)",
	functional_twin_block: "Функциональный аппарат Twin Block",
	plate_removable_orthodontic: "Пластиночный съёмный аппарат",
	skeletal_anchorage_miniscrews: "Микроимпланты / скелетный анкораж",
};

function formatMeasure(value: number | string | null | undefined, unit: string): string {
	if (value === null || value === undefined) return "—";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return "—";
		return `${escapeHtml(String(value))}${unit}`;
	}
	const trimmed = value.trim();
	if (!trimmed) return "—";
	return `${escapeHtml(trimmed)}${unit}`;
}

function formatRatioValue(value: number | string | null | undefined, digits: number, suffix = ""): string {
	if (value === null || value === undefined) return "—";
	const parsed = typeof value === "number" ? value : Number(String(value).trim());
	if (!Number.isFinite(parsed) || parsed <= 0) return "—";
	return `${escapeHtml(parsed.toFixed(digits))}${suffix}`;
}

/** 2. Рендерер Формы № 043-1/у — Медицинская карта ортодонтического пациента */
export function renderForm043_1uHtml(payload: OrthodonticCardRenderPayload): string {
	const clinicName = payload.organization?.fullName || payload.clinicLegalName || payload.clinic?.name || "—";
	const clinicAddress = payload.organization?.address || payload.clinicAddress || payload.clinic?.address || "";
	const clinicOgrn = payload.organization?.ogrn || payload.clinicOgrn || "—";
	const clinicInn = payload.organization?.inn || payload.clinicInn || "—";
	const cardNum = payload.patient?.medicalCardNumber || payload.medicalCardNumber || "—";
	const cardOpened = payload.cardOpenedDate || payload.patient?.cardOpenedAt || getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE);
	const patientName = payload.patient?.fullName || payload.patientFullName || "—";
	const patientBirth = payload.patient?.birthDate || payload.patientBirthDate || "—";
	const rawSex = payload.patient?.gender || payload.patientSex || null;
	const patientSex = rawSex === "male" ? "Мужской" : rawSex === "female" ? "Женский" : "—";
	const patientPhone = payload.patient?.phone || payload.patientPhone || "—";
	const patientAddress = payload.patient?.address || payload.patientAddress || "—";
	const doctorName = payload.treatingOrthodontist?.fullName || payload.doctor?.fullName || payload.orthodontistFullName || "—";

	const plan = payload.treatmentPlan || payload.appliancePlan || {};
	const rawAppliance = plan.applianceName || plan.applianceType || null;
	const applianceName = rawAppliance
		? APPLIANCE_PRINT_LABELS[rawAppliance] ?? rawAppliance
		: "Не назначена";

	const morph = payload.morphometry || payload.anthropometry || {};
	const rawFaceType = morph.faceType || morph.facialType || null;
	const faceTypeDisplay = rawFaceType
		? FACIAL_TYPE_PRINT_LABELS[rawFaceType] ?? rawFaceType
		: "—";
	const rawProfile = morph.profile || morph.profileType || null;
	const profileDisplay = rawProfile
		? PROFILE_PRINT_LABELS[rawProfile] ?? rawProfile
		: "—";
	const faceAndProfileDisplay =
		faceTypeDisplay === "—" && profileDisplay === "—"
			? "Не проводилось"
			: `${faceTypeDisplay}, профиль: ${profileDisplay}`;
	const smileLineDisplay = morph.smileLine?.trim() || "—";

	const ceph = payload.cephalometry || {};
	const snaValue = ceph.sna ?? ceph.snaAngle;
	const snbValue = ceph.snb ?? ceph.snbAngle;
	const anbValue = ceph.anb ?? ceph.anbAngle;
	const witsValue = ceph.wits ?? ceph.witsAppraisalMm;
	const fmaValue = ceph.fma ?? ceph.fmaAngle;
	const hasAnySnaSnbAnb =
		(snaValue !== null && snaValue !== undefined && snaValue !== "") ||
		(snbValue !== null && snbValue !== undefined && snbValue !== "") ||
		(anbValue !== null && anbValue !== undefined && anbValue !== "");
	const hasAnyWitsFma =
		(witsValue !== null && witsValue !== undefined && witsValue !== "") ||
		(fmaValue !== null && fmaValue !== undefined && fmaValue !== "");
	const snaSnbAnbDisplay = hasAnySnaSnbAnb
		? `SNA: ${formatMeasure(snaValue, "°")}, SNB: ${formatMeasure(snbValue, "°")}, ANB: ${formatMeasure(anbValue, "°")}`
		: "Не проводилось";
	const witsFmaDisplay = hasAnyWitsFma
		? `Wits: ${formatMeasure(witsValue, " мм")}, FMA: ${formatMeasure(fmaValue, "°")}`
		: "Не проводилось";

	const ind = payload.indices || {};
	const tonnRatioDisplay = formatRatioValue(ind.tonn?.ratio, 2);
	const tonnConclusion = ind.tonn?.interpretation?.trim() || payload.tonnIndexNotes?.trim() || "Не проводилось";

	const pontPremolarExpected = formatMeasure(ind.pont?.premolarsExpectedWidthMm, " мм");
	const pontMolarExpected = formatMeasure(ind.pont?.molarsExpectedWidthMm, " мм");
	const pontNormDisplay =
		pontPremolarExpected !== "—" || pontMolarExpected !== "—"
			? `Премоляры: ${pontPremolarExpected} | Моляры: ${pontMolarExpected}`
			: "SI × 100 / 80 | SI × 100 / 64";
	const pontConclusion = ind.pont?.interpretation?.trim() || payload.pontIndexNotes?.trim() || "Не проводилось";
	const pontCalcDisplay = pontConclusion !== "Не проводилось" ? "См. заключение" : "—";

	const boltonRatioDisplay = formatRatioValue(ind.bolton?.anteriorRatio, 1, "%");
	const boltonConclusion = ind.bolton?.interpretation?.trim() || payload.boltonIndexNotes?.trim() || "Не проводилось";

	const diagnosisDisplay = plan.diagnosis?.trim() || payload.orthodonticDiagnosis?.trim() || "Не указан";
	const durationDisplay =
		typeof plan.estimatedDurationMonths === "number" && Number.isFinite(plan.estimatedDurationMonths) && plan.estimatedDurationMonths > 0
			? `${escapeHtml(String(plan.estimatedDurationMonths))} мес.`
			: "—";
	const rawStages = Array.isArray(plan.treatmentStages)
		? plan.treatmentStages.filter((s) => typeof s === "string" && s.trim().length > 0).join("; ")
		: typeof plan.treatmentStages === "string"
			? plan.treatmentStages.trim()
			: "";
	const stagesDisplay = rawStages || "Не указаны";
	const retentionDisplay = plan.retentionProtocol?.trim() || plan.retentionPlan?.trim() || "Не указан";

	const isClosed = payload.isClosed ?? (payload.status === "signed" || payload.status === "completed");
	const watermark = payload.watermarkText ?? (isClosed ? "ПОДПИСАНО ВРАЧОМ" : "ЧЕРНОВИК — ДЛЯ ПРЕДВАРИТЕЛЬНОГО ОЗНАКОМЛЕНИЯ / БЕЗ ЭЦП");

	return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8"/>
  <title>Карта ортодонтического пациента № ${escapeHtml(cardNum)} (Форма 043-1/у)</title>
  ${CLINICAL_DOCUMENT_PRINT_STYLES}
</head>
<body>
<div class="doc-container" style="position:relative;">
  ${watermark ? `<div class="doc-watermark" aria-hidden="true" style="position:absolute; top:45%; left:50%; transform:translate(-50%, -50%) rotate(-32deg); font-size:52pt; font-weight:900; color:${isClosed ? "rgba(16, 185, 129, 0.05)" : "rgba(15, 23, 42, 0.045)"}; letter-spacing:0.12em; pointer-events:none; z-index:0; white-space:nowrap; user-select:none;">${escapeHtml(watermark)}</div>` : ""}
  <div class="header-grid">
    <div class="clinic-info">
      <div class="clinic-title">${escapeHtml(clinicName)}</div>
      <div>${escapeHtml(clinicAddress)}</div>
      <div>ОГРН: ${escapeHtml(clinicOgrn)} | ИНН: ${escapeHtml(clinicInn)}</div>
    </div>
    <div class="doc-requisites">
      <div class="form-badge">МИНЗДРАВ РОССИИ</div>
      <div>Медицинская документация</div>
      <div><strong>ФОРМА № 043-1/у</strong></div>
      <div>Медицинская карта ортодонтического пациента</div>
    </div>
  </div>

  <div class="doc-title-block">
    <h1 class="doc-main-title">МЕДИЦИНСКАЯ КАРТА ОРТОДОНТИЧЕСКОГО ПАЦИЕНТА № ${escapeHtml(cardNum)}</h1>
    <p class="doc-sub-title">Дата открытия: <strong>${escapeHtml(cardOpened)}</strong> | Врач-ортодонт: <strong>${escapeHtml(doctorName)}</strong></p>
  </div>

  <div class="section-title">1. Паспортные данные пациента</div>
  <table class="data-table">
    <tr>
      <td style="width:20%;"><strong>Пациент:</strong></td>
      <td style="width:45%;"><strong>${escapeHtml(patientName)}</strong></td>
      <td style="width:15%;"><strong>Пол / Д.Р.:</strong></td>
      <td style="width:20%;">${escapeHtml(patientSex)} / ${escapeHtml(patientBirth)}</td>
    </tr>
    <tr>
      <td><strong>Телефон:</strong></td>
      <td>${escapeHtml(patientPhone)}</td>
      <td><strong>Адрес:</strong></td>
      <td>${escapeHtml(patientAddress)}</td>
    </tr>
  </table>

  <div class="section-title">2. Антропометрия лица и цефалометрия (ТРГ)</div>
  <table class="data-table">
    <tr>
      <td style="width:25%;"><strong>Тип лица / Профиль:</strong></td>
      <td>${escapeHtml(faceAndProfileDisplay)}</td>
      <td style="width:20%;"><strong>Линия улыбки:</strong></td>
      <td>${escapeHtml(smileLineDisplay)}</td>
    </tr>
    <tr>
      <td><strong>Углы SNA / SNB / ANB:</strong></td>
      <td>${snaSnbAnbDisplay}</td>
      <td><strong>Wits / FMA:</strong></td>
      <td>${witsFmaDisplay}</td>
    </tr>
  </table>

  <div class="section-title">3. Биометрические индексы гипсовых / цифровых моделей</div>
  <table class="data-table">
    <thead>
      <tr><th>Индекс</th><th>Клиническая норма</th><th>Расчётное значение</th><th>Заключение</th></tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Индекс Тона (SI/Si)</strong></td>
        <td>1.33 (пост.) / 1.30 (мол.)</td>
        <td>${tonnRatioDisplay}</td>
        <td>${escapeHtml(tonnConclusion)}</td>
      </tr>
      <tr>
        <td><strong>Индекс Пона</strong></td>
        <td>${pontNormDisplay}</td>
        <td>${escapeHtml(pontCalcDisplay)}</td>
        <td>${escapeHtml(pontConclusion)}</td>
      </tr>
      <tr>
        <td><strong>Индекс Болтона</strong></td>
        <td>Передний: 77.2% | Полный: 91.3%</td>
        <td>${boltonRatioDisplay !== "—" ? `Передний: ${boltonRatioDisplay}` : "—"}</td>
        <td>${escapeHtml(boltonConclusion)}</td>
      </tr>
    </tbody>
  </table>

  <div class="section-title">4. План аппаратурного лечения и ретенционный протокол</div>
  <table class="data-table">
    <tr>
      <td style="width:25%;"><strong>Клинический диагноз:</strong></td>
      <td colspan="3"><strong>${escapeHtml(diagnosisDisplay)}</strong></td>
    </tr>
    <tr>
      <td><strong>Лечебная аппаратура:</strong></td>
      <td><strong>${escapeHtml(applianceName)}</strong></td>
      <td><strong>Срок лечения:</strong></td>
      <td>${durationDisplay}</td>
    </tr>
    <tr>
      <td><strong>Этапы лечения:</strong></td>
      <td colspan="3">${escapeHtml(stagesDisplay)}</td>
    </tr>
    <tr>
      <td><strong>Ретенционный протокол:</strong></td>
      <td colspan="3">${escapeHtml(retentionDisplay)}</td>
    </tr>
  </table>

  <div class="signature-row" style="margin-top:20px;">
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-caption">Врач-ортодонт: ${escapeHtml(doctorName)} <span class="stamp-seal">М.П.</span></div>
    </div>
    <div class="sig-box">
      <div class="sig-line"></div>
      <div class="sig-caption">Пациент (Заказчик): ${escapeHtml(patientName)}</div>
    </div>
  </div>
</div>
</body>
</html>`;
}
