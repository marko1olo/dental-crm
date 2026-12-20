import { type GeneratedDocument, type Patient } from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	escapeHtml,
	patientIdentityDocument,
	patientRegistrationAddress,
	patientResidentialAddress,
	row,
} from "../baseRenderUtils.js";
import { checkList, signatureBlock } from "../signatureRenderUtils.js";

/**
 * Отдельное согласие на получение рекламных и маркетинговых сообщений (ч. 1 ст. 18 Федерального закона № 38-ФЗ «О рекламе», 156-ФЗ, 152-ФЗ).
 * Полностью отделено от согласия на обработку ПДн для медицинских целей и от сервисных уведомлений о записи/гарантии.
 */
export function marketingCommunicationsConsent(
	document: GeneratedDocument,
	patient: Patient,
): string {
	const rawPayload = isPlainRecord(document.payload) ? document.payload : undefined;
	const operatorName =
		typeof rawPayload?.operatorLegalName === "string" && rawPayload.operatorLegalName.trim()
			? rawPayload.operatorLegalName.trim()
			: "Медицинская организация (Клиника)";
	const channels = Array.isArray(rawPayload?.channels)
		? rawPayload.channels.filter((item): item is string => typeof item === "string")
		: ["SMS", "Telegram / VK / MAX", "Электронная почта (e-mail)", "Голосовые вызовы"];
	const revocationEmailOrChannel =
		typeof rawPayload?.revocationChannel === "string" && rawPayload.revocationChannel.trim()
			? rawPayload.revocationChannel.trim()
			: "в регистратуре клиники по письменному заявлению либо в личном кабинете / по ответу «СТОП»";

	return `<h2>Отдельное согласие на получение информационных и рекламных рассылок (ч. 1 ст. 18 ФЗ № 38-ФЗ)</h2>
    <div class="notice">
      Настоящее согласие является <strong>добровольным и необязательным</strong> для получения медицинской помощи. Отказ от рекламных рассылок не влияет на оказание медицинских услуг, исполнение договора и направление сервисных/гарантийных уведомлений о визитах.
    </div>
    <table>
      ${row("Оператор / рекламораспространитель", operatorName)}
      ${row("Субъект (Пациент)", patient.fullName)}
      ${patient.phone ? row("Контактный телефон", patient.phone) : ""}
      ${patient.email ? row("Электронная почта", patient.email) : ""}
      ${row("Разрешенные каналы связи", channels.join(", "))}
      ${row("Правовая основа", "ч. 1 ст. 18 ФЗ от 13.03.2006 № 38-ФЗ «О рекламе», ст. 15 ФЗ от 27.07.2006 № 152-ФЗ «О персональных данных», требования 156-ФЗ")}
      ${row("Порядок отзыва", revocationEmailOrChannel)}
    </table>
    ${checkList([
			"пациент добровольно выражает согласие на получение сообщений о специальных предложениях, акциях и новостях клиники",
			"отказ от настоящего согласия не ограничивает сервисные уведомления (напоминания о приеме, результаты обследований, профилактические гарантийные осмотры)",
			"оператор обязан немедленно прекратить рекламные рассылки по первому требованию (отзыву) пациента",
		])}
    ${signatureBlock("Пациент / Законный представитель", "Представитель клиники")}`;
}

/**
 * Отдельное согласие на обработку персональных данных, разрешенных субъектом для распространения (ст. 10.1 ФЗ № 152-ФЗ).
 * Требуется отдельно от основного согласия на обработку ПДн в медицинских целях.
 */
export function personalDataDisseminationConsent(
	document: GeneratedDocument,
	patient: Patient,
): string {
	const rawPayload = isPlainRecord(document.payload) ? document.payload : undefined;
	const operatorName =
		typeof rawPayload?.operatorLegalName === "string" && rawPayload.operatorLegalName.trim()
			? rawPayload.operatorLegalName.trim()
			: "Медицинская организация (Клиника)";
	const operatorInn =
		typeof rawPayload?.operatorInn === "string" && rawPayload.operatorInn.trim()
			? rawPayload.operatorInn.trim()
			: "________________________";
	const infoResources =
		typeof rawPayload?.informationResources === "string" && rawPayload.informationResources.trim()
			? rawPayload.informationResources.trim()
			: "официальный сайт клиники и официальные сообщества в российских соцсетях (VK, Telegram, MAX)";
	const allowedCategories =
		typeof rawPayload?.allowedCategories === "string" && rawPayload.allowedCategories.trim()
			? rawPayload.allowedCategories.trim()
			: "фотографии полости рта / улыбки (обезличенные клинико-эстетические результаты «до и после»); без раскрытия ФИО, даты рождения и контактов";
	const conditionsAndProhibitions =
		typeof rawPayload?.conditionsAndProhibitions === "string" && rawPayload.conditionsAndProhibitions.trim()
			? rawPayload.conditionsAndProhibitions.trim()
			: "передача и обработка иными третьими лицами без обезличивания запрещена; раскрытие ФИО, адреса, диагноза и контактов запрещено";
	const retentionTerm =
		typeof rawPayload?.retentionTerm === "string" && rawPayload.retentionTerm.trim()
			? rawPayload.retentionTerm.trim()
			: "до отзыва настоящего согласия субъектом персональных данных";

	return `<h2>Согласие на обработку персональных данных, разрешенных субъектом для распространения (ст. 10.1 ФЗ № 152-ФЗ)</h2>
    <div class="notice">
      Оформляется <strong>отдельно</strong> от согласия на обработку персональных данных в медицинских целях (ст. 10.1 Федерального закона от 27.07.2006 № 152-ФЗ, Приказ Роскомнадзора от 24.02.2021 № 18). Молчание или бездействие пациента не считается согласием на распространение данных или изображений.
    </div>
    <table>
      ${row("Оператор персональных данных", `${operatorName} (ИНН: ${escapeHtml(operatorInn)})`)}
      ${row("Субъект персональных данных", patient.fullName)}
      ${patientIdentityDocument(patient) ? row("Документ, удостоверяющий личность", patientIdentityDocument(patient) ?? "") : ""}
      ${patientRegistrationAddress(patient) ? row("Адрес регистрации", patientRegistrationAddress(patient) ?? "") : ""}
      ${patientResidentialAddress(patient) ? row("Адрес проживания", patientResidentialAddress(patient) ?? "") : ""}
      ${row("Информационные ресурсы оператора", infoResources)}
      ${row("Категории разрешенных данных", allowedCategories)}
      ${row("Запреты и условия (ч. 9 ст. 10.1)", conditionsAndProhibitions)}
      ${row("Срок действия", retentionTerm)}
    </table>
    ${checkList([
			"согласие дано конкретно, предметно, информированно, сознательно и однозначно отдельно от иных документов",
			"пациент вправе в любой момент потребовать прекращения распространения персональных данных и изображений",
			"при отсутствии отдельной подписи под данным бланком любое публичное размещение фото/видео и отзывов с идентификаторами пациента запрещено",
		])}
    ${signatureBlock("Субъект ПДн (Пациент / Представитель)", "Уполномоченный представитель оператора")}`;
}
