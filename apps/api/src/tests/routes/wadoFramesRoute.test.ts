import assert from "node:assert/strict";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema.js";
import { registerDicomwebRoutes } from "../../routes/dicomweb/modules/dicomwebRegistration.js";
import {
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

process.env.NODE_ENV = "test";
process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

describe("W16-HW-01: WADO Retrieve Frames RLS Tenant Transaction Scope", () => {
	const orgAId = fixtureUuid("wadoFramesOrgA", 1);
	const orgBId = fixtureUuid("wadoFramesOrgB", 2);
	const studyId = fixtureUuid("wadoFramesStudy", 3);
	const seriesId = fixtureUuid("wadoFramesSeries", 4);
	const instanceId = fixtureUuid("wadoFramesInst", 5);
	const userAId = fixtureUuid("wadoFramesUser", 9);
	const userBId = fixtureUuid("wadoFramesUser", 10);

	const studyUid = "1.2.826.0.1.3680043.10.100.1";
	const seriesUid = "1.2.826.0.1.3680043.10.100.2";
	const instanceUid = "1.2.826.0.1.3680043.10.100.3";

	let headersOrgA: Record<string, string> = {};
	let headersOrgB: Record<string, string> = {};

	const relativeTestFile = path.posix.join("uploads", "pacs", orgAId, "wado-frame-test.dcm");
	const absoluteTestFile = path.resolve(process.cwd(), relativeTestFile);

	before(async () => {
		await fs.mkdir(path.dirname(absoluteTestFile), { recursive: true });
		const samplePath = fsSync.existsSync(path.resolve(process.cwd(), ".data/dicom/test.dcm"))
			? path.resolve(process.cwd(), ".data/dicom/test.dcm")
			: path.resolve(process.cwd(), "../../.data/dicom/test.dcm");
		await fs.copyFile(samplePath, absoluteTestFile);

		await withFixtureTenant(orgAId, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: orgAId, name: "WADO Org A" })
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values({
					id: userAId,
					organizationId: orgAId,
					fullName: "WADO Doctor A",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.imagingStudies)
				.values({
					id: studyId,
					organizationId: orgAId,
					dicomStudyUid: studyUid,
					title: "WADO Frame RLS Study",
					modality: "cbct",
					kind: "cbct",
					capturedAt: new Date(),
					sourceKind: "dicom_file",
					sourceName: "WADO Test",
					status: "available",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.imagingSeries)
				.values({
					id: seriesId,
					organizationId: orgAId,
					studyId,
					dicomSeriesUid: seriesUid,
					seriesNumber: 1,
					modality: "CT",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.imagingInstances)
				.values({
					id: instanceId,
					organizationId: orgAId,
					seriesId,
					dicomSopInstanceUid: instanceUid,
					instanceNumber: 1,
					storagePath: relativeTestFile,
					fileSizeBytes: 256n,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(orgBId, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: orgBId, name: "WADO Org B" })
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values({
					id: userBId,
					organizationId: orgBId,
					fullName: "WADO Doctor B",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const sessionA = await issueStaffSession({
			organizationId: orgAId,
			user: {
				id: userAId,
				fullName: "WADO Doctor A",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const sessionB = await issueStaffSession({
			organizationId: orgBId,
			user: {
				id: userBId,
				fullName: "WADO Doctor B",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headersOrgA = {
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
			authorization: `Bearer ${sessionA.staffToken}`,
		};
		headersOrgB = {
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
			authorization: `Bearer ${sessionB.staffToken}`,
		};
	});

	after(async () => {
		try {
			await withFixtureTenant(orgAId, async (tx) => {
				await tx
					.delete(schema.imagingInstances)
					.where(eq(schema.imagingInstances.organizationId, orgAId));
				await tx
					.delete(schema.imagingSeries)
					.where(eq(schema.imagingSeries.organizationId, orgAId));
				await tx
					.delete(schema.imagingStudies)
					.where(eq(schema.imagingStudies.organizationId, orgAId));
			});
			invalidateStaffSessionCache(userAId, orgAId);
			invalidateStaffSessionCache(userBId, orgBId);
			await purgeFixtureOrganizations([orgAId, orgBId]);
			await fs.rm(path.resolve(process.cwd(), "uploads", "pacs", orgAId), {
				recursive: true,
				force: true,
			});
		} catch (err) {
			console.warn("[wadoFramesRoute.test] best-effort teardown warning:", err);
		}
	});

	it("binds wadoFramesRoute queries to withTenantReadCtx tx and blocks cross-tenant access", async () => {
		const app = Fastify({ logger: false });
		await registerDicomwebRoutes(app);
		await app.ready();

		try {
			// Org B must NEVER resolve Org A's study/instance frame inside withTenantReadCtx RLS
			const crossTenantRes = await app.inject({
				method: "GET",
				url: `/api/dicomweb/studies/${studyUid}/series/${seriesUid}/instances/${instanceUid}/frames/1`,
				headers: headersOrgB,
			});
			assert.equal(crossTenantRes.statusCode, 404);
			assert.equal(crossTenantRes.json().error, "DicomInstanceNotFound");

			// Org A resolves inside RLS tx (200 or 422 if minimal header has no pixel data, never 403/500)
			const ownTenantRes = await app.inject({
				method: "GET",
				url: `/api/dicomweb/studies/${studyUid}/series/${seriesUid}/instances/${instanceUid}/frames/1`,
				headers: headersOrgA,
			});
			assert.ok(
				ownTenantRes.statusCode === 200 || ownTenantRes.statusCode === 422,
				`Expected own tenant to reach DICOM frame parser (got ${ownTenantRes.statusCode})`,
			);
		} finally {
			await app.close();
		}
	});
});
