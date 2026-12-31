/**
 * Общие хелперы, валидаторы и тексты отказов для маршрутов картотеки пациентов.
 * Все маршруты раздела `/api/patients/**` защищаются через `routeFactories`
 * и `PATIENT_CLINIC_AUTH_OPTIONS` (только подписанный токен клиники/сотрудника).
 */

import type { FastifyReply } from "fastify";
import {
	canonicalizeHomoglyphs,
	type PatientDuplicateCandidate,
	type PatientDuplicateResult,
} from "../../services/patients/duplicateDetection.js";
import { clinicSessionMissingMessage } from "../../utils/clinicSessionRefusal.js";
import type { PatientPayloadSchema, PatientRepresentativeInput } from "./types.js";

export const patientCreateValidationMessage =
	"Пациент не создан: заполните ФИО, дату рождения, контакты и обязательные поля карты.";
export const patientUpdateValidationMessage =
	"Пациент не обновлен: проверьте ФИО, дату рождения, контакты и обязательные поля карты.";
export const patientAdministrativeValidationMessage =
	"Административный профиль не сохранен: проверьте документы, согласия, страховку и данные представителя.";
export const patientRepresentativeValidationMessage =
	"Данные представителя не сохранены: если указаны телефон, документ или получатель представителя, заполните ФИО и основание представительства.";
export const patientMissingRouteMessage =
	"Пациент не выбран. Откройте актуальную карту пациента и повторите действие.";
export const patientNotFoundMessage =
	"Пациент не найден. Обновите список пациентов и выберите актуальную карту.";
export const patientDuplicateMessage =
	"Похожая карта пациента уже есть. Найдите пациента по ФИО или телефону и обновите существующую карточку.";
/**
 * Отказ для случая «заводят по одному ФИО, а карта с таким ФИО уже есть».
 * Текст обязан назвать и причину, и выход: иначе полного тёзку — а они в
 * картотеке настоящие — завести станет нельзя вовсе, и регистратор начнёт
 * дописывать к фамилии «2», что и есть дубль под другим именем.
 */
export const patientNameOnlyDuplicateMessage =
	"Карта с таким ФИО уже есть в этой клинике. Откройте её вместо создания второй: приёмы, оплаты, снимки и документы одного человека должны лежать в одной карте, иначе справка для налогового вычета посчитается по половине платежей. Если это другой человек, добавьте телефон или дату рождения — с ними карта создастся.";

/**
 * Идентификатор карты пациента в адресе. Колонки patients.id и
 * communication_events.patient_id объявлены как uuid, поэтому строка вида
 * "undefined" или "null" — а интерфейс такие подставлял, когда пациент ещё не
 * выбран — доходит до PostgreSQL и возвращается ошибкой разбора типа. Оператор
 * видел «сбой чтения» там, где на самом деле не выбрана карта.
 */
export const PATIENT_ID_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePatientPayload<T>(
	schema: PatientPayloadSchema<T>,
	value: unknown,
) {
	const parsed = schema.safeParse(value);
	if (!parsed.success) return null;
	return parsed.data;
}

export function sendPatientRouteValidationError(reply: FastifyReply) {
	return reply.code(400).send({
		error: "PatientRouteValidationError",
		message: patientMissingRouteMessage,
	});
}

export function sendPatientNotFound(reply: FastifyReply) {
	return reply.code(404).send({
		error: "PatientNotFound",
		message: patientNotFoundMessage,
	});
}

export function normalizePatientNameForDuplicate(
	value: string | null | undefined,
): string {
	const canonical = canonicalizeHomoglyphs(value ?? "");
	return canonical
		.trim()
		.replace(/\s+/g, " ")
		.toLocaleLowerCase("ru-RU")
		.replaceAll("ё", "е")
		.replace(/-/g, " ")
		.replace(/[^\p{L}\s]/gu, "")
		.split(/\s+/)
		.filter(Boolean)
		.sort()
		.join(" ");
}

export function normalizePatientPhoneForDuplicate(
	value: string | null | undefined,
): string {
	const digits = (value ?? "").replace(/\D/g, "");
	if (digits.length < 5) return "";
	// Канонический 10-значный национальный номер: +7/8 → убираем
	if (
		digits.length === 11 &&
		(digits.startsWith("7") || digits.startsWith("8"))
	) {
		return digits.slice(1);
	}
	if (digits.length === 10) return digits;
	// Длиннее 11 — берём последние 10 (международный формат)
	return digits.length > 10 ? digits.slice(-10) : digits;
}

/**
 * Отказ по дублю. Когда сравнивать было нечем кроме имени, объяснение другое:
 * общий текст «найдите пациента по ФИО или телефону» здесь читается как «ищите
 * сами, чем — не скажем», а регистратору нужно знать, что делать с настоящим
 * тёзкой.
 */
export function sendPatientNameOnlyDuplicate(
	reply: FastifyReply,
	existing?: PatientDuplicateCandidate,
) {
	return reply.code(409).send({
		error: "PatientNameDuplicateError",
		message: patientNameOnlyDuplicateMessage,
		...(existing
			? {
					existingPatientId: existing.id,
					patientUrl: `/patients/${existing.id}`,
				}
			: {}),
	});
}

export function sendPatientDuplicate(
	reply: FastifyReply,
	result?: PatientDuplicateResult,
) {
	const existing = result?.candidate;
	const matchPercent = result?.matchConfidencePercent ?? 90;
	const reasonsText = result?.reasons?.length
		? ` Причины: ${result.reasons.join("; ")}.`
		: "";
	const linkText = existing
		? ` Ссылка на существующую карту: /patients/${existing.id}`
		: "";

	const detailedMessage = existing
		? `Обнаружен дубликат карты пациента (вероятность совпадения ${matchPercent}%): ${existing.fullName}${existing.birthDate ? `, дата рождения ${existing.birthDate}` : ""}${existing.phone ? `, тел. ${existing.phone}` : ""}.${reasonsText}${linkText}`
		: patientDuplicateMessage;

	return reply.code(409).send({
		error: "PatientDuplicateError",
		message: detailedMessage,
		...(existing
			? {
					existingPatientId: existing.id,
					patientUrl: `/patients/${existing.id}`,
					matchScore: result?.matchScore ?? 0.9,
					matchConfidencePercent: matchPercent,
					reasons: result?.reasons ?? [],
					existingPatient: {
						id: existing.id,
						fullName: existing.fullName,
						birthDate: existing.birthDate ?? null,
						phone: existing.phone ?? null,
					},
				}
			: {}),
	});
}

export function hasText(value: string | null | undefined): boolean {
	return Boolean(value?.trim());
}

export function hasIncompleteRepresentativeIdentity(
	value: PatientRepresentativeInput,
): boolean {
	const hasRepresentativeFact =
		hasText(value.legalRepresentativeFullName) ||
		hasText(value.legalRepresentativeRelationship) ||
		hasText(value.legalRepresentativeIdentityDocument) ||
		hasText(value.legalRepresentativePhone) ||
		/представител|опекун|родител|довер/i.test(
			value.preferredDocumentRecipient ?? "",
		);

	if (!hasRepresentativeFact) return false;
	return (
		!hasText(value.legalRepresentativeFullName) ||
		!hasText(value.legalRepresentativeRelationship)
	);
}

/**
 * ОТКАЗЫ КАРТОТЕКИ БЕЗ ЕДИНОГО СЛОВА ДЛЯ ЧЕЛОВЕКА.
 *
 * Семь обработчиков этого файла начинались одной и той же шестистрочной
 * преамбулой и отвечали `{ error: "AuthRequired" }` и
 * `{ error: "AuthExpired" }` — телом без поля `message`. Клиенту нечего
 * показать, поэтому он строит фразу по коду 401
 * (`apps/web/src/lib/panelStateText.ts`): «у вашей смены нет доступа к этим
 * данным — войдите в смену заново или попросите администратора открыть доступ».
 * Для «нет входа вовсе» и «вход больше не принимается» это один и тот же совет,
 * и в половине случаев он ложный: администратору предлагают идти к
 * администратору, хотя достаточно войти в кабинет.
 *
 * Разница между двумя состояниями сервер ЗНАЕТ и теперь её называет. Коды ответа
 * сохранены дословно: на них стоит tests/routes/patientArchiveStatusScope.test.ts
 * и смоук scripts/smoke-clinical-mutation-guard.mjs.
 *
 * ЧЕГО СЕРВЕР НЕ ЗНАЕТ, ТОГО И НЕ УТВЕРЖДАЕТ. `verifyToken` возвращает `null` и
 * на истёкшем сроке, и на неверной подписи, и на токене без организации
 * (utils/cryptoHelper.ts) — различить их нельзя. Поэтому текст называет обе
 * возможные причины и одно действие, которое лечит любую из них.
 */
export const clinicAuthRequiredMessage = clinicSessionMissingMessage(
	"картотека пациентов открывается только из кабинета",
);

export const PATIENT_CLINIC_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
	distinguishExpiredClinicToken: true,
	missingAuthMessage: clinicAuthRequiredMessage,
} as const;

export function readPatientRouteParam(rawParams: unknown, key: string): string {
	if (typeof rawParams !== "object" || rawParams === null) return "";
	const value = Reflect.get(rawParams, key);
	return typeof value === "string" ? value : "";
}
