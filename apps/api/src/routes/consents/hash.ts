import { createHash } from "node:crypto";
import { type GeneratedDocument, type Patient, patientAdministrativeProfileSchema } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { organizations, patients } from "../../db/schema.js";
import type { TenantDb } from "../../db/rls.js";
import {
	anesthesiaConsentLog,
	informedConsent,
	marketingCommunicationsConsent,
	medicalInterventionRefusal,
	personalDataConsent,
	personalDataDisseminationConsent,
	photoVideoConsent,
	procedureSpecificConsentPacket,
} from "../../documents/templates/consentModules/index.js";
import { mapConsentKindToDocumentKind } from "./queries.js";
import type { ConsentKind } from "./types.js";

/**
 * Единственный источник истины для integrityHash согласия.
 *
 * Хеш считает СЕРВЕР из канонического нормативного текста согласия
 * (серверные шаблоны consentModules) + контекста пациента/клиники.
 * Клиентский integrityHash никогда не попадает в БД: он игнорируется.
 * Формат — строгий 64-hex SHA-256.
 */
export const CONSENT_HASH_FORMAT = /^[0-9a-f]{64}$/i;

export class ConsentClinicNameRequiredError extends Error {
	readonly statusCode = 409;
	readonly code = "ClinicNameRequired";

	constructor() {
		super("Укажите наименование клиники в настройках организации.");
		this.name = "ConsentClinicNameRequiredError";
	}
}

export function isConsentHashFormat(value: string | null | undefined): value is string {
	return typeof value === "string" && CONSENT_HASH_FORMAT.test(value);
}

export interface ConsentShareLegalCopy {
	readonly paragraphs: readonly string[];
	readonly agreementText: string;
	readonly submitButtonText: string;
	readonly signedHeading: string;
	readonly signedDescription: string;
	readonly defaultTitle: string;
}

/**
 * Единый SSOT юридического текста для публичной страницы подписания согласий.
 * Покрывает все 15 значений `consentKindSchema` в точном соответствии с ветвлением
 * `computeCanonicalConsentHash` и шаблонами `consentModules/*`.
 */
export function buildConsentShareLegalCopy(consentKind: ConsentKind): ConsentShareLegalCopy {
	switch (consentKind) {
		case "medical_intervention_refusal":
			return {
				defaultTitle: "Отказ от медицинского вмешательства",
				paragraphs: [
					"В соответствии с ч. 3 ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ» и Приказом Минздрава России от 12.11.2021 № 1051н (Приложение № 2) настоящим подтверждаю, что мне в доступной форме разъяснены характер предложенного медицинского вмешательства, медицинские показания, возможные последствия отказа и альтернативные варианты.",
					"Мне понятно, что отказ от вмешательства может привести к прогрессированию заболевания, боли, развитию инфекции, потере зуба и иным осложнениям. Мне разъяснено право обратиться за медицинской помощью повторно в любое время.",
				],
				agreementText:
					"С текстом отказа от медицинского вмешательства ознакомлен(а), возможные последствия отказа мне разъяснены и понятны",
				submitButtonText: "Подписать отказ",
				signedHeading: "Отказ подписан",
				signedDescription:
					"Электронная подпись зарегистрирована. Отказ от медицинского вмешательства сохранён в медицинской карте и доступен лечащему врачу клиники.",
			};
		case "personal_data_processing_consent":
			return {
				defaultTitle: "Согласие на обработку персональных данных",
				paragraphs: [
					"В соответствии с Федеральным законом от 27.07.2006 № 152-ФЗ «О персональных данных» добровольно, конкретно и информированно даю согласие клинике на обработку моих персональных данных, включая сведения о состоянии здоровья, в целях оказания стоматологической помощи, ведения медицинской карты, расчётов, связи по записи и выполнения требований законодательства РФ.",
					"Обработка включает сбор, систематизацию, хранение и использование данных в сроки хранения медицинской документации, установленные законом. Передача третьим лицам допускается только в случаях, предусмотренных законодательством РФ, либо по отдельному согласию. Согласие на рекламные рассылки (ч. 1 ст. 18 ФЗ № 38-ФЗ) и на распространение данных/публикацию изображений (ст. 10.1 ФЗ № 152-ФЗ) оформляются отдельно и не влияют на получение медицинской помощи.",
				],
				agreementText:
					"С текстом согласия на обработку персональных данных и сведений о здоровье ознакомлен(а) и даю согласие",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Согласие на обработку персональных данных сохранено в медицинской карте.",
			};
		case "marketing_communications_consent":
			return {
				defaultTitle: "Согласие на получение информационных и рекламных рассылок",
				paragraphs: [
					"В соответствии с ч. 1 ст. 18 Федерального закона от 13.03.2006 № 38-ФЗ «О рекламе» и ст. 15 Федерального закона от 27.07.2006 № 152-ФЗ «О персональных данных» добровольно даю отдельное согласие на получение информационных и рекламных сообщений от клиники по каналам связи, указанным в карте (SMS, Telegram / VK / MAX, электронная почта, голосовые вызовы).",
					"Данное согласие является необязательным для получения медицинской помощи. Отказ от рекламы не влияет на лечение и сервисные уведомления (напоминания о записи, результаты обследований, гарантийные осмотры). Отозвать согласие можно в любой момент в регистратуре клиники по письменному заявлению, в личном кабинете или ответом «СТОП».",
				],
				agreementText:
					"Добровольно соглашаюсь получать информационные и рекламные сообщения клиники; знаю, что могу отозвать согласие в любой момент",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Настройка согласия на рекламные рассылки сохранена в медицинской карте.",
			};
		case "personal_data_dissemination_consent":
			return {
				defaultTitle: "Согласие на распространение персональных данных",
				paragraphs: [
					"В соответствии со ст. 10.1 Федерального закона от 27.07.2006 № 152-ФЗ «О персональных данных» и Приказом Роскомнадзора от 24.02.2021 № 18 даю отдельное согласие на обработку персональных данных, разрешённых для распространения, на официальных информационных ресурсах клиники (сайт и официальные сообщества в VK, Telegram, MAX).",
					"Разрешённые категории — обезличенные фотографии полости рта / улыбки («до и после») без раскрытия ФИО, даты рождения, адреса, диагноза и контактов. Передача и обработка третьими лицами без обезличивания запрещены. Согласие действует до его отзыва; вы вправе в любой момент потребовать прекратить распространение данных и изображений.",
				],
				agreementText:
					"Даю отдельное согласие на распространение обезличенных материалов на указанных ресурсах клиники до момента отзыва",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Отдельное согласие на распространение данных сохранено в медицинской карте.",
			};
		case "photo_video_consent":
			return {
				defaultTitle: "Согласие на фото-, видео- и рентген-материалы",
				paragraphs: [
					"Стоматологические фото, видео, цифровые сканы, рентген-снимки и КЛКТ используются для диагностики, планирования, контроля качества лечения и ведения медицинской документации. Рентген, КТ и сканы являются частью медицинской карты и не удаляются без законного основания.",
					"Передача зуботехнической лаборатории, использование для консультаций коллег, обучения или маркетинга допускаются только в пределах отмеченных пациентом целей. Публикация узнаваемых изображений лица/улыбки не разрешена по умолчанию и требует отдельного согласия на распространение персональных данных по ст. 10.1 ФЗ № 152-ФЗ. Согласие можно отозвать в порядке, установленном клиникой.",
				],
				agreementText:
					"С условиями использования фото-, видео- и рентген-материалов ознакомлен(а) и подтверждаю согласие",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Согласие на фото-, видео- и рентген-материалы сохранено в медицинской карте.",
			};
		case "anesthesia_consent_log":
		case "sedation":
			return {
				defaultTitle:
					consentKind === "sedation"
						? "Согласие на анестезиологическое пособие и седацию"
						: "Согласие на местную анестезию",
				paragraphs: [
					consentKind === "sedation"
						? "Согласие на проведение обезболивания и седации оформляется перед началом вмешательства. При седации/наркозе клиника применяет отдельный утверждённый анестезиологический пакет. Перед введением препаратов уточняются аллергические реакции, принимаемые лекарства, хронические заболевания и ограничения."
						: "Согласие на местную анестезию оформляется перед введением анестетика и дополняется журналом фактического введения препарата. Перед процедурой уточняются аллергические реакции, принимаемые лекарства, хронические заболевания, беременность/лактация и приём антикоагулянтов.",
					"Пациент предупреждён о временном онемении, риске случайной травмы мягких тканей и необходимости воздержаться от приёма горячей пищи до восстановления чувствительности. При появлении нежелательной реакции симптомы и действия врача фиксируются в записи приёма.",
				],
				agreementText:
					"О методе обезболивания, возможных реакциях и ограничениях после анестезии предупреждён(а), на проведение согласен(на)",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Согласие на обезболивание сохранено в медицинской карте.",
			};
		case "minor_legal_representative_consent":
			return {
				defaultTitle: "Согласие законного представителя несовершеннолетнего",
				paragraphs: [
					"В соответствии со ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ законный представитель несовершеннолетнего пациента подтверждает согласие на указанное стоматологическое вмешательство после разъяснения целей, методов, рисков, альтернатив, стоимости и ожидаемого результата.",
					"Представитель подтверждает достоверность сведений об аллергиях, лекарствах и хронических заболеваниях ребёнка, а также наличие документа, подтверждающего полномочия. Ребёнку предоставляется объяснение процедуры в форме, доступной по возрасту и состоянию.",
				],
				agreementText:
					"Как законный представитель подтверждаю свои полномочия и даю согласие на указанное медицинское вмешательство",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись законного представителя зарегистрирована и сохранена в медицинской карте.",
			};
		case "procedure_specific_consent_packet":
		case "implantology":
		case "orthodontics":
		case "pediatric":
		case "radiation_xray":
			return {
				defaultTitle: "Процедурное информированное добровольное согласие",
				paragraphs: [
					"Специализированное приложение к информированному добровольному согласию по конкретному клиническому протоколу (ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ, Приказ Минздрава России от 12.11.2021 № 1051н). Мне разъяснены суть, этапы, сроки, стоимость, необходимость контрольных снимков, возможные риски и альтернативные варианты данной процедуры.",
					"Я подтверждаю, что сообщил(а) лечащему врачу все известные сведения об аллергиях, хронических заболеваниях и принимаемых препаратах, включая средства, влияющие на свёртываемость крови, и получил(а) ответы на все вопросы до начала вмешательства.",
				],
				agreementText:
					"С текстом процедурного информированного добровольного согласия ознакомлен(а), риски и альтернативы понятны, на процедуру согласен(на)",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Процедурное согласие сохранено в медицинской карте и доступно лечащему врачу клиники.",
			};
		case "informed_consent":
		case "general_treatment":
			return {
				defaultTitle: "Информированное добровольное согласие",
				paragraphs: [
					"В соответствии со ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ» и Приказом Минздрава России от 12.11.2021 № 1051н настоящим подтверждаю, что мне в доступной форме разъяснены цели, методы оказания медицинской помощи, связанный с ними риск, возможные варианты медицинских вмешательств, их последствия, а также предполагаемые результаты лечения.",
					"Я подтверждаю, что сообщил(а) лечащему врачу все известные мне сведения о перенесенных заболеваниях, аллергических реакциях, принимаемых лекарственных препаратах и противопоказаниях. Мне разъяснено право отказаться от медицинского вмешательства или потребовать его прекращения.",
				],
				agreementText:
					"С текстом информированного добровольного согласия ознакомлен(а), условия понятны, на медицинское вмешательство согласен(на)",
				submitButtonText: "Подписать согласие",
				signedHeading: "Согласие подписано",
				signedDescription:
					"Электронная подпись зарегистрирована. Документ сохранён в медицинской карте и доступен лечащему врачу клиники.",
			};
	}
}

/**
 * Серверный хеш канонического текста согласия.
 *
 * Логика перенесена 1:1 из публичного контура подписания (consents/index.ts,
 * fallback-ветка генерации): те же серверные шаблоны, тот же канонический JSON,
 * тот же SHA-256 — чтобы хеши обоих контуров были сравнимы между собой.
 *
 * @param executor — соединение/транзакция под корректным тенант-контекстом
 * (транзакция обработчика или withTenantReadCtx).
 */
export async function computeCanonicalConsentHash(params: {
	organizationId: string;
	patientId: string;
	consentKind: string;
	consentTitle: string;
	visitId?: string | null;
	executor: TenantDb;
}): Promise<string> {
	const { organizationId: orgId, patientId, consentKind, consentTitle, visitId, executor } = params;

	const [patientRow] = await executor
		.select({
			fullName: patients.fullName,
			birthDate: patients.birthDate,
			phone: patients.phone,
			email: patients.email,
		})
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
		.limit(1);
	const [orgRow] = await executor
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);
	const clinicName = orgRow?.name?.trim() ?? "";
	if (!clinicName) {
		throw new ConsentClinicNameRequiredError();
	}

	const syntheticPatient: Patient = {
		id: patientId,
		organizationId: orgId,
		fullName: patientRow?.fullName || "Пациент клиники",
		phone: patientRow?.phone || "",
		email: patientRow?.email ?? null,
		birthDate: patientRow?.birthDate ?? null,
		gender: null,
		notes: null,
		weightKg: null,
		isAnonymous: false,
		anonymousCode: null,
		administrativeProfile: patientAdministrativeProfileSchema.parse({}),
		balanceRub: 0,
		balanceKopecks: 0,
		status: "active",
		createdAt: "1970-01-01T00:00:00.000Z",
		updatedAt: "1970-01-01T00:00:00.000Z",
	};

	const syntheticDoc: GeneratedDocument = {
		id: patientId,
		organizationId: orgId,
		patientId,
		visitId: visitId ?? null,
		kind: mapConsentKindToDocumentKind(consentKind),
		status: "draft",
		title: consentTitle,
		totalAmountRub: null,
		issuedAt: null,
		payload: {
			personalDataProcessingConsent: {
				operatorLegalName: clinicName,
				operatorInn: "",
				operatorAddress: "",
				processingPurposes: ["оказание стоматологической помощи и ведение медицинской карты"],
				personalDataCategories: ["ФИО, контакты, медицинские сведения"],
				processingActions: ["сбор, систематизация, хранение, использование"],
				thirdPartyTransferRules:
					"Передача третьим лицам только в случаях, предусмотренных законодательством РФ или отдельным согласием пациента.",
				crossBorderTransferAllowed: false,
				automatedDecisionMakingAllowed: false,
				retentionPeriod: "в сроки хранения медицинской документации по закону",
				revocationChannel: "письменное заявление в клинику",
				consentGivenAt: "при подписании",
				patientConfirmedVoluntaryConsent: true,
				medicalDataProcessingAcknowledged: true,
			},
		},
	};

	let canonicalConsentBodyHtml: string;
	switch (consentKind) {
		case "marketing_communications_consent":
			canonicalConsentBodyHtml = marketingCommunicationsConsent(syntheticDoc, syntheticPatient);
			break;
		case "personal_data_dissemination_consent":
			canonicalConsentBodyHtml = personalDataDisseminationConsent(syntheticDoc, syntheticPatient);
			break;
		case "personal_data_processing_consent":
			canonicalConsentBodyHtml = personalDataConsent(syntheticDoc, syntheticPatient);
			break;
		case "photo_video_consent":
			canonicalConsentBodyHtml = photoVideoConsent(syntheticDoc);
			break;
		case "anesthesia_consent_log":
		case "sedation":
			canonicalConsentBodyHtml = anesthesiaConsentLog(syntheticDoc);
			break;
		case "medical_intervention_refusal":
			canonicalConsentBodyHtml = medicalInterventionRefusal(syntheticDoc);
			break;
		case "procedure_specific_consent_packet":
		case "implantology":
		case "orthodontics":
		case "pediatric":
		case "radiation_xray":
			canonicalConsentBodyHtml = procedureSpecificConsentPacket(syntheticDoc);
			break;
		default:
			canonicalConsentBodyHtml = informedConsent(syntheticDoc);
			break;
	}

	return createHash("sha256")
		.update(
			JSON.stringify({
				orgId,
				patientId,
				kind: consentKind,
				title: consentTitle,
				clinicName,
				patientName: syntheticPatient.fullName,
				statutoryBodyHtml: canonicalConsentBodyHtml,
			}),
		)
		.digest("hex");
}
