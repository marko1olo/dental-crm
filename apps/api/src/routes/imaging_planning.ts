import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import { patientCtPlannings, patients } from "../db/schema.js";
import { clinicSessionMissingMessage } from "../utils/clinicSessionRefusal.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";

const imagingPlanningLog = createApiLogger("imagingPlanningRoutes");

/**
 * РАЗМЕТКА ПЛАНИРОВАНИЯ ИМПЛАНТАЦИИ: ХРАНЕНИЕ.
 *
 * Врач обводит зубную дугу на КЛКТ инструментом «Дуга (Spline)» и расставляет
 * импланты — это разметка, вокруг которой планируется операция. Эти два адреса
 * были дописаны до конца (отбор по организации, upsert по паре
 * пациент + исследование), но НЕ ВЫЗЫВАЛИСЬ КЛИЕНТОМ НИ РАЗУ: замерено поиском по
 * всему дереву. Разметка жила в памяти экрана и умирала при уходе с него.
 * Клиентская половина теперь есть — `apps/web/src/components/dicom/ctPlanningPersistence.ts`.
 *
 * ТРИ ВЕЩИ, ИСПРАВЛЕННЫЕ ЗДЕСЬ ПРИ СШИВАНИИ.
 *
 * 1. РАЗБОР КОЛОНОК БЫЛ СБИТ РАСХОЖДЕНИЕМ СХЕМЫ С БАЗОЙ — ПРИЧИНА УСТРАНЕНА,
 *    ОБХОД СНЯТ.
 *
 *    Было так: `db/schema.ts` объявлял `spline_points_json`, `nerve_points_json`,
 *    `implants_json` типом `jsonb`, тогда как миграция, создавшая таблицу,
 *    объявила их `text DEFAULT '[]' NOT NULL`
 *    (`drizzle/0000_freezing_randall_flagg.sql:828-830`), и в живой базе они
 *    `text`. Класс `jsonb` у drizzle при записи делает `JSON.stringify`, поэтому
 *    готовая строка `[{"x":1}]` ложилась в текстовую колонку как
 *    `"[{\"x\":1}]"` — с внешними кавычками и экранированием. При чтении тот же
 *    класс делает `JSON.parse`, круг сходился, и дефект был невидим снаружи. Но в
 *    базе лежал текст в двойной кодировке (прочитать разметку операции отчётом или
 *    запросом было нельзя), а строка, оставленная умолчанием колонки (`'[]'`),
 *    возвращалась МАССИВОМ, тогда как записанная маршрутом — СТРОКОЙ: одна
 *    колонка, два разных типа на выходе.
 *
 *    Здесь стоял местный обход: три колонки читались и писались с приведением
 *    `::text`, минуя сбитый разбор. Обхода больше нет, потому что нет причины —
 *    объявление приведено к базе (`text`, `.notNull().default("[]")`), и drizzle
 *    отдаёт и принимает строку без преобразований. Почему выбран `text`, а не
 *    настоящий `jsonb`: контракт этого маршрута и клиента — СТРОКА
 *    (`z.string()` здесь, `splinePointsJson: string` в
 *    `apps/web/src/components/dicom/ctPlanningPersistence.ts`), а `jsonb` завернул
 *    бы её в ещё один `JSON.stringify`, то есть вернул бы двойную кодировку.
 *    Разбор с замерами: `.agents/lead/recon-schema-vs-live-database.md`, раздел 6.
 *    Сторож против возврата расхождения: `tests/schemaMatchesLiveDatabase.test.ts`.
 *
 * 2. ЛЮБОЙ ПРОМАХ РАЗБОРА ТЕЛА ОТВЕЧАЛ 500 «Internal server error». Схема
 *    вызывалась через `parse`, её исключение ловил общий `catch`, и врач читал
 *    ошибку запроса как поломку сервера — то есть повторял действие, которое не
 *    могло удаться. Теперь `safeParse` и 400 с русской причиной.
 *
 * 3. ОТКАЗ «НЕТ КАБИНЕТА» БЫЛ ФРАЗОЙ БЕЗ ДЕЙСТВИЯ. Общий путь
 *    (`security/identity.ts:234-237`) отвечает «Требуется авторизация рабочего
 *    кабинета клиники.» — что произошло есть, что делать нет, а врач в этот момент
 *    уже обвёл дугу и должен услышать, что обведённое не потеряно. Текст берётся из
 *    общего дома `utils/clinicSessionRefusal.ts`. Проверка личности перед
 *    `requireResolvedOrganizationId` только ПОДМЕНЯЕТ ТЕКСТ на состоянии «клиники в
 *    запросе нет вовсе»: сам страж по-прежнему вызывается и по-прежнему решает
 *    судьбу непроверенной организации, поэтому отбор по клинике не ослаблен.
 *
 * ИМЕНА ПОЛЕЙ ИССЛЕДОВАНИЯ НЕСИММЕТРИЧНЫ И ОСТАВЛЕНЫ КАК ЕСТЬ: сохранение
 * принимает `studyInstanceUid` в теле, чтение — `studyUid` в строке запроса.
 * Переименование сломало бы клиента ради красоты; вместо этого разница записана
 * ровно в одном месте на клиенте, в `ctPlanningLoadUrl`.
 */

function validateJsonPointsArray(value: string | undefined): boolean {
	if (!value || value === "[]") return true;
	try {
		const parsed = JSON.parse(value);
		if (!Array.isArray(parsed)) return false;
		for (const item of parsed) {
			if (!item || typeof item !== "object") return false;
		}
		return true;
	} catch (err: unknown) {
		imagingPlanningLog.warn(
			{ err: safeLogError(err) },
			"Invalid JSON points array in CT planning payload",
		);
		return false;
	}
}

const savePlanningSchema = z.object({
	patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID."),
	studyInstanceUid: z.string().trim().min(1, "UID исследования DICOM обязателен."),
	splinePointsJson: z
		.string()
		.refine(validateJsonPointsArray, {
			message: "Точки зубной дуги должны быть валидным JSON-массивом координат.",
		})
		.optional(),
	nervePointsJson: z
		.string()
		.refine(validateJsonPointsArray, {
			message: "Точки нижнечелюстного канала должны быть валидным JSON-массивом координат.",
		})
		.optional(),
	implantsJson: z
		.string()
		.refine(validateJsonPointsArray, {
			message: "Разметка имплантов должна быть валидным JSON-массивом объектов.",
		})
		.optional(),
}).strict();

const loadPlanningQuerySchema = z.object({
	studyUid: z.string().trim().min(1, "UID исследования обязателен."),
	patientId: z.string().uuid("Идентификатор пациента должен быть корректным UUID."),
}).strict();

const CLINIC_UNKNOWN_SAVE_MESSAGE = clinicSessionMissingMessage(
	"разметка планирования имплантации сохраняется только из кабинета, обведённая дуга остаётся на экране",
);

const CLINIC_UNKNOWN_LOAD_MESSAGE = clinicSessionMissingMessage(
	"сохранённая разметка планирования имплантации открывается только из кабинета",
);

const PATIENT_NOT_FOUND_SAVE_MESSAGE =
	"Разметка не сохранена — карточки этого пациента в вашей клинике нет. " +
	"Откройте снимок из карточки пациента и повторите действие, обведённая дуга остаётся на экране.";

const PATIENT_NOT_FOUND_LOAD_MESSAGE =
	"Сохранённую разметку открыть нельзя — карточки этого пациента в вашей клинике нет. " +
	"Откройте снимок из карточки пациента.";

const BAD_SAVE_BODY_MESSAGE =
	"Разметка не сохранена — запрос пришёл без пациента или без номера исследования. " +
	"Откройте снимок заново из карточки пациента и повторите действие.";

const BAD_LOAD_QUERY_MESSAGE =
	"Сохранённую разметку открыть нельзя — запрос пришёл без пациента или без номера исследования. " +
	"Откройте снимок заново из карточки пациента.";

const SAVE_FAILED_MESSAGE =
	"Разметка не сохранена — сервер не смог записать её в базу. " +
	"Повторите через минуту, обведённая дуга остаётся на экране.";

const LOAD_FAILED_MESSAGE =
	"Сохранённую разметку прочитать не удалось — сервер ответил ошибкой. " +
	"Откройте снимок заново через минуту.";

/**
 * Значение для трёх текстовых колонок разметки.
 *
 * Пустая разметка — это `[]`, а не отсутствие значения: колонки в базе
 * `NOT NULL DEFAULT '[]'`, и врач, стерший дугу, обязан получить обратно пустой
 * массив, а не прошлую разметку. Поэтому обе половины upsert передают все три
 * колонки всегда, даже когда клиент прислал не все.
 */
function markupText(json: string | undefined): string {
	return json ?? "[]";
}

/**
 * Поля строки разметки для ответа клиенту. Три колонки разметки читаются как
 * есть: объявление в `db/schema.ts` теперь совпадает с базой (`text`), поэтому
 * drizzle отдаёт строку — ту же, что записал маршрут, — и приведение `::text`,
 * которое здесь стояло, больше ничего не исправляет.
 */
const planningSelection = {
	id: patientCtPlannings.id,
	patientId: patientCtPlannings.patientId,
	studyInstanceUid: patientCtPlannings.studyInstanceUid,
	splinePointsJson: patientCtPlannings.splinePointsJson,
	nervePointsJson: patientCtPlannings.nervePointsJson,
	implantsJson: patientCtPlannings.implantsJson,
	updatedAt: patientCtPlannings.updatedAt,
	createdAt: patientCtPlannings.createdAt,
} as const;

class ImagingPlanningDomainError extends Error {
	public readonly statusCode: number;
	public readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "ImagingPlanningDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export async function registerImagingPlanningRoutes(app: FastifyInstance) {
	// POST /api/imaging/planning/save
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imaging/planning/save",
		permission: { anyOf: ["clinical.write", "workstation.write"] },
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
			missingAuthMessage: CLINIC_UNKNOWN_SAVE_MESSAGE,
		},
		idempotency: "optional_header",
		onHandlerError: (err, reply) => {
			if (err instanceof ImagingPlanningDomainError) {
				reply.status(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsed = savePlanningSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					error: "InvalidPlanningPayload",
					message: BAD_SAVE_BODY_MESSAGE,
				});
			}
			const {
				patientId,
				studyInstanceUid,
				splinePointsJson,
				nervePointsJson,
				implantsJson,
			} = parsed.data;

			// Verify patient belongs to organization
			const [patient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)),
				)
				.limit(1);

			if (!patient) {
				throw new ImagingPlanningDomainError(
					404,
					"PatientNotFound",
					PATIENT_NOT_FOUND_SAVE_MESSAGE,
				);
			}

			// Check if planning already exists
			const [existing] = await tx
				.select({ id: patientCtPlannings.id })
				.from(patientCtPlannings)
				.where(
					and(
						eq(patientCtPlannings.organizationId, organizationId),
						eq(patientCtPlannings.patientId, patientId),
						eq(patientCtPlannings.studyInstanceUid, studyInstanceUid),
					),
				)
				.limit(1);

			if (existing) {
				const [updated] = await tx
					.update(patientCtPlannings)
					.set({
						splinePointsJson: markupText(splinePointsJson),
						nervePointsJson: markupText(nervePointsJson),
						implantsJson: markupText(implantsJson),
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(patientCtPlannings.id, existing.id),
							eq(patientCtPlannings.organizationId, organizationId),
						),
					)
					.returning({ id: patientCtPlannings.id });
				if (!updated) {
					return reply.status(500).send({
						error: "InternalServerError",
						message: SAVE_FAILED_MESSAGE,
					});
				}
				return reply.status(200).send({ success: true });
			}

			const [inserted] = await tx
				.insert(patientCtPlannings)
				.values({
					organizationId,
					patientId,
					studyInstanceUid,
					splinePointsJson: markupText(splinePointsJson),
					nervePointsJson: markupText(nervePointsJson),
					implantsJson: markupText(implantsJson),
				})
				.returning({ id: patientCtPlannings.id });
			if (!inserted) {
				return reply.status(500).send({
					error: "InternalServerError",
					message: SAVE_FAILED_MESSAGE,
				});
			}

			return reply.status(200).send({ success: true });
		},
	});

	// GET /api/imaging/planning/load
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/imaging/planning/load",
		permission: { anyOf: ["clinical.read", "workstation.read"] },
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
			missingAuthMessage: CLINIC_UNKNOWN_LOAD_MESSAGE,
		},
		handler: async ({ tx, organizationId, request, reply }) => {
			try {
				const parsed = loadPlanningQuerySchema.safeParse(request.query);
				if (!parsed.success) {
					return reply.status(400).send({
						error: "InvalidPlanningQuery",
						message: BAD_LOAD_QUERY_MESSAGE,
					});
				}
				const { studyUid, patientId } = parsed.data;

				// Verify patient belongs to organization
				const [patient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)),
					)
					.limit(1);

				if (!patient) {
					return reply.status(404).send({
						error: "PatientNotFound",
						message: PATIENT_NOT_FOUND_LOAD_MESSAGE,
					});
				}

				const [planning] = await tx
					.select(planningSelection)
					.from(patientCtPlannings)
					.where(
						and(
							eq(patientCtPlannings.organizationId, organizationId),
							eq(patientCtPlannings.patientId, patientId),
							eq(patientCtPlannings.studyInstanceUid, studyUid),
						),
					)
					.limit(1);

				return reply.send({ success: true, planning: planning ?? null });
			} catch (err) {
				request.log.error({ err: safeLogError(err) }, "Raw DB error sanitized");
				return reply
					.status(500)
					.send({ error: "InternalServerError", message: LOAD_FAILED_MESSAGE });
			}
		},
	});
}
