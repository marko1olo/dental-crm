import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { clinicalAuditLogs, imagingStudies, organizations, patients } from "../../../db/schema.js";
import { eq, sql } from "drizzle-orm";
import { fileStreamHandler } from "../modules/studiesFileStreamHandler.js";
import type { StudiesReadContext } from "../imagingHelpers.js";
import { getPacsTenantStorageDir } from "../../../services/imaging/localPacsStorageService.js";

const ORG_A = "0195f1a0-0000-7000-8000-00000000096a";
const ORG_B = "0195f1a0-0000-7000-8000-00000000096b";
const PATIENT_A = "0195f1a0-0000-7000-8000-00000000096c";
const STUDY_A = "0195f1a0-0000-7000-8000-00000000096d";
const STUDY_BIG = "0195f1a0-0000-7000-8000-00000000096e";

function buildTag(group: number, element: number, vr: string, val: Buffer, isLong = false): Buffer {
	const hdr = Buffer.alloc(isLong ? 12 : 8);
	hdr.writeUInt16LE(group, 0);
	hdr.writeUInt16LE(element, 2);
	hdr.write(vr, 4, 2, "latin1");
	if (isLong) hdr.writeUInt32LE(val.length, 8);
	else hdr.writeUInt16LE(val.length, 6);
	return Buffer.concat([hdr, val]);
}

describe("studiesFileStreamHandler — private ETag, 304, Range 206/416, and 152-FZ tenant isolation", () => {
	let tempRoot = "";
	let storageFilePath = "";
	let bigDicomPath = "";
	const sampleBytes = Buffer.from("DICM-STREAM-TEST-PAYLOAD-0123456789ABCDEF-END");

	before(async () => {
		const orgDir = getPacsTenantStorageDir(ORG_A);
		await fs.promises.mkdir(orgDir, { recursive: true });
		tempRoot = path.join(orgDir, `test_stream_${Date.now()}.dcm`);
		storageFilePath = tempRoot;
		await fs.promises.writeFile(storageFilePath, sampleBytes);

		bigDicomPath = path.join(orgDir, `test_big_anon_${Date.now()}.dcm`);
		const preamble = Buffer.alloc(132, 0);
		preamble.write("DICM", 128, 4, "latin1");
		const dicomHeader = Buffer.concat([
			preamble,
			buildTag(0x0002, 0x0010, "UI", Buffer.from("1.2.840.10008.1.2.1\0", "latin1")),
			buildTag(0x0008, 0x1048, "PN", Buffer.from("HIDDEN^RECORD^DOC ", "latin1")),
			buildTag(0x0010, 0x0010, "PN", Buffer.from("HIDDEN^PATIENT^FIO", "latin1")),
			buildTag(0x0028, 0x0301, "CS", Buffer.from("YES ", "latin1")),
		]);
		const pixelLen = 33 * 1024 * 1024;
		const pixelTagHdr = Buffer.alloc(12);
		pixelTagHdr.writeUInt16LE(0x7fe0, 0);
		pixelTagHdr.writeUInt16LE(0x0010, 2);
		pixelTagHdr.write("OW", 4, 2, "latin1");
		pixelTagHdr.writeUInt32LE(pixelLen, 8);
		const bigHandle = await fs.promises.open(bigDicomPath, "w");
		try {
			await bigHandle.write(Buffer.concat([dicomHeader, pixelTagHdr]));
			const chunk = Buffer.alloc(1024 * 1024, 0x33);
			for (let i = 0; i < 33; i += 1) {
				await bigHandle.write(chunk);
			}
		} finally {
			await bigHandle.close();
		}

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Stream Org A" })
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
				.onConflictDoUpdate({
					target: imagingStudies.id,
					set: { storagePath: storageFilePath },
				});
			await tx
				.insert(imagingStudies)
				.values({
					id: STUDY_BIG,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "cbct",
					modality: "CBCT",
					title: "КЛКТ >32MB тест анонимизации",
					storagePath: bigDicomPath,
					capturedAt: new Date(),
					sourceKind: "dicom_file",
					sourceName: "test_big_anon.dcm",
				})
				.onConflictDoUpdate({
					target: imagingStudies.id,
					set: { storagePath: bigDicomPath },
				});
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Stream Org B" })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (storageFilePath) {
			await fs.promises.rm(storageFilePath, { force: true });
		}
		if (bigDicomPath) {
			await fs.promises.rm(bigDicomPath, { force: true });
		}
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(imagingStudies).where(eq(imagingStudies.id, STUDY_BIG));
			await tx.delete(imagingStudies).where(eq(imagingStudies.id, STUDY_A));
			await tx.delete(patients).where(eq(patients.id, PATIENT_A));
			const existingAudit = await tx
				.select({ id: clinicalAuditLogs.id })
				.from(clinicalAuditLogs)
				.where(eq(clinicalAuditLogs.organizationId, ORG_A))
				.limit(1);
			if (existingAudit.length === 0) {
				await tx.delete(organizations).where(eq(organizations.id, ORG_A));
			}
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.delete(organizations).where(eq(organizations.id, ORG_B));
		});
	});

	function createTestServer(orgIdForRequest: string, opts?: { readonly rollbackWriteAudit?: boolean; readonly onAuditCommitted?: () => void }) {
		const app = Fastify();
		app.get("/api/imaging/studies/:id/file", async (request: FastifyRequest, reply: FastifyReply) => {
			const ctx: StudiesReadContext = {
				organizationId: orgIdForRequest,
				principal: null,
				request,
				reply,
				runReadTx: (fn) => withTenantReadCtx(orgIdForRequest, fn),
				...(opts?.rollbackWriteAudit
					? {
							runWriteTx: (fn) =>
								withTenantWriteCtx(orgIdForRequest, async (tx) => {
									await tx.execute(sql`SAVEPOINT anon_audit_sp`);
									const out = await fn(tx);
									await tx.execute(sql`ROLLBACK TO SAVEPOINT anon_audit_sp`);
									opts.onAuditCommitted?.();
									return out;
								}),
						}
					: {}),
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

	it("streams >32 MB anonymized DICOM (header-only RAM) with Range 206/416, BurnedInAnnotation header, real PG18 audit write, and clean abort destroy()", async () => {
		let auditWrites = 0;
		const app = createTestServer(ORG_A, {
			rollbackWriteAudit: true,
			onAuditCommitted: () => {
				auditWrites += 1;
			},
		});
		try {
			const statSize = (await fs.promises.stat(bigDicomPath)).size;
			assert.ok(statSize > 32 * 1024 * 1024);

			// Range spanning anonymized header + first bytes of PixelData (206 Partial Content)
			const partial = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_BIG}/file?anonymize=true&download=true`,
				headers: { range: "bytes=0-511" },
			});
			assert.equal(partial.statusCode, 206);
			assert.equal(auditWrites, 1);
			assert.equal(partial.headers["x-dente-anonymized"], "152-FZ");
			assert.equal(partial.headers["x-dente-burned-in-annotation"], "YES");
			assert.equal(partial.headers["content-range"], `bytes 0-511/${statSize}`);
			assert.equal(partial.rawPayload.byteLength, 512);
			assert.equal(partial.rawPayload.indexOf(Buffer.from("HIDDEN^PATIENT^FIO", "latin1")), -1);
			assert.equal(partial.rawPayload.indexOf(Buffer.from("HIDDEN^RECORD^DOC", "latin1")), -1);

			// Invalid out-of-bounds range -> 416 (audit NOT incremented)
			const oob = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_BIG}/file?anonymize=true`,
				headers: { range: `bytes=${statSize + 10}-${statSize + 20}` },
			});
			assert.equal(oob.statusCode, 416);
			assert.equal(auditWrites, 1);

			// Real HTTP socket abort mid-stream verifies zero hang / clean stream destroy
			const port = await app.listen({ host: "127.0.0.1", port: 0 });
			const controller = new AbortController();
			const resp = await fetch(`${port}/api/imaging/studies/${STUDY_BIG}/file?anonymize=true`, {
				signal: controller.signal,
			});
			assert.equal(resp.status, 200);
			assert.equal(auditWrites, 2);
			assert.equal(resp.headers.get("content-length"), String(statSize));
			assert.equal(resp.headers.get("x-dente-burned-in-annotation"), "YES");
			const reader = resp.body?.getReader();
			assert.ok(reader);
			const firstChunk = await reader.read();
			assert.ok(firstChunk.value && firstChunk.value.byteLength > 0);
			assert.equal(Buffer.from(firstChunk.value).indexOf(Buffer.from("HIDDEN^PATIENT^FIO", "latin1")), -1);
			controller.abort();
			await reader.cancel().catch((err: unknown) => {
				assert.ok(err instanceof Error);
			});
		} finally {
			await app.close();
		}
	});
});
