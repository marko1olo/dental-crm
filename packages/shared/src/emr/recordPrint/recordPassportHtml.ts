import { formatPhoneDisplay } from "../../telephony/phoneDisplayFormatters.js";
import type { ClinicRequisitesData, ClinicalPassportData } from "./recordDataTypes.js";
import { escapeHtml, formatPatientAge, formatRecordDateDisplay } from "./recordMathFormatting.js";

/** Рендерер шапки клиники и реквизитов медицинской карты */
export function renderClinicHeaderHtml(clinic: ClinicRequisitesData, formOrderName?: string): string {
	const ogrnInnParts: string[] = [];
	if (clinic.clinicOgrn?.trim()) ogrnInnParts.push(`ОГРН: ${escapeHtml(clinic.clinicOgrn)}`);
	if (clinic.clinicInn?.trim()) ogrnInnParts.push(`ИНН: ${escapeHtml(clinic.clinicInn)}`);
	if (clinic.clinicKpp?.trim()) ogrnInnParts.push(`КПП: ${escapeHtml(clinic.clinicKpp)}`);
	const licenseParts = [
		clinic.licenseNumber?.trim() ? `Лицензия: № ${escapeHtml(clinic.licenseNumber)}` : "",
		clinic.licenseDate?.trim() ? `от ${escapeHtml(clinic.licenseDate)}` : "",
		clinic.licenseIssuer?.trim() ? `(${escapeHtml(clinic.licenseIssuer)})` : "",
	].filter(Boolean);

	const cleanOrderName = formOrderName?.trim() ?? "";
	const showOrderLine =
		cleanOrderName.length > 0 &&
		!/^медицинская карта стоматологического пациента$/i.test(cleanOrderName);

	return `
  <div class="header-grid">
    <div class="clinic-info">
      <div class="clinic-title">${escapeHtml(clinic.clinicLegalName || clinic.clinicName)}</div>
      ${clinic.clinicAddress?.trim() ? `<div>${escapeHtml(clinic.clinicAddress)}</div>` : ""}
      ${ogrnInnParts.length > 0 ? `<div>${ogrnInnParts.join(" · ")}</div>` : ""}
      ${licenseParts.length > 0 ? `<div>${licenseParts.join(" ")}</div>` : ""}
    </div>
    <div class="doc-requisites">
      <div class="form-badge">Медицинская документация</div>
      ${showOrderLine ? `<div>${escapeHtml(cleanOrderName)}</div>` : ""}
    </div>
  </div>`;
}

/** Рендерер заголовка документа и статуса подписания */
export function renderCardTitleBlockHtml(
	passport: ClinicalPassportData,
	isDocDraft: boolean,
	revisionCount = 0,
	hideInlineDraftBadge = false,
): string {
	const statusBadge = hideInlineDraftBadge
		? ""
		: isDocDraft
			? '<span style="display:inline-block; border: 1pt dashed #d97706; background: #fffbeb; color: #b45309; font-weight: 700; font-size: 9pt; padding: 2pt 6pt; border-radius: 3pt;">Черновик · приём открыт</span>'
			: revisionCount > 0
				? `<span style="display:inline-block; border: 1pt solid #059669; background: #ecfdf5; color: #065f46; font-weight: 700; font-size: 9pt; padding: 2pt 6pt; border-radius: 3pt;">Исправленному верить (редакция ${revisionCount + 1})</span>`
				: '<span style="display:inline-block; border: 1pt solid #059669; background: #ecfdf5; color: #065f46; font-weight: 700; font-size: 9pt; padding: 2pt 6pt; border-radius: 3pt;">Подписано врачом</span>';

	const cardNum = passport.medicalCardNumber?.trim();
	const titleText = cardNum
		? `Медицинская карта стоматологического пациента № ${escapeHtml(cardNum)}`
		: "Медицинская карта стоматологического пациента";
	const metaParts: string[] = [];
	const formattedOpenedDate = formatRecordDateDisplay(passport.cardOpenedDate);
	if (formattedOpenedDate) {
		metaParts.push(`Дата заведения карты: <strong>${escapeHtml(formattedOpenedDate)}</strong>`);
	}
	if (passport.attendingDoctorFullName?.trim()) {
		const spec = passport.attendingDoctorSpecialty?.trim()
			? ` (${escapeHtml(passport.attendingDoctorSpecialty)})`
			: "";
		metaParts.push(`Лечащий врач: <strong>${escapeHtml(passport.attendingDoctorFullName)}</strong>${spec}`);
	}

	return `
  <div class="doc-title-block">
    <h1 class="doc-main-title">${titleText}</h1>
    ${statusBadge ? `<div style="margin: 4px 0 2px 0;">${statusBadge}</div>` : ""}
    ${metaParts.length > 0 ? `<p class="doc-sub-title">${metaParts.join(" · ")}</p>` : ""}
  </div>`;
}

/** Рендерер 1-й секции: Паспортная часть */
export function renderPassportSectionHtml(passport: ClinicalPassportData): string {
	const ageFormatted = formatPatientAge(passport.patientBirthDate, passport.cardOpenedDate);
	const sexLabel =
		passport.patientSex === "male"
			? "Мужской"
			: passport.patientSex === "female"
				? "Женский"
				: "Пол не указан";
	const formattedBirthDate = formatRecordDateDisplay(passport.patientBirthDate);
	const birthSuffix = formattedBirthDate ? ` (${escapeHtml(formattedBirthDate)})` : "";
	const diagnosisText = passport.primaryDiagnosisText?.trim() || "Не указан";
	const icd10Badge = passport.primaryDiagnosisIcd10?.trim()
		? `<span style="background:#f1f5f9; border:0.5pt solid #cbd5e1; padding:1px 4px; border-radius:3px; font-weight:bold; font-size:8.5pt; margin-left:4px;">МКБ-10: ${escapeHtml(passport.primaryDiagnosisIcd10)}</span>`
		: "";

	const formattedPhone = formatPhoneDisplay(passport.patientPhone);

	return `
  <div class="section-title">1. Паспортная часть</div>
  <table class="data-table">
    <tr>
      <td class="emr-col-20"><strong>Пациент:</strong></td>
      <td class="emr-col-45"><strong>${escapeHtml(passport.patientFullName || "—")}</strong></td>
      <td class="emr-col-15"><strong>Пол / Возраст:</strong></td>
      <td class="emr-col-20">${sexLabel} / ${escapeHtml(ageFormatted)}${birthSuffix}</td>
    </tr>
    <tr>
      <td><strong>Паспорт:</strong></td>
      <td>${escapeHtml(passport.patientIdentityDocument || "Паспорт гражданина РФ")}</td>
      <td><strong>СНИЛС:</strong></td>
      <td>${escapeHtml(passport.patientSnils || "—")}</td>
    </tr>
    <tr>
      <td><strong>Полис ОМС / ДМС:</strong></td>
      <td>${escapeHtml(passport.patientInsurancePolicy || "—")} ${passport.patientInsuranceCompany ? `(${escapeHtml(passport.patientInsuranceCompany)})` : ""}</td>
      <td><strong>Телефон:</strong></td>
      <td>${escapeHtml(formattedPhone)}</td>
    </tr>
    <tr>
      <td><strong>Адрес регистрации:</strong></td>
      <td colspan="3">${escapeHtml(passport.patientAddressRegistration || "—")} ${passport.patientAddressResidence ? `(Проживание: ${escapeHtml(passport.patientAddressResidence)})` : ""}</td>
    </tr>
    <tr>
      <td><strong>Диагноз при обращении:</strong></td>
      <td colspan="3">
        <strong style="color:#0369a1;">${escapeHtml(diagnosisText)}</strong>
        ${icd10Badge}
      </td>
    </tr>
  </table>`;
}
