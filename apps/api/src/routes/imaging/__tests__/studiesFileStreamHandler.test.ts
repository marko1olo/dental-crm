import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { db } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { imagingStudies, organizations, patients } from "../../../db/schema.js";
import { eq } from "drizzle-orm";
import { fileStreamHandler } from "../modules/studiesFileStreamHandler.js";
import type { StudiesReadContext } from "../imagingHelpers.js";
import { getPacsTenantStorageDir } from "../../../services/imaging/localPacsStorageService.js";

const ORG_A = "0195f1a0-0000-7000-8000-00000000096a";
const ORG_B = "0195f1a0-0000-7000-8000-00000000096b";
const PATIENT_A = "0195f1a0-0000-7000-8000-00000000096c";
const STUDY_A = "0195f1a0-0000-7000-8000-00000000096d";

const hasDb = Boolean(db && process.env.DATABASE_URL);

describe("studiesFileStreamHandler — private ETag, 304, Range 206/416, and 152-FZ tenant isolation", () => {
	let tempRoot = "";
	let storageFilePath = "";
	const sampleBytes = Buffer.from("DICM-STREAM-TEST-PAYLOAD-0123456789ABCDEF-END");

	before(async () => {
		if (!hasDb) return;
		const orgDir = getPacsTenantStorageDir(ORG_A);
		await fs.promises.mkdir(orgDir, { recursive: true });
		tempRoot = path.join(orgDir, `test_stream_${Date.now()}.dcm`);
		storageFilePath = tempRoot;
		await fs.promises.writeFile(storageFilePath, sampleBytes);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Stream Org A", slug: `stream-a-${Date.now()}` })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Тестовый Пациент КЛКТ",
					phone: "+79000000961",
				})
				.onConflictDoNothing();
			await tx
				.insert(imagingStudies)
				.values({
					id: STUDY_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "cbct",
					modality: "CBCT",
					title: "КЛКТ тест стриминга",
					storagePath: storageFilePath,
					capturedAt: new Date(),
					sourceKind: "dicom_file",
					sourceName: "test_stream.dcm",
				})
				.onConflictDoNothing();
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Stream Org B", slug: `stream-b-${Date.now()}` })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (storageFilePath) {
			await fs.promises.rm(storageFilePath, { force: true });
		}
		if (!hasDb) return;
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(imagingStudies).where(eq(imagingStudies.id, STUDY_A));
			await tx.delete(patients).where(eq(patients.id, PATIENT_A));
			await tx.delete(organizations).where(eq(organizations.id, ORG_A));
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.delete(organizations).where(eq(organizations.id, ORG_B));
		});
	});

	function createTestServer(orgIdForRequest: string) {
		const app = Fastify();
		app.get("/api/imaging/studies/:id/file", async (request: FastifyRequest, reply: FastifyReply) => {
			const ctx: StudiesReadContext = {
				organizationId: orgIdForRequest,
				principal: null,
				request,
				reply,
				runReadTx: (fn) => withTenantReadCtx(orgIdForRequest, fn),
			};
			return fileStreamHandler(ctx);
		});
		return app;
	}

	it("rejects invalid study UUID with 400", async () => {
		const app = createTestServer(ORG_A);
		try {
			const res = await app.inject({
				method: "GET",
				url: "/api/imaging/studies/not-a-uuid/file",
			});
			assert.equal(res.statusCode, 400);
		} finally {
			await app.close();
		}
	});

	it("serves full 200 with private immutable Cache-Control, Vary, ETag, and Accept-Ranges", async () => {
		assert.ok(hasDb, "PostgreSQL 18 DATABASE_URL is required for studiesFileStreamHandler integration test");
		const app = createTestServer(ORG_A);
		// Wait for headers and body cleanly on valid Range/ETag cases
		try {
			const res = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_A}/file`,
			});
			assert.equal(res.statusCode, 200);
			assert.equal(res.headers["cache-control"], "private, max-age=86400, must-revalidate");
			assert.equal(res.headers["accept-ranges"], "bytes");
			assert.equal(res.headers.vary, "Authorization");
			assert.ok(typeof res.headers.etag === "string" && res.headers.etag.startsWith('W/"'));
			assert.equal(res.rawPayload.toString(), sampleBytes.toString());

			// Versioned URL -> immutable allowed
			const immutableRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_A}/file?v=rev1`,
			});
			assert.equal(immutableRes.statusCode, 200);
			assert.equal(immutableRes.headers["cache-control"], "private, max-age=86400, immutable");

			// Conditional If-None-Match -> 304 Not Modified (0 bytes)
			const notMod = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_A}/file`,
				headers: { "if-none-match": res.headers.etag },
			});
			assert.equal(notMod.statusCode, 304);
			assert.equal(notMod.rawPayload.byteLength, 0);
			assert.equal(notMod.headers["cache-control"], "private, max-age=86400, must-revalidate");

			// Valid Range -> 206 Partial Content
			const partial = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_A}/file`,
				headers: { range: "bytes=5-15" },
			});
			assert.equal(partial.statusCode, 206);
			assert.equal(partial.headers["content-range"], `bytes 5-15/${sampleBytes.byteLength}`);
			assert.equal(partial.headers["content-length"], "11");
			assert.equal(partial.rawPayload.toString(), sampleBytes.subarray(5, 16).toString());

			// Malformed and out-of-bounds Range -> 416 Range Not Satisfiable
			for (const badRange of [
				`bytes=${sampleBytes.byteLength + 10}-${sampleBytes.byteLength + 20}`,
				"bytes=999999-",
				"bytes=abc-def",
			]) {
				const oob = await app.inject({
					method: "GET",
					url: `/api/imaging/studies/${STUDY_A}/file`,
					headers: { range: badRange },
				});
				assert.equal(oob.statusCode, 416, `Expected 416 for Range: ${badRange}`);
				assert.equal(oob.headers["content-range"], `bytes */${sampleBytes.byteLength}`);
			}

			// Cross-tenant orgId MUST return 404 even when sending a matching If-None-Match ETag (152-FZ!)
			const otherOrgApp = createTestServer(ORG_B);
			try {
				const stolen = await otherOrgApp.inject({
					method: "GET",
					url: `/api/imaging/studies/${STUDY_A}/file`,
					headers: { "if-none-match": res.headers.etag },
				});
				assert.equal(stolen.statusCode, 404);
			} finally {
				await otherOrgApp.close();
			}
		} finally {
			await app.close();
		}
	});
});
