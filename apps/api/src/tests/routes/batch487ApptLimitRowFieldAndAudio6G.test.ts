/**
 * Batch487 — Audit30/31 & B470..B473 Backend/Shared 6G Regression Suite.
 *
 * Covers:
 * 1. handleGetAppointments queries limit + 1 (1001) and reports hasMore / truncated honestly.
 * 2. rowFieldDispatcher payment.method falls back to "other" (not "card") on unknown strings.
 * 3. BidiAudioStreamer emits throttled overflow warnings on FIFO drops and oversized chunks.
 * 4. doctorRefundProcessor formats storno labels via SSOT formatKopecksToRub.
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { describe, it } from "node:test";
import fastify from "fastify";
import { z } from "zod";
import {
	formatKopecksToRub,
	processExplicitRefundDeductions,
} from "@dental/shared";
import { db as apiDb } from "../../db/client.js";
import type { TenantDb } from "../../db/rls.js";
import { appointments, dlpClinicPolicies, organizations, users } from "../../db/schema.js";
import { transformRow } from "../../migration/rowTransform.js";
import {
	APPOINTMENTS_QUERY_LIMIT,
	handleGetAppointments,
} from "../../routes/appointments/appointmentsQueryRoutes.js";
import {
	BidiAudioStreamer,
	type BidiAudioOverflowEvent,
} from "../../speech/geminiBidi/audioStreamer.js";

function makeSyntheticAppointmentRows(count: number) {
	const baseMs = Date.parse("2026-11-01T08:00:00.000Z");
	return Array.from({ length: count }, (_, idx) => {
		const startsAt = new Date(baseMs + idx * 60_000);
		const endsAt = new Date(baseMs + (idx + 30) * 60_000);
		return {
			appointment: {
				id: `0195b000-0000-7000-8000-${String(idx).padStart(12, "0")}`,
				patientId: `0195c000-0000-7000-8000-${String(idx).padStart(12, "0")}`,
				chairId: "0195d000-0000-7000-8000-000000000001",
				doctorUserId: "0195e000-0000-7000-8000-000000000001",
				startsAt,
				endsAt,
				status: "planned",
				reason: "Осмотр",
				comment: null,
				stageIndex: null,
				clinicalStage: null,
				toothNumber: null,
				diagnosisMkb10: null,
				treatmentPlanId: null,
				stageId: null,
			},
			patientFullName: `Пациент ${idx}`,
			patientPhone: null,
			patientBirthDate: null,
			cardNumber: null,
			chairName: "Кабинет 1",
			doctorFullName: "Врач Тест",
		};
	});
}

const appointmentsPayloadSchema = z.object({
	success: z.boolean(),
	data: z.array(z.unknown()),
	appointments: z.array(z.unknown()),
	hasMore: z.boolean(),
	truncated: z.boolean(),
});

function makeFakeTenantTx(
	rowsToReturn: ReturnType<typeof makeSyntheticAppointmentRows>,
	capturedLimits: number[],
): TenantDb {
	return new Proxy(apiDb, {
		get(target, prop, receiver) {
			if (prop === "select") {
				return () => {
					let selectedTable: unknown = null;
					const resolveRows = () => {
						if (selectedTable === appointments) return rowsToReturn;
						if (selectedTable === dlpClinicPolicies) return [];
						if (selectedTable === organizations) return [{ clinicMode: "small_clinic" }];
						if (selectedTable === users) return [{ total: 2 }];
						return [];
					};
					const chain = {
						from(table: unknown) {
							selectedTable = table;
							return chain;
						},
						leftJoin() {
							return chain;
						},
						where() {
							return chain;
						},
						orderBy() {
							return chain;
						},
						limit(n: number) {
							if (selectedTable === appointments) {
								capturedLimits.push(n);
							}
							return Promise.resolve(resolveRows());
						},
						then(resolve: (value: unknown[]) => unknown, reject?: (err: unknown) => unknown) {
							return Promise.resolve(resolveRows()).then(resolve, reject);
						},
					};
					return chain;
				};
			}
			return Reflect.get(target, prop, receiver);
		},
	});
}

describe("Batch487 — Appointments limit+1, payment.method fallback, audioStreamer warn & refund SSOT", () => {
	it("1. handleGetAppointments requests APPOINTMENTS_QUERY_LIMIT + 1 and sets hasMore/truncated accurately", async () => {
		const orgId = "0195a000-0000-7000-8000-000000000487";
		const exactLimits: number[] = [];
		const overflowLimits: number[] = [];
		const exactTx = makeFakeTenantTx(
			makeSyntheticAppointmentRows(APPOINTMENTS_QUERY_LIMIT),
			exactLimits,
		);
		const overflowTx = makeFakeTenantTx(
			makeSyntheticAppointmentRows(APPOINTMENTS_QUERY_LIMIT + 1),
			overflowLimits,
		);

		const app = fastify({ logger: false });
		app.get("/test/exact", async (request, reply) =>
			handleGetAppointments(request, reply, { organizationId: orgId, tx: exactTx }),
		);
		app.get("/test/overflow", async (request, reply) =>
			handleGetAppointments(request, reply, { organizationId: orgId, tx: overflowTx }),
		);
		try {
			const exactRes = await app.inject({ method: "GET", url: "/test/exact" });
			assert.equal(exactRes.statusCode, 200);
			assert.deepEqual(exactLimits, [APPOINTMENTS_QUERY_LIMIT + 1]);
			const exactBody = appointmentsPayloadSchema.parse(JSON.parse(exactRes.payload));
			assert.equal(exactBody.success, true);
			assert.equal(exactBody.hasMore, false);
			assert.equal(exactBody.truncated, false);
			assert.equal(exactBody.data.length, APPOINTMENTS_QUERY_LIMIT);

			const overflowRes = await app.inject({ method: "GET", url: "/test/overflow" });
			assert.equal(overflowRes.statusCode, 200);
			assert.deepEqual(overflowLimits, [APPOINTMENTS_QUERY_LIMIT + 1]);
			const overflowBody = appointmentsPayloadSchema.parse(JSON.parse(overflowRes.payload));
			assert.equal(overflowBody.success, true);
			assert.equal(overflowBody.hasMore, true);
			assert.equal(overflowBody.truncated, true);
			assert.equal(overflowBody.data.length, APPOINTMENTS_QUERY_LIMIT);
			assert.equal(overflowBody.appointments.length, APPOINTMENTS_QUERY_LIMIT);
		} finally {
			await app.close();
		}
	});

	it("2. transformRow maps unrecognized payment.method to 'other' while preserving known synonyms", () => {
		const transformMethod = (rawMethod: string) =>
			transformRow({
				entityKind: "payment",
				columns: ["method", "amount", "paidAt", "patient"],
				row: [rawMethod, "1000", "2026-10-10", "ext-1"],
				mapping: [
					{
						sourceColumn: "method",
						targetField: "payment.method",
						confidence: 1,
						decidedBy: "deterministic",
						reason: "test",
					},
					{
						sourceColumn: "amount",
						targetField: "payment.amountRub",
						confidence: 1,
						decidedBy: "deterministic",
						reason: "test",
					},
					{
						sourceColumn: "paidAt",
						targetField: "payment.paidAt",
						confidence: 1,
						decidedBy: "deterministic",
						reason: "test",
					},
					{
						sourceColumn: "patient",
						targetField: "payment.patientRef",
						confidence: 1,
						decidedBy: "deterministic",
						reason: "test",
					},
				],
				dateHints: new Map(),
			});

		assert.equal(transformMethod("неизвестный_способ").values.method, "other");
		assert.equal(transformMethod("сертификат_подарочный").values.method, "other");
		assert.equal(transformMethod("карта").values.method, "card");
		assert.equal(transformMethod("наличные").values.method, "cash");
		assert.equal(transformMethod("перевод").values.method, "transfer");
		assert.equal(transformMethod("дмс").values.method, "insurance");
	});

	it("3. BidiAudioStreamer logs throttled overflow warnings with dropped chunk/byte counts", () => {
		let clockMs = 1_000;
		const warnings: BidiAudioOverflowEvent[] = [];
		const streamer = new BidiAudioStreamer(1_000, {
			overflowWarnThrottleMs: 5_000,
			nowMs: () => clockMs,
			onOverflowWarn: (event) => warnings.push(event),
		});

		streamer.enqueue(Buffer.alloc(600, 1));
		assert.equal(warnings.length, 0);

		// Overflow #1 -> emits immediately
		streamer.enqueue(Buffer.alloc(600, 2));
		assert.equal(warnings.length, 1);
		assert.deepEqual(warnings[0], {
			droppedChunks: 1,
			droppedBytes: 600,
			queuedBytes: 600,
			maxBufferBytes: 1_000,
			incomingChunkBytes: 600,
		});

		// Overflow #2 within throttle window -> aggregated, no spam
		clockMs = 2_000;
		streamer.enqueue(Buffer.alloc(600, 3));
		assert.equal(warnings.length, 1);

		// Overflow #3 still within throttle window -> aggregated
		clockMs = 5_999;
		streamer.enqueue(Buffer.alloc(600, 4));
		assert.equal(warnings.length, 1);

		// Overflow #4 after throttle window -> emits aggregated count (chunks 2 + 3 + 4 = 3)
		clockMs = 6_000;
		streamer.enqueue(Buffer.alloc(600, 5));
		assert.equal(warnings.length, 2);
		assert.equal(warnings[1]?.droppedChunks, 3);
		assert.equal(warnings[1]?.droppedBytes, 1_800);

		// Oversized single chunk (> maxBufferBytes) -> drops queued + incoming and warns after throttle
		clockMs = 12_000;
		streamer.enqueue(Buffer.alloc(1_500, 6));
		assert.equal(streamer.queuedChunksCount, 0);
		assert.equal(streamer.queuedBytes, 0);
		assert.equal(warnings.length, 3);
		assert.equal(warnings[2]?.droppedChunks, 2);
		assert.equal(warnings[2]?.droppedBytes, 2_100);
	});

	it("4. processExplicitRefundDeductions formats storno labels via SSOT formatKopecksToRub", () => {
		const res = processExplicitRefundDeductions(
			[
				{
					serviceId: "srv-487-1",
					receiptNumber: "RC-487-1",
					refundedGrossKop: 1_000_000,
					customCommissionPercent: 25,
				},
				{
					serviceId: "srv-487-2",
					receiptNumber: "RC-487-2",
					refundedGrossKop: 49_380,
					customCommissionPercent: 25,
				},
			],
			"doc-1",
			25,
			"2026-10-31",
		);
		assert.equal(res.refundedCount, 2);
		assert.equal(
			res.stornoItems[0]?.labelRu,
			`Сторно комиссии: Возврат по чеку №RC-487-1 (-${formatKopecksToRub(250_000)})`,
		);
		assert.equal(
			res.stornoItems[1]?.labelRu,
			`Сторно комиссии: Возврат по чеку №RC-487-2 (-${formatKopecksToRub(12_345)})`,
		);
		assert.equal(res.stornoItems[1]?.labelRu.includes("123,45"), true);
	});
});
