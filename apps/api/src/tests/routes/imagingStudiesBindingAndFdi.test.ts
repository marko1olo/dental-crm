/**
 * @file imagingStudiesBindingAndFdi.test.ts
 * @description Unit & integration test suite verifying FDI tooth validation (ISO 3950),
 * zero-mock-defaults, and CBCT Tuner demo vs production tenant isolation.
 *
 * Mandates:
 * - Mandate 8e: Doctor autonomy, robust error reporting.
 * - Mandate 8wy: Zero synthetic mocks in production mode, strict demo isolation.
 * - Mandate 8bd: Red Team Fixer Surgeon verification.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { imagingViewerSessionResponseSchema } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { createDefaultViewerSessionState } from "../../db/imaging/imagingViewerState.js";
import * as schema from "../../db/schema.js";
import { registerStudiesRoutes } from "../../routes/imaging/modules/studiesRegistration.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

process.env.NODE_ENV = "test";
process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
delete process.env.DENTE_CLINICAL_ADMIN_SECRET;

const TEST_ORG_ID = fixtureUuid("imagingStudiesBindingFdiUnit", 1);
const TEST_USER_ID = fixtureUuid("imagingStudiesBindingFdiUnit", 2);

function createAuthHeaders(
	organizationId = TEST_ORG_ID,
	userId = TEST_USER_ID,
): Record<string, string> {
	const token = signToken(
		{
			userId,
			organizationId,
			role: "doctor",
		},
		authTokenSecret(),
	);
	return {
		[STAFF_TOKEN_HEADER]: token,
		authorization: `Bearer ${token}`,
		"x-organization-id": organizationId,
	};
}

describe("Imaging Studies Binding & FDI Validation Suite", () => {
	let app: FastifyInstance;

	before(async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID]);
		await withFixtureTenant(TEST_ORG_ID, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: TEST_ORG_ID, name: "Imaging Binding FDI Unit Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values({
					id: TEST_USER_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Тестовый врач FDI",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});
		app = Fastify();
		await registerStudiesRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([TEST_ORG_ID]);
	});

	it("1. PATCH /api/imaging/studies/:id rejects invalid tooth code 'foo' with 400 and FDI error message (and bind-tooth alias is removed)", async () => {
		assert.equal(
			app.hasRoute({ method: "POST", url: "/api/imaging/studies/:id/bind-tooth" }),
			false,
		);
		const res = await app.inject({
			method: "PATCH",
			url: "/api/imaging/studies/00000000-0000-0000-0000-000000000099",
			headers: createAuthHeaders(),
			payload: { toothCode: "foo" },
		});
		assert.equal(res.statusCode, 400);
		const body = res.json();
		assert.equal(body.error, "ValidationError");
		assert.ok(body.message.includes("FDI"), `Message must reference FDI: ${body.message}`);
	});

	it("2. PATCH /api/imaging/studies/:id rejects negative and non-FDI teeth (-1, 0, 19, 99) with 400", async () => {
		for (const invalidCode of ["-1", "0", "19", "99", "abc"]) {
			const res = await app.inject({
				method: "PATCH",
				url: "/api/imaging/studies/00000000-0000-0000-0000-000000000099",
				headers: createAuthHeaders(),
				payload: { toothCode: invalidCode },
			});
			assert.equal(res.statusCode, 400, `Tooth code "${invalidCode}" must be rejected with 400`);
			const body = res.json();
			assert.equal(body.error, "ValidationError");
		}
	});

	it("3. PATCH /api/imaging/studies/:id passes valid FDI tooth (16) through to database update (404 on unknown ID, not 400)", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: "/api/imaging/studies/00000000-0000-0000-0000-000000000099",
			headers: createAuthHeaders(),
			payload: { toothCode: "16" },
		});
		// Since study 00000000-...-99 doesn't exist, it should return 404 (StudyNotFound), proving FDI validation passed!
		assert.equal(res.statusCode, 404);
	});

	it("4. cbctTunerPatientsHandler isolates demo patient behind showcase/demo mode", async () => {
		// In demo mode:
		const demoRes = await app.inject({
			method: "GET",
			url: "/api/cbct-tuner/patients?demo=true",
			headers: createAuthHeaders(),
		});
		assert.equal(demoRes.statusCode, 200);
		const demoBody = demoRes.json();
		assert.equal(demoBody.ok, true);
		assert.equal(demoBody.patients[0]?.name, "Демо Пациент");

		// In prod mode (no demo flag):
		const prodRes = await app.inject({
			method: "GET",
			url: "/api/cbct-tuner/patients",
			headers: createAuthHeaders(),
		});
		assert.equal(prodRes.statusCode, 200);
		const prodBody = prodRes.json();
		assert.equal(prodBody.ok, true);
		// In production, must NOT return fake "Демо Пациент"
		if (prodBody.patients.length > 0) {
			assert.notEqual(prodBody.patients[0]?.name, "Демо Пациент");
		}
	});

	it("5. cbctTunerVolumeHandler returns 400 if missing id in production, and 404 if file missing", async () => {
		// Missing id in prod -> 400
		const missingIdRes = await app.inject({
			method: "GET",
			url: "/api/cbct-tuner/volume-binary",
			headers: createAuthHeaders(),
		});
		assert.equal(missingIdRes.statusCode, 400);

		// Non-existent id in prod -> 404
		const notFoundRes = await app.inject({
			method: "GET",
			url: "/api/cbct-tuner/volume-binary?id=non-existent-study-volume-id",
			headers: createAuthHeaders(),
		});
		assert.equal(notFoundRes.statusCode, 404);
		assert.equal(notFoundRes.json().error, "NotFound");

		// In demo mode -> returns 200 octet stream
		const demoRes = await app.inject({
			method: "GET",
			url: "/api/cbct-tuner/volume-binary?demo=true",
			headers: createAuthHeaders(),
		});
		assert.equal(demoRes.statusCode, 200);
		assert.equal(demoRes.headers["content-type"], "application/octet-stream");
		assert.equal(demoRes.rawPayload.length, 512 * 512 * 2);
	});
});

describe("Imaging Viewer Session GET/PUT (Real PostgreSQL 18)", () => {
	const orgId = fixtureUuid("imagingStudiesBindingAndFdi", 1);
	const patientId = fixtureUuid("imagingStudiesBindingAndFdi", 2);
	const studyId = fixtureUuid("imagingStudiesBindingAndFdi", 3);
	const viewerDoctorUserId = fixtureUuid("imagingStudiesBindingAndFdi", 5);
	let app: FastifyInstance;

	before(async () => {
		await purgeFixtureOrganizations([orgId]);
		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: orgId,
				name: "Клиника проверки сессии снимка",
			});
			await tx.insert(schema.users).values({
				id: viewerDoctorUserId,
				organizationId: orgId,
				fullName: "Тестовый врач сессии снимков",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Снимков Просмотр Тестович",
			});
			await tx.insert(schema.imagingStudies).values({
				id: studyId,
				organizationId: orgId,
				patientId,
				kind: "opg",
				title: "OPG Read-Only Viewer Session Test",
				status: "available",
				capturedAt: new Date(),
				sourceKind: "manual_upload",
				sourceName: "OPG Sensor",
			});
		});
		app = Fastify();
		await registerStudiesRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([orgId]);
	});

	it("6. GET /api/imaging/studies/:id/viewer-session returns 200 default state without INSERT inside READ ONLY TX, and PUT persists state", async () => {
		const headers = createAuthHeaders(orgId, viewerDoctorUserId);

		const getInitialRes = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${studyId}/viewer-session`,
			headers,
		});
		assert.equal(getInitialRes.statusCode, 200, getInitialRes.body);
		const parsedInitial = imagingViewerSessionResponseSchema.parse(getInitialRes.json());
		assert.equal(parsedInitial.session.studyId, studyId);
		assert.equal(parsedInitial.session.patientId, patientId);
		assert.deepEqual(parsedInitial.session.state, createDefaultViewerSessionState());

		await withFixtureTenant(orgId, async (tx) => {
			const rows = await tx
				.select({ id: schema.imagingViewerSessions.id })
				.from(schema.imagingViewerSessions)
				.where(
					and(
						eq(schema.imagingViewerSessions.organizationId, orgId),
						eq(schema.imagingViewerSessions.studyId, studyId),
					),
				);
			assert.equal(rows.length, 0, "GET must stay read-only and never INSERT a viewer session");
		});

		const putRes = await app.inject({
			method: "PUT",
			url: `/api/imaging/studies/${studyId}/viewer-session`,
			headers,
			payload: {
				patientId,
				state: {
					...createDefaultViewerSessionState(),
					zoom: 1.75,
					brightness: 1.2,
				},
				annotations: [],
			},
		});
		assert.equal(putRes.statusCode, 200, putRes.body);

		const getSavedRes = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${studyId}/viewer-session`,
			headers,
		});
		assert.equal(getSavedRes.statusCode, 200, getSavedRes.body);
		const parsedSaved = imagingViewerSessionResponseSchema.parse(getSavedRes.json());
		assert.equal(parsedSaved.session.state.zoom, 1.75);
		assert.equal(parsedSaved.session.state.brightness, 1.2);
	});

	it("7. GET /api/imaging/studies supports limit+offset, patientId filter, and rejects negative offset with 400", async () => {
		const headers = createAuthHeaders(orgId, viewerDoctorUserId);
		const secondStudyId = fixtureUuid("imagingStudiesBindingAndFdi", 4);
		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(schema.imagingStudies).values({
				id: secondStudyId,
				organizationId: orgId,
				patientId,
				kind: "periapical",
				title: "RVG Pagination Study #2",
				status: "available",
				capturedAt: new Date(Date.now() - 60_000),
				sourceKind: "manual_upload",
				sourceName: "RVG Sensor",
			});
		});

		const firstPageRes = await app.inject({
			method: "GET",
			url: "/api/imaging/studies?limit=50&offset=0",
			headers,
		});
		assert.equal(firstPageRes.statusCode, 200, firstPageRes.body);
		const firstPage = firstPageRes.json() as Array<{ id: string }>;
		assert.equal(firstPage.length, 2);
		assert.equal(firstPage[0]?.id, studyId);
		assert.equal(firstPage[1]?.id, secondStudyId);

		const offsetPageRes = await app.inject({
			method: "GET",
			url: "/api/imaging/studies?limit=1&offset=1",
			headers,
		});
		assert.equal(offsetPageRes.statusCode, 200, offsetPageRes.body);
		const offsetPage = offsetPageRes.json() as Array<{ id: string }>;
		assert.equal(offsetPage.length, 1);
		assert.equal(offsetPage[0]?.id, secondStudyId);

		const byPatientRes = await app.inject({
			method: "GET",
			url: `/api/imaging/studies?patientId=${patientId}`,
			headers,
		});
		assert.equal(byPatientRes.statusCode, 200, byPatientRes.body);
		const byPatient = byPatientRes.json() as Array<{ id: string; patientId?: string | null }>;
		assert.equal(byPatient.length, 2);
		assert.ok(byPatient.every((item) => item.patientId === patientId));

		const negativeOffsetRes = await app.inject({
			method: "GET",
			url: "/api/imaging/studies?limit=50&offset=-1",
			headers,
		});
		assert.equal(negativeOffsetRes.statusCode, 400, negativeOffsetRes.body);
	});
});
