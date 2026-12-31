import assert from "node:assert/strict";
import test from "node:test";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	type SyncMutationEnvelope,
} from "@dental/shared";
import { z } from "zod";
import {
	OutboxUpcasterRegistry,
	defaultOutboxUpcasterRegistry,
	odontogramOutboxPayloadV2Schema,
	paymentOutboxPayloadV2Schema,
	visitOutboxPayloadV2Schema,
} from "../outboxUpcasterRegistry.js";

function makeEnvelope(
	entityKind: SyncMutationEnvelope["entityKind"],
	payload: Record<string, unknown>,
	extra?: Partial<SyncMutationEnvelope>,
): SyncMutationEnvelope {
	const mutationId = extra?.mutationId ?? "mut-be01-001";
	return {
		mutationId,
		idempotencyKey: createCompositeIdempotencyKey(mutationId, payload),
		payloadHash: computePayloadHash(payload),
		entityKind,
		entityId: extra?.entityId ?? "ent-001",
		action: extra?.action ?? "update",
		payload,
		updatedAt: "2026-12-09T20:00:00.000Z",
		...extra,
	};
}

test("BE-01 legacy v1 visit payload (no payloadSchemaVersion) fails raw strict v2 schema but upcasts cleanly v1 -> v2", () => {
	const legacyV1Payload = {
		patientId: "pat-101",
		complaint: "Острая боль на холодное",
		notes: "Препарирование и пломбирование",
		diaryText: "Жалобы на боль 36",
		icd10: "K02.1",
	};

	// Without upcaster, strict v2 Zod rejects legacy v1 keys (this is the overnight .exe upgrade crash!)
	assert.equal(visitOutboxPayloadV2Schema.safeParse(legacyV1Payload).success, false);

	const envelope = makeEnvelope("visit", legacyV1Payload, {
		clientAppVersion: "2.4.1",
	});

	const result = defaultOutboxUpcasterRegistry.upcastMutationEnvelope(envelope);
	assert.equal(result.ok, true);
	if (result.ok) {
		assert.equal(result.fromVersion, 1);
		assert.equal(result.toVersion, 2);
		assert.equal(result.appliedSteps.length, 1);
		assert.equal(result.mutation.payloadSchemaVersion, 2);
		assert.equal(result.mutation.payload.complaints, "Острая боль на холодное");
		assert.equal(result.mutation.payload.treatmentNotes, "Препарирование и пломбирование");
		assert.equal(result.mutation.payload.clinicalNotes, "Жалобы на боль 36");
		assert.equal(result.mutation.payload.diagnosisIcd10, "K02.1");
		assert.equal(result.mutation.payload.toothNotation, "fdi");
		assert.equal("complaint" in result.mutation.payload, false);
		assert.equal(visitOutboxPayloadV2Schema.safeParse(result.mutation.payload).success, true);
	}
});

test("BE-01 legacy v1 odontogram and payment payloads upcast cleanly (MOD string -> array, rubles -> exact integer kopecks)", () => {
	const legacyOdontogram = {
		patientId: "pat-202",
		tooth: 36,
		condition: "Caries",
		surface: "MOD",
	};
	assert.equal(odontogramOutboxPayloadV2Schema.safeParse(legacyOdontogram).success, false);

	const odontoResult = defaultOutboxUpcasterRegistry.upcastPayload(
		"odontogram_state",
		1,
		legacyOdontogram,
	);
	assert.equal(odontoResult.ok, true);
	if (odontoResult.ok) {
		assert.equal(odontoResult.payload.toothNumber, 36);
		assert.equal(odontoResult.payload.state, "Caries");
		assert.deepEqual(odontoResult.payload.surfaces, ["M", "O", "D"]);
	}

	// Payment v1 -> v2 converts float rubles (1250.5, 19.99) to exact integer kopecks via rubToKopecks
	const legacyPayment = {
		patientId: "pat-202",
		amountRub: 1250.5,
		paymentType: "card",
	};
	assert.equal(paymentOutboxPayloadV2Schema.safeParse(legacyPayment).success, false);

	const payResult = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, legacyPayment);
	assert.equal(payResult.ok, true);
	if (payResult.ok) {
		assert.equal(payResult.payload.amountKopecks, 125050);
		assert.equal(payResult.payload.paymentMethod, "card");
		assert.equal(payResult.payload.currencyCode, "RUB");
	}

	const trickyFloatPay = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, {
		totalRub: 19.99,
		method: "sbp",
	});
	assert.equal(trickyFloatPay.ok, true);
	if (trickyFloatPay.ok) {
		assert.equal(trickyFloatPay.payload.amountKopecks, 1999);
		assert.equal(trickyFloatPay.payload.paymentMethod, "sbp");
	}

	const statusCodeOdonto = defaultOutboxUpcasterRegistry.upcastPayload("odontogram_state", 1, {
		patientId: "pat-203",
		toothNumber: 16,
		statusCode: "caries",
		surfaces: ["mesial", "occlusal"],
	});
	assert.equal(statusCodeOdonto.ok, true);
	if (statusCodeOdonto.ok) {
		assert.equal(statusCodeOdonto.payload.state, "caries");
		assert.equal("statusCode" in statusCodeOdonto.payload, false);
		assert.deepEqual(statusCodeOdonto.payload.surfaces, ["mesial", "occlusal"]);
	}

	const signedRefundPay = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, {
		patientId: "pat-203",
		amountKopecks: -15000,
		method: "card",
	});
	assert.equal(signedRefundPay.ok, true);
	if (signedRefundPay.ok) {
		assert.equal(signedRefundPay.payload.amountKopecks, 15000);
		assert.equal(signedRefundPay.payload.isRefund, true);
		assert.equal(signedRefundPay.payload.paymentMethod, "card");
	}

	const unknownMethodPay = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, {
		patientId: "pat-203",
		amountKopecks: 5000,
		method: "crypto_unknown",
	});
	assert.equal(unknownMethodPay.ok, false);
	if (!unknownMethodPay.ok) {
		assert.equal(unknownMethodPay.errorCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
	}

	const missingMethodPay = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, {
		patientId: "pat-203",
		amountKopecks: 5000,
	});
	assert.equal(missingMethodPay.ok, false);
	if (!missingMethodPay.ok) {
		assert.equal(missingMethodPay.errorCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
	}

	const badCurrencyPay = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, {
		patientId: "pat-203",
		amountKopecks: 5000,
		method: "card",
		currency: "INVALID",
	});
	assert.equal(badCurrencyPay.ok, false);
	if (!badCurrencyPay.ok) {
		assert.equal(badCurrencyPay.errorCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
	}
});

test("BE-01 legacy v1 patient and appointment payloads upcast cleanly to strict v2", () => {
	const patientRes = defaultOutboxUpcasterRegistry.upcastPayload("patient", 1, {
		fio: "Ахметов Марат",
		preferred_locale: "kk-KZ",
	});
	assert.equal(patientRes.ok, true);
	if (patientRes.ok) {
		assert.equal(patientRes.payload.fullName, "Ахметов Марат");
		assert.equal(patientRes.payload.preferredLocale, "kk-KZ");
	}

	const apptRes = defaultOutboxUpcasterRegistry.upcastPayload("appointment", 1, {
		patientId: "pat-303",
		date: "2026-12-10",
		startTime: "14:00",
		duration: 45,
	});
	assert.equal(apptRes.ok, true);
	if (apptRes.ok) {
		assert.equal(apptRes.payload.scheduledAt, "2026-12-10T14:00:00");
		assert.equal(apptRes.payload.durationMinutes, 45);
	}
});

test("BE-01 multi-hop v1 -> v2 -> v3 chain executes in order and rejects cycle/duplicate registrations", () => {
	const registry = new OutboxUpcasterRegistry();
	registry
		.registerUpcaster({
			entityKind: "clinical_task",
			fromVersion: 1,
			toVersion: 2,
			description: "rename title -> summary",
			upcast: (p) => {
				const { title, ...rest } = p;
				return { ...rest, summary: title };
			},
		})
		.registerUpcaster({
			entityKind: "clinical_task",
			fromVersion: 2,
			toVersion: 3,
			description: "add priority default",
			upcast: (p) => ({ ...p, priority: p.priority ?? "normal" }),
		})
		.registerStrictValidator(
			"clinical_task",
			3,
			z
				.object({
					summary: z.string().min(1),
					priority: z.enum(["low", "normal", "urgent"]),
				})
				.strict(),
		);

	const res = registry.upcastPayload("clinical_task", 1, { title: "Позвонить пациенту" });
	assert.equal(res.ok, true);
	if (res.ok) {
		assert.equal(res.fromVersion, 1);
		assert.equal(res.toVersion, 3);
		assert.equal(res.appliedSteps.length, 2);
		assert.deepEqual(res.payload, { summary: "Позвонить пациенту", priority: "normal" });
	}

	assert.throws(
		() =>
			registry.registerUpcaster({
				entityKind: "clinical_task",
				fromVersion: 2,
				toVersion: 2,
				description: "non-monotonic",
				upcast: (p) => ({ ...p }),
			}),
		/strictly greater/,
	);

	assert.throws(
		() =>
			registry.registerUpcaster({
				entityKind: "clinical_task",
				fromVersion: 1,
				toVersion: 3,
				description: "duplicate v1",
				upcast: (p) => ({ ...p }),
			}),
		/Duplicate upcaster/,
	);
});

test("BE-01 unrecoverable payloads (future schema version, invalid FDI tooth, unknown strict v2 key) route to quarantine instead of crashing", () => {
	const futureRes = defaultOutboxUpcasterRegistry.upcastPayload("visit", 99, {
		complaints: "From future build",
	});
	assert.equal(futureRes.ok, false);
	if (!futureRes.ok) {
		assert.equal(futureRes.quarantine, true);
		assert.equal(futureRes.errorCode, "OUTBOX_FUTURE_SCHEMA_VERSION");
	}

	const invalidToothRes = defaultOutboxUpcasterRegistry.upcastPayload("odontogram_state", 1, {
		tooth: 99,
		condition: "Caries",
	});
	assert.equal(invalidToothRes.ok, false);
	if (!invalidToothRes.ok) {
		assert.equal(invalidToothRes.quarantine, true);
		assert.equal(invalidToothRes.errorCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
	}

	const bogusFieldV2 = defaultOutboxUpcasterRegistry.upcastPayload("visit", 2, {
		complaints: "Valid complaint",
		unexpectedSneakyField: "should-trigger-strict-quarantine",
	});
	assert.equal(bogusFieldV2.ok, false);
	if (!bogusFieldV2.ok) {
		assert.equal(bogusFieldV2.quarantine, true);
		assert.equal(bogusFieldV2.errorCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
	}
});
