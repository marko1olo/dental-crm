import assert from "node:assert/strict";
import test from "node:test";
import {
	CANONICAL_API_ERROR_CODES,
	structuredApiErrorEnvelopeSchema,
} from "@dental/shared/errors";
import {
	type LocalizedErrorReplyLike,
	buildLocalizedApiErrorPayload,
	sendLocalizedApiError,
} from "../sendLocalizedApiError.js";

test("I18N-03 sendLocalizedApiError emits validated StructuredApiErrorEnvelope with HTTP status and recovery metadata", () => {
	let capturedStatus = 0;
	let capturedPayload: unknown = null;

	const replyStub: LocalizedErrorReplyLike = {
		code(status: number) {
			capturedStatus = status;
			return this;
		},
		send(payload: unknown) {
			capturedPayload = payload;
			return this;
		},
	};

	sendLocalizedApiError(replyStub, 409, {
		code: CANONICAL_API_ERROR_CODES.APPOINTMENT_CONFLICT,
		params: { time: "14:30" },
		retryable: false,
		recoveryAction: "refresh_entity",
		fallbackMessage: "Время 14:30 уже занято",
	});

	assert.equal(capturedStatus, 409);
	const parsed = structuredApiErrorEnvelopeSchema.safeParse(capturedPayload);
	assert.equal(parsed.success, true);
	if (parsed.success) {
		assert.equal(parsed.data.ok, false);
		assert.equal(parsed.data.error.code, "APPOINTMENT_CONFLICT");
		assert.equal(parsed.data.error.params?.time, "14:30");
		assert.equal(parsed.data.error.retryable, false);
		assert.equal(parsed.data.error.recoveryAction, "refresh_entity");
		assert.equal(parsed.data.error.message, "Время 14:30 уже занято");
	}
});

test("I18N-03 sendLocalizedApiError clamps out-of-range status codes to 500 and preserves fieldErrors/issues", () => {
	let capturedStatus = 0;
	const replyStub: LocalizedErrorReplyLike = {
		code(status: number) {
			capturedStatus = status;
			return this;
		},
		send() {
			return this;
		},
	};

	sendLocalizedApiError(replyStub, 200, {
		code: CANONICAL_API_ERROR_CODES.INTERNAL_ERROR,
		fallbackMessage: "Internal failure",
	});
	assert.equal(capturedStatus, 500);

	const payload = buildLocalizedApiErrorPayload({
		code: CANONICAL_API_ERROR_CODES.VALIDATION_ERROR,
		fallbackMessage: "Validation failed",
		fieldErrors: { phone: "Неверный формат телефона" },
		issues: [{ path: "phone", code: "invalid_string", message: "Неверный формат телефона" }],
	});
	assert.equal(payload.ok, false);
	assert.equal(payload.error.fieldErrors?.phone, "Неверный формат телефона");
	assert.equal(payload.error.issues?.length, 1);
});
