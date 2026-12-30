/**
 * paidContract/contractHtmlGenerator.ts
 * Assembles full A4 HTML for Decree 736 contract (Mandate 8b <= 120 lines)
 */

import {
	escapeHtml,
	resolveMinorLegalCapacity,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { formatKopecksToRubAndKop } from "./money";
import type { PaidContractData } from "./contractDataTypes";
import { getContractPrintStyles } from "./contractPrintStyles";
import { renderContractServicesTable } from "./contractHtmlServices";
import { renderContractRequisites } from "./contractHtmlRequisites";

function joinNonEmpty(parts: ReadonlyArray<string | null | undefined>, sep = " · "): string {
	return parts
		.map((part) => (typeof part === "string" ? part.trim() : ""))
		.filter((part) => part.length > 0)
		.join(sep);
}

export function generatePaidContractHtml(contract: PaidContractData): string {
	const hasCost = typeof contract.totalAmountKopecks === "number" && contract.totalAmountKopecks > 0;
	const moneyInfo = formatKopecksToRubAndKop(contract.totalAmountKopecks || 0);
	const cl = contract.clinic;
	const pt = contract.patient;
	const capacity = resolveMinorLegalCapacity(
		pt.birthDate,
		contract.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE,
		contract.contractDate || new Date(),
	);
	const requiresLegalRep = capacity.requiresRepresentativeForContract;
	const hasExplicitRep = Boolean(contract.representative?.hasRepresentative || contract.representative?.fullName?.trim());
	const hasRep = hasExplicitRep || requiresLegalRep;
	const cust = contract.customer.isDifferentFromPatient ? contract.customer : contract.patient;

	const clinicSubLine = joinNonEmpty([
		cl.actualAddress ? escapeHtml(cl.actualAddress) : "",
		cl.phone ? `Тел: ${escapeHtml(cl.phone)}` : "",
		cl.inn ? `ИНН: ${escapeHtml(cl.inn)}` : "",
		cl.ogrn ? `ОГРН: ${escapeHtml(cl.ogrn)}` : "",
	]);
	const licenseLine = cl.licenseNumber?.trim()
		? `Лицензия: № ${escapeHtml(cl.licenseNumber.trim())}${cl.licenseIssuer?.trim() ? ` (${escapeHtml(cl.licenseIssuer.trim())})` : ""}`
		: "";
	const clinicShortSuffix = cl.shortName?.trim() ? ` (${escapeHtml(cl.shortName.trim())})` : "";
	const directorPhrase = joinNonEmpty([
		cl.directorTitle ? escapeHtml(cl.directorTitle) : "",
		cl.directorFullName ? escapeHtml(cl.directorFullName) : "",
	], " ") || "уполномоченного лица";

	const repNameHtml = escapeHtml(contract.representative?.fullName?.trim()) || "________________________________________";
	const ptNameHtml = escapeHtml(pt.fullName?.trim()) || "________________________________________________";
	const custNameHtml = escapeHtml(cust.fullName?.trim()) || "________________________________________________";

	const secondPartyHtml =
		requiresLegalRep && !contract.customer.isDifferentFromPatient
			? `законный представитель <strong>${repNameHtml}</strong>, действующий(ая) в качестве <strong>«Заказчика»</strong> в интересах несовершеннолетнего Пациента <strong>${ptNameHtml}</strong>`
			: contract.customer.isDifferentFromPatient
				? `<strong>${custNameHtml}</strong>, именуемый(ая) «Заказчик», в интересах Пациента <strong>${ptNameHtml}</strong>${hasRep ? `, с участием законного представителя <strong>${repNameHtml}</strong>` : ""}`
				: `<strong>${custNameHtml}</strong>, именуемый(ая) «Пациент» (Заказчик)${hasRep ? `, в лице представителя <strong>${repNameHtml}</strong>` : ""}`;

	const contractNumberText = contract.contractNumber.trim();
	const contractNumberTitleHtml = contractNumberText ? `№ ${escapeHtml(contractNumberText)}` : "№ ____________";

	return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Договор ${contractNumberTitleHtml} на оказание платных медицинских услуг</title>
<style>${getContractPrintStyles()}</style>
</head>
<body>
<div class="contract-sheet">
  <table class="header-table">
    <tr>
      <td>
        <div class="clinic-name">${escapeHtml(cl.fullName) || "«________________________________________»"}</div>
        ${clinicSubLine ? `<div class="clinic-sub">${clinicSubLine}</div>` : ""}
        ${licenseLine ? `<div class="clinic-sub">${licenseLine}</div>` : ""}
      </td>
      <td class="law-tag">В соответствии с Постановлением Правительства РФ<br>от 11.05.2023 № 736 и ст. 84 ФЗ № 323-ФЗ</td>
    </tr>
  </table>

  <div class="contract-title">ДОГОВОР ${contractNumberTitleHtml}</div>
  <div class="contract-subtitle">на оказание платных медицинских стоматологических услуг</div>

  <div class="city-date-row">
    <div>${escapeHtml(contract.city) || "г. ____________"}</div>
    <div>«${escapeHtml(contract.contractDate)}» г.</div>
  </div>

  <p><strong>${escapeHtml(cl.fullName) || "«________________________________________»"}</strong>${clinicShortSuffix}, именуемое «Исполнитель», в лице ${directorPhrase}, с одной стороны, и ${secondPartyHtml}, заключили настоящий Договор:</p>

  <div class="section-title">1. Предмет договора и условия оказания услуг</div>
  <p>1.1. Исполнитель обязуется оказать Пациенту платные стоматологические услуги, а Заказчик обязуется оплатить их в соответствии со сметой.</p>
  <p>1.2. Основание обращения: <u>${escapeHtml(contract.clinicalReason) || "Первичная консультация и осмотр врача-стоматолога"}</u>. Медкарта № <strong>${escapeHtml(pt.cardNumber) || "б/н"}</strong>.</p>
  <p>1.3. Согласованный перечень и стоимость медицинских услуг:</p>

  ${renderContractServicesTable(contract)}

  <div class="notice-box">
    <strong>ВАЖНОЕ УВЕДОМЛЕНИЕ О БЕСПЛАТНОЙ МЕДИЦИНСКОЙ ПОМОЩИ (п. 7 ПП РФ № 736):</strong><br>
    ${escapeHtml(contract.freeCareNotice)}
  </div>

  <div class="section-title">2. Стоимость услуг и порядок расчетов</div>
  <p>2.1. Стоимость услуг: <strong>${hasCost ? escapeHtml(moneyInfo.formattedWithKopecks) : "____________________ руб."}</strong> ${hasCost ? `(${escapeHtml(moneyInfo.inWords)})` : "(________________________________________)"}.</p>
  <p>2.2. ${escapeHtml(contract.paymentTerms)}</p>
  <p>2.3. ${escapeHtml(contract.priceChangeRules)}</p>

  <div class="section-title">3. Сроки оказания услуг и гарантийные обязательства</div>
  <p>3.1. Начало: <strong>${escapeHtml(contract.serviceStart) || "в день обращения"}</strong>, окончание: <strong>${escapeHtml(contract.serviceEndOrCondition) || "до полного завершения согласованного плана лечения"}</strong>.</p>
  <p>3.2. ${escapeHtml(contract.medicalRecommendationWarning)}</p>
  <p>3.3. ${escapeHtml(contract.warrantyTerms)}</p>
  <p>3.4. ${escapeHtml(contract.refusalAndRefundTerms)}</p>

  ${renderContractRequisites(contract)}
</div>
</body>
</html>`;
}
