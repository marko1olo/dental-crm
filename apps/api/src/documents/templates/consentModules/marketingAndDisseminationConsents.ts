import { type GeneratedDocument, type Patient } from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	patientIdentityDocument,
	patientRegistrationAddress,
	patientResidentialAddress,
	row,
} from "../baseRenderUtils.js";
import { checkList, signatureBlock } from "../signatureRenderUtils.js";

function readPayloadString(payload: unknown, key: string): string | undefined {
	if (!isPlainRecord(payload)) return undefined;
	const value = payload[key];
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readPayloadStringArray(payload: unknown, key: string): string[] | undefined {
	if (!isPlainRecord(payload)) return undefined;
	const value = payload[key];
	if (!Array.isArray(value)) return undefined;
	return value.filter((item): item is string => typeof item === "string");
}

function readOperatorLegalName(payload: unknown): string | undefined {
	const direct = readPayloadString(payload, "operatorLegalName");
	if (direct) return direct;
	if (isPlainRecord(payload) && isPlainRecord(payload.personalDataProcessingConsent)) {
		return readPayloadString(payload.personalDataProcessingConsent, "operatorLegalName");
	}
	return undefined;
}

/**
 * Отдельное согласие на получение рекламных и маркетинговых сообщений (ч. 1 ст. 18 Федерального закона № 38-ФЗ «О рекламе», 156-ФЗ, 152-ФЗ).
 * Полностью отделено от согласия на обработку ПДн для медицинских целей и от сервисных уведомлений о записи/гарантии.
 */
export function marketingCommunicationsConsent(
	document: GeneratedDocument,
	patient: Patient,
): string {
	const operatorName = readOperatorLegalName(document.payload);
	const channels =
		readPayloadStringArray(document.payload, "channels") ?? [
			"SMS",
			"Telegram / VK / MAX",
			"Электронная почта (e-mail)",
			"Голосовые вызовы",
		];
	const revocationEmailOrChannel =
		readPayloadString(document.payload, "revocationChannel") ??
		"в регистратуре клиники по письменному заявлению либо в личном кабинете / по ответу «СТОП»";

	return `<h2>Отдельное согласие на получение информационных и рекламных рассылок (ч. 1 ст. 18 ФЗ № 38-ФЗ)</h2>
    <div class="notice">
      Это согласие остаётся <strong>добровольным и необязательным</strong> для получения медпомощи. Если вы откажетесь от рекламы, клиника всё равно выполнит договор и продолжит отправлять напоминания о визитах и гарантийных осмотрах.
    </div>
    <table>
      ${operatorName ? row("Оператор / рекламораспространитель", operatorName) : ""}
      ${row("Субъект (Пациент)", patient.fullName)}
      ${patient.phone ? row("Контактный телефон", patient.phone) : ""}
      ${patient.email ? row("Электронная почта", patient.email) : ""}
      ${row("Разрешенные каналы связи", channels.join(", "))}
      ${row("Правовая основа", "ч. 1 ст. 18 ФЗ от 13.03.2006 № 38-ФЗ «О рекламе», ст. 15 ФЗ от 27.07.2006 № 152-ФЗ «О персональных данных», требования 156-ФЗ")}
      ${row("Порядок отзыва", revocationEmailOrChannel)}
    </table>
    ${checkList([
			"пациент добровольно соглашается получать сообщения об акциях, скидках и новостях клиники",
			"отказ от рекламы не отменяет сервисные сообщения: напоминания о приёме, результаты обследований и гарантийные осмотры",
			"клиника сразу прекратит рекламные рассылки, как только пациент отзовёт согласие",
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
	const operatorName = readOperatorLegalName(document.payload);
	const operatorInn = readPayloadString(document.payload, "operatorInn");
	const operatorRowValue = operatorName
		? `${operatorName} (ИНН: ${operatorInn ?? "________________________"})`
		: operatorInn
			? `ИНН: ${operatorInn}`
			: null;
	const infoResources =
		readPayloadString(document.payload, "informationResources") ??
		"официальный сайт клиники и официальные сообщества в российских соцсетях (VK, Telegram, MAX)";
	const allowedCategories =
		readPayloadString(document.payload, "allowedCategories") ??
		"фотографии полости рта / улыбки (обезличенные клинико-эстетические результаты «до и после»); без раскрытия ФИО, даты рождения и контактов";
	const conditionsAndProhibitions =
		readPayloadString(document.payload, "conditionsAndProhibitions") ??
		"передача и обработка иными третьими лицами без обезличивания запрещена; раскрытие ФИО, адреса, диагноза и контактов запрещено";
	const retentionTerm =
		readPayloadString(document.payload, "retentionTerm") ??
		"до отзыва этого согласия пациентом";

	return `<h2>Согласие на обработку персональных данных, разрешенных субъектом для распространения (ст. 10.1 ФЗ № 152-ФЗ)</h2>
    <div class="notice">
      Оформляется <strong>отдельно</strong> от согласия на обработку персональных данных в медицинских целях (ст. 10.1 Федерального закона от 27.07.2006 № 152-ФЗ, Приказ Роскомнадзора от 24.02.2021 № 18). Молчание или бездействие пациента не считается согласием на распространение данных или изображений.
    </div>
    <table>
      ${operatorRowValue ? row("Оператор персональных данных", operatorRowValue) : ""}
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
			"без отдельной подписи под этим документом клиника не вправе публиковать фото, видео или отзывы, по которым можно узнать пациента",
		])}
    ${signatureBlock("Субъект ПДн (Пациент / Представитель)", "Уполномоченный представитель оператора")}`;
}
