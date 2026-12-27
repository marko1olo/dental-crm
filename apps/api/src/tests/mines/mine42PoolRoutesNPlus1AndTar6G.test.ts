import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import zlib from "node:zlib";
import { generateUuidV7 } from "@dental/shared";
import Fastify from "fastify";
import { and, eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	mdlpItems,
	mdlpOutboxTable,
	organizations,
	patientAlignerHomeCheckins,
	patients,
	users,
} from "../../db/schema.js";
import { registerAestheticOrthoPerioRoutes } from "../../routes/aestheticOrthoPerioRoutes.js";
import { registerMdlpRoutes } from "../../routes/mdlp.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { listOrthoRemoteInbox } from "../../services/aesthetic/orthoCockpitAndMonitoringService.js";
import {
	downloadOnDeviceSttModel,
	resetOnDeviceSttRuntimeProgressForTest,
} from "../../speech/onDeviceStt/modelManager.js";
import {
	extractTarGzSafely,
	resolveSafeTarEntryPath,
	TarExtractionLimitError,
	TarExtractionSecurityError,
} from "../../speech/onDeviceStt/tarGzExtractor.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("mine42PoolRoutesNPlus1AndTar6G", 1);
const DOC_ID = fixtureUuid("mine42PoolRoutesNPlus1AndTar6G", 2);
const PAT_1 = fixtureUuid("mine42PoolRoutesNPlus1AndTar6G", 11);
const PAT_2 = fixtureUuid("mine42PoolRoutesNPlus1AndTar6G", 12);
const PAT_3 = fixtureUuid("mine42PoolRoutesNPlus1AndTar6G", 13);
const PAT_4 = fixtureUuid("mine42PoolRoutesNPlus1AndTar6G", 14);

function buildTarHeader(params: {
	name: string;
	size: number;
	typeFlag?: string;
}): Buffer {
	const header = Buffer.alloc(512, 0);
	const nameBuf = Buffer.from(params.name, "utf8");
	nameBuf.copy(header, 0, 0, Math.min(nameBuf.length, 100));
	Buffer.from("0000644\0", "ascii").copy(header, 100);
	Buffer.from("0000000\0", "ascii").copy(header, 108);
	Buffer.from("0000000\0", "ascii").copy(header, 116);
	Buffer.from(`${params.size.toString(8).padStart(11, "0")}\0`, "ascii").copy(header, 124);
	Buffer.from(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`, "ascii").copy(header, 136);
	Buffer.from("        ", "ascii").copy(header, 148);
	header[156] = (params.typeFlag ?? "0").charCodeAt(0);
	Buffer.from("ustar\0", "ascii").copy(header, 257);
	Buffer.from("00", "ascii").copy(header, 263);

	let sum = 0;
	for (let i = 0; i < 512; i += 1) {
		sum += header[i] ?? 0;
	}
	Buffer.from(`${sum.toString(8).padStart(6, "0")}\0 `, "ascii").copy(header, 148);
	return header;
}

function buildTarGzBuffer(
	entries: ReadonlyArray<{ name: string; data?: Buffer; typeFlag?: string }>,
): Buffer {
	const blocks: Buffer[] = [];
	for (const entry of entries) {
		const data = entry.data ?? Buffer.alloc(0);
		blocks.push(
			buildTarHeader({
				name: entry.name,
				size: data.length,
				typeFlag: entry.typeFlag ?? "0",
			}),
		);
		if (data.length > 0) {
			blocks.push(data);
			const rem = data.length % 512;
			if (rem > 0) {
				blocks.push(Buffer.alloc(512 - rem, 0));
			}
		}
	}
	blocks.push(Buffer.alloc(1024, 0));
	return zlib.gzipSync(Buffer.concat(blocks));
}

describe("MINE-42: MDLP RW Mutation, Portal Idempotency, Ortho N+1 Elimination & Pure-Node Tar.Gz Security (6G)", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Тест MINE-42",
					loginId: `mine42-${ORG_ID.slice(0, 8)}`,
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					organizationId: ORG_ID,
					name: "Клиника Тест MINE-42",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOC_ID,
					organizationId: ORG_ID,
					fullName: "Ортодонт Тестов",
					role: "doctor",
					email: `mine42-${ORG_ID.slice(0, 6)}@test.local`,
				})
				.onConflictDoNothing();
			for (const [idx, pid] of [PAT_1, PAT_2, PAT_3, PAT_4].entries()) {
				await tx
					.insert(patients)
					.values({
						id: pid,
						organizationId: ORG_ID,
						fullName: `Пациент Орто-${idx + 1}`,
					})
					.onConflictDoNothing();
			}
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		resetOnDeviceSttRuntimeProgressForTest();
	});

	it("1. POST /api/mdlp/batch-disposal runs inside READ WRITE defineTenantMutation (not READ ONLY), replays Idempotency-Key, and legacy /disposal-act is 404", async () => {
		const app = Fastify({ logger: false });
		await registerMdlpRoutes(app);
		await app.ready();

		const clinicToken = signToken(
			{ organizationId: ORG_ID, userId: DOC_ID, role: "admin" },
			authTokenSecret(),
		);
		const idemKey = generateUuidV7();
		const serial = `M42${generateUuidV7().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
		const rawBarcode = `010366479800001621${serial}\x1d17280531\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;
		const sgtin = `03664798000016${serial}`;

		try {
			const legacyRes = await app.inject({
				method: "POST",
				url: "/api/mdlp/disposal-act",
				headers: {
					"x-dente-clinic-token": clinicToken,
				},
				payload: { actNumber: "АКТ-42", items: [] },
			});
			assert.equal(legacyRes.statusCode, 404, "Removed /api/mdlp/disposal-act must return 404");

			const res = await app.inject({
				method: "POST",
				url: "/api/mdlp/batch-disposal",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"idempotency-key": idemKey,
				},
				payload: {
					docNum: "АКТ-42",
					items: [{ rawBarcode, costRub: 420 }],
				},
			});
			assert.equal(res.statusCode, 200, res.body);
			const body = res.json() as { success: boolean; disposedCount: number; schemaCode: string };
			assert.equal(body.success, true);
			assert.equal(body.disposedCount, 1);
			assert.equal(body.schemaCode, "531");

			const [savedItem] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({ status: mdlpItems.status })
					.from(mdlpItems)
					.where(and(eq(mdlpItems.organizationId, ORG_ID), eq(mdlpItems.sgtin, sgtin))),
			);
			assert.equal(savedItem?.status, "disposed");

			const outboxRows = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({ id: mdlpOutboxTable.id, schemaCode: mdlpOutboxTable.mdlpSchemaCode })
					.from(mdlpOutboxTable)
					.where(eq(mdlpOutboxTable.organizationId, ORG_ID)),
			);
			assert.equal(outboxRows.length, 1);
			assert.equal(outboxRows[0]?.schemaCode, "531");

			// Replay with same Idempotency-Key succeeds cleanly without hitting double-disposal 400
			const replayRes = await app.inject({
				method: "POST",
				url: "/api/mdlp/batch-disposal",
				headers: {
					"x-dente-clinic-token": clinicToken,
					"idempotency-key": idemKey,
				},
				payload: {
					docNum: "АКТ-42",
					items: [{ rawBarcode, costRub: 420 }],
				},
			});
			assert.equal(replayRes.statusCode, 200, replayRes.body);
			const replayBody = replayRes.json() as { success: boolean; disposedCount: number };
			assert.equal(replayBody.success, true);
			assert.equal(replayBody.disposedCount, 1);
		} finally {
			await app.close();
		}
	});

	it("2. listOrthoRemoteInbox eliminates N+1 queries (constant <= 2 SELECTs regardless of patient count) and populates previousCheckin", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.delete(patientAlignerHomeCheckins)
				.where(eq(patientAlignerHomeCheckins.organizationId, ORG_ID));

			for (const pid of [PAT_1, PAT_2, PAT_3, PAT_4]) {
				for (const step of [1, 2]) {
					await tx.insert(patientAlignerHomeCheckins).values({
						organizationId: ORG_ID,
						patientId: pid,
						alignerStep: step,
						deviceType: "aligners",
						photoFrontKey: `front-${pid}-${step}`,
						photoLeftKey: `left-${pid}-${step}`,
						photoRightKey: `right-${pid}-${step}`,
						angleFrontStorageKey: `front-${pid}-${step}`,
						angleLeftStorageKey: `left-${pid}-${step}`,
						angleRightStorageKey: `right-${pid}-${step}`,
						fitStatus: "pending_review",
						trackingStatus: "pending_review",
						createdAt: new Date(Date.UTC(2026, 11, 10 + step, 10, 0, 0)),
					});
				}
			}
		});

		let selectCallCount = 0;
		const inbox = await withTenantReadCtx(ORG_ID, async (tx) => {
			const origSelect = tx.select.bind(tx);
			const countedTx = new Proxy(tx, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (...args: Parameters<typeof origSelect>) => {
							selectCallCount += 1;
							return origSelect(...args);
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});
			return listOrthoRemoteInbox(countedTx, ORG_ID, "pending_review");
		});

		assert.equal(selectCallCount, 2, `Expected exactly 2 batched SELECTs for 4 patients (0 N+1), got ${selectCallCount}`);
		assert.equal(inbox.length, 8);
		const step2ForPat1 = inbox.find((r) => r.patientId === PAT_1 && r.alignerStep === 2);
		const step2ForPat4 = inbox.find((r) => r.patientId === PAT_4 && r.alignerStep === 2);
		assert.ok(step2ForPat1?.previousCheckin);
		assert.equal(step2ForPat1.previousCheckin.alignerStep, 1);
		assert.ok(step2ForPat4?.previousCheckin);
		assert.equal(step2ForPat4.previousCheckin.alignerStep, 1);
	});

	it("3. Portal /api/portal/ortho/checkins executes inside atomic executeIdempotentMutationTx (replays Idempotency-Key)", async () => {
		const app = Fastify({ logger: false });
		await registerAestheticOrthoPerioRoutes(app);
		await app.ready();

		const portalToken = signToken(
			{
				kind: PORTAL_TOKEN_KIND,
				sub: PAT_1,
				organizationId: ORG_ID,
			},
			authTokenSecret(),
		);
		const idemKey = generateUuidV7();
		const fakePhoto =
			"data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

		try {
			const res1 = await app.inject({
				method: "POST",
				url: "/api/portal/ortho/checkins",
				headers: {
					authorization: `Bearer ${portalToken}`,
					"idempotency-key": idemKey,
				},
				payload: {
					alignerStep: 9,
					deviceType: "aligners",
					front: { imageDataUri: fakePhoto },
					left: { imageDataUri: fakePhoto },
					right: { imageDataUri: fakePhoto },
				},
			});
			assert.equal(res1.statusCode, 201);
			const id1 = (res1.json() as { data: { checkin: { id: string } } }).data.checkin.id;

			const res2 = await app.inject({
				method: "POST",
				url: "/api/portal/ortho/checkins",
				headers: {
					authorization: `Bearer ${portalToken}`,
					"idempotency-key": idemKey,
				},
				payload: {
					alignerStep: 9,
					deviceType: "aligners",
					front: { imageDataUri: fakePhoto },
					left: { imageDataUri: fakePhoto },
					right: { imageDataUri: fakePhoto },
				},
			});
			assert.equal(res2.statusCode, 201);
			const id2 = (res2.json() as { data: { checkin: { id: string } } }).data.checkin.id;
			assert.equal(id2, id1, "Duplicate Idempotency-Key must replay identical checkin without creating duplicate");
		} finally {
			await app.close();
		}
	});

	it("4. Pure-Node streaming tar.gz extractor works on Cyrillic Windows paths and blocks Zip-Slip ../evil, symlinks, and decompression bombs", async () => {
		const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "dente-mine42-tar-"));
		const cyrillicTarget = path.join(tmpBase, "Модель_Речь_Тест");
		const safeArchivePath = path.join(tmpBase, "valid.tar.gz");
		const traversalArchivePath = path.join(tmpBase, "evil_traversal.tar.gz");
		const symlinkArchivePath = path.join(tmpBase, "evil_symlink.tar.gz");
		const bombArchivePath = path.join(tmpBase, "bomb.tar.gz");

		try {
			// A. Valid archive extraction + downloadOnDeviceSttModel end-to-end (0 CLI tar)
			const weightsBytes = Buffer.from("ONNX_WEIGHTS_VOSK_TEST_PAYLOAD_123456", "utf8");
			const validTarGz = buildTarGzBuffer([
				{ name: "model-dir/", typeFlag: "5" },
				{ name: "model-dir/am/final.mdl", data: weightsBytes, typeFlag: "0" },
			]);
			await fs.writeFile(safeArchivePath, validTarGz);

			const extractResult = await extractTarGzSafely(safeArchivePath, cyrillicTarget);
			assert.equal(extractResult.extractedFiles.length, 1);
			const extractedFile = await fs.readFile(path.join(cyrillicTarget, "model-dir", "am", "final.mdl"));
			assert.equal(extractedFile.equals(weightsBytes), true);

			// Verify downloadOnDeviceSttModel with archiveFormat: "tar_gz" on Cyrillic path (0 CLI tar)
			const modelStorageRoot = path.join(tmpBase, "Модели_STT");
			const flatTarGz = buildTarGzBuffer([{ name: "final.mdl", data: weightsBytes, typeFlag: "0" }]);
			const flatSha = createHash("sha256").update(flatTarGz).digest("hex");
			const downloadedFlat = await downloadOnDeviceSttModel("test-tar-gz-flat", {
				storageRootDir: modelStorageRoot,
				totalMemBytesOverride: 16 * 1024 * 1024 * 1024,
				allowLocalHttp: true,
				catalog: [
					{
						modelId: "test-tar-gz-flat",
						engineKind: "vosk_small_ru",
						title: "Test TarGz Flat",
						language: "ru",
						diskSizeMb: 1,
						archiveSizeMb: 1,
						estimatedRamMb: 64,
						cpuRtfEstimate: 0.2,
						minSystemRamGb: 4,
						recommendedForMobileApk: true,
						recommendedForLowSpec4Gb: true,
						archiveFormat: "tar_gz",
						relativeSubdir: "vosk-flat",
						entryFileName: "final.mdl",
						downloadUrl: "http://127.0.0.1/flat-model.tar.gz",
						sha256: flatSha,
						manifestVerified: true,
						descriptionRu: "Тестовая модель",
					},
				],
				fetchFn: async () =>
					new Response(new Uint8Array(flatTarGz), {
						status: 200,
						headers: { "content-length": String(flatTarGz.length) },
					}),
				binaryProbeFn: () => ({ available: true, binaryPath: "mock-vosk" }),
			});
			assert.equal(downloadedFlat.status, "ready");

			// B. Path traversal Zip-Slip attack MUST throw TarExtractionSecurityError
			assert.throws(
				() => resolveSafeTarEntryPath(cyrillicTarget, "../evil.txt"),
				(err: unknown) =>
					err instanceof TarExtractionSecurityError &&
					err.code === "TAR_PATH_TRAVERSAL",
			);
			assert.throws(
				() => resolveSafeTarEntryPath(cyrillicTarget, "C:\\Windows\\System32\\evil.dll"),
				(err: unknown) =>
					err instanceof TarExtractionSecurityError &&
					err.code === "TAR_PATH_TRAVERSAL",
			);

			const evilTarGz = buildTarGzBuffer([
				{ name: "../evil_escaped.txt", data: Buffer.from("pwned"), typeFlag: "0" },
			]);
			await fs.writeFile(traversalArchivePath, evilTarGz);
			await assert.rejects(
				() => extractTarGzSafely(traversalArchivePath, path.join(tmpBase, "safe_out")),
				(err: unknown) =>
					err instanceof TarExtractionSecurityError &&
					err.code === "TAR_PATH_TRAVERSAL",
			);
			const escapedExists = await fs
				.stat(path.join(tmpBase, "evil_escaped.txt"))
				.then(() => true)
				.catch(() => false);
			assert.equal(escapedExists, false, "Traversal file MUST NOT be created outside targetDir");

			// C. Symlink attack MUST throw TarExtractionSecurityError
			const symlinkTarGz = buildTarGzBuffer([
				{ name: "evil_link", typeFlag: "2" },
			]);
			await fs.writeFile(symlinkArchivePath, symlinkTarGz);
			await assert.rejects(
				() => extractTarGzSafely(symlinkArchivePath, path.join(tmpBase, "safe_sym")),
				(err: unknown) =>
					err instanceof TarExtractionSecurityError &&
					err.code === "TAR_UNSUPPORTED_LINK_OR_DEVICE",
			);

			// D. Decompression bomb / size limit MUST throw TarExtractionLimitError
			const bigData = Buffer.alloc(4096, 0x41);
			const bombTarGz = buildTarGzBuffer([{ name: "big.bin", data: bigData, typeFlag: "0" }]);
			await fs.writeFile(bombArchivePath, bombTarGz);
			await assert.rejects(
				() =>
					extractTarGzSafely(bombArchivePath, path.join(tmpBase, "safe_bomb"), {
						maxTotalUncompressedBytes: 1024,
					}),
				(err: unknown) => err instanceof TarExtractionLimitError,
			);
		} finally {
			await fs.rm(tmpBase, { recursive: true, force: true });
		}
	});
});
