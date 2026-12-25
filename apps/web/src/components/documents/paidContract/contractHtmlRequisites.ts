/**
 * paidContract/contractHtmlRequisites.ts
 * Requisites table and signature blocks renderer (Mandate 8b <= 120 lines)
 */

import {
	escapeHtml,
	resolveMinorLegalCapacity,
	sanitizeImageDataUrl,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type { PaidContractData } from "./contractDataTypes";

function joinCleanParts(parts: ReadonlyArray<string | null | undefined>, sep = " · "): string {
	return parts
		.map((part) => (typeof part === "string" ? part.trim() : ""))
		.filter((part) => part.length > 0)
		.join(sep);
}

export function renderContractRequisites(contract: PaidContractData): string {
	const cl = contract.clinic;
	const pt = contract.patient;
	const cust = contract.customer.isDifferentFromPatient ? contract.customer : contract.patient;
	const rep = contract.representative;
	const resolvedTz = resolveClinicTimeZone(contract.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE);
	const capacity = resolveMinorLegalCapacity(
		pt.birthDate,
		resolvedTz,
		contract.contractDate || new Date(),
	);
	const requiresLegalRep = capacity.requiresRepresentativeForContract;
	const showRepBlock = Boolean(rep?.hasRepresentative || rep?.fullName?.trim() || requiresLegalRep);

	const smsDetails = contract.pepSmsDetails || contract.smsSignDetails;
	const isPep =
		(contract.signMethod === "pep_sms" || contract.signMethod === "sms_otp") &&
		smsDetails?.isVerified;

	const safeTouchImg = contract.touchSignatureBase64
		? sanitizeImageDataUrl(contract.touchSignatureBase64)
		: "";

	const verifiedDateFormatted = formatInClinicTz(
		new Date(smsDetails?.verifiedAt || Date.now()),
		resolvedTz,
		"DD.MM.YYYY HH:mm",
	);

	const signatureStamp = isPep
		? `<div class="pep-stamp">
          <strong>ДОКУМЕНТ ПОДПИСАН ПРОСТОЙ ЭЛЕКТРОННОЙ ПОДПИСЬЮ (ПЭП)</strong><br>
          Телефон: <strong>${escapeHtml(smsDetails?.phone)}</strong> · Код: <strong>ВЕРИФИЦИРОВАН</strong><br>
          Дата: ${escapeHtml(verifiedDateFormatted)}
        </div>`
		: contract.signMethod === "paper" || contract.signMethod === "manual"
			? `<div class="sign-underline"></div>
        <div class="paper-sign-stamp">Договор составлен на бумажном носителе. Личная подпись подшита в медицинскую карту.</div>`
			: safeTouchImg
				? `<div class="touch-sign-preview"><img src="${safeTouchImg}" alt="Подпись" style="max-height:48px;" /></div>`
				: `<div class="sign-underline"></div>`;

	const patientPassport =
		pt.passportSeries?.trim() && pt.passportNumber?.trim()
			? `${escapeHtml(pt.passportSeries.trim())} ${escapeHtml(pt.passportNumber.trim())}`
			: "серия _____ № __________";
	const repPassport =
		rep?.passportSeries?.trim() && rep?.passportNumber?.trim()
			? `${escapeHtml(rep.passportSeries.trim())} ${escapeHtml(rep.passportNumber.trim())}`
			: "серия _____ № __________";
	const custPassport =
		cust.passportSeries?.trim() && cust.passportNumber?.trim()
			? `${escapeHtml(cust.passportSeries.trim())} ${escapeHtml(cust.passportNumber.trim())}`
			: "серия _____ № __________";

	const clinicInnKpp = cl.inn?.trim()
		? `ИНН/КПП: ${escapeHtml(cl.inn.trim())}${cl.kpp?.trim() ? ` / ${escapeHtml(cl.kpp.trim())}` : ""}`
		: "";
	const clinicBikCorr = joinCleanParts([
		cl.bik?.trim() ? `БИК: ${escapeHtml(cl.bik.trim())}` : "",
		cl.correspondentAccount?.trim() ? `К/с: ${escapeHtml(cl.correspondentAccount.trim())}` : "",
	]);
	const clinicContacts = joinCleanParts([
		cl.phone?.trim() ? `Тел: ${escapeHtml(cl.phone.trim())}` : "",
		cl.email?.trim() ? `E-mail: ${escapeHtml(cl.email.trim())}` : "",
	]);
	const clinicAccount = (cl.checkingAccount || cl.bankAccount || "").trim();

	return `<div class="requisites-grid print-keep-together">
    <div class="req-col">
      <strong>ИСПОЛНИТЕЛЬ:</strong><br>
      <strong>${escapeHtml(cl.fullName?.trim()) || "«________________________________________»"}</strong><br>
      ${cl.legalAddress?.trim() ? `Юр. адрес: ${escapeHtml(cl.legalAddress.trim())}<br>` : ""}
      ${clinicInnKpp ? `${clinicInnKpp}<br>` : ""}
      ${cl.ogrn?.trim() ? `ОГРН: ${escapeHtml(cl.ogrn.trim())}<br>` : ""}
      ${clinicAccount ? `Р/с: ${escapeHtml(clinicAccount)}<br>` : ""}
      ${cl.bankName?.trim() ? `Банк: ${escapeHtml(cl.bankName.trim())}<br>` : ""}
      ${clinicBikCorr ? `${clinicBikCorr}<br>` : ""}
      ${clinicContacts ? `${clinicContacts}<br>` : ""}
      <div class="sign-block">
        ${escapeHtml(cl.directorTitle?.trim()) || "Уполномоченное лицо"}:<br>
        <div class="sign-underline"></div>
        / ${escapeHtml(cl.directorFullName?.trim()) || "________________________"} /<br>
        М.П. / ЭЦП
      </div>
    </div>
    <div class="req-col">
      <strong>${requiresLegalRep ? "ПАЦИЕНТ (НЕСОВЕРШЕННОЛЕТНИЙ):" : "ПАЦИЕНТ:"}</strong><br>
      <strong>${escapeHtml(pt.fullName?.trim()) || "________________________________________"}</strong><br>
      ${pt.birthDate?.trim() ? `Дата рождения: ${escapeHtml(pt.birthDate.trim())}<br>` : ""}
      ${requiresLegalRep ? "Документ: " : "Паспорт: "}${patientPassport}<br>
      Выдан: ${escapeHtml(pt.passportIssuedBy?.trim()) || "___________________________________"}, ${escapeHtml(pt.passportIssuedDate?.trim()) || "«___» _______ 20__ г."}<br>
      Адрес: ${escapeHtml(pt.registrationAddress?.trim()) || "____________________________________________"}<br>
      ${pt.snils?.trim() ? `СНИЛС: ${escapeHtml(pt.snils.trim())}<br>` : ""}
      ${pt.phone?.trim() ? `Тел: ${escapeHtml(pt.phone.trim())}<br>` : ""}
      ${
				requiresLegalRep
					? `<div class="sign-block">
        Договор заключается законным представителем в интересах несовершеннолетнего пациента (ст. 26, 28 ГК РФ).
      </div>`
					: `<div class="sign-block">
        Подпись Пациента:<br>
        ${signatureStamp}
      </div>`
			}
    </div>
    ${
			showRepBlock
				? `<div class="req-col">
        <strong>ЗАКОННЫЙ ПРЕДСТАВИТЕЛЬ${requiresLegalRep && !contract.customer.isDifferentFromPatient ? " (ЗАКАЗЧИК)" : ""}:</strong><br>
        <strong>${escapeHtml(rep?.fullName?.trim()) || "________________________________________"}</strong><br>
        Основание: ${escapeHtml(rep?.basisDocument?.trim()) || "свидетельство о рождении / документ об опеке ________________"}<br>
        Паспорт: ${repPassport}<br>
        Выдан: ${escapeHtml(rep?.passportIssuedBy?.trim()) || "___________________________________"}, ${escapeHtml(rep?.passportIssuedDate?.trim()) || "«___» _______ 20__ г."}<br>
        Адрес: ${escapeHtml(rep?.registrationAddress?.trim()) || "____________________________________________"}<br>
        ${rep?.phone?.trim() ? `Тел: ${escapeHtml(rep.phone.trim())}<br>` : "Тел: ____________________<br>"}
        <div class="sign-block">
          Подпись Законного представителя:<br>
          ${requiresLegalRep ? signatureStamp : `<div class="sign-underline"></div>`}
        </div>
      </div>`
				: ""
		}
    ${
			contract.customer.isDifferentFromPatient
				? `<div class="req-col">
        <strong>ЗАКАЗЧИК (ПЛАТЕЛЬЩИК):</strong><br>
        <strong>${escapeHtml(cust.fullName?.trim()) || "________________________________________"}</strong><br>
        Паспорт: ${custPassport}<br>
        Выдан: ${escapeHtml(cust.passportIssuedBy?.trim()) || "___________________________________"}, ${escapeHtml(cust.passportIssuedDate?.trim()) || "«___» _______ 20__ г."}<br>
        Адрес: ${escapeHtml(cust.registrationAddress?.trim()) || "____________________________________________"}<br>
        ${cust.phone?.trim() ? `Тел: ${escapeHtml(cust.phone.trim())}<br>` : ""}
        <div class="sign-block">
          Подпись Заказчика (Плательщика):<br>
          <div class="sign-underline"></div>
        </div>
      </div>`
				: ""
		}
  </div>`;
}
