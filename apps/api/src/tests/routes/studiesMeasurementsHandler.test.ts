import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { saveImagingMeasurementsForStudy } from "../../db/imagingMeasurementsQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import { fixtureUuid, withFixtureTenant } from "../support/fixtureOrganizations.js";
import { registerStudiesRoutes } from "../../routes/imaging/studiesRoutes.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { getMeasurementsHandler } from "../../routes/imaging/modules/studiesMeasurementsHandler.js";
import type { StudiesQueryContext } from "../../routes/imaging/imagingHelpers.js";

describe("studiesMeasurementsHandler RLS tx forwarding", () => {
	const orgId = fixtureUuid("measHandler", 1);
	const patientId = fixtureUuid("measHandler", 2);
	const studyId = randomUUID();

	before(async () => {
		await withFixtureTenant(orgId, async () => {
			await db.insert(schema.organizations).values({ id: orgId, name: "Клиника RLS измерений" }).onConflictDoNothing();
			await db.insert(schema.patients).values({ id: patientId, organizationId: orgId, fullName: "Тест RLS" }).onConflictDoNothing();
			await db.insert(schema.imagingStudies).values({
				id: studyId,
				organizationId: orgId,
				patientId,
				kind: "cbct",
				title: "CBCT RLS tx test",
				toothCode: "36",
				status: "available",
				capturedAt: new Date(),
				sourceKind: "manual_upload",
				sourceName: "Test",
			});
		});
		await saveImagingMeasurementsForStudy(orgId, studyId, patientId, [
			{
				id: randomUUID(),
				toothCode: "36",
				annotationType: "distance",
				coordinates: { startX: 1, startY: 2, endX: 5, endY: 2 },
				measurements: { lengthMm: 4.0, distanceMm: 4.0 },
				notes: "RLS tx check",
			},
		]);
	});

	after(async () => {
		await withFixtureTenant(orgId, async () => {
			await db.delete(schema.imagingAnnotations).where(eq(schema.imagingAnnotations.organizationId, orgId));
			await db.delete(schema.imagingStudies).where(eq(schema.imagingStudies.organizationId, orgId));
			await db.delete(schema.patients).where(eq(schema.patients.organizationId, orgId));
			await db.delete(schema.users).where(eq(schema.users.organizationId, orgId));
			await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
		});
	});

	it("reuses the caller's tx for BOTH study lookup and annotations query inside getMeasurementsHandler", async () => {
		let txSelectCalls = 0;
		const app = createTenantTestApp();
		await registerStudiesRoutes(app);

		await withTenantWriteCtx(orgId, async (realTx) => {
			const instrumentedTx = new Proxy(realTx, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (...args: Parameters<typeof target.select>) => {
							txSelectCalls += 1;
							return target.select(...args);
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});

			let statusCode = 0;
			let sentBody: unknown = null;
			const fakeReply = new Proxy({} as StudiesQueryContext["reply"], {
				get(target, prop) {
					if (prop === "code") {
						return (c: number) => {
							statusCode = c;
							return fakeReply;
						};
					}
					if (prop === "send") {
						return (body: unknown) => {
							sentBody = body;
							return fakeReply;
						};
					}
					return Reflect.get(target, prop);
				},
			});

			const fakeRequest = new Proxy({} as StudiesQueryContext["request"], {
				get(target, prop) {
					if (prop === "params") return { id: studyId };
					if (prop === "user") return { role: "doctor" };
					return Reflect.get(target, prop);
				},
			});

			const ctx: StudiesQueryContext = {
				tx: instrumentedTx,
				principal: {
					role: "doctor",
					clinicalRole: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
					organizationId: orgId,
					userId: patientId,
					fullName: "Тест RLS",
					sessionId: null,
					authMode: "staff_token",
				},
				organizationId: orgId,
				request: fakeRequest,
				reply: fakeReply,
			};

			await getMeasurementsHandler(ctx);
			assert.equal(statusCode, 200);
			assert.ok(Array.isArray(sentBody));
			assert.equal(sentBody.length, 1);
			// 1 select for imagingStudies + 1 select for imagingAnnotations MUST BOTH run on caller's tx!
			assert.equal(txSelectCalls, 2, "Expected both study lookup and annotations query to run on passed tx");
		});

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: orgId }, secret);
		const doctorUserId = fixtureUuid("measHandler", 3);
		await withFixtureTenant(orgId, async (tx) => {
			await tx
				.insert(schema.users)
				.values({
					id: doctorUserId,
					organizationId: orgId,
					fullName: "Тестовый врач измерений",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});
		const staffToken = signToken({ role: "doctor", organizationId: orgId, userId: doctorUserId }, secret);
		const res = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${studyId}/measurements`,
			headers: {
				authorization: `Bearer ${staffToken}`,
				"x-dente-clinic-token": clinicToken,
			},
		});
		assert.equal(res.statusCode, 200);
		const rows = JSON.parse(res.body);
		assert.equal(Array.isArray(rows), true);
		assert.equal(rows.length, 1);
	});
});
