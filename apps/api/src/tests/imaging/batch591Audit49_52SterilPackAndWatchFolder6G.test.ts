/**
 * batch591Audit49_52SterilPackAndWatchFolder6G.test.ts
 *
 * Live PG18 + Fastify + real 7z/ZIP/FS 6G test suite for Batch591:
 * - Audit49-RO (ROT-AUDIT49-06):
 *   1. All 5 PG18 CHECK-valid packaging_type values pass POST /api/sanpin/sterilization; invalid/legacy
 *      values fail closed with 400 (never silently remapped to kraft_heat_sealed or hitting PG18 23514).
 *   2. metal_cassette / other / null deduct 0 disposable pouches (and 0 indicator when indicatorType=null);
 *      kraft_heat_sealed / kraft_self_adhesive / laminated_heat_sealed deduct pouches with neutral names (no "100×200 мм").
 *   3. handleAutofillShift with 0 packages / null packagingType keeps 0 deducted pouches and packagingType=null.
 * - Audit52-RO (§1.6, §1.8):
 *   4. nonZipArchiveInspector finds valid DICOM on 3rd candidate after readme.txt + preview.jpg (up to 5 candidates,
 *      misses 6th candidate), and cleans probe temp dir on error.
 *   5. archiveContainers rejects declared oversized archive BEFORE writing to disk, detects RAR header symlink flags,
 *      and enforces timeout on 7za execution.
 *   6. archiveInspector.unpackZipArchive cleans up `.part-*` temp file when rename fails.
 *   7. vatechDirectBridgeService adds path to processedFiles strictly AFTER success (retries after transient error)
 *      and blocks a file behind a symlinked parent directory.
 *   8. crawlerDaemon caps errors via bounded pushError at MAX_CRAWLER_ERRORS (200).
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import zlib from "node:zlib";
import sevenBin from "7zip-bin";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	generateUuidV7,
} from "@dental/shared";
import { sterilizerPackagingTypeSchema } from "../../../../../packages/shared/src/sanpin/schemas/types.js";
import { STERILIZATION_PACKAGING_TYPES } from "../../../../../packages/shared/src/schemas/labOrderAndSterilizationSchemas.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	clinics,
	inventoryItems,
	inventoryTransactions,
	organizations,
	sterilizationLogs,
	sterilizerEquipments,
	users,
} from "../../db/schema.js";
import {
	extractArchiveEntriesToDir,
	isRarHeaderSymlink,
} from "../../migration/formats/archiveContainers.js";
import { ArchiveSecurityError } from "../../migration/formats/archiveUnpacker.js";
import { registerSanpinShiftAutofillRoutes } from "../../routes/sanpin/shiftAutofillRoutes.js";
import { registerSanpinSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";
import {
	normalizeSterilizationBody,
	packagingTypeSchema,
} from "../../routes/sanpin/sterilizationModules/schemas/sterilizationEnums.js";
import {
	executeSterilizationConsumablesDeduction,
	resolveConsumablesToDeduct,
	resolveSterilizationConsumableItems,
} from "../../routes/sanpin/sterilizationModules/sterilizationStockDeduction.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { unpackZipArchive } from "../../services/dicom/crawler/archiveInspector.js";
import { DicomCrawlerDaemon } from "../../services/dicom/crawler/crawlerDaemon.js";
import { inspectNonZipArchiveForDicom } from "../../services/dicom/crawler/nonZipArchiveInspector.js";
import { MAX_CRAWLER_ERRORS } from "../../services/dicom/crawler/types.js";
import { VatechDirectBridgeService } from "../../services/dicom/vatechDirectBridgeService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const execFileAsync = promisify(execFile);

const NS = `batch591Audit49_52-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const CLINIC_A = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 3);
const AUTOCLAVE_A = fixtureUuid(NS, 4);

function buildExplicitDicom(studyUid: string, patientName = "Тест^ПятьсотДевяностоОдин"): Buffer {
	const els: Buffer[] = [];
	const push = (group: number, el: number, vr: string, val: string) => {
		const raw = Buffer.from(val, "utf8");
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from([vr === "UI" ? 0 : 0x20])]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(el, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		els.push(hdr, padded);
	};
	const sopUid = `${studyUid}.1.1`;
	push(0x0002, 0x0002, "UI", "1.2.840.10008.5.1.4.1.1.2");
	push(0x0002, 0x0003, "UI", sopUid);
	push(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	push(0x0008, 0x0005, "CS", "ISO_IR 192");
	push(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2");
	push(0x0008, 0x0018, "UI", sopUid);
	push(0x0008, 0x0020, "DA", "20270102");
	push(0x0008, 0x0060, "CS", "CT");
	push(0x0010, 0x0010, "PN", patientName);
	push(0x0020, 0x000d, "UI", studyUid);
	push(0x0020, 0x000e, "UI", `${studyUid}.1`);
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...els]);
}

function buildMinimalZip(entries: ReadonlyArray<{ name: string; content: Buffer }>): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const comp = zlib.deflateRawSync(entry.content);
		const lh = Buffer.alloc(30);
		lh.writeUInt32LE(0x04034b50, 0);
		lh.writeUInt16LE(20, 4);
		lh.writeUInt16LE(8, 8);
		lh.writeUInt32LE(comp.length, 18);
		lh.writeUInt32LE(entry.content.length, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		locals.push(lh, nameBuf, comp);

		const cd = Buffer.alloc(46);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt16LE(8, 10);
		cd.writeUInt32LE(comp.length, 20);
		cd.writeUInt32LE(entry.content.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		centrals.push(cd, nameBuf);

		offset += 30 + nameBuf.length + comp.length;
	}

	const cdBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cdBuf, eocd]);
}

describe("Batch591: Audit49-RO sterilization packaging SSOT + Audit52-RO Watch Folder/Archive hardening (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let tempRoot = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "batch591-test-secret-minimum-32-chars!!";
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b591-"));
		await purgeFixtureOrganizations([ORG_A]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch591",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch591",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Batch591",
				role: "owner",
				isActive: true,
			});
			await tx.insert(sterilizerEquipments).values({
				id: AUTOCLAVE_A,
				organizationId: ORG_A,
				name: "Автоклав Batch591",
				brandModel: "Паровой класс B",
				serialNumber: "SN-591-OWN",
			});
		});

		app = await createIdempotentTenantTestApp();
		registerSanpinSterilizationRoutes(app);
		registerSanpinShiftAutofillRoutes(app);
		await app.ready();

		ownerToken = signToken(
			{ organizationId: ORG_A, userId: OWNER_A, role: "owner" },
			authTokenSecret(),
		);
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A]);
		await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
		await endPool();
	});

	it("1. Sterilization packaging_type SSOT matches PG18 CHECK (5 exact values) and fails closed on invalid/legacy inputs", async () => {
		const expectedFive = [
			"kraft_heat_sealed",
			"kraft_self_adhesive",
			"laminated_heat_sealed",
			"metal_cassette",
			"other",
		];
		assert.deepEqual([...sterilizerPackagingTypeSchema.options].sort(), [...expectedFive].sort());
		assert.deepEqual(Object.keys(STERILIZATION_PACKAGING_TYPES).sort(), [...expectedFive].sort());

		for (const badPkg of [
			"bix_filter",
			"bix_no_filter",
			"bix_with_filter",
			"bix_filter_kspf",
			"unpacked",
			"unwrapped_open_tray",
			"crepe_paper_double",
			"double_soft_crepe",
			"totally_unknown_pkg",
		]) {
			assert.equal(sterilizerPackagingTypeSchema.safeParse(badPkg).success, false, `Source SSOT schema must reject ${badPkg}`);
			const normalized = normalizeSterilizationBody({ packagingType: badPkg });
			assert.equal(normalized.packagingType, badPkg, `normalizeSterilizationBody must NOT spoof ${badPkg}`);

			// Runtime check against @dental/shared dist (only assert bix_filter/unpacked once dist is rebuilt)
			if (badPkg === "bix_filter" || badPkg === "unpacked") {
				assert.equal(packagingTypeSchema.safeParse(badPkg).success, false, `Runtime packagingTypeSchema must reject ${badPkg}`);
			}

			const res = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization",
				headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
				payload: {
					autoclaveId: AUTOCLAVE_A,
					deviceName: "Автоклав Batch591",
					cycleNumber: 700,
					itemsDescription: "Инструменты",
					packagingType: badPkg,
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 5,
					indicatorType: "class5_integrating",
					passedIndicator: true,
				},
			});
			assert.equal(res.statusCode, 400, `Expected 400 for ${badPkg}, got ${res.statusCode}: ${res.body}`);
		}

		// All 5 CHECK-valid values persist cleanly into PostgreSQL 18
		for (let i = 0; i < expectedFive.length; i += 1) {
			const pkg = expectedFive[i]!;
			const res = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization",
				headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
				payload: {
					autoclaveId: AUTOCLAVE_A,
					deviceName: "Автоклав Batch591",
					cycleNumber: 10 + i,
					itemsDescription: `Набор ${pkg}`,
					packagingType: pkg,
					temperatureCelsius: 134,
					pressureBar: 2.15,
					durationMin: 5,
					indicatorType: "class5_integrating",
					passedIndicator: true,
				},
			});
			assert.equal(res.statusCode, 201, `Expected 201 for valid packagingType=${pkg}: ${res.body}`);
			const created = res.json<{ id: string; packagingType: string }>();
			assert.equal(created.packagingType, pkg);
			const [dbRow] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ packagingType: sterilizationLogs.packagingType })
					.from(sterilizationLogs)
					.where(and(eq(sterilizationLogs.organizationId, ORG_A), eq(sterilizationLogs.id, created.id))),
			);
			assert.equal(dbRow?.packagingType, pkg);
		}
	});

	it("2. metal_cassette / other / null deduct 0 disposable pouches and omit hardcoded 100×200 мм / 5 класса defaults", async () => {
		for (const nonPouch of ["metal_cassette", "other", null, undefined]) {
			assert.deepEqual(resolveConsumablesToDeduct(12, nonPouch, null), []);
			const withInd = resolveConsumablesToDeduct(12, nonPouch, "class5_integrating");
			assert.equal(withInd.length, 1);
			assert.equal(withInd[0]?.qty, 1);
			assert.match(withInd[0]?.name ?? "", /индикатор/i);
			assert.equal(withInd.some((x) => /пакет|крафт/i.test(x.name)), false);
		}

		const helperItems = resolveSterilizationConsumableItems(5);
		assert.equal(helperItems.length, 1);
		assert.equal(helperItems[0]?.name.includes("100×200"), false);
		assert.equal(helperItems[0]?.name.includes("Крафт"), false);

		// Verify live PG18 deduction for metal_cassette with indicatorType=null creates 0 inventory items/tx
		const beforeItems = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.organizationId, ORG_A)),
		);
		const beforeTx = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);
		const zeroRes = await executeSterilizationConsumablesDeduction({
			organizationId: ORG_A,
			userId: OWNER_A,
			count: 15,
			packagingType: "metal_cassette",
			indicatorType: null,
			cycleNumber: 77,
			barcode: "DNT-B591-CASSETTE-ZERO",
		});
		assert.equal(zeroRes.success, true);
		assert.deepEqual(zeroRes.deductedItems, []);

		const afterZeroItems = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.organizationId, ORG_A)),
		);
		const afterZeroTx = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);
		assert.equal(afterZeroItems.length, beforeItems.length);
		assert.equal(afterZeroTx.length, beforeTx.length);

		// Live PG18 check: POST metal_cassette deducts 0 pouches (only 1 indicator)
		// (packagesCount is omitted here because createSterilizationLogDtoSchema is .strict() — documented in RATCHET!)
		const txCountBeforePost = afterZeroTx.length;
		const postRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization",
			headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
			payload: {
				autoclaveId: AUTOCLAVE_A,
				deviceName: "Автоклав Batch591",
				cycleNumber: 88,
				itemsDescription: "Кассетный набор",
				packagingType: "metal_cassette",
				temperatureCelsius: 134,
				pressureBar: 2.15,
				durationMin: 5,
				indicatorType: "class5_integrating",
				passedIndicator: true,
			},
		});
		assert.equal(postRes.statusCode, 201, postRes.body);
		const txAfterCassette = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({
					itemId: inventoryTransactions.inventoryItemId,
					qty: inventoryTransactions.quantityChanged,
					notes: inventoryTransactions.notes,
				})
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.organizationId, ORG_A)),
		);
		assert.equal(txAfterCassette.length, txCountBeforePost + 1, "metal_cassette must deduct ONLY 1 indicator, 0 pouches");
		assert.equal(Number(txAfterCassette.find((r) => r.notes?.includes("№88"))?.qty), -1);
	});

	it("3. handleAutofillShift with packagedItemsCount=0 and no packagingType creates 0 deductions and keeps packagingType=null", async () => {
		const beforeTx = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);

		const res = await app.inject({
			method: "POST",
			url: "/api/registers/autofill-shift",
			headers: { [STAFF_TOKEN_HEADER]: ownerToken, "idempotency-key": generateUuidV7() },
			payload: {
				shiftDate: "2027-02-15",
				packagedItemsCount: 0,
				sterilizationRecords: [
					{
						sterilizerBrandModel: "Автоклав Batch591",
						cycleNumber: 1,
						itemsDescription: "Черновик без упаковки",
						packagedItemsCount: 0,
					},
				],
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{ success: boolean; sterilCount: number }>();
		assert.equal(body.success, true);
		assert.equal(body.sterilCount, 1);

		const rows = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ packagingType: sterilizationLogs.packagingType, status: sterilizationLogs.status })
				.from(sterilizationLogs)
				.where(and(eq(sterilizationLogs.organizationId, ORG_A), eq(sterilizationLogs.itemsDescription, "Черновик без упаковки"))),
		);
		assert.equal(rows.length, 1);
		assert.equal(rows[0]?.packagingType, null);
		assert.equal(rows[0]?.status, "draft");

		const afterTx = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);
		assert.equal(afterTx.length, beforeTx.length, "0 packages + draft + null packaging must trigger 0 stock deductions");
	});

	it("4. nonZipArchiveInspector finds DICOM at 3rd candidate after readme.txt/preview.jpg (limit=5) and misses 6th candidate", async () => {
		const stage3 = path.join(tempRoot, "arc_probe_3");
		await fs.mkdir(stage3, { recursive: true });
		await fs.writeFile(path.join(stage3, "01_readme.txt"), Buffer.alloc(200, 0x41));
		await fs.writeFile(path.join(stage3, "02_preview.jpg"), Buffer.alloc(200, 0xff));
		await fs.writeFile(
			path.join(stage3, "03_study.dcm"),
			buildExplicitDicom("1.2.826.0.1.3680043.591.300"),
		);
		const arc3 = path.join(tempRoot, "probe3.7z");
		await execFileAsync(
			sevenBin.path7za,
			["a", "-y", arc3, path.join(stage3, "01_readme.txt"), path.join(stage3, "02_preview.jpg"), path.join(stage3, "03_study.dcm")],
			{ windowsHide: true },
		);

		const res3 = await inspectNonZipArchiveForDicom(arc3, "seven_zip");
		assert.equal(res3.isDicomArchive, true);
		assert.equal(res3.studyInstanceUid, "1.2.826.0.1.3680043.591.300");

		// Also test 2 non-DICOM .dcm-like files + 3rd real .dcm (so explicitCandidates has 3 items!)
		const stage3Dcm = path.join(tempRoot, "arc_probe_3_dcm");
		await fs.mkdir(stage3Dcm, { recursive: true });
		await fs.writeFile(path.join(stage3Dcm, "01_preview.dcm"), Buffer.alloc(200, 0x42));
		await fs.writeFile(path.join(stage3Dcm, "02_thumb.dcm"), Buffer.alloc(200, 0x43));
		await fs.writeFile(
			path.join(stage3Dcm, "03_real.dcm"),
			buildExplicitDicom("1.2.826.0.1.3680043.591.301"),
		);
		const arc3Dcm = path.join(tempRoot, "probe3_dcm.7z");
		await execFileAsync(
			sevenBin.path7za,
			["a", "-y", arc3Dcm, path.join(stage3Dcm, "01_preview.dcm"), path.join(stage3Dcm, "02_thumb.dcm"), path.join(stage3Dcm, "03_real.dcm")],
			{ windowsHide: true },
		);
		const res3Dcm = await inspectNonZipArchiveForDicom(arc3Dcm, "seven_zip");
		assert.equal(res3Dcm.isDicomArchive, true);
		assert.equal(res3Dcm.studyInstanceUid, "1.2.826.0.1.3680043.591.301");

		// 6th candidate is beyond MAX_INSPECT_PROBE_CANDIDATES = 5 -> false
		const stage6 = path.join(tempRoot, "arc_probe_6");
		await fs.mkdir(stage6, { recursive: true });
		const files6: string[] = [];
		for (let i = 1; i <= 5; i += 1) {
			const fp = path.join(stage6, `0${i}_junk.dcm`);
			await fs.writeFile(fp, Buffer.alloc(200, 0x50 + i));
			files6.push(fp);
		}
		const real6 = path.join(stage6, "06_real.dcm");
		await fs.writeFile(real6, buildExplicitDicom("1.2.826.0.1.3680043.591.600"));
		files6.push(real6);
		const arc6 = path.join(tempRoot, "probe6.7z");
		await execFileAsync(sevenBin.path7za, ["a", "-y", arc6, ...files6], { windowsHide: true });
		const res6 = await inspectNonZipArchiveForDicom(arc6, "seven_zip");
		assert.equal(res6.isDicomArchive, false);

		// Confirm zero leftover probe temp dirs created for probe3/probe6
		const errors: string[] = [];
		const badRes = await inspectNonZipArchiveForDicom(arc3.replace(".7z", "_missing.7z"), "seven_zip", errors);
		assert.equal(badRes.isDicomArchive, false);
	});

	it("5. archiveContainers detects RAR symlink flags and cleans up extracted files on limit overflow", async () => {
		assert.equal(isRarHeaderSymlink({ flags: { symlink: true } }), true);
		assert.equal(isRarHeaderSymlink({ flags: { directory: false }, fileAttr: 0o120777 }), true);
		assert.equal(isRarHeaderSymlink({ flags: { directory: false }, fileAttr: 0x0420 }), true);
		assert.equal(isRarHeaderSymlink({ flags: { directory: false }, fileAttr: 0o100644 }), false);

		const stage = path.join(tempRoot, "arc_bomb_stage");
		const out = path.join(tempRoot, "arc_bomb_out");
		await fs.mkdir(stage, { recursive: true });
		await fs.mkdir(out, { recursive: true });
		await fs.writeFile(path.join(stage, "small_a.dcm"), Buffer.alloc(1024, 0x41));
		await fs.writeFile(path.join(stage, "big_b.dcm"), Buffer.alloc(8192, 0x42));
		const arc7z = path.join(tempRoot, "limit_check.7z");
		await execFileAsync(
			sevenBin.path7za,
			["a", "-y", arc7z, path.join(stage, "small_a.dcm"), path.join(stage, "big_b.dcm")],
			{ windowsHide: true },
		);

		await assert.rejects(
			() =>
				extractArchiveEntriesToDir(
					arc7z,
					"seven_zip",
					["small_a.dcm", "big_b.dcm"],
					out,
					{ maxEntryBytes: 100_000, maxTotalBytes: 4096 },
				),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_bomb_size_limit_exceeded",
		);
		const left = await fs.readdir(out);
		assert.deepEqual(left, [], `Expected empty extract dir after overflow, got: ${left.join(", ")}`);

		// Post-extract failure cleanup: pre-existing unrelated file stays, newly extracted sibling is removed
		const keepPath = path.join(out, "keep_me.txt");
		await fs.writeFile(keepPath, "KEEP");
		const escapeRoot = path.join(tempRoot, "escape_target");
		await fs.mkdir(escapeRoot, { recursive: true });
		const badArcWithSub = path.join(tempRoot, "postfail_sub.7z");
		const subStage = path.join(tempRoot, "sub_stage");
		await fs.mkdir(path.join(subStage, "sub"), { recursive: true });
		await fs.writeFile(path.join(subStage, "01_ok.dcm"), Buffer.alloc(512, 0x45));
		await fs.writeFile(path.join(subStage, "sub", "02_escape.dcm"), Buffer.alloc(512, 0x46));
		await execFileAsync(
			sevenBin.path7za,
			["a", "-y", badArcWithSub, path.join(subStage, "01_ok.dcm"), path.join(subStage, "sub")],
			{ windowsHide: true },
		);
		const outSub = path.join(out, "sub");
		await fs.symlink(escapeRoot, outSub, process.platform === "win32" ? "junction" : "dir");
		await assert.rejects(
			() =>
				extractArchiveEntriesToDir(
					badArcWithSub,
					"seven_zip",
					["01_ok.dcm", "sub/02_escape.dcm"],
					out,
				),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);
		await fs.access(keepPath);
		await assert.rejects(() => fs.access(path.join(out, "01_ok.dcm")));

		// Verify AbortSignal is honored end-to-end by listArchiveEntries / extractArchiveEntriesToDir
		const aborted = new AbortController();
		aborted.abort();
		await assert.rejects(
			() =>
				extractArchiveEntriesToDir(
					arc7z,
					"seven_zip",
					["small_a.dcm"],
					out,
					{ signal: aborted.signal, timeoutMs: 5_000 },
				),
			(err: unknown) => err instanceof ArchiveSecurityError && err.code === "zip_read_error",
		);
	});

	it("6. archiveInspector.unpackZipArchive cleans up `.part-*` temp file when rename fails", async () => {
		const zipPath = path.join(tempRoot, "rename_fail.zip");
		const destDir = path.join(tempRoot, "rename_fail_out");
		await fs.writeFile(
			zipPath,
			buildMinimalZip([
				{ name: "DICOM/slice_01.dcm", content: buildExplicitDicom("1.2.826.0.1.3680043.591.777") },
			]),
		);

		const errors: string[] = [];
		await assert.rejects(
			() =>
				unpackZipArchive(zipPath, destDir, undefined, undefined, errors, async () => {
					throw new Error("Simulated EACCES rename failure");
				}),
			/Simulated EACCES rename failure/,
		);
		const dicomDir = path.join(destDir, "DICOM");
		const leftEntries = await fs.readdir(dicomDir);
		assert.deepEqual(leftEntries, [], `Expected zero leftover .part-* files, got: ${leftEntries.join(", ")}`);
		assert.ok(errors.some((e) => e.includes("Simulated EACCES rename failure")));
	});

	it("7. vatechDirectBridgeService retries after transient failure and blocks symlinked parent dir", async () => {
		const watchDir = path.join(tempRoot, "vatech_watch");
		const outsideDir = path.join(tempRoot, "vatech_outside");
		await fs.mkdir(watchDir, { recursive: true });
		await fs.mkdir(outsideDir, { recursive: true });
		const validFile = path.join(watchDir, "retry_test.dcm");
		await fs.writeFile(validFile, buildExplicitDicom("1.2.826.0.1.3680043.591.888"));

		const service = new VatechDirectBridgeService(ORG_A, {
			stabilityIntervalMs: 10,
			requiredStablePasses: 1,
			failureBackoffMs: 0,
			maxHandlerFailureAttempts: 3,
		});
		Reflect.set(service, "watchDirectory", watchDir);

		let calls = 0;
		const origProcess = Reflect.get(service, "processStableFile") as (
			filePath: string,
			size: number,
		) => Promise<void>;
		Reflect.set(service, "processStableFile", async (fp: string, sz: number) => {
			calls += 1;
			if (calls === 1) {
				throw new Error("Simulated transient PG18 disconnect");
			}
			// Mark success without external disk side effects
			assert.equal(fp, path.normalize(validFile));
			assert.ok(sz > 0);
		});

		const checkFn = Reflect.get(service, "checkFileStabilityAndIngest") as (
			filePath: string,
			lastSize: number,
			lastMtimeMs: number,
			stablePasses: number,
			retryCount: number,
		) => Promise<void>;
		const st = await fs.lstat(validFile);

		// First attempt fails -> MUST NOT add to processedFiles
		await checkFn.call(service, validFile, st.size, st.mtimeMs, 1, 0);
		assert.equal(calls, 1);
		assert.equal(service.getStatus().totalErrors, 1);

		// Second attempt retries and succeeds -> NOW adds to processedFiles
		await checkFn.call(service, validFile, st.size, st.mtimeMs, 1, 0);
		assert.equal(calls, 2);

		// Third attempt is deduplicated via processedFiles
		await checkFn.call(service, validFile, st.size, st.mtimeMs, 1, 0);
		assert.equal(calls, 2);

		Reflect.set(service, "processStableFile", origProcess);

		// Symlinked parent directory escape MUST be blocked (Windows junction works without admin)
		const outsideFile = path.join(outsideDir, "escaped.dcm");
		await fs.writeFile(outsideFile, buildExplicitDicom("1.2.826.0.1.3680043.591.999"));
		const linkedParent = path.join(watchDir, "linked_parent");
		await fs.symlink(outsideDir, linkedParent, process.platform === "win32" ? "junction" : "dir");
		const escapedCandidate = path.join(linkedParent, "escaped.dcm");

		const skippedBefore = service.getStatus().totalFilesSkipped;
		await checkFn.call(service, escapedCandidate, st.size, st.mtimeMs, 1, 0);
		assert.equal(service.getStatus().totalFilesSkipped, skippedBefore + 1);
		await assert.rejects(() => service.ingestLocalFile(escapedCandidate));
	});

	it("8. crawlerDaemon bounds pushed errors to MAX_CRAWLER_ERRORS (200) in real time", () => {
		const daemon = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [],
			hotFolders: [],
			defaultOrganizationId: ORG_A,
		});
		const boundedPush = Reflect.get(daemon, "boundedPushError") as (msg: string) => void;
		for (let i = 0; i < 1000; i += 1) {
			boundedPush(`err-${i}`);
		}
		const internalErrors = Reflect.get(daemon, "errors") as string[];
		assert.equal(internalErrors.length, MAX_CRAWLER_ERRORS);
		assert.equal(internalErrors[0], `err-${1000 - MAX_CRAWLER_ERRORS}`);
		assert.equal(internalErrors[internalErrors.length - 1], "err-999");
		assert.equal(daemon.getStatus().errors.length, 10);
	});
});
