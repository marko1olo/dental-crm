import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import { brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import Fastify from "fastify";
import {
	DEFAULT_PATIENT_DOCUMENTS_LIMIT,
	readIssuedDocumentSnapshot,
	writeIssuedDocumentSnapshot,
	writeStampedDocumentSnapshot,
} from "../db/documentQuery.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	groupImplantInstallationsByVisit,
	MAX_VISITS_PER_AUDIT_BATCH,
	runExpensiveMaterialsInventoryAudit,
} from "../services/daemons/sanpinDaemon/inventoryDeductionRunner.js";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	organizations,
	patientImplantInstallations,
	patients,
	visits,
} from "../db/schema.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../tests/support/fixtureOrganizations.js";
import { signToken } from "../utils/cryptoHelper.js";
import { cacheHeadersPlugin, clearAllCache, getCacheStats } from "./cacheHeaders.js";
import { jsonCompressionPlugin, negotiateJsonEncoding } from "./jsonCompression.js";

function buildLargeCatalogPayload() {
	return {
		items: Array.from({ length: 120 }, (_, i) => ({
			id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
			code: `A16.07.${String(i).padStart(3, "0")}`,
			title: "Восстановление зуба пломбой с использованием светоотверждаемого композита",
			priceKopecks: 450000 + i * 1000,
			category: "therapy",
		})),
	};
}

describe("jsonCompressionPlugin — node:zlib Brotli/Gzip compression & cacheHeaders ordering", () => {
	afterEach(() => {
		clearAllCache();
	});

	it("negotiateJsonEncoding honors RFC 9110 q-values and rejects q=0", () => {
		assert.equal(negotiateJsonEncoding(undefined), null);
		assert.equal(negotiateJsonEncoding(""), null);
		assert.equal(negotiateJsonEncoding("identity"), null);
		assert.equal(negotiateJsonEncoding("br;q=0, gzip;q=0"), null);
		assert.equal(negotiateJsonEncoding("gzip, deflate"), "gzip");
		assert.equal(negotiateJsonEncoding("gzip, deflate, br"), "br");
		assert.equal(negotiateJsonEncoding("br;q=0.5, gzip;q=1.0"), "gzip");
		assert.equal(negotiateJsonEncoding("BR;q=0.9, gzip;q=0.4"), "br");
		assert.equal(negotiateJsonEncoding("deflate, br;q=0, gzip"), "gzip");
	});

	it("compresses JSON > 1024 B with br/gzip, preserves byte-for-byte payload, and skips identity/small/SSE/binary/HEAD/204/already-encoded", async () => {
		const app = Fastify({ logger: false });
		await app.register(cacheHeadersPlugin, { maxCacheEntries: 3 });
		await app.register(jsonCompressionPlugin);

		const largePayload = buildLargeCatalogPayload();
		const largeJson = JSON.stringify(largePayload);
		const rawBytes = Buffer.byteLength(largeJson, "utf8");
		assert.ok(rawBytes > 10_000, "Fixture JSON must be large enough to demonstrate real savings");

		app.get("/api/catalogs/large", async () => largePayload);
		app.get("/api/test/small", async () => ({ ok: true }));
		app.get("/api/test/sse", async (_req, reply) => {
			reply.type("text/event-stream");
			return Readable.from(["data: " + "x".repeat(2048) + "\n\n"]);
		});
		app.get("/api/test/sse-buffered", async (_req, reply) => {
			reply.type("text/event-stream");
			return "data: " + "x".repeat(2048) + "\n\n";
		});
		app.get("/api/test/binary", async (_req, reply) => {
			reply.type("image/png");
			return Buffer.alloc(2048, 0x42);
		});
		app.get("/api/test/empty", async (_req, reply) => {
			return reply.code(204).send();
		});
		app.get("/api/test/preencoded", async (_req, reply) => {
			const gz = gzipSync(Buffer.from(largeJson, "utf8"));
			reply.type("application/json");
			reply.header("Content-Encoding", "gzip");
			return gz;
		});
		app.get("/api/test/ndjson", async (_req, reply) => {
			reply.type("application/x-ndjson");
			return `${JSON.stringify({ row: 1 })}\n`.repeat(120);
		});
		app.get("/api/test/dicom", async (_req, reply) => {
			reply.type("application/dicom");
			return Buffer.alloc(2048, 0x11);
		});
		app.get("/api/test/pdf", async (_req, reply) => {
			reply.type("application/pdf");
			return Buffer.alloc(2048, 0x25);
		});
		app.get("/api/test/notransform", async (_req, reply) => {
			reply.header("Cache-Control", "private, no-transform");
			return largePayload;
		});
		app.get("/api/auth/session-large", async () => largePayload);
		await app.ready();

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: "11111111-1111-4111-8111-111111111111" }, secret, 3600);
		const authHeaders = { "x-dente-clinic-token": clinicToken };

		// 1. identity — uncompressed, weak ETag computed on raw JSON
		const resIdentity = await app.inject({
			method: "GET",
			url: "/api/catalogs/large",
			headers: { ...authHeaders, "accept-encoding": "identity" },
		});
		assert.equal(resIdentity.statusCode, 200);
		assert.equal(resIdentity.headers["content-encoding"], undefined);
		assert.equal(resIdentity.rawPayload.byteLength, rawBytes);
		const etagIdentity = String(resIdentity.headers.etag ?? "");
		assert.ok(etagIdentity.startsWith('W/"'), "Weak ETag must be set");

		// 2. gzip — compressed, smaller, same pre-compression ETag, no duplicate Vary
		const resGzip = await app.inject({
			method: "GET",
			url: "/api/catalogs/large",
			headers: { ...authHeaders, "accept-encoding": "gzip" },
		});
		assert.equal(resGzip.statusCode, 200);
		assert.equal(resGzip.headers["content-encoding"], "gzip");
		assert.equal(resGzip.headers.etag, etagIdentity, "ETag must be computed BEFORE gzip compression");
		assert.equal(Number(resGzip.headers["content-length"]), resGzip.rawPayload.byteLength);
		assert.ok(resGzip.rawPayload.byteLength < rawBytes / 3, `Expected >=3x gzip savings, got ${resGzip.rawPayload.byteLength}/${rawBytes}`);
		assert.equal(gunzipSync(resGzip.rawPayload).toString("utf8"), largeJson);
		const varyTokens = String(resGzip.headers.vary ?? "")
			.split(",")
			.map((v) => v.trim().toLowerCase());
		assert.equal(
			varyTokens.filter((v) => v === "accept-encoding").length,
			1,
			"Vary must include Accept-Encoding exactly once",
		);

		// 3. br — compressed, smaller, same pre-compression ETag
		const resBr = await app.inject({
			method: "GET",
			url: "/api/catalogs/large",
			headers: { ...authHeaders, "accept-encoding": "gzip, deflate, br" },
		});
		assert.equal(resBr.statusCode, 200);
		assert.equal(resBr.headers["content-encoding"], "br");
		assert.equal(resBr.headers.etag, etagIdentity, "ETag must be computed BEFORE brotli compression");
		assert.equal(Number(resBr.headers["content-length"]), resBr.rawPayload.byteLength);
		assert.ok(resBr.rawPayload.byteLength < rawBytes / 4, `Expected >=4x br savings, got ${resBr.rawPayload.byteLength}/${rawBytes}`);
		assert.equal(brotliDecompressSync(resBr.rawPayload).toString("utf8"), largeJson);

		// 4. Conditional 304 — empty body, no Content-Encoding
		const res304 = await app.inject({
			method: "GET",
			url: "/api/catalogs/large",
			headers: {
				...authHeaders,
				"accept-encoding": "br, gzip",
				"if-none-match": etagIdentity,
			},
		});
		assert.equal(res304.statusCode, 304);
		assert.equal(res304.headers["content-encoding"], undefined);
		assert.equal(res304.rawPayload.byteLength, 0);

		// 5. Small JSON <= 1024 B — NOT compressed
		const resSmall = await app.inject({
			method: "GET",
			url: "/api/test/small",
			headers: { "accept-encoding": "br, gzip" },
		});
		assert.equal(resSmall.statusCode, 200);
		assert.equal(resSmall.headers["content-encoding"], undefined);

		// 6. SSE stream & buffered text/event-stream — NOT compressed
		const resSse = await app.inject({
			method: "GET",
			url: "/api/test/sse",
			headers: { "accept-encoding": "br, gzip" },
		});
		assert.equal(resSse.statusCode, 200);
		assert.equal(resSse.headers["content-encoding"], undefined);

		const resSseBuffered = await app.inject({
			method: "GET",
			url: "/api/test/sse-buffered",
			headers: { "accept-encoding": "br, gzip" },
		});
		assert.equal(resSseBuffered.statusCode, 200);
		assert.equal(resSseBuffered.headers["content-encoding"], undefined);

		// 7. Binary PNG — NOT compressed
		const resPng = await app.inject({
			method: "GET",
			url: "/api/test/binary",
			headers: { "accept-encoding": "br, gzip" },
		});
		assert.equal(resPng.statusCode, 200);
		assert.equal(resPng.headers["content-encoding"], undefined);

		// 8. HEAD & 204 — NOT compressed
		const resHead = await app.inject({
			method: "HEAD",
			url: "/api/catalogs/large",
			headers: { ...authHeaders, "accept-encoding": "br, gzip" },
		});
		assert.equal(resHead.statusCode, 200);
		assert.equal(resHead.headers["content-encoding"], undefined);

		const res204 = await app.inject({
			method: "GET",
			url: "/api/test/empty",
			headers: { "accept-encoding": "br, gzip" },
		});
		assert.equal(res204.statusCode, 204);
		assert.equal(res204.headers["content-encoding"], undefined);

		// 9. Already encoded — NOT double-compressed
		const resPre = await app.inject({
			method: "GET",
			url: "/api/test/preencoded",
			headers: { "accept-encoding": "br" },
		});
		assert.equal(resPre.statusCode, 200);
		assert.equal(resPre.headers["content-encoding"], "gzip");
		assert.equal(gunzipSync(resPre.rawPayload).toString("utf8"), largeJson);

		// 10. NDJSON, DICOM, PDF, Cache-Control: no-transform, and /api/auth/* — NOT compressed
		for (const skipUrl of [
			"/api/test/ndjson",
			"/api/test/dicom",
			"/api/test/pdf",
			"/api/test/notransform",
			"/api/auth/session-large",
		]) {
			const resSkip = await app.inject({
				method: "GET",
				url: skipUrl,
				headers: { "accept-encoding": "br, gzip" },
			});
			assert.equal(resSkip.statusCode, 200, `${skipUrl} should return 200`);
			assert.equal(
				resSkip.headers["content-encoding"],
				undefined,
				`${skipUrl} must NOT be compressed`,
			);
		}

		console.log(
			`[COMPRESSION BENCH] raw=${rawBytes}B gzip=${resGzip.rawPayload.byteLength}B (${(rawBytes / resGzip.rawPayload.byteLength).toFixed(2)}x) br=${resBr.rawPayload.byteLength}B (${(rawBytes / resBr.rawPayload.byteLength).toFixed(2)}x)`,
		);

		await app.close();
	});

	it("cacheHeadersPlugin uses BoundedTtlMap and caps entries at maxCacheEntries", async () => {
		const app = Fastify({ logger: false });
		await app.register(cacheHeadersPlugin, { maxCacheEntries: 2 });
		app.get("/api/catalogs/a", async () => ({ a: 1 }));
		app.get("/api/catalogs/b", async () => ({ b: 2 }));
		app.get("/api/catalogs/c", async () => ({ c: 3 }));
		await app.ready();

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: "22222222-2222-4222-8222-222222222222" }, secret, 3600);
		const headers = { "x-dente-clinic-token": clinicToken };

		await app.inject({ method: "GET", url: "/api/catalogs/a", headers });
		await app.inject({ method: "GET", url: "/api/catalogs/b", headers });
		await app.inject({ method: "GET", url: "/api/catalogs/c", headers });

		assert.equal(getCacheStats().entriesCount, 2);
		await app.close();
	});
});

describe("documentQuery async snapshot writes & limit constant", () => {
	it("writeIssuedDocumentSnapshot and writeStampedDocumentSnapshot write asynchronously and return valid sha256", async () => {
		assert.equal(DEFAULT_PATIENT_DOCUMENTS_LIMIT, 100);
		const docId = "00000000-0000-4000-8000-999999999901";
		const html = "<html><body>Тестовый документ</body></html>";
		const expectedHash = createHash("sha256").update(html, "utf8").digest("hex");

		const issued = await writeIssuedDocumentSnapshot(docId, html);
		const stamped = await writeStampedDocumentSnapshot(docId, html + "<!--stamp-->");
		try {
			assert.equal(issued.sha256, expectedHash);
			const readIssued = await readIssuedDocumentSnapshot({
				id: docId,
				status: "issued",
				issuedSnapshotSha256: issued.sha256,
				storagePath: issued.snapshotPath,
			});
			assert.equal(readIssued, html);
			const readTampered = await readIssuedDocumentSnapshot({
				id: docId,
				status: "issued",
				issuedSnapshotSha256: "0".repeat(64),
				storagePath: issued.snapshotPath,
			});
			assert.equal(readTampered, null, "SHA-256 mismatch must return null");
			const readStamped = await readIssuedDocumentSnapshot({
				id: docId,
				status: "issued",
				issuedSnapshotSha256: stamped.sha256,
				storagePath: stamped.snapshotPath,
			});
			assert.equal(readStamped, html + "<!--stamp-->");
			const entries = await readdir(path.dirname(issued.snapshotPath));
			const leftoverTmps = entries.filter(
				(name) => name.includes(docId) && name.endsWith(".tmp"),
			);
			assert.deepEqual(leftoverTmps, [], "Atomic write must leave zero .tmp files behind");
		} finally {
			await rm(issued.snapshotPath, { force: true });
			await rm(stamped.snapshotPath, { force: true });
		}
	});
});

describe("inventoryDeductionRunner groupImplantInstallationsByVisit — zero cross-visit bleed", () => {
	it("does not attribute a linked implant from visit A to visit B of the same patient, and links unlinked implant to closest visit only", () => {
		assert.equal(MAX_VISITS_PER_AUDIT_BATCH, 200);
		const t1 = new Date("2026-12-20T10:00:00.000Z");
		const t2 = new Date("2026-12-20T16:00:00.000Z");
		const eligibleVisits = [
			{ visitId: "visit-b", patientId: "pat-1", createdAt: t2 },
			{ visitId: "visit-a", patientId: "pat-1", createdAt: t1 },
		];
		const installs = [
			{
				id: "imp-linked-a",
				visitId: "visit-a",
				patientId: "pat-1",
				installedAt: t1,
			},
			{
				id: "imp-unlinked-near-b",
				visitId: null,
				patientId: "pat-1",
				installedAt: new Date("2026-12-20T15:30:00.000Z"),
			},
			{
				id: "imp-linked-outside-batch",
				visitId: "visit-old-not-in-batch",
				patientId: "pat-1",
				installedAt: t2,
			},
		];

		const grouped = groupImplantInstallationsByVisit(eligibleVisits, installs);
		assert.deepEqual(
			(grouped.get("visit-a") ?? []).map((r) => r.id),
			["imp-linked-a"],
			"visit-a must receive only its own linked implant",
		);
		assert.deepEqual(
			(grouped.get("visit-b") ?? []).map((r) => r.id),
			["imp-unlinked-near-b"],
			"visit-b must NOT receive visit-a's implant and receives the closest unlinked implant",
		);
	});

	it("PG18 48h boundary: includes 47h59m and 48h00m, excludes 48h01m, and isolates linked implants per visit", async () => {
		const NS = "invAudit48hBoundary";
		const ORG_ID = fixtureUuid(NS, 1);
		const PATIENT_ID = fixtureUuid(NS, 2);
		const VISIT_SURGERY_ID = fixtureUuid(NS, 3);
		const VISIT_ROUTINE_ID = fixtureUuid(NS, 4);
		const IMP_LINKED_ID = fixtureUuid(NS, 5);
		const IMP_47H59M_ID = fixtureUuid(NS, 6);
		const IMP_48H00M_ID = fixtureUuid(NS, 7);
		const IMP_48H01M_ID = fixtureUuid(NS, 8);

		const targetDate = new Date("2026-12-20T12:00:00.000Z");
		const ms47h59m = (47 * 60 + 59) * 60_000;
		const ms48h00m = 48 * 60 * 60_000;
		const ms48h01m = (48 * 60 + 1) * 60_000;

		await purgeFixtureOrganizations([ORG_ID]);
		try {
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Клиника Тест 48ч Граница",
				});
				await tx.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Тестов Граничный Пациент",
				});
				await tx.insert(visits).values([
					{
						id: VISIT_SURGERY_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						status: "signed",
						createdAt: new Date(targetDate.getTime() - 2 * 3600_000),
					},
					{
						id: VISIT_ROUTINE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						status: "signed",
						createdAt: new Date(targetDate.getTime() - 1 * 3600_000),
					},
				]);
				await tx.insert(patientImplantInstallations).values([
					{
						id: IMP_LINKED_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						visitId: VISIT_SURGERY_ID,
						toothNumberFdi: 16,
						implantBrand: "Straumann BLX",
						implantDiameterMm: "4.00",
						implantLengthMm: "10.00",
						finalInsertionTorqueNcm: "35.00",
						installedAt: new Date(targetDate.getTime() - 2 * 3600_000),
					},
					{
						id: IMP_47H59M_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						visitId: null,
						toothNumberFdi: 26,
						implantBrand: "Osstem TS III",
						implantDiameterMm: "4.00",
						implantLengthMm: "10.00",
						finalInsertionTorqueNcm: "35.00",
						installedAt: new Date(targetDate.getTime() - ms47h59m),
					},
					{
						id: IMP_48H00M_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						visitId: null,
						toothNumberFdi: 36,
						implantBrand: "Nobel Active",
						implantDiameterMm: "4.00",
						implantLengthMm: "10.00",
						finalInsertionTorqueNcm: "35.00",
						installedAt: new Date(targetDate.getTime() - ms48h00m),
					},
					{
						id: IMP_48H01M_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						visitId: null,
						toothNumberFdi: 46,
						implantBrand: "Dentium SuperLine",
						implantDiameterMm: "4.00",
						implantLengthMm: "10.00",
						finalInsertionTorqueNcm: "35.00",
						installedAt: new Date(targetDate.getTime() - ms48h01m),
					},
				]);
			});

			const result = await runExpensiveMaterialsInventoryAudit({
				organizationId: ORG_ID,
				targetDate,
				lookbackHours: 48,
			});

			// 3 alerts: linked (surgery visit only!), 47h59m, 48h00m. NOT 48h01m, and NOT duplicated onto routine visit!
			const alertIds = result.alerts.map((a) => a.id);
			assert.equal(result.alerts.length, 3, `Expected 3 alerts, got: ${alertIds.join(", ")}`);
			assert.ok(alertIds.includes(`inv_recon_missing_${VISIT_SURGERY_ID}_${IMP_LINKED_ID}`));
			assert.ok(!alertIds.includes(`inv_recon_missing_${VISIT_ROUTINE_ID}_${IMP_LINKED_ID}`), "Linked implant must NOT bleed into routine visit");
			assert.ok(alertIds.some((id) => id.endsWith(`_${IMP_47H59M_ID}`)), "47h59m unlinked implant must be included");
			assert.ok(alertIds.some((id) => id.endsWith(`_${IMP_48H00M_ID}`)), "48h00m exact boundary implant must be included");
			assert.ok(!alertIds.some((id) => id.endsWith(`_${IMP_48H01M_ID}`)), "48h01m implant must be excluded");
		} finally {
			await purgeFixtureOrganizations([ORG_ID]);
		}
	});
});
