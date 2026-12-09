import assert from "node:assert/strict";
import test from "node:test";
import {
	CANONICAL_API_ERROR_CODES,
	createStructuredApiErrorEnvelope,
} from "@dental/shared/errors";
import {
	HttpResponseError,
	extractErrorMessageFromPayload,
	parseJsonResponse,
	readApiErrorMessage,
	registerApiErrorTranslations,
	safeParseApiFieldErrors,
} from "../apiResponseHandler.js";

test("I18N-03 readApiErrorMessage resolves localized message from structured error.code + params across ru-RU, en-US, kk-KZ, ar-AE", async () => {
	const envelope = createStructuredApiErrorEnvelope({
		code: CANONICAL_API_ERROR_CODES.APPOINTMENT_CONFLICT,
		params: { time: "14:00" },
		retryable: false,
		recoveryAction: "refresh_entity",
		message: "Время 14:00 уже занято",
	});

	const makeResponse = () =>
		new Response(JSON.stringify(envelope), {
			status: 409,
			headers: { "Content-Type": "application/json" },
		});

	assert.equal(
		await readApiErrorMessage(makeResponse(), "Fallback", { locale: "ru-RU" }),
		"Время 14:00 уже занято",
	);
	assert.equal(
		await readApiErrorMessage(makeResponse(), "Fallback", { locale: "en-US" }),
		"Time slot 14:00 is already booked",
	);
	assert.equal(
		await readApiErrorMessage(makeResponse(), "Fallback", { locale: "kk-KZ" }),
		"14:00 уақыты бос емес",
	);
	assert.equal(
		await readApiErrorMessage(makeResponse(), "Fallback", { locale: "ar-AE" }),
		"الموعد في الساعة 14:00 محجوز بالفعل",
	);
});

test("I18N-03 falls back cleanly to structured error.message for unknown codes and keeps 100% legacy API compatibility", async () => {
	const unknownCodeEnvelope = createStructuredApiErrorEnvelope({
		code: "CUSTOM_UNMAPPED_CLINIC_CODE",
		message: "Специфическое сообщение сервера",
	});
	assert.equal(
		extractErrorMessageFromPayload(unknownCodeEnvelope, "Fallback", 422, { locale: "en-US" }),
		"Специфическое сообщение сервера",
	);

	// Custom runtime dictionary registration overrides fallback
	registerApiErrorTranslations("en-US", {
		CUSTOM_CLINIC_POLICY_ERROR: "Policy violation for chair {chair}",
	});
	const customEnvelope = createStructuredApiErrorEnvelope({
		code: "CUSTOM_CLINIC_POLICY_ERROR",
		params: { chair: 3 },
		message: "Нарушение политики кресла 3",
	});
	assert.equal(
		extractErrorMessageFromPayload(customEnvelope, "Fallback", 422, { locale: "en-US" }),
		"Policy violation for chair 3",
	);

	// Legacy API responses (1,973 existing files) continue working verbatim
	assert.equal(
		extractErrorMessageFromPayload({ message: "Пациент не найден" }, "Ошибка", 404),
		"Пациент не найден",
	);
	assert.equal(
		extractErrorMessageFromPayload({ error: "Недостаточно прав" }, "Ошибка", 403),
		"Недостаточно прав",
	);
	assert.equal(
		extractErrorMessageFromPayload(null, "Сбой сети", 502),
		"Сбой сети (HTTP 502)",
	);
});

test("I18N-03 parseJsonResponse throws HttpResponseError with structured code, retryable, recoveryAction, and fieldErrors", async () => {
	const envelope = createStructuredApiErrorEnvelope({
		code: CANONICAL_API_ERROR_CODES.KKT_SHIFT_EXPIRED,
		retryable: true,
		recoveryAction: "reopen_kkt_shift",
		message: "Смена кассы истекла",
		fieldErrors: { kktId: "Требуется Z-отчёт" },
	});

	const res = new Response(JSON.stringify(envelope), {
		status: 409,
		headers: { "Content-Type": "application/json" },
	});

	let caught: unknown = null;
	try {
		await parseJsonResponse(res, (x): x is Record<string, unknown> => Boolean(x));
	} catch (err: unknown) {
		caught = err;
	}

	assert.ok(caught instanceof HttpResponseError);
	assert.equal(caught.status, 409);
	assert.equal(caught.code, "KKT_SHIFT_EXPIRED");
	assert.equal(caught.retryable, true);
	assert.equal(caught.recoveryAction, "reopen_kkt_shift");
	assert.equal(caught.fieldErrors?.kktId, "Требуется Z-отчёт");
	assert.equal(safeParseApiFieldErrors(envelope).kktId, "Требуется Z-отчёт");
});
