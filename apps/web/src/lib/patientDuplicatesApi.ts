/**
 * Доступ к разбору дублей пациентов.
 *
 * ЗАЧЕМ ОТДЕЛЬНЫЙ ФАЙЛ. Дубли показываются в двух местах: списком в разделе
 * картотеки и предупреждением в самой карточке открытого пациента. Действия
 * («объединить», «это разные люди») в обоих местах одни и те же, и раскладывать
 * их дважды означало бы, что однажды они разойдутся: в одном месте появится
 * подтверждение или заголовок авторизации, в другом нет.
 *
 * Заголовки приходят снаружи, а не берутся здесь: доступ к клинике живёт в
 * контексте приложения, и этот файл не должен знать, как он устроен.
 *
 * ПОЧЕМУ У `headers` НЕТ ЗНАЧЕНИЯ ПО УМОЛЧАНИЮ. Все четыре адреса закрыты охраной
 * `requireClinicalReadContext` / `requireClinicalMutationContext`: без заголовка
 * `x-dente-admin-secret` сервер отвечает 403. Раньше параметр имел значение по
 * умолчанию `{}`, и это ровно тот дефект, который не видно на машине разработчика:
 * в корневом `.env` секрет закомментирован, зато включены лазейки
 * `DENTE_CLINICAL_ALLOW_UNGUARDED_READS/MUTATIONS`, поэтому вызов без заголовков
 * локально зелёный. Лазейки живут только пока `NODE_ENV !== "production"` — у
 * заказчика их нет, и такой вызов там означает, что поиск дублей и слияние карт
 * мертвы, а на одного человека продолжают плодиться карты. Теперь заголовки —
 * обязательный аргумент: забыть их нельзя, это ошибка компиляции, а не тишина.
 *
 * ЭТОТ ФАЙЛ ОСТАЁТСЯ В НАХОДКАХ `npm run check:guarded-headers`, И ЭТО ОЖИДАЕМО.
 * Проверка ищет имя помощника заголовков в тексте вызова и в тридцати строках над
 * ним; здесь заголовки приходят параметром, за границу файла проверка не смотрит и
 * сама называет это своим известным пределом. Оба вызывающих —
 * `components/crm/PatientDuplicateMergeQueuesWidget.tsx` и
 * `components/patients/PatientDuplicateAlert.tsx` — берут `auth` из
 * `useAppLogicContext()` и передают сюда `auth.denteClinicalReadHeaders()` либо
 * `auth.denteClinicalMutationHeaders()`, то есть секрет сеанса уходит на сервер.
 *
 * ЧЕГО ЗДЕСЬ ДЕЛАТЬ НЕЛЬЗЯ, чтобы «закрыть» ту находку. Не звать
 * `denteAdminSecretRequestHeaders()` без секрета: помощник добавляет заголовок
 * ТОЛЬКО когда секрет передан аргументом, поэтому такой вызов заголовка не даёт —
 * проверка замолчит, а в клинике останется 403. Не читать секрет из хранилища
 * настроек здесь: единственный источник — `clinicalAdminSecretSession` в
 * `hooks/domains/useAuthLogic.ts`, и второй путь к нему разошёлся бы с первым.
 * Молчание проверки на этом файле опаснее самой находки: тридцатистрочное окно
 * накрыло бы и соседние вызовы, и пятый добавленный без заголовков уже не нашли бы.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { logger } from "../utils/logger";
import { HttpResponseError, isPlainRecord } from "./apiResponseHandler";
import { actionFailureToast } from "./panelStateText";

import type {
	DuplicateCandidate,
	DuplicateReason,
	DuplicateReport,
	DuplicateSide,
} from "@dental/shared/patients";
import {
	DOUBTFUL_BELOW,
	duplicatePairKey,
} from "@dental/shared/patients";

export type {
	DuplicateCandidate,
	DuplicateReason,
	DuplicateReport,
	DuplicateSide,
};
export {
	DOUBTFUL_BELOW,
	duplicatePairKey,
};

export type RequestHeaders = Record<string, string>;

const duplicateReasonSchema = z.enum([
	"same_name_and_birth_date",
	"same_name_birth_date_unknown",
	"same_phone_and_surname",
	"same_phone_only",
	"same_email",
	"same_snils",
]) satisfies z.ZodType<DuplicateReason>;

const duplicateSideSchema: z.ZodType<DuplicateSide, z.ZodTypeDef, unknown> = z
	.object({
		patientId: z.string().min(1),
		fullName: z.string(),
		phone: z.string().nullable(),
		birthDate: z.string().nullable(),
		email: z.string().nullable(),
		snils: z.string().nullable().optional(),
		visitsCount: z.number().int().nonnegative().optional(),
		balanceKopecks: z.number().int().optional(),
		bonusPoints: z.number().int().nonnegative().optional(),
	})
	.transform((side): DuplicateSide => ({
		patientId: side.patientId,
		fullName: side.fullName,
		phone: side.phone,
		birthDate: side.birthDate,
		email: side.email,
		...(side.snils !== undefined ? { snils: side.snils } : {}),
		...(side.visitsCount !== undefined ? { visitsCount: side.visitsCount } : {}),
		...(side.balanceKopecks !== undefined ? { balanceKopecks: side.balanceKopecks } : {}),
		...(side.bonusPoints !== undefined ? { bonusPoints: side.bonusPoints } : {}),
	}));

const duplicateCandidateSchema: z.ZodType<DuplicateCandidate, z.ZodTypeDef, unknown> = z.object({
	leftPatientId: z.string().min(1),
	leftName: z.string(),
	left: duplicateSideSchema,
	rightPatientId: z.string().min(1),
	rightName: z.string(),
	right: duplicateSideSchema,
	reason: duplicateReasonSchema,
	confidence: z.number().finite().min(0).max(1),
	explanation: z.string(),
	caution: z.string().nullable(),
});

const duplicateReportSchema: z.ZodType<DuplicateReport, z.ZodTypeDef, unknown> = z.object({
	candidates: z.array(duplicateCandidateSchema),
	examinedPatients: z.number().int().nonnegative(),
	dismissedPairs: z.number().int().nonnegative(),
	note: z.string(),
});

const patientDuplicatesResponseSchema = z.object({
	patientId: z.string().min(1),
	candidates: z.array(duplicateCandidateSchema),
});

const mergeDuplicateResponseSchema = z.object({
	summary: z.string().min(1),
	success: z.literal(true).optional(),
	ok: z.literal(true).optional(),
});

const dismissDuplicateResponseSchema = z.object({
	message: z.string().min(1),
	ok: z.literal(true).optional(),
});

/**
 * Ошибка сервера превращается в человеческую фразу. «Internal Server Error» на
 * экране администратора бесполезен: он не говорит, что делать.
 */
async function readJson<T>(
	response: Response,
	schema: z.ZodType<T, z.ZodTypeDef, unknown>,
	actionLabel: string,
	failureAction: string,
): Promise<T> {
	let payload: unknown = null;
	let parseError: unknown = null;
	try {
		payload = await response.json();
	} catch (err: unknown) {
		parseError = err;
		logger.warn(
			`[patientDuplicatesApi] Failed to parse response for ${actionLabel} (${response.status}):`,
			err,
		);
	}
	if (!response.ok) {
		const serverMessage =
			isPlainRecord(payload) &&
			typeof payload.message === "string" &&
			payload.message.trim().length > 0
				? payload.message.trim()
				: null;
		if (serverMessage !== null) {
			throw new HttpResponseError(serverMessage, response.status);
		}
		throw new HttpResponseError(
			actionFailureToast(failureAction, response.status),
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	if (parseError !== null) {
		throw new HttpResponseError(
			`Не удалось прочитать ответ сервера (${actionLabel}). Повторите попытку.`,
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	const parsed = schema.safeParse(payload);
	if (!parsed.success) {
		logger.warn(
			`[patientDuplicatesApi] Schema mismatch for ${actionLabel}:`,
			parsed.error.issues,
		);
		throw new HttpResponseError(
			`Ответ сервера (${actionLabel}) пришёл в неожиданном формате. Обновите страницу или повторите попытку.`,
			response.status,
		);
	}
	return parsed.data;
}


export async function fetchDuplicateReport(
	headers: RequestHeaders,
	signal?: AbortSignal | undefined,
): Promise<DuplicateReport> {
	return readJson(
		await fetch("/api/patients/duplicates", {
			headers,
			...(signal ? { signal } : {}),
		}),
		duplicateReportSchema,
		"список дублей",
		"Список дублей не загружен",
	);
}

/** Дубли одной карточки — для предупреждения внутри неё. */
export async function fetchDuplicatesForPatient(
	patientId: string,
	headers: RequestHeaders,
	signal?: AbortSignal | undefined,
): Promise<DuplicateCandidate[]> {
	const payload = await readJson(
		await fetch(`/api/patients/${encodeURIComponent(patientId)}/duplicates`, {
			headers,
			...(signal ? { signal } : {}),
		}),
		patientDuplicatesResponseSchema,
		"дубли карточки",
		"Дубли карточки не загружены",
	);
	return payload.candidates;
}

/**
 * Слияние. keepPatientId — карточка, которая останется; вторая становится
 * архивной ссылкой на неё, её данные переносятся, ничего не удаляется.
 */
export async function mergeDuplicatePair(
	input: {
		keepPatientId: string;
		mergePatientId: string;
		reason?: string | undefined;
		idempotencyKey?: string | undefined;
	},
	headers: RequestHeaders,
): Promise<{ summary: string }> {
	const body: Record<string, string> = {
		primaryPatientId: input.keepPatientId,
		duplicatePatientId: input.mergePatientId,
	};
	if (input.reason) body.reason = input.reason;
	const idempotencyKey = input.idempotencyKey ?? generateUuidV7();
	const result = await readJson(
		await fetch("/api/patients/duplicates/merge", {
			method: "POST",
			headers: {
				...headers,
				"content-type": "application/json",
				"Idempotency-Key": idempotencyKey,
				"X-Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify(body),
		}),
		mergeDuplicateResponseSchema,
		"объединение карточек",
		"Карточки не объединены",
	);
	return { summary: result.summary };
}

/** «Это разные люди»: пара больше не предлагается. */
export async function dismissDuplicatePair(
	input: {
		leftPatientId: string;
		rightPatientId: string;
		reason?: string | undefined;
		idempotencyKey?: string | undefined;
	},
	headers: RequestHeaders,
): Promise<{ message: string }> {
	const body: Record<string, string> = {
		leftPatientId: input.leftPatientId,
		rightPatientId: input.rightPatientId,
	};
	if (input.reason) body.reason = input.reason;
	const idempotencyKey = input.idempotencyKey ?? generateUuidV7();
	const result = await readJson(
		await fetch("/api/patients/duplicates/dismiss", {
			method: "POST",
			headers: {
				...headers,
				"content-type": "application/json",
				"Idempotency-Key": idempotencyKey,
				"X-Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify(body),
		}),
		dismissDuplicateResponseSchema,
		"отметка разных людей",
		"Пара дублей не скрыта",
	);
	return { message: result.message };
}
