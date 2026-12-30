/**
 * paidContract/contractTextGenerator.ts
 * Plain text representation of medical services contract for archive (Mandate 8b <= 120 lines)
 */

import { resolveMinorLegalCapacity } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { formatKopecksToRubAndKop } from "./money";
import type { PaidContractData } from "./contractDataTypes";

export function generatePaidContractText(contract: PaidContractData): string {
	const hasCost = typeof contract.totalAmountKopecks === "number" && contract.totalAmountKopecks > 0;
	const moneyInfo = formatKopecksToRubAndKop(contract.totalAmountKopecks || 0);
	const cl = contract.clinic;
	const pt = contract.patient;
	const rep = contract.representative;
	const capacity = resolveMinorLegalCapacity(
		pt.birthDate,
		contract.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE,
		contract.contractDate || new Date(),
	);
	const requiresLegalRep = capacity.requiresRepresentativeForContract;
	const showRep = Boolean(rep?.hasRepresentative || rep?.fullName?.trim() || requiresLegalRep);
	const cust = contract.customer.isDifferentFromPatient ? contract.customer : contract.patient;

	const servicesList = contract.services && contract.services.length > 0
		? contract.services.map((s, idx) =>
			`  ${idx + 1}. ${s.code ? `[${s.code}] ` : ""}${s.name}${s.toothOrArea ? ` (Область/Зуб: ${s.toothOrArea})` : ""} — ${s.quantity} шт. × ${formatKopecksToRubAndKop(s.unitPriceKopecks).formatted} = ${formatKopecksToRubAndKop(s.totalKopecks).formatted}`,
		).join("\n")
		: `  ${contract.serviceScopeSummary || "Стоматологические медицинские услуги в соответствии со сметой / планом лечения"}`;

	const passportText = (cust.passportSeries?.trim() && cust.passportNumber?.trim())
		? `серия ${cust.passportSeries.trim()} № ${cust.passportNumber.trim()}, выдан ${cust.passportIssuedBy?.trim() || "___________________________"}, дата: ${cust.passportIssuedDate?.trim() || "«___» _______ 20___ г."}, код: ${cust.passportDepartmentCode?.trim() || "_______"}`
		: "серия _____ № __________, выдан ____________________________________, дата: «___» _______ 20___ г., код: _______";
	const addressText = cust.registrationAddress?.trim() || "________________________________________________________";
	const phoneText = cust.phone?.trim() || "____________________";
	const costText = hasCost ? `${moneyInfo.formattedWithKopecks} (${moneyInfo.inWords})` : "____________________ руб. (________________________________________)";

	const clinicNameText = cl.fullName?.trim() || "«________________________________________»";
	const clinicShortText = cl.shortName?.trim() ? ` (сокращенное наименование: ${cl.shortName.trim()})` : "";
	const clinicShortParen = cl.shortName?.trim() ? ` (${cl.shortName.trim()})` : "";
	const directorPhrase = [cl.directorTitle?.trim(), cl.directorFullName?.trim()].filter(Boolean).join(" ") || "уполномоченного лица";
	const clinicReqsParts = [
		cl.ogrn?.trim() ? `ОГРН: ${cl.ogrn.trim()}` : "",
		cl.inn?.trim() ? `ИНН: ${cl.inn.trim()}` : "",
		cl.kpp?.trim() ? `КПП: ${cl.kpp.trim()}` : "",
		cl.licenseNumber?.trim() ? `Лицензия: № ${cl.licenseNumber.trim()}` : "",
	].filter(Boolean);
	const clinicBankParts = [
		cl.checkingAccount?.trim() ? `Р/с: ${cl.checkingAccount.trim()}` : "",
		cl.bankName?.trim() ? `в ${cl.bankName.trim()}` : "",
		cl.bik?.trim() ? `БИК: ${cl.bik.trim()}` : "",
	].filter(Boolean);

	const repNameText = rep?.fullName?.trim() || "________________________________________";
	const ptNameText = pt.fullName?.trim() || "________________________________________________";
	const custNameText = cust.fullName?.trim() || "________________________________________________";

	const secondPartyLine =
		requiresLegalRep && !contract.customer.isDifferentFromPatient
			? `Законный представитель ${repNameText}, действующий(ая) в качестве «Заказчика» в интересах несовершеннолетнего Пациента ${ptNameText}`
			: `Гражданин(ка) ${custNameText}, ${contract.customer.isDifferentFromPatient ? `именуемый(ая) в дальнейшем «Заказчик», в интересах Пациента ${ptNameText}` : "именуемый(ая) в дальнейшем «Пациент» (Заказчик)"}`;

	const contractNumberText = contract.contractNumber.trim() ? `№ ${contract.contractNumber.trim()}` : "№ ____________";

	return `ДОГОВОР ${contractNumberText}
НА ОКАЗАНИЕ ПЛАТНЫХ МЕДИЦИНСКИХ УСЛУГ
(в соответствии с Постановлением Правительства РФ от 11.05.2023 № 736)

${contract.city?.trim() || "г. ____________"}                                                «${contract.contractDate}»

${clinicNameText}${clinicShortText}, именуемое в дальнейшем «Исполнитель», в лице ${directorPhrase}, действующего на основании ${cl.actingOnBasis?.trim() || "Устава"}, осуществляющее деятельность на основании Лицензии № ${cl.licenseNumber?.trim() || "________________"}, с одной стороны, и
${secondPartyLine}, с другой стороны, заключили настоящий Договор:

1. ПРЕДМЕТ ДОГОВОРА
1.1. Оказание платных стоматологических услуг надлежащего качества по утвержденному плану лечения.
1.2. Основание обращения: ${contract.clinicalReason || "Первичная консультация и осмотр врача-стоматолога"}
1.3. Перечень услуг:\n${servicesList}
1.4. Оформление согласий по Приказу Минздрава России № 1051н и соблюдение 152-ФЗ.

2. СТОИМОСТЬ И ОПЛАТА
2.1. Ориентировочная стоимость: ${costText}.
2.2. ${contract.paymentTerms} Оплата подтверждается фискальным кассовым чеком по 54-ФЗ.

3. СРОКИ И ПЕРСОНАЛЬНЫЕ ДАННЫЕ
3.1. Начало: ${contract.serviceStart || "в день обращения"}, окончание: ${contract.serviceEndOrCondition || "до завершения плана лечения"}.
3.2. ${contract.warrantyTerms} Передача сведений в ЕГИСЗ (РЭМД) по законодательству РФ.

ИСПОЛНИТЕЛЬ:
${clinicNameText}${clinicShortParen}
${clinicReqsParts.join(", ")}${clinicBankParts.length ? `\n${clinicBankParts.join(" ")}` : ""}
${cl.directorTitle?.trim() || "Уполномоченное лицо"}: _____________________ / ${cl.directorFullName?.trim() || "________________________"} /

${requiresLegalRep ? "ПАЦИЕНТ (НЕСОВЕРШЕННОЛЕТНИЙ):" : "ПАЦИЕНТ / ЗАКАЗЧИК:"}
${ptNameText} | Паспорт: ${passportText} | Адрес: ${addressText} | Тел: ${phoneText}
${requiresLegalRep ? "Договор подписывает законный представитель несовершеннолетнего пациента." : `Подпись: _____________________ / ${custNameText} /`}
Дата: «${contract.signedAt || contract.contractDate}»
${contract.customer.isDifferentFromPatient ? `\nЗАКАЗЧИК (ПЛАТЕЛЬЩИК):\n${contract.customer.fullName?.trim() || "________________________"}\nПодпись Заказчика: _____________________ / ${contract.customer.fullName?.trim() || "________________________"} /` : ""}${showRep ? `\nЗАКОННЫЙ ПРЕДСТАВИТЕЛЬ:\n${repNameText}\nПодпись представителя: _____________________ / ${repNameText} /` : ""}`;
}
