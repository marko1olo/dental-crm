import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import sharp from "sharp";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	clinics,
	communicationEvents,
	crmLeads,
	organizations,
	patients,
	users,
} from "../db/schema.js";
import { telephonyRoutes } from "../routes/telephony/index.js";
import { handleRingingEvent } from "../routes/telephony/telephonyWebhookRingingService.js";
import { CallerLookupService } from "../services/telephony/callerLookupService.js";
import { processAsteriskAmiEvent } from "../services/telephony/gatewayModules/telephonyAmiIngest.js";
import { MissedCallService } from "../services/telephony/missedCallService.js";
import {
	isForbiddenPrivateIp,
	normalizePhoneNumber,
	validateSsrfSafeRecordingUrl,
} from "../services/telephony/telephonySecurity.js";
import {
	DEFAULT_MAX_HEIC_INPUT_BYTES,
	decodeServerHeicImage,
} from "../services/imaging/serverHeicDecoder.js";
import {
	LocalPacsStorageService,
	PathTraversalError,
} from "../services/imaging/localPacsStorageService.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { authTokenSecret } from "../security/authSecret.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "telephony08xZ15Z13";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const STAFF_A = fixtureUuid(NS, 4);
const STAFF_B = fixtureUuid(NS, 5);
const PATIENT_ACTIVE = fixtureUuid(NS, 10);
const PATIENT_ARCHIVED = fixtureUuid(NS, 11);
const PATIENT_MERGED_DUP = fixtureUuid(NS, 12);
const PATIENT_ONLY_ARCHIVED = fixtureUuid(NS, 13);
const EVENT_ORG_A = fixtureUuid(NS, 20);
const EVENT_ORG_A_SSRF = fixtureUuid(NS, 21);
const EVENT_ORG_B = fixtureUuid(NS, 22);

const WEBHOOK_SECRET_A = "08x-telephony-secret-org-a-9f8e7d";
const CLINIC_DID_A = "+74957771513";

describe("08X Zone #15 (Telephony Races, Active Caller Lookup, Recording Security) + Zone #13 (HEIC OOM/EXIF & PACS Orphan Cleanup) 6G Suite", () => {
	let app: FastifyInstance;
	let staffTokenA = "";
	let staffTokenB = "";
	let clinicTokenA = "";
	let prevNodeEnv: string | undefined;
	let prevWebhookSecret: string | undefined;

	before(async () => {
		prevNodeEnv = process.env.NODE_ENV;
		prevWebhookSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.NODE_ENV = "test";
		delete process.env.TELEPHONY_WEBHOOK_SECRET;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async () => {
			await db.insert(organizations).values({
				id: ORG_A,
				name: "Клиника 08X — Телефония и Медиа",
				workspaceFeatureFlags: {
					telephonyWebhookSecret: WEBHOOK_SECRET_A,
				},
			});
			await db.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал 08X Основной",
				phone: CLINIC_DID_A,
			});
			await db.insert(users).values({
				id: STAFF_A,
				organizationId: ORG_A,
				fullName: "Старший администратор 08X",
				role: "admin",
				isActive: true,
			});

			const older = new Date("2025-01-01T10:00:00Z");
			const newer = new Date("2026-06-01T10:00:00Z");

			// 1) Архивный и слитый дубли (более свежий updatedAt, чтобы проверить что не победят активного!)
			await db.insert(patients).values([
				{
					id: PATIENT_ACTIVE,
					organizationId: ORG_A,
					fullName: "Соколова Мария Сергеевна (Активная)",
					phone: "+7 (916) 555-15-13",
					status: "active",
					mergedIntoPatientId: null,
					updatedAt: older,
				},
				{
					id: PATIENT_ARCHIVED,
					organizationId: ORG_A,
					fullName: "Соколова Мария (Архивная копия)",
					phone: "+79165551513",
					status: "archived",
					mergedIntoPatientId: null,
					updatedAt: newer,
				},
				{
					id: PATIENT_MERGED_DUP,
					organizationId: ORG_A,
					fullName: "Соколова М. (Слитый дубль)",
					phone: "+79165551513",
					status: "active",
					mergedIntoPatientId: PATIENT_ACTIVE,
					updatedAt: newer,
				},
				{
					id: PATIENT_ONLY_ARCHIVED,
					organizationId: ORG_A,
					fullName: "Архивов Пётр Иванович",
					phone: "+79164441513",
					status: "archived",
					mergedIntoPatientId: null,
				},
			]);

			await db.insert(communicationEvents).values([
				{
					id: EVENT_ORG_A,
					organizationId: ORG_A,
					providerCallId: "rec-08x-valid-a",
					providerName: "mango",
					callerPhone: "+79165551513",
					channel: "phone",
					direction: "inbound",
					status: "completed",
					message: "Запись разговора Клиники А",
					recordingUrl: "https://pbx.example.com/recordings/valid-a.mp3",
					audioFormat: "audio/mpeg",
					durationSeconds: 32,
				},
				{
					id: EVENT_ORG_A_SSRF,
					organizationId: ORG_A,
					providerCallId: "rec-08x-ssrf-a",
					providerName: "mango",
					callerPhone: "+79165551513",
					channel: "phone",
					direction: "inbound",
					status: "completed",
					message: "Опасный SSRF URL",
					recordingUrl: "http://127.0.0.1:8080/internal-admin/secret.mp3",
					audioFormat: "audio/mpeg",
					durationSeconds: 12,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async () => {
			await db.insert(organizations).values({
				id: ORG_B,
				name: "Клиника 08X — Чужой тенант Б",
			});
			await db.insert(users).values({
				id: STAFF_B,
				organizationId: ORG_B,
				fullName: "Администратор Б",
				role: "admin",
				isActive: true,
			});
			await db.insert(communicationEvents).values({
				id: EVENT_ORG_B,
				organizationId: ORG_B,
				providerCallId: "rec-08x-foreign-b",
				providerName: "mango",
				callerPhone: "+79169990011",
				channel: "phone",
				direction: "inbound",
				status: "completed",
				message: "Чужая запись разговора Клиники Б",
				recordingUrl: "https://pbx.example.com/recordings/foreign-b.mp3",
				audioFormat: "audio/mpeg",
				durationSeconds: 45,
			});
		});

		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: STAFF_A, fullName: "Старший администратор 08X", role: "admin" },
		});
		staffTokenA = sessionA.staffToken;

		const sessionB = await issueStaffSession({
			organizationId: ORG_B,
			user: { id: STAFF_B, fullName: "Администратор Б", role: "admin" },
		});
		staffTokenB = sessionB.staffToken;

		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret());

		app = createTenantTestApp();
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(STAFF_A, ORG_A);
		invalidateStaffSessionCache(STAFF_B, ORG_B);
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
		else delete process.env.NODE_ENV;
		if (prevWebhookSecret !== undefined) process.env.TELEPHONY_WEBHOOK_SECRET = prevWebhookSecret;
		else delete process.env.TELEPHONY_WEBHOOK_SECRET;
	});

	test("Z15-1: Promise.all race of 2 concurrent ringing/AMI/answered webhooks from same unknown number creates ровно 1 crm_lead (0 duplicates) and keeps TX healthy via withSavepoint", async () => {
		const racePhone = "+79163331513";
		const nowSec = Math.floor(Date.now() / 1000);

		// A) 2 параллельных Asterisk AMI ringing-события с одного нового номера (обе ветки идут в crmLeads под единым advisory lock)
		const [ami1, ami2] = await Promise.all([
			processAsteriskAmiEvent(ORG_A, {
				event: "Ringing",
				uniqueid: "race-ami-1",
				callerIdNum: "8 (916) 333-15-13",
			}),
			processAsteriskAmiEvent(ORG_A, {
				event: "Ringing",
				uniqueid: "race-ami-2",
				callerIdNum: "+79163331513",
			}),
		]);
		assert.equal(ami1.success, true);
		assert.equal(ami2.success, true);

		// B) 2 параллельных HTTP ringing-вебхука + 2 параллельных answered-вебхука с тем же номером
		const [ring1, ring2, ans1, ans2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_A}/webhook`,
				headers: { "x-dente-webhook-secret": WEBHOOK_SECRET_A },
				payload: {
					event: "ringing",
					from: "89163331513",
					to: CLINIC_DID_A,
					call_id: "race-ring-1",
					timestamp: nowSec,
				},
			}),
			app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_A}/webhook`,
				headers: { "x-dente-webhook-secret": WEBHOOK_SECRET_A },
				payload: {
					event: "ringing",
					from: "+79163331513",
					to: CLINIC_DID_A,
					call_id: "race-ring-2",
					timestamp: nowSec,
				},
			}),
			app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_A}/webhook`,
				headers: { "x-dente-webhook-secret": WEBHOOK_SECRET_A },
				payload: {
					event: "answered",
					from: "+7 (916) 333-15-13",
					to: CLINIC_DID_A,
					call_id: "race-ring-1",
					timestamp: nowSec,
				},
			}),
			app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_A}/webhook`,
				headers: { "x-dente-webhook-secret": WEBHOOK_SECRET_A },
				payload: {
					event: "answered",
					from: "89163331513",
					to: CLINIC_DID_A,
					call_id: "race-ring-2",
					timestamp: nowSec,
				},
			}),
		]);

		assert.equal(ring1.statusCode, 200);
		assert.equal(ring2.statusCode, 200);
		assert.equal(ans1.statusCode, 200);
		assert.equal(ans2.statusCode, 200);

		const leads = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, ORG_A),
						eq(crmLeads.phone, racePhone),
					),
				),
		);
		assert.equal(leads.length, 1, `Expected exactly 1 crm_lead under concurrent race, got ${leads.length}`);

		// C) Проверка withSavepoint в handleRingingEvent: родительская TX остаётся здоровой после handleRingingEvent
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const res = await handleRingingEvent({
				request: {
					log: { info: () => {}, warn: () => {}, error: () => {} },
				},
				resolvedOrgId: ORG_A,
				callerPhone: normalizePhoneNumber(racePhone),
				targetPhone: normalizePhoneNumber(CLINIC_DID_A),
				targetRaw: CLINIC_DID_A,
				data: { event: "ringing", from: racePhone, to: CLINIC_DID_A },
				detectedProvider: "mango",
				callId: "sp-health-check",
				recordingUrl: "",
				transcriptionSnippet: null,
				tx,
			});
			assert.equal(res.success, true);
			// Следующий SQL в той же транзакции не должен падать с 25P02
			const probe = await tx
				.select({ id: organizations.id })
				.from(organizations)
				.where(eq(organizations.id, ORG_A))
				.limit(1);
			assert.equal(probe.length, 1);
		});
	});

	test("Z15-2: Archived and merged duplicate patients never overshadow active patient on ringing, callerLookup, or missedCall", async () => {
		const nowSec = Math.floor(Date.now() / 1000);

		// 1) CallerLookupService по 8-формату возвращает строго PATIENT_ACTIVE (и исключает archived + merged из familyMembers)
		const lookup = await CallerLookupService.lookupCaller({
			organizationId: ORG_A,
			phone: "89165551513",
		});
		assert.equal(lookup.found, true);
		assert.equal(lookup.patient?.id, PATIENT_ACTIVE);
		assert.equal(
			lookup.familyMembers?.some((m) => m.id === PATIENT_ARCHIVED || m.id === PATIENT_MERGED_DUP),
			false,
			"Archived and merged patients must not appear in familyMembers",
		);

		// 2) CallerLookupService по явному ID слитого дубля автоматически резолвит целевую активную карту
		const mergedLookup = await CallerLookupService.lookupCaller({
			organizationId: ORG_A,
			patientId: PATIENT_MERGED_DUP,
		});
		assert.equal(mergedLookup.found, true);
		assert.equal(mergedLookup.patient?.id, PATIENT_ACTIVE);

		// 3) Webhook ringing с 8-номером матчит строго PATIENT_ACTIVE
		const ringRes = await app.inject({
			method: "POST",
			url: `/api/telephony/${ORG_A}/webhook`,
			headers: { "x-dente-webhook-secret": WEBHOOK_SECRET_A },
			payload: {
				event: "ringing",
				from: "8 (916) 555-15-13",
				to: CLINIC_DID_A,
				call_id: "active-vs-archived-1",
				timestamp: nowSec,
			},
		});
		assert.equal(ringRes.statusCode, 200);
		assert.equal(ringRes.json().patientId, PATIENT_ACTIVE);

		// 4) Если по номеру есть ТОЛЬКО архивный пациент — не поднимаем мёртвую карту
		const archivedOnlyLookup = await CallerLookupService.lookupCaller({
			organizationId: ORG_A,
			phone: "+79164441513",
		});
		assert.equal(archivedOnlyLookup.found, false);
		assert.equal(archivedOnlyLookup.patient, null);

		const missedRes = await MissedCallService.handleMissedCall({
			organizationId: ORG_A,
			phone: "+79164441513",
			callId: "missed-archived-only-1",
			provider: "mango",
		});
		assert.equal(missedRes.success, true);
		assert.equal(missedRes.patientId, null);
		assert.equal(missedRes.isNewLead, true);
	});

	test("Z15-3: telephonyRecordingStreamHandler rejects query adminSecret/tokens (400), requires staffToken (401 on clinicToken-only), blocks cross-tenant BOLA (404), and blocks SSRF URL (403)", async () => {
		// 1) Секреты в query string жёстко режутся (400 QuerySecretForbidden)
		const queryAdminSecretRes = await app.inject({
			method: "GET",
			url: `/api/telephony/recordings/${EVENT_ORG_A}/stream?adminSecret=leaked-secret`,
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(queryAdminSecretRes.statusCode, 400);
		assert.equal(queryAdminSecretRes.json().error, "QuerySecretForbidden");

		const queryTokenRes = await app.inject({
			method: "GET",
			url: `/api/telephony/recordings/${EVENT_ORG_A}/stream?token=leaked-jwt`,
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(queryTokenRes.statusCode, 400);
		assert.equal(queryTokenRes.json().error, "QuerySecretForbidden");

		// 2) Только clinicToken без staffToken (ПДн аудиозаписи 152-ФЗ) -> 401
		const prevEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		try {
			const clinicOnlyRes = await app.inject({
				method: "GET",
				url: `/api/telephony/recordings/${EVENT_ORG_A}/stream`,
				headers: {
					"x-dente-clinic-token": clinicTokenA,
				},
			});
			assert.equal(
				clinicOnlyRes.statusCode,
				401,
				`Expected 401 for clinicToken-only on audio stream, got ${clinicOnlyRes.statusCode}: ${clinicOnlyRes.body}`,
			);
		} finally {
			process.env.NODE_ENV = prevEnv;
		}

		// 3) Cross-tenant BOLA: staffTokenA запрашивает аудиозапись Org B -> 404
		const bolaRes = await app.inject({
			method: "GET",
			url: `/api/telephony/recordings/${EVENT_ORG_B}/stream`,
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(bolaRes.statusCode, 404);

		// 4) SSRF URL (127.0.0.1) в записи Org A -> 403 ForbiddenRecordingUrl
		const ssrfRes = await app.inject({
			method: "GET",
			url: `/api/telephony/recordings/${EVENT_ORG_A_SSRF}/stream`,
			headers: {
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(ssrfRes.statusCode, 403);
		assert.equal(ssrfRes.json().error, "ForbiddenRecordingUrl");

		// 5) Усиленные проверки SSRF IPv6-mapped / credentials
		assert.equal(isForbiddenPrivateIp("::ffff:7f00:0001"), true);
		assert.equal(isForbiddenPrivateIp("fd12:3456:789a::1"), true);
		assert.equal(isForbiddenPrivateIp("fe80::1%eth0"), true);
		const credsUrl = await validateSsrfSafeRecordingUrl("https://user:pass@pbx.example.com/rec.mp3");
		assert.equal(credsUrl.valid, false);

		// 6) Fail-closed webhook auth: пробельный/пустой секрет или неверный секрет -> 401
		const emptySecretWebhook = await app.inject({
			method: "POST",
			url: `/api/telephony/${ORG_A}/webhook`,
			headers: { "x-dente-webhook-secret": "   " },
			payload: {
				event: "ringing",
				from: "+79165551513",
				to: CLINIC_DID_A,
				timestamp: Math.floor(Date.now() / 1000),
			},
		});
		assert.equal(emptySecretWebhook.statusCode, 401);
	});

	test("Z13-1: decodeServerHeicImage blocks >MAX_INPUT_BYTES, blocks pixel-bomb (>limitInputPixels), rejects corrupt buffer and invalid options, and correctly rotates EXIF Orientation 6 BEFORE resize", async () => {
		// 1) Буфер > DEFAULT_MAX_HEIC_INPUT_BYTES (30 MB) отклоняется мгновенно без OOM
		const oversizedBuf = Buffer.alloc(DEFAULT_MAX_HEIC_INPUT_BYTES + 1024, 0x00);
		const oversizeRes = await decodeServerHeicImage(oversizedBuf);
		assert.equal(oversizeRes.success, false);
		assert.ok(oversizeRes.warnings.some((w) => w.includes("лимит")));

		// 2) Pixel-bomb: изображение 1200×1200 = 1_440_000 пикселей при limitInputPixels = 500_000 -> отказ без декодирования пикселей
		const largePng = await sharp({
			create: {
				width: 1200,
				height: 1200,
				channels: 3,
				background: { r: 20, g: 120, b: 140 },
			},
		})
			.png()
			.toBuffer();
		const bombRes = await decodeServerHeicImage(largePng, {
			limitInputPixels: 500_000,
		});
		assert.equal(bombRes.success, false);
		assert.ok(bombRes.warnings.some((w) => w.includes("пикселей") || w.includes("limit")));

		// 3) Битый/усечённый буфер -> честный { success: false } без краша процесса
		const corruptRes = await decodeServerHeicImage(Buffer.from("CORRUPT_NOT_AN_IMAGE_BYTES_12345"));
		assert.equal(corruptRes.success, false);
		assert.equal(corruptRes.outputBuffer.length, 0);

		// 4) Некорректные опции (quality <= 0, maxDimension <= 0) -> честный { success: false }
		const badQualityRes = await decodeServerHeicImage(largePng, { quality: 0 });
		assert.equal(badQualityRes.success, false);
		const badMaxDimRes = await decodeServerHeicImage(largePng, { maxDimension: -10 });
		assert.equal(badMaxDimRes.success, false);

		// 5) EXIF Orientation 6 (90° CW, фото с iPhone): исходник 400×200 (landscape) + EXIF Orientation=6 ->
		// после .rotate() ДО .resize() должен стать портретным 200×400 (или при maxDimension=300 -> 150×300)!
		const iphoneLandscapeWithExif6 = await sharp({
			create: {
				width: 400,
				height: 200,
				channels: 3,
				background: { r: 180, g: 210, b: 230 },
			},
		})
			.withMetadata({ orientation: 6 })
			.jpeg({ quality: 90 })
			.toBuffer();

		const rotatedFull = await decodeServerHeicImage(iphoneLandscapeWithExif6, {
			targetFormat: "webp",
			maxDimension: 2048,
			generateThumbnail: true,
			thumbnailSize: 120,
		});
		assert.equal(rotatedFull.success, true);
		assert.equal(rotatedFull.width, 200, "EXIF Orientation 6 must swap width/height (400x200 -> 200x400)");
		assert.equal(rotatedFull.height, 400);
		assert.equal(rotatedFull.exif.orientation, 6);
		assert.ok(rotatedFull.thumbnailBuffer && rotatedFull.thumbnailBuffer.length > 0);
		const thumbMeta = await sharp(rotatedFull.thumbnailBuffer).metadata();
		assert.equal(thumbMeta.width, 120);
		assert.equal(thumbMeta.height, 120);

		const rotatedResized = await decodeServerHeicImage(iphoneLandscapeWithExif6, {
			targetFormat: "jpeg",
			maxDimension: 300,
			generateThumbnail: false,
		});
		assert.equal(rotatedResized.success, true);
		assert.equal(rotatedResized.format, "jpeg");
		assert.equal(rotatedResized.width, 150, "Rotated 200x400 resized to maxDimension=300 must be 150x300");
		assert.equal(rotatedResized.height, 300);
	});

	test("Z13-2: LocalPacsStorageService purges stale orphan .tmp/.part files while preserving fresh uploads & valid scans, and rejects path traversal", async () => {
		const orgDir = LocalPacsStorageService.getTenantStorageDir(ORG_A);
		await fs.mkdir(orgDir, { recursive: true });

		const staleTmpPath = path.join(orgDir, `stale_${crypto.randomUUID()}.dcm.tmp-abc123`);
		const stalePartPath = path.join(orgDir, `stale_${crypto.randomUUID()}.part`);
		const freshTmpPath = path.join(orgDir, `fresh_${crypto.randomUUID()}.dcm.tmp-live`);
		const validDcmPath = path.join(orgDir, `valid_${crypto.randomUUID()}.dcm`);

		await fs.writeFile(staleTmpPath, Buffer.alloc(512, 0x11));
		await fs.writeFile(stalePartPath, Buffer.alloc(256, 0x22));
		await fs.writeFile(freshTmpPath, Buffer.alloc(128, 0x33));
		await fs.writeFile(validDcmPath, Buffer.alloc(256, 0x44));

		const nowMs = Date.now();
		const twoHoursAgo = new Date(nowMs - 2 * 60 * 60 * 1000);
		await fs.utimes(staleTmpPath, twoHoursAgo, twoHoursAgo);
		await fs.utimes(stalePartPath, twoHoursAgo, twoHoursAgo);
		// validDcmPath тоже старый, но НЕ .tmp/.part — не должен быть тронут!
		await fs.utimes(validDcmPath, twoHoursAgo, twoHoursAgo);

		try {
			// 1) Dry-run считает 2 старых .tmp/.part и 1 свежий, но ничего не удаляет
			const dryRes = await LocalPacsStorageService.purgeOrphanTempFiles({
				organizationId: ORG_A,
				maxAgeMs: 60 * 60 * 1000,
				nowMs,
				dryRun: true,
			});
			assert.equal(dryRes.removed, 2);
			assert.equal(dryRes.skippedFresh, 1);
			assert.equal(dryRes.freedBytes, 768);
			await fs.access(staleTmpPath);

			// 2) Реальная уборка: удаляет ровно 2 старых .tmp/.part, не трогает свежий .tmp и не трогает валидный .dcm
			const purgeRes = await LocalPacsStorageService.purgeOrphanTempFiles({
				organizationId: ORG_A,
				maxAgeMs: 60 * 60 * 1000,
				nowMs,
			});
			assert.equal(purgeRes.removed, 2);
			assert.equal(purgeRes.skippedFresh, 1);
			assert.equal(purgeRes.freedBytes, 768);

			await assert.rejects(() => fs.access(staleTmpPath));
			await assert.rejects(() => fs.access(stalePartPath));
			await fs.access(freshTmpPath);
			await fs.access(validDcmPath);

			// 3) Повторная уборка идемпотентна (0 удалений)
			const secondPurge = await LocalPacsStorageService.purgeOrphanTempFiles({
				organizationId: ORG_A,
				maxAgeMs: 60 * 60 * 1000,
				nowMs,
			});
			assert.equal(secondPurge.removed, 0);
			assert.equal(secondPurge.skippedFresh, 1);

			// 4) Path Traversal блокируется
			assert.throws(() => {
				LocalPacsStorageService.resolveTenantStoragePath(ORG_A, "../../.env");
			}, PathTraversalError);
		} finally {
			await fs.rm(orgDir, { recursive: true, force: true });
		}
	});
});
