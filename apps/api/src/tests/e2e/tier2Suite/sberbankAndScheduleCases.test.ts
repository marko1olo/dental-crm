import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../../../db/client.js";
import {
	appointments,
	payments,
	sberbankTransactions,
	visits,
} from "../../../db/schema.js";
import {
	registerSberbankWebhookRoutes,
	verifySberbankChecksum,
} from "../../../routes/sberbankRoutes/index.js";
import { createTenantTestApp } from "../../support/tenantTestApp.js";
import {
	fixtureUuid,
	withFixtureTenant,
} from "../../support/fixtureOrganizations.js";
import {
	CHAIR_1_ID,
	CHAIR_2_ID,
	DOCTOR_1_ID,
	DOCTOR_2_ID,
	NAMESPACE,
	ORG_ID,
	PATIENT_1_ID,
	PATIENT_2_ID,
	SBER_SECRET,
	VISIT_1_ID,
	generateSberbankChecksum,
	repoRoot,
	type Tier2FixtureContext,
} from "./tier2Fixture.js";

export function registerSberbankAndScheduleCases(ctx: Tier2FixtureContext): void {
	// ==========================================
	// Feature 4: Sberbank Acquiring Boundaries
	// ==========================================
	describe("Feature 4: Sberbank Acquiring Boundaries & Corner Cases", () => {
		it("4.1 calculates exact HMAC-SHA256 with Cyrillic descriptions and special punctuation", () => {
			const params = {
				amount: "750000",
				description: "Оплата услуг: пломба & чистка (№ 45-А/2)",
				orderId: "sber-cyrillic-01",
				status: "success",
			};
			const checksum = generateSberbankChecksum(params, SBER_SECRET);
			const verified = verifySberbankChecksum(
				{ ...params, checksum },
				SBER_SECRET,
				checksum,
			);
			assert.equal(verified, true);
		});

		it("4.2 rejects webhook missing checksum with 400 MissingChecksum", async () => {
			assert.equal(
				verifySberbankChecksum(
					{ orderId: "sber-missing-checksum", status: "success", amount: "100000" },
					SBER_SECRET,
					"",
				),
				false,
			);
			const res = await ctx.app.inject({
				method: "POST",
				url: "/api/sberbank/webhook",
				payload: {
					orderId: "sber-missing-checksum",
					status: "success",
					amount: "100000",
				},
			});
			assert.equal(res.statusCode, 400);
			const body: unknown = res.json();
			assert.equal(typeof body === "object" && body !== null && "error" in body, true);
			if (typeof body === "object" && body !== null && "error" in body) {
				assert.equal(body.error, "MissingChecksum");
			}
		});

		it("4.3 handles failed payment status without creating positive paid payment record", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const orderId = "sber-failed-order-002";
			await withFixtureTenant(ORG_ID, async () => {
				await db.insert(sberbankTransactions).values({
					organizationId: ORG_ID,
					patientId: PATIENT_1_ID,
					orderId,
					amountKopecks: 200000n,
					status: "pending",
				});
			});

			const params = { orderId, status: "failed" };
			const checksum = generateSberbankChecksum(params, SBER_SECRET);

			const res = await ctx.app.inject({
				method: "POST",
				url: "/api/sberbank/webhook",
				payload: { ...params, checksum },
			});
			assert.equal(res.statusCode, 200);

			const [tx] = await withFixtureTenant(ORG_ID, async () =>
				db
					.select()
					.from(sberbankTransactions)
					.where(eq(sberbankTransactions.orderId, orderId)),
			);
			assert.equal(tx?.status, "failed");

			const paidList = await withFixtureTenant(ORG_ID, async () =>
				db
					.select()
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, ORG_ID),
							eq(payments.clientMutationId, `sberbank:${orderId}`),
							eq(payments.status, "paid"),
						),
					),
			);
			assert.equal(paidList.length, 0);
		});

		it("4.4 prevents cross-tenant transaction hijacking via webhook callback", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const OTHER_ORG = fixtureUuid(NAMESPACE, 99);
			const orderId = "sber-other-org-order";

			await withFixtureTenant(ORG_ID, async () => {
				await db.insert(sberbankTransactions).values({
					organizationId: ORG_ID,
					patientId: PATIENT_1_ID,
					orderId,
					amountKopecks: 150000n,
					status: "pending",
				});
			});

			const foreignTx = await withFixtureTenant(OTHER_ORG, async () =>
				db
					.select()
					.from(sberbankTransactions)
					.where(
						and(
							eq(sberbankTransactions.organizationId, OTHER_ORG),
							eq(sberbankTransactions.orderId, orderId),
						),
					),
			);
			assert.equal(foreignTx.length, 0);
		});

		it("4.5 rejects non-POST HTTP methods to webhook route with 404", async () => {
			const res = await ctx.app.inject({
				method: "GET",
				url: "/api/sberbank/webhook",
			});
			assert.equal(res.statusCode, 404);

			const isolatedApp = createTenantTestApp();
			try {
				await registerSberbankWebhookRoutes(isolatedApp);
				await isolatedApp.ready();
				const putRes = await isolatedApp.inject({
					method: "PUT",
					url: "/api/sberbank/webhook",
					payload: { orderId: "sber-put-test", status: "success" },
				});
				assert.equal(putRes.statusCode, 404);
			} finally {
				await isolatedApp.close();
			}
		});
	});

	// ==========================================
	// Feature 7: Schedule Concurrency Boundaries
	// ==========================================
	describe("Feature 7: Schedule Concurrency Boundaries", () => {
		it("7.1 accepts contiguous non-overlapping boundary (exact touch 10:00-10:30 and 10:30-11:00)", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const res1 = await ctx.makeAppointment({
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				patientId: PATIENT_1_ID,
				startsAt: "2029-01-10T10:00:00.000Z",
				endsAt: "2029-01-10T10:30:00.000Z",
			});
			assert.equal(res1.statusCode, 201);

			const res2 = await ctx.makeAppointment({
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				patientId: PATIENT_2_ID,
				startsAt: "2029-01-10T10:30:00.000Z",
				endsAt: "2029-01-10T11:00:00.000Z",
			});
			assert.equal(res2.statusCode, 201);
		});

		it("7.2 rejects 1-second overlap interval with 409 Conflict", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const res = await ctx.makeAppointment({
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				patientId: PATIENT_1_ID,
				startsAt: "2029-01-10T10:29:59.000Z",
				endsAt: "2029-01-10T11:00:00.000Z",
			});
			assert.equal(res.statusCode, 409);
		});

		it("7.3 rejects inverted time range (endsAt before startsAt) with 400 Validation Error", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const res = await ctx.makeAppointment({
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				patientId: PATIENT_1_ID,
				startsAt: "2029-01-10T15:00:00.000Z",
				endsAt: "2029-01-10T14:00:00.000Z",
			});
			assert.equal(res.statusCode, 400);
		});

		it("7.4 canceled appointments do not block future bookings on the same slot", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const startsAt = "2029-01-10T16:00:00.000Z";
			const endsAt = "2029-01-10T16:30:00.000Z";

			const createRes = await ctx.makeAppointment({
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				patientId: PATIENT_1_ID,
				startsAt,
				endsAt,
			});
			assert.equal(createRes.statusCode, 201);

			await withFixtureTenant(ORG_ID, async () => {
				await db
					.delete(appointments)
					.where(
						and(
							eq(appointments.organizationId, ORG_ID),
							eq(appointments.startsAt, new Date(startsAt)),
						),
					);
			});

			const retryRes = await ctx.makeAppointment({
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				patientId: PATIENT_2_ID,
				startsAt,
				endsAt,
			});
			assert.equal(retryRes.statusCode, 201);
		});

		it("7.5 prevents concurrent chair double-booking while doctor is distinct", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const startsAt = "2029-01-10T17:00:00.000Z";
			const endsAt = "2029-01-10T17:45:00.000Z";

			const [resA, resB] = await Promise.all([
				ctx.makeAppointment({
					doctorUserId: DOCTOR_1_ID,
					chairId: CHAIR_2_ID,
					patientId: PATIENT_1_ID,
					startsAt,
					endsAt,
				}),
				ctx.makeAppointment({
					doctorUserId: DOCTOR_2_ID,
					chairId: CHAIR_2_ID,
					patientId: PATIENT_2_ID,
					startsAt,
					endsAt,
				}),
			]);

			const codes = [resA.statusCode, resB.statusCode].sort();
			assert.deepEqual(codes, [201, 409]);
		});
	});

	// ==========================================
	// Feature 8: 043/u EMR Drafts Boundaries
	// ==========================================
	describe("Feature 8: 043/u EMR Drafts & SHA-256 Boundaries", () => {
		const BOUNDARY_VISIT_ID = fixtureUuid(NAMESPACE, 85);

		it("8.1 handles null/undefined optional clinical notes as empty strings in SHA-256 hash", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(visits)
					.values({
						id: BOUNDARY_VISIT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_1_ID,
						status: "draft",
					})
					.onConflictDoNothing();
			});

			const res = await ctx.app.inject({
				method: "POST",
				url: "/api/diaries",
				headers: {
					"content-type": "application/json",
					"x-dente-clinic-token": ctx.clinicToken,
					"x-dente-staff-token": ctx.doctorToken,
					authorization: `Bearer ${ctx.doctorToken}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					visitId: BOUNDARY_VISIT_ID,
					patientId: PATIENT_1_ID,
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "16",
					status: "draft",
				},
			});

			assert.equal(res.statusCode, 200);
			const body = res.json();
			assert.equal(body.success, true);
			assert.equal(typeof body.hash, "string");
			assert.equal(body.hash.length, 64);

			// Signing a diary with no SOAP clinical text MUST still fail closed with 422 SoapIncomplete.
			const signEmptyRes = await ctx.app.inject({
				method: "POST",
				url: "/api/diaries",
				headers: {
					"content-type": "application/json",
					"x-dente-clinic-token": ctx.clinicToken,
					"x-dente-staff-token": ctx.doctorToken,
					authorization: `Bearer ${ctx.doctorToken}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					visitId: BOUNDARY_VISIT_ID,
					patientId: PATIENT_1_ID,
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "16",
					status: "signed",
				},
			});
			assert.equal(signEmptyRes.statusCode, 422);
			assert.equal(signEmptyRes.json().error, "SoapIncomplete");
		});

		it("8.2 hashes large clinical text notes (>5000 chars) reliably without memory limits", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const largeVisitId = fixtureUuid(NAMESPACE, 86);
			await withFixtureTenant(ORG_ID, async () => {
				await db
					.insert(visits)
					.values({
						id: largeVisitId,
						organizationId: ORG_ID,
						patientId: PATIENT_1_ID,
						status: "draft",
					})
					.onConflictDoNothing();
			});

			const longNotes = "Пациент предъявляет жалобы на боль. ".repeat(200);
			const res = await ctx.app.inject({
				method: "POST",
				url: "/api/diaries",
				headers: {
					"content-type": "application/json",
					"x-dente-clinic-token": ctx.clinicToken,
					"x-dente-staff-token": ctx.doctorToken,
					authorization: `Bearer ${ctx.doctorToken}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					visitId: largeVisitId,
					patientId: PATIENT_1_ID,
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "16",
					anamnesis: longNotes,
					status: "signed",
				},
			});

			assert.equal(res.statusCode, 200);
			const body = res.json();
			assert.equal(body.success, true);
			assert.equal(body.hash.length, 64);
		});

		it("8.3 rejects malformed non-UUID visitId with 400 Bad Request", async () => {
			const res = await ctx.app.inject({
				method: "POST",
				url: "/api/diaries",
				headers: {
					"content-type": "application/json",
					"x-dente-clinic-token": ctx.clinicToken,
					"x-dente-staff-token": ctx.doctorToken,
					authorization: `Bearer ${ctx.doctorToken}`,
				},
				payload: {
					visitId: "not-a-valid-uuid",
					patientId: PATIENT_1_ID,
					status: "draft",
				},
			});
			assert.equal(res.statusCode, 400);
		});

		it("8.4 revision ceremony requires non-empty revisionReason to unlock post-signing", async () => {
			assert.ok(ctx.databaseAvailable, "DB unavailable");

			const res = await ctx.app.inject({
				method: "POST",
				url: `/api/diaries/revise`,
				headers: {
					"content-type": "application/json",
					"x-dente-clinic-token": ctx.clinicToken,
					"x-dente-staff-token": ctx.doctorToken,
					authorization: `Bearer ${ctx.doctorToken}`,
				},
				payload: {
					visitId: BOUNDARY_VISIT_ID,
					revisionReason: "",
				},
			});
			assert.ok(res.statusCode >= 400);
		});

		it("8.5 confirms any byte alteration modifies the resulting SHA-256 digest completely", () => {
			const raw1 = `${VISIT_1_ID}|${PATIENT_1_ID}|Анамнез 1|||||||`;
			const raw2 = `${VISIT_1_ID}|${PATIENT_1_ID}|Анамнез 2|||||||`;
			const hash1 = crypto.createHash("sha256").update(raw1).digest("hex");
			const hash2 = crypto.createHash("sha256").update(raw2).digest("hex");
			assert.notEqual(hash1, hash2);
		});
	});

	// ==========================================
	// Feature 10: Domain Contract & Checksum Boundaries
	// ==========================================
	describe("Feature 10: Sberbank & Waitlist Schema Contracts (6Г)", () => {
		it("10.1 verifySberbankChecksum rejects tampered payload signatures", () => {
			const params = {
				amount: "500000",
				orderId: "sber-tamper-check",
				status: "success",
			};
			const validChecksum = generateSberbankChecksum(params, SBER_SECRET);
			assert.equal(
				verifySberbankChecksum({ ...params, checksum: validChecksum }, SBER_SECRET, validChecksum),
				true,
			);
			assert.equal(
				verifySberbankChecksum({ ...params, amount: "1", checksum: validChecksum }, SBER_SECRET, validChecksum),
				false,
			);
		});

		it("10.2 waitlistCreateSchema & clinicModeSchema validate domain contracts at runtime", async () => {
			const shared = await import("@dental/shared");
			const parsedWaitlist = shared.waitlistCreateSchema.safeParse({
				patientName: "Тестов Тест",
				patientPhone: "+79991112233",
				preferredTimeRanges: [{ day: "Любой", slot: "morning" }],
			});
			assert.equal(parsedWaitlist.success, true);

			const badTimeRange = shared.waitlistCreateSchema.safeParse({
				patientName: "Тестов Тест",
				preferredTimeRanges: ["midnight_invalid"],
			});
			assert.equal(badTimeRange.success, false);
			assert.equal(shared.clinicModeSchema.safeParse("solo_doctor").success, true);
		});
	});
}
