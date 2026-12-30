import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as facade from "../../errorHelpers";
import {
	acceptedVisitSaveFailureIsRetryable,
	browserCapabilityFailureMessage,
	browserGeneratedId,
	browserLocalSourceErrorMessage,
	extractErrorMessage,
	formatApiError,
	getClinicalErrorTranslation,
	getUserFriendlyErrorText,
	isAuthError,
	isBooleanPreference,
	isBoundedPreferenceString,
	isConflictError,
	isNetworkError,
	isNullableString,
	isOptionValue,
	isRecordKey,
	isStringUnionValue,
	isValidationError,
	normalizePersistenceHealth,
	normalizeTelegramBotUsernameDraft,
	normalizeTelegramPublicHttpsUrlDraft,
	operatorReadableErrorDetail,
	operatorReadableErrorDetailFromUnknown,
	operatorWorkflowFailureMessage,
	requestFailureMessage,
	responseErrorMessage,
	responseStatusFailureLabel,
	translateFastifyErrorCode,
	translateHttpStatus,
	translatePostgresErrorCode,
	WorkflowResponseError,
} from "../index";

describe("errorHandlingModules decomposition (Wave 25)", () => {
	describe("Layer 1: clinicalErrorTranslations", () => {
		it("translates HTTP status codes to Russian clinical explanations", () => {
			assert.ok(translateHttpStatus(0).includes("нет ответа сервера"));
			assert.ok(translateHttpStatus(401).includes("требуется повторный вход"));
			assert.ok(translateHttpStatus(403).includes("нет доступа"));
			assert.ok(translateHttpStatus(409).includes("данные уже изменились"));
			assert.ok(translateHttpStatus(422).includes("клиническую валидацию"));
			assert.ok(translateHttpStatus(500).includes("внутренней ошибкой"));
			assert.strictEqual(translateHttpStatus(418), "сервер вернул код 418");
		});

		it("translates PostgreSQL SQLSTATE codes", () => {
			assert.ok(translatePostgresErrorCode("23505")?.includes("уже существует"));
			assert.ok(
				translatePostgresErrorCode("23503")?.includes(
					"связана с другими документами",
				),
			);
			assert.ok(translatePostgresErrorCode("40P01")?.includes("дедлок"));
			assert.strictEqual(translatePostgresErrorCode("99999"), null);
		});

		it("translates Fastify and Zod validation codes", () => {
			assert.ok(
				translateFastifyErrorCode("FST_ERR_VALIDATION")?.includes(
					"Ошибка проверки",
				),
			);
			assert.ok(
				translateFastifyErrorCode("invalid_type")?.includes(
					"Неверный тип",
				),
			);
			assert.strictEqual(translateFastifyErrorCode("UNKNOWN"), null);
		});

		it("resolves universal clinical error translation with fallback", () => {
			assert.ok(
				getClinicalErrorTranslation(409).includes(
					"данные уже изменились",
				),
			);
			assert.ok(getClinicalErrorTranslation("23505").includes("дубликат"));
			assert.strictEqual(
				getClinicalErrorTranslation("NON_EXISTENT", "Резервный текст"),
				"Резервный текст",
			);
		});
	});

	describe("Layer 2: errorClassificationPredicates", () => {
		it("classifies network errors accurately", () => {
			assert.strictEqual(
				isNetworkError(new WorkflowResponseError("Offline", 0)),
				true,
			);
			assert.strictEqual(
				isNetworkError(new Error("TypeError: Failed to fetch")),
				true,
			);
			assert.strictEqual(isNetworkError({ status: 0 }), true);
			assert.strictEqual(
				isNetworkError(new Error("Неверная сумма чека")),
				false,
			);
		});

		it("classifies authentication and authorization errors", () => {
			assert.strictEqual(
				isAuthError(new WorkflowResponseError("Unauthorized", 401)),
				true,
			);
			assert.strictEqual(isAuthError({ statusCode: 403 }), true);
			assert.strictEqual(isAuthError("JWT expired"), true);
			assert.strictEqual(
				isAuthError(new Error("Пациент не найден")),
				false,
			);
		});

		it("classifies conflict and duplicate errors", () => {
			assert.strictEqual(
				isConflictError(new WorkflowResponseError("Conflict", 409)),
				true,
			);
			assert.strictEqual(isConflictError({ code: "23505" }), true);
			assert.strictEqual(isConflictError("Запись уже существует"), true);
			assert.strictEqual(isConflictError({ status: 200 }), false);
		});

		it("classifies validation errors", () => {
			assert.strictEqual(
				isValidationError(new WorkflowResponseError("Invalid", 422)),
				true,
			);
			assert.strictEqual(
				isValidationError({ code: "FST_ERR_VALIDATION" }),
				true,
			);
			assert.strictEqual(isValidationError({ statusCode: 400 }), true);
			assert.strictEqual(
				isValidationError(new Error("Server crash")),
				false,
			);
		});

		it("evaluates retryability of visit save failures", () => {
			assert.strictEqual(
				acceptedVisitSaveFailureIsRetryable(new WorkflowResponseError("", 0)),
				true,
			);
			assert.strictEqual(
				acceptedVisitSaveFailureIsRetryable(new WorkflowResponseError("", 408)),
				true,
			);
			assert.strictEqual(
				acceptedVisitSaveFailureIsRetryable(new WorkflowResponseError("", 429)),
				true,
			);
			assert.strictEqual(
				acceptedVisitSaveFailureIsRetryable(new WorkflowResponseError("", 503)),
				true,
			);
			assert.strictEqual(
				acceptedVisitSaveFailureIsRetryable(new WorkflowResponseError("", 400)),
				false,
			);
			assert.strictEqual(
				acceptedVisitSaveFailureIsRetryable(new WorkflowResponseError("", 409)),
				false,
			);
		});

		it("validates primitive and record predicates", () => {
			assert.strictEqual(isRecordKey("a", { a: 1, b: 2 }), true);
			assert.strictEqual(isRecordKey("c", { a: 1, b: 2 }), false);
			assert.strictEqual(isOptionValue("x", [{ value: "x" }]), true);
			assert.strictEqual(isStringUnionValue("m", ["m", "n"]), true);
			assert.strictEqual(isBooleanPreference(false), true);
			assert.strictEqual(isBoundedPreferenceString("ok"), true);
			assert.strictEqual(isNullableString(null), true);
		});
	});

	describe("Layer 3: errorExtractorCore", () => {
		it("filters out technical stack traces and English errors for operators", () => {
			assert.strictEqual(
				operatorReadableErrorDetail("Укажите корректный номер зуба"),
				"Укажите корректный номер зуба",
			);
			assert.strictEqual(
				operatorReadableErrorDetail("TypeError: Cannot read properties of null"),
				null,
			);
			assert.strictEqual(
				operatorReadableErrorDetail("Ошибка в C:\\Users\\Admin\\file.ts"),
				null,
			);
			assert.strictEqual(
				operatorReadableErrorDetail("Pure English message"),
				null,
			);
		});

		it("extracts operator workflow failure message with fallback", () => {
			const cleanError = new Error("Не заполнено поле диагноза");
			assert.strictEqual(
				operatorWorkflowFailureMessage("Не удалось сохранить", cleanError),
				"Не заполнено поле диагноза",
			);

			const techError = new Error("Failed to fetch http://localhost:3000/api/");
			assert.ok(
				operatorWorkflowFailureMessage("Не удалось сохранить", techError).includes(
					"Не удалось сохранить: сеть или локальный сервер недоступны",
				),
			);
		});

		it("formats Response status and JSON payload errors", async () => {
			const res409 = new Response(
				JSON.stringify({ message: "Визит уже закрыт другим врачом" }),
				{ status: 409 },
			);
			assert.strictEqual(
				responseStatusFailureLabel(res409),
				"данные уже изменились, обновите экран",
			);
			const msg = await responseErrorMessage(res409, "Ошибка сохранения");
			assert.strictEqual(msg, "Ошибка сохранения: Визит уже закрыт другим врачом");
		});

		it("extracts human-readable messages from Zod issues, Postgres codes, and strings", () => {
			assert.strictEqual(
				extractErrorMessage({
					issues: [
						{ code: "custom", message: "Укажите ФИО пациента" },
						{ code: "custom", message: "Неверный телефон" },
					],
				}),
				"Укажите ФИО пациента; Неверный телефон",
			);

			assert.ok(extractErrorMessage({ code: "23505" }).includes("дубликат"));
			assert.strictEqual(
				formatApiError("Карта пациента заблокирована"),
				"Карта пациента заблокирована",
			);
			const apiFallback = formatApiError(null);
			assert.strictEqual(apiFallback, "Не удалось выполнить запрос к серверу");
			assert.equal(/\bAPI\b/i.test(apiFallback), false);
			assert.strictEqual(
				getUserFriendlyErrorText(
					new Error("Смена кассы закрыта"),
					"Ошибка оплаты",
				),
				"Смена кассы закрыта",
			);
			const friendlyFallback = getUserFriendlyErrorText(new Error("TypeError: fetch failed"));
			assert.ok(friendlyFallback.startsWith("Не удалось выполнить действие:"));
			assert.equal(friendlyFallback.includes("Ошибка выполнения операции"), false);
			assert.equal(friendlyFallback.includes("повторите попытку"), false);
		});

		it("provides browser capability and source failure messages", () => {
			assert.ok(
				browserLocalSourceErrorMessage("Не удалось открыть папку", null).includes(
					"разрешено читать выбранный источник",
				),
			);
			assert.ok(
				browserCapabilityFailureMessage("Микрофон недоступен", null).includes(
					"разрешения браузера",
				),
			);
			assert.ok(
				requestFailureMessage("Сбой", null).includes(
					"сеть или локальный сервер недоступны",
				),
			);
			assert.strictEqual(
				operatorReadableErrorDetailFromUnknown(new Error("Ошибка подписи")),
				"Ошибка подписи",
			);
		});
	});

	describe("Layer 4 & 5: Facade 100% Parity", () => {
		it("re-exports identical references through canonical errorHelpers.ts facade", () => {
			assert.strictEqual(facade.WorkflowResponseError, WorkflowResponseError);
			assert.strictEqual(facade.extractErrorMessage, extractErrorMessage);
			assert.strictEqual(facade.formatApiError, formatApiError);
			assert.strictEqual(facade.isNetworkError, isNetworkError);
			assert.strictEqual(facade.isConflictError, isConflictError);
			assert.strictEqual(facade.getUserFriendlyErrorText, getUserFriendlyErrorText);
			assert.strictEqual(facade.browserGeneratedId, browserGeneratedId);
			assert.strictEqual(facade.normalizePersistenceHealth, normalizePersistenceHealth);
			assert.strictEqual(
				facade.normalizeTelegramBotUsernameDraft,
				normalizeTelegramBotUsernameDraft,
			);
			assert.strictEqual(
				facade.normalizeTelegramPublicHttpsUrlDraft,
				normalizeTelegramPublicHttpsUrlDraft,
			);
		});
	});
});
