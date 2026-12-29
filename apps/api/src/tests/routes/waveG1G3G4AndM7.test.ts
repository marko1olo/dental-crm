import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import {
	clinicMobileApps,
	clinics,
	familyGroups,
	migrationBundles,
	migrationBundleSources,
	migrationMediaBackfillJobs,
	migrationRevenueAuditReports,
	migrationRuns,
	migrationSourceMerges,
	migrationStagingRecords,
	organizations,
	patientRelationships,
	patients,
	pushSubscriptions,
	staffSessions,
	users,
} from "../../db/schema/index.js";
import { portalRoutes } from "../../routes/portal/index.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { registerMigrationRoutes } from "../../routes/migration.js";
import { registerWhiteLabelRoutes } from "../../routes/whitelabel/whitelabelRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { revokeStaffSession } from "../../security/staffSessionService.js";
import {
	assertDemoActionAllowed,
	getEphemeralDemoSession,
	sanitizePushPayload,
	sendZeroPhiPushToPatient,
} from "../../services/whitelabel/index.js";
import {
	getLocalHourInTimezone,
	isWithinNightWindow,
	updateMediaBackfillJobAction,
} from "../../services/migration/m7/index.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const FIXTURE = "waveG1G3G4AndM7";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const CLINIC_A = fixtureUuid(FIXTURE, 3);
const USER_A = fixtureUuid(FIXTURE, 4);
const USER_B = fixtureUuid(FIXTURE, 5);
const PATIENT_A = fixtureUuid(FIXTURE, 6);
const PATIENT_B = fixtureUuid(FIXTURE, 7);
const BUNDLE_PRIMARY = fixtureUuid(FIXTURE, 10);
const BUNDLE_SECONDARY = fixtureUuid(FIXTURE, 11);
const RUN_PRIMARY = fixtureUuid(FIXTURE, 12);
const RUN_SECONDARY = fixtureUuid(FIXTURE, 13);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function getField(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? Reflect.get(obj, key) : undefined;
}

function getStringField(obj: unknown, key: string): string | null {
	const v = getField(obj, key);
	return typeof v === "string" ? v : null;
}

function getNumberField(obj: unknown, key: string): number | null {
	const v = getField(obj, key);
	return typeof v === "number" ? v : null;
}

function parseJsonBody(payload: string): unknown {
	return JSON.parse(payload);
}

describe("Wave G1 (White-Label PWA, WebPush 0-PHI, APK, /demo) & M7 (Dual-Source, Backfill, Trojan Audit)", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;
	let portalJwtA: string;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			const now = new Date();
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_A,
						name: "Стоматология Альфа (G1/M7)",
					})
					.onConflictDoNothing();

				await tx
					.insert(clinics)
					.values({
						id: CLINIC_A,
						organizationId: ORG_A,
						name: "Альфа Центр",
						timezone: "Europe/Samara",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: USER_A,
						organizationId: ORG_A,
						email: "owner-g1m7-a@dente.local",
						passwordHash: "$2b$10$fixturehashfixturehashfixturehash0000000000000000",
						fullName: "Владелец Альфа",
						role: "owner",
						isActive: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Иванов Иван Петрович",
						birthDate: "1980-05-12",
						phone: "+79171112233",
						status: "active",
					})
					.onConflictDoNothing();

				// 4 unrelated patients sharing corporate clinic phone (+78462000000 -> SharedPhoneQuarantine)
				for (let idx = 1; idx <= 4; idx += 1) {
					await tx.insert(patients).values({
						id: fixtureUuid(FIXTURE, 20 + idx),
						organizationId: ORG_A,
						fullName: `Пациент Корпоративный ${idx}`,
						birthDate: `198${idx}-01-10`,
						phone: "+78462000000",
						status: "active",
					});
				}

				await tx.insert(migrationBundles).values([
					{
						id: BUNDLE_PRIMARY,
						organizationId: ORG_A,
						title: "Primary MIS Bundle",
						connectorKind: "file_bundle",
						status: "ready_for_commit",
					},
					{
						id: BUNDLE_SECONDARY,
						organizationId: ORG_A,
						title: "Secondary amoCRM Bundle",
						connectorKind: "file_bundle",
						status: "ready_for_commit",
					},
				]);

				await tx.insert(migrationRuns).values([
					{
						id: RUN_PRIMARY,
						organizationId: ORG_A,
						bundleId: BUNDLE_PRIMARY,
						sourceName: "ident_export.csv",
						sourceKind: "delimited",
						status: "validated",
					},
					{
						id: RUN_SECONDARY,
						organizationId: ORG_A,
						bundleId: BUNDLE_SECONDARY,
						sourceName: "amocrm_leads.csv",
						sourceKind: "delimited",
						status: "validated",
					},
				]);

				await tx.insert(migrationBundleSources).values([
					{
						organizationId: ORG_A,
						bundleId: BUNDLE_PRIMARY,
						runId: RUN_PRIMARY,
						sourceKey: "primary_mis",
						sourceKind: "table",
						detectedEntityKind: "visits",
					},
					{
						organizationId: ORG_A,
						bundleId: BUNDLE_SECONDARY,
						runId: RUN_SECONDARY,
						sourceKey: "secondary_crm",
						sourceKind: "table",
						detectedEntityKind: "patients",
					},
				]);

				const hotDate = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
				const coldDate = new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000).toISOString();

				// Stage rows for Trojan Revenue Audit & Media Backfill in RUN_PRIMARY
				await tx.insert(migrationStagingRecords).values([
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "visit",
						sourceTable: "visits",
						sourceRowNumber: 1,
						rawJson: { patientFullName: "Сидоров Алексей", total: "15000", status: "completed" },
						rawHash: "hash_visit_1",
						normalizedJson: {
							patientFullName: "Сидоров Алексей",
							totalKopecks: 1_500_000,
							paidKopecks: 0,
							status: "completed",
							visitDate: "2026-04-01",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "treatment_plan",
						sourceTable: "treatment_plans",
						sourceRowNumber: 1,
						rawJson: { patientFullName: "Козлова Ольга", planned: "40000", paid: "10000" },
						rawHash: "hash_plan_1",
						normalizedJson: {
							patientFullName: "Козлова Ольга",
							plannedKopecks: 4_000_000,
							paidKopecks: 1_000_000,
							status: "active",
							date: "2026-04-02",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "payment",
						sourceTable: "payments",
						sourceRowNumber: 1,
						rawJson: { patientFullName: "Морозова Елена", amount: "5000", paymentKind: "opening_advance" },
						rawHash: "hash_pay_1",
						normalizedJson: {
							patientFullName: "Морозова Елена",
							remainingKopecks: 500_000,
							paymentKind: "opening_advance",
							paidAt: "2026-04-03",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "unknown",
						sourceTable: "consumables_writeoffs",
						sourceRowNumber: 1,
						rawJson: { patientFullName: "Петров Денис", unbilled: "1200" },
						rawHash: "hash_cons_1",
						normalizedJson: {
							patientFullName: "Петров Денис",
							unbilledKopecks: 120_000,
							billedKopecks: 0,
							date: "2026-04-04",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "appointment",
						sourceTable: "appointments",
						sourceRowNumber: 1,
						rawJson: { patientFullName: "Волкова Ирина", status: "completed", estimatedAmount: "3500" },
						rawHash: "hash_appt_1",
						normalizedJson: {
							patientFullName: "Волкова Ирина",
							status: "completed",
							estimatedKopecks: 350_000,
							appointmentAt: "2026-04-05",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "document",
						sourceTable: "media_files",
						sourceRowNumber: 1,
						rawJson: { filePath: "scans/hot_1.dcm", date: hotDate },
						rawHash: "hash_media_hot_1",
						normalizedJson: { filePath: "scans/hot_1.dcm", appointmentAt: hotDate },
					},
					{
						organizationId: ORG_A,
						runId: RUN_PRIMARY,
						entityKind: "document",
						sourceTable: "media_files",
						sourceRowNumber: 2,
						rawJson: { filePath: "scans/cold_1.dcm", date: coldDate },
						rawHash: "hash_media_cold_1",
						normalizedJson: { filePath: "scans/cold_1.dcm", appointmentAt: coldDate },
					},
				]);

				// Stage secondary CRM patient rows in RUN_SECONDARY for Dual-Source Merge
				await tx.insert(migrationStagingRecords).values([
					{
						organizationId: ORG_A,
						runId: RUN_SECONDARY,
						entityKind: "patient",
						sourceTable: "amo_contacts",
						sourceRowNumber: 1,
						rawJson: { name: "Иванов Иван", phone: "8 (917) 111-22-33", dob: "1980-05-12", utm: "yandex_direct" },
						rawHash: "hash_sec_1",
						normalizedJson: {
							fullName: "Иванов Иван",
							phone: "8 (917) 111-22-33",
							birthDate: "1980-05-12",
							utm: "yandex_direct",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_SECONDARY,
						entityKind: "patient",
						sourceTable: "amo_contacts",
						sourceRowNumber: 2,
						// Child sharing parent's phone (+79171112233) with 35-year birth diff -> MUST NOT merge!
						rawJson: { name: "Иванов Дмитрий Иванович", phone: "+79171112233", dob: "2015-09-01" },
						rawHash: "hash_sec_2",
						normalizedJson: {
							fullName: "Иванов Дмитрий Иванович",
							phone: "+79171112233",
							birthDate: "2015-09-01",
						},
					},
					{
						organizationId: ORG_A,
						runId: RUN_SECONDARY,
						entityKind: "patient",
						sourceTable: "amo_contacts",
						sourceRowNumber: 3,
						// Shares quarantined corporate phone +78462000000 -> must NOT falsely match corporate patients
						rawJson: { name: "Новикова Светлана", phone: "+7 (846) 200-00-00", dob: "1992-07-19" },
						rawHash: "hash_sec_3",
						normalizedJson: {
							fullName: "Новикова Светлана",
							phone: "+7 (846) 200-00-00",
							birthDate: "1992-07-19",
						},
					},
				]);
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_B,
						name: "Клиника Бета (G1/M7)",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: USER_B,
						organizationId: ORG_B,
						email: "owner-g1m7-b@dente.local",
						passwordHash: "$2b$10$fixturehashfixturehashfixturehash0000000000000000",
						fullName: "Владелец Бета",
						role: "owner",
						isActive: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_B,
						organizationId: ORG_B,
						fullName: "Бета Пациент",
						phone: "+79990000002",
						status: "active",
					})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			const tokenA = signToken(
				{
					userId: USER_A,
					organizationId: ORG_A,
					role: "owner",
					email: "owner-g1m7-a@dente.local",
				},
				secret,
				3600,
			);
			const tokenB = signToken(
				{
					userId: USER_B,
					organizationId: ORG_B,
					role: "owner",
					email: "owner-g1m7-b@dente.local",
				},
				secret,
				3600,
			);
			portalJwtA = signToken(
				{
					sub: PATIENT_A,
					kind: PORTAL_TOKEN_KIND,
					organizationId: ORG_A,
				},
				secret,
				3600,
			);

			headersA = { authorization: `Bearer ${tokenA}` };
			headersB = { authorization: `Bearer ${tokenB}` };

			const prevPublicOrigin = process.env.DENTE_PUBLIC_ORIGIN;
			process.env.DENTE_PUBLIC_ORIGIN = "https://clinic.example.ru";
			app = createTenantTestApp();
			app.addHook("onClose", async () => {
				if (prevPublicOrigin === undefined) delete process.env.DENTE_PUBLIC_ORIGIN;
				else process.env.DENTE_PUBLIC_ORIGIN = prevPublicOrigin;
			});
			await registerWhiteLabelRoutes(app);
			await registerMigrationRoutes(app);
			await app.register(portalRoutes, { prefix: "/api/portal" });
			await app.ready();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				throw new Error("PostgreSQL 18 must be reachable for Wave G1/G3/G4/M7 suite");
			}
			throw err;
		}
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("G1.1 slices PNG icons (incl. opaque 180x180 iOS & 512 maskable), blocks unsafe SVG, and serves cached manifest.webmanifest", async () => {
		const slugA = `alfa-${ORG_A.slice(9, 13)}`;
		const unsafeSvg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
			"utf8",
		).toString("base64");

		const xssRes = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({
				clinicSlug: slugA,
				appName: "Альфа Дент",
				shortName: "Альфа",
				themeColor: "#0D9488",
				backgroundColor: "#F8FAFC",
				iconSourceBase64: unsafeSvg,
			}),
		});
		assert.equal(xssRes.statusCode, 400);
		assert.equal(getStringField(parseJsonBody(xssRes.payload), "error"), "UNSAFE_SVG_CONTENT");

		const saveRes = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({
				clinicSlug: slugA,
				appName: "Альфа Дент",
				shortName: "Альфа",
				themeColor: "#0D9488",
				backgroundColor: "#F8FAFC",
				androidPackageId: "ru.alphadent.patient",
				isEnabled: true,
			}),
		});
		assert.equal(saveRes.statusCode, 200);
		const savedData = getField(parseJsonBody(saveRes.payload), "data");
		assert.equal(getStringField(savedData, "clinicSlug"), slugA);
		assert.ok(getStringField(savedData, "vapidPublicKey"));

		const manifestRes = await app.inject({
			method: "GET",
			url: `/api/portal/${slugA}/manifest.webmanifest`,
		});
		assert.equal(manifestRes.statusCode, 200);
		const etag = manifestRes.headers.etag;
		assert.ok(typeof etag === "string" && etag.length > 0);
		const manifestJson = parseJsonBody(manifestRes.payload);
		assert.equal(getStringField(manifestJson, "start_url"), `/p/${slugA}/`);
		assert.equal(getStringField(manifestJson, "display"), "standalone");

		const notModified = await app.inject({
			method: "GET",
			url: `/api/portal/${slugA}/manifest.webmanifest`,
			headers: { "if-none-match": etag },
		});
		assert.equal(notModified.statusCode, 304);

		const icon180Res = await app.inject({
			method: "GET",
			url: `/api/portal/${slugA}/icon-180.png`,
		});
		assert.equal(icon180Res.statusCode, 200);
		const meta180 = await sharp(icon180Res.rawPayload).metadata();
		assert.equal(meta180.width, 180);
		assert.equal(meta180.height, 180);
		assert.equal(meta180.hasAlpha, false); // Apple Touch Icon must be opaque

		const maskableRes = await app.inject({
			method: "GET",
			url: `/api/portal/${slugA}/icon-512-maskable.png`,
		});
		assert.equal(maskableRes.statusCode, 200);
		const meta512 = await sharp(maskableRes.rawPayload).metadata();
		assert.equal(meta512.width, 512);
		assert.equal(meta512.height, 512);

		const getAppRes = await app.inject({
			method: "GET",
			url: `/api/portal/${slugA}/get-app`,
		});
		assert.equal(getAppRes.statusCode, 200);
		const getAppData = getField(parseJsonBody(getAppRes.payload), "data");
		assert.equal(getStringField(getAppData, "clinicSlug"), slugA);
		assert.ok(Array.isArray(getField(getAppData, "iosInstallSteps")));

		// XXE SVG rejection
		const xxeSvg = Buffer.from(
			'<!DOCTYPE svg [<!ENTITY xxe "boom">]><svg xmlns="http://www.w3.org/2000/svg"></svg>',
			"utf8",
		).toString("base64");
		const xxeRes = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({
				clinicSlug: slugA,
				appName: "Альфа Дент",
				shortName: "Альфа",
				themeColor: "#0D9488",
				backgroundColor: "#F8FAFC",
				iconSourceBase64: xxeSvg,
			}),
		});
		assert.equal(xxeRes.statusCode, 400);
		assert.equal(getStringField(parseJsonBody(xxeRes.payload), "error"), "UNSAFE_SVG_CONTENT");

		// Cross-tenant slug hijack must fail 409 without overwriting victim's cached/disk icon
		const hijackRes = await app.inject({
			method: "PUT",
			url: "/api/settings/mobile-app",
			headers: { ...headersB, "content-type": "application/json" },
			payload: JSON.stringify({
				clinicSlug: slugA,
				appName: "Злая Клиника",
				shortName: "Зло",
				themeColor: "#DC2626",
				backgroundColor: "#000000",
			}),
		});
		assert.equal(hijackRes.statusCode, 409);
		assert.equal(getStringField(parseJsonBody(hijackRes.payload), "error"), "CLINIC_SLUG_TAKEN");

		const iconAfterHijack = await app.inject({
			method: "GET",
			url: `/api/portal/${slugA}/icon-180.png`,
		});
		assert.equal(iconAfterHijack.statusCode, 200);
		assert.deepEqual(iconAfterHijack.rawPayload, icon180Res.rawPayload);
	});

	it("G1.2 enforces 0-PHI WebPush (323-ФЗ ст. 13), RFC 8291 encryption, 410 auto-revoke & logout cleanup", async () => {
		const sanitized = sanitizePushPayload({
			title: "Напоминание: пульпит зуб № 36 (K04.0)",
			body: "Иванов Иван Петрович, результат снимка и долг 5 ₽ по удалению зуба.",
			url: "//evil.com/phish",
		});
		assert.equal(sanitized.hadPhiLeak, true);
		assert.equal(sanitized.payload.url, "/");
		assert.ok(sanitized.matchedRules.includes("ICD10_CODE"));
		assert.ok(sanitized.matchedRules.includes("TOOTH_NUMBER"));
		assert.ok(sanitized.matchedRules.includes("CLINICAL_TERM"));
		assert.ok(sanitized.matchedRules.includes("FINANCIAL_AMOUNT"));
		assert.ok(!sanitized.payload.body.includes("5 ₽"));
		assert.ok(!sanitized.payload.body.includes("K04.0"));

		assert.throws(
			() =>
				sanitizePushPayload(
					{
						title: "Диагноз K04.0",
						body: "Пульпит",
						url: "/",
					},
					{ strict: true },
				),
			/323-ФЗ/,
		);

		const [appRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ clinicSlug: clinicMobileApps.clinicSlug })
				.from(clinicMobileApps)
				.where(eq(clinicMobileApps.organizationId, ORG_A))
				.limit(1),
		);
		assert.ok(appRow);

		const uaKeypair = crypto.createECDH("prime256v1");
		uaKeypair.generateKeys();
		const p256dh = uaKeypair.getPublicKey().toString("base64url");
		const authSecret = crypto.randomBytes(16).toString("base64url");

		// SSRF endpoint check (loopback & metadata IP rejected with 400)
		const ssrfRes = await app.inject({
			method: "POST",
			url: `/api/portal/${appRow.clinicSlug}/push/subscribe`,
			headers: {
				authorization: `Bearer ${portalJwtA}`,
				"content-type": "application/json",
			},
			payload: JSON.stringify({
				platform: "webpush",
				endpoint: "http://169.254.169.254/latest/meta-data",
				p256dh,
				auth: authSecret,
			}),
		});
		assert.equal(ssrfRes.statusCode, 400);

		const subRes = await app.inject({
			method: "POST",
			url: `/api/portal/${appRow.clinicSlug}/push/subscribe`,
			headers: {
				authorization: `Bearer ${portalJwtA}`,
				"content-type": "application/json",
			},
			payload: JSON.stringify({
				platform: "webpush",
				endpoint: "https://fcm.googleapis.com/fcm/send/test-sub-410",
				p256dh,
				auth: authSecret,
			}),
		});
		assert.equal(subRes.statusCode, 201);

		let capturedHeaders: Record<string, string> = {};
		let capturedBodyLen = 0;
		const goneDispatch = await sendZeroPhiPushToPatient({
			organizationId: ORG_A,
			patientId: PATIENT_A,
			vapidSubject: "mailto:ops@dentecrm.ru",
			trigger: {
				title: "Запись подтверждена",
				body: "У клиники есть обновление по вашему визиту.",
				url: `/p/${appRow.clinicSlug}/`,
			},
			transport: async ({ headers, body }) => {
				capturedHeaders = headers;
				capturedBodyLen = body.byteLength;
				return { status: 410, text: "Gone" };
			},
		});

		assert.equal(goneDispatch.sentCount, 0);
		assert.equal(goneDispatch.revokedCount, 1);
		assert.equal(capturedHeaders["Content-Encoding"], "aes128gcm");
		assert.ok(capturedHeaders.Authorization?.startsWith("vapid t="));
		assert.ok(capturedBodyLen > 86);

		// Re-subscribe and verify APNs-incompatible .invalid / missing VAPID subject fails closed
		const prevVapidSubject = process.env.DENTE_VAPID_SUBJECT;
		delete process.env.DENTE_VAPID_SUBJECT;
		try {
			const invalidSubRes = await app.inject({
				method: "POST",
				url: `/api/portal/${appRow.clinicSlug}/push/subscribe`,
				headers: {
					authorization: `Bearer ${portalJwtA}`,
					"content-type": "application/json",
				},
				payload: JSON.stringify({
					platform: "webpush",
					endpoint: "https://fcm.googleapis.com/fcm/send/test-sub-vapid-check",
					p256dh,
					auth: authSecret,
				}),
			});
			assert.equal(invalidSubRes.statusCode, 201);

			await assert.rejects(
				() =>
					sendZeroPhiPushToPatient({
						organizationId: ORG_A,
						patientId: PATIENT_A,
						vapidSubject: "mailto:push@localhost.invalid",
						trigger: { title: "Обновление", body: "Проверьте кабинет.", url: "/" },
						transport: async () => ({ status: 201, text: "" }),
					}),
				(err: unknown) =>
					err instanceof Error && "code" in err && err.code === "VAPID_SUBJECT_NOT_CONFIGURED",
			);
			await assert.rejects(
				() =>
					sendZeroPhiPushToPatient({
						organizationId: ORG_A,
						patientId: PATIENT_A,
						trigger: { title: "Обновление", body: "Проверьте кабинет.", url: "/" },
						transport: async () => ({ status: 201, text: "" }),
					}),
				(err: unknown) =>
					err instanceof Error && "code" in err && err.code === "VAPID_SUBJECT_NOT_CONFIGURED",
			);
		} finally {
			if (prevVapidSubject === undefined) delete process.env.DENTE_VAPID_SUBJECT;
			else process.env.DENTE_VAPID_SUBJECT = prevVapidSubject;
		}

		// Re-subscribe via /api/public/portal/:token/push-subscribe (invalid token -> 401, valid session -> 201) and verify portal logout revokes it
		const unauthPubRes = await app.inject({
			method: "POST",
			url: "/api/public/portal/invalid-magic-token/push-subscribe",
			headers: { "content-type": "application/json" },
			payload: JSON.stringify({
				platform: "webpush",
				endpoint: "https://fcm.googleapis.com/fcm/send/test-sub-logout",
				p256dh,
				auth: authSecret,
			}),
		});
		assert.equal(unauthPubRes.statusCode, 401);

		const pubSubRes = await app.inject({
			method: "POST",
			url: `/api/public/portal/${appRow.clinicSlug}/push-subscribe`,
			headers: {
				authorization: `Bearer ${portalJwtA}`,
				"content-type": "application/json",
			},
			payload: JSON.stringify({
				platform: "webpush",
				endpoint: "https://fcm.googleapis.com/fcm/send/test-sub-logout",
				p256dh,
				auth: authSecret,
			}),
		});
		assert.equal(pubSubRes.statusCode, 201);

		const logoutRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/logout",
			headers: { authorization: `Bearer ${portalJwtA}` },
		});
		assert.equal(logoutRes.statusCode, 200);

		const activePatientSubs = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ id: pushSubscriptions.id, isActive: pushSubscriptions.isActive })
				.from(pushSubscriptions)
				.where(
					and(
						eq(pushSubscriptions.organizationId, ORG_A),
						eq(pushSubscriptions.patientId, PATIENT_A),
						eq(pushSubscriptions.isActive, true),
					),
				),
		);
		assert.equal(activePatientSubs.length, 0);

		// Also verify staff logout revokes staff push subscriptions
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(staffSessions).values({
				organizationId: ORG_A,
				userId: USER_A,
				sessionKey: "sess-g1-staff-test",
				tokenHash: "hash-sess-g1-staff-test",
				expiresAt: new Date(Date.now() + 3600 * 1000),
			});
			await tx.insert(pushSubscriptions).values({
				organizationId: ORG_A,
				userId: USER_A,
				platform: "fcm",
				fcmToken: "staff-fcm-token-logout-check",
				isActive: true,
			});
		});

		await revokeStaffSession({
			organizationId: ORG_A,
			userId: USER_A,
			sessionId: "sess-g1-staff-test",
			reason: "user_logout",
		});

		const activeStaffSubs = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ id: pushSubscriptions.id })
				.from(pushSubscriptions)
				.where(
					and(
						eq(pushSubscriptions.organizationId, ORG_A),
						eq(pushSubscriptions.userId, USER_A),
						eq(pushSubscriptions.isActive, true),
					),
				),
		);
		assert.equal(activeStaffSubs.length, 0);
	});

	it("G1.3 APK builder fails closed without PKCS12 keystore and never hangs in perpetual queued without external runner", async () => {
		const missingRes = await app.inject({
			method: "POST",
			url: "/api/settings/mobile-app/build-apk",
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({ androidPackageId: "ru.alphadent.patient" }),
		});
		assert.equal(missingRes.statusCode, 200);
		const missingData = getField(parseJsonBody(missingRes.payload), "data");
		assert.equal(getStringField(missingData, "status"), "signing_key_missing");

		const fakePkcs12 = crypto.randomBytes(128).toString("base64");
		const ksRes = await app.inject({
			method: "POST",
			url: "/api/settings/mobile-app/keystore",
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({
				keystoreBase64: fakePkcs12,
				keyAlias: "dente-upload-key",
				keyPassword: "strong-keystore-pass",
			}),
		});
		assert.equal(ksRes.statusCode, 200);

		const buildRes = await app.inject({
			method: "POST",
			url: "/api/settings/mobile-app/build-apk",
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({ androidPackageId: "ru.alphadent.patient" }),
		});
		assert.equal(buildRes.statusCode, 200);
		const buildData = getField(parseJsonBody(buildRes.payload), "data");
		assert.equal(getStringField(buildData, "status"), "failed");
		assert.match(
			getStringField(buildData, "errorMessage") ?? "",
			/сборочный сервис Android не подключён/i,
		);
		assert.match(
			getStringField(buildData, "errorMessage") ?? "",
			/веб-приложение клиники по ссылке \/p\//i,
		);
		assert.ok(getStringField(buildData, "specSha256"));
	});

	it("G3.1 manages ephemeral /demo session with 2h TTL and blocks PHI export", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/demo/ephemeral-session",
			headers: { "content-type": "application/json" },
			payload: JSON.stringify({ preset: "solo_doctor" }),
		});
		assert.equal(createRes.statusCode, 201);
		const session = getField(parseJsonBody(createRes.payload), "data");
		const sessionId = getStringField(session, "sessionId");
		assert.ok(sessionId);
		assert.equal(getNumberField(session, "ttlSeconds"), 7200);
		assert.equal(getField(session, "phiExportBlocked"), true);

		assert.throws(() => assertDemoActionAllowed("export_phi"), /запрещены/);
		assert.equal(getEphemeralDemoSession(sessionId, Date.now() + 7_300_000), null);
	});

	it("M7.1 runs Dual-Source merge with FamilyCollisionGuard and SharedPhoneQuarantine", async () => {
		const mergeRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY}/merge-secondary`,
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({
				secondaryBundleId: BUNDLE_SECONDARY,
				secondarySourceType: "secondary_crm",
				autoLinkFamilyThresholdBirthYearDiff: 15,
			}),
		});
		assert.equal(mergeRes.statusCode, 200);
		const summary = getField(parseJsonBody(mergeRes.payload), "data");
		assert.equal(getNumberField(summary, "matchedExactPhoneCount"), 1);
		assert.equal(getNumberField(summary, "familyCollisionGuardedCount"), 1);
		assert.equal(getNumberField(summary, "sharedPhoneQuarantinedCount"), 1);
		assert.equal(getNumberField(summary, "newPatientsCreatedCount"), 1);

		const familyCheck = await withFixtureTenant(ORG_A, async (tx) => {
			const childRows = await tx
				.select({ id: patients.id, familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_A),
						eq(patients.fullName, "Иванов Дмитрий Иванович"),
					),
				);
			const groups = await tx
				.select({ id: familyGroups.id })
				.from(familyGroups)
				.where(eq(familyGroups.organizationId, ORG_A));
			const rels = await tx
				.select({ id: patientRelationships.id })
				.from(patientRelationships)
				.where(eq(patientRelationships.organizationId, ORG_A));
			return { childRows, groups, rels };
		});

		assert.equal(familyCheck.childRows.length, 1);
		assert.ok(familyCheck.childRows[0]?.familyGroupId);
		assert.ok(familyCheck.groups.length >= 1);
		assert.ok(familyCheck.rels.length >= 1);
	});

	it("M7.2 schedules hot-14d media backfill and pauses cold transfer during business hours", async () => {
		const backfillRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY}/media-backfill`,
			headers: { ...headersA, "content-type": "application/json" },
			payload: JSON.stringify({
				mode: "night_window",
				hotWindowDays: 14,
				nightWindowStartHour: 22,
				nightWindowEndHour: 7,
				maxThroughputKbps: 4096,
			}),
		});
		assert.equal(backfillRes.statusCode, 200);
		const job = getField(parseJsonBody(backfillRes.payload), "data");
		const jobId = getStringField(job, "id");
		assert.ok(jobId);
		assert.equal(getNumberField(job, "hotTotalFiles"), 1);
		assert.equal(getNumberField(job, "coldTotalFiles"), 1);
		assert.equal(getStringField(job, "status"), "running_hot");

		// Simulate daytime 14:00 Europe/Samara (10:00 UTC): once hot finishes, cold pauses!
		const daytimeDate = new Date("2026-06-15T10:00:00Z");
		assert.equal(getLocalHourInTimezone(daytimeDate, "Europe/Samara"), 14);
		assert.equal(
			isWithinNightWindow({ localHour: 14, startHour: 22, endHour: 7 }),
			false,
		);

		const pausedDay = await updateMediaBackfillJobAction({
			organizationId: ORG_A,
			jobId,
			action: "tick",
			processedHotCount: 1,
			bytesTransferred: 256_000,
			now: daytimeDate,
		});
		assert.equal(pausedDay.status, "paused_business_hours");

		// Nighttime 23:30 Europe/Samara (19:30 UTC): resumes and finishes cold
		const nightDate = new Date("2026-06-15T19:30:00Z");
		const completedNight = await updateMediaBackfillJobAction({
			organizationId: ORG_A,
			jobId,
			action: "tick",
			processedColdCount: 1,
			bytesTransferred: 512_000,
			now: nightDate,
		});
		assert.equal(completedNight.status, "completed");
		assert.equal(completedNight.totalBytesCopied, 768_000n);
	});

	it("M7.3 computes Trojan Revenue Audit strictly in BIGINT kopecks and exports 152-FZ masked %PDF-1.4", async () => {
		const auditRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY}/revenue-audit`,
			headers: headersA,
		});
		assert.equal(auditRes.statusCode, 200);
		const report = getField(parseJsonBody(auditRes.payload), "data");

		assert.equal(getNumberField(report, "orphanCompletedWorkKopecks"), 1_500_000);
		assert.equal(getNumberField(report, "uncollectedPlansKopecks"), 3_000_000);
		assert.equal(getNumberField(report, "unclosedAdvancesKopecks"), 500_000);
		assert.equal(getNumberField(report, "unbilledConsumablesDeltaKopecks"), 120_000);
		assert.equal(getNumberField(report, "phantomAppointmentsDeltaKopecks"), 350_000);
		assert.equal(getNumberField(report, "totalFrozenRevenueKopecks"), 5_470_000);
		assert.equal(getField(report, "anonymizedExportOnly"), true);

		const casesRaw = getField(report, "topCases");
		assert.ok(Array.isArray(casesRaw) && casesRaw.length === 5);
		for (const item of casesRaw) {
			const masked = getStringField(item, "patientIdMasked") ?? "";
			assert.ok(!masked.includes("Сидоров"));
			assert.ok(!masked.includes("Козлова"));
		}

		const pdfRes = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY}/revenue-audit.pdf`,
			headers: headersA,
		});
		assert.equal(pdfRes.statusCode, 200);
		assert.equal(pdfRes.headers["content-type"], "application/pdf");
		const pdfText = pdfRes.rawPayload.toString("utf8");
		assert.ok(pdfText.startsWith("%PDF-1.4"));
		assert.ok(pdfText.includes("15 000,00 RUB"));
		assert.ok(!pdfText.includes("15?000"));
	});

	it("RLS.0332 enforces PG18 FORCE RLS cross-tenant isolation under tx-local unprivileged role on all 5 new tables", async () => {
		// Cross-tenant API denial check
		const crossRes = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY}/revenue-audit`,
			headers: headersB,
		});
		assert.equal(crossRes.statusCode, 404);

		const rlsTables = [
			"clinic_mobile_apps",
			"push_subscriptions",
			"migration_source_merges",
			"migration_media_backfill_jobs",
			"migration_revenue_audit_reports",
		] as const;

		// Verify all RLS probes test real RLS (not table ACL errors) and inspect pg_roles flags
		const roleFlags = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables, insertTables: ["clinic_mobile_apps"] },
			async (tx) => {
				const res = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				return res.rows[0];
			},
		);
		assert.deepEqual(roleFlags, { rolsuper: false, rolbypassrls: false });

		const countsInOrgA = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables },
			async (tx) => {
				const rows: Array<Array<{ id: string }>> = [];
				rows.push(await tx.select({ id: clinicMobileApps.id }).from(clinicMobileApps).where(eq(clinicMobileApps.organizationId, ORG_A)));
				rows.push(await tx.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.organizationId, ORG_A)));
				rows.push(await tx.select({ id: migrationSourceMerges.id }).from(migrationSourceMerges).where(eq(migrationSourceMerges.organizationId, ORG_A)));
				rows.push(await tx.select({ id: migrationMediaBackfillJobs.id }).from(migrationMediaBackfillJobs).where(eq(migrationMediaBackfillJobs.organizationId, ORG_A)));
				rows.push(await tx.select({ id: migrationRevenueAuditReports.id }).from(migrationRevenueAuditReports).where(eq(migrationRevenueAuditReports.organizationId, ORG_A)));
				return rows.map((r) => r.length);
			},
		);
		assert.ok(countsInOrgA.every((n) => n >= 1), `Expected ORG_A rows visible under FORCE RLS probe: ${JSON.stringify(countsInOrgA)}`);

		const countsInOrgB = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: rlsTables },
			async (tx) => {
				const rows: Array<Array<{ id: string }>> = [];
				rows.push(await tx.select({ id: clinicMobileApps.id }).from(clinicMobileApps).where(eq(clinicMobileApps.organizationId, ORG_A)));
				rows.push(await tx.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.organizationId, ORG_A)));
				rows.push(await tx.select({ id: migrationSourceMerges.id }).from(migrationSourceMerges).where(eq(migrationSourceMerges.organizationId, ORG_A)));
				rows.push(await tx.select({ id: migrationMediaBackfillJobs.id }).from(migrationMediaBackfillJobs).where(eq(migrationMediaBackfillJobs.organizationId, ORG_A)));
				rows.push(await tx.select({ id: migrationRevenueAuditReports.id }).from(migrationRevenueAuditReports).where(eq(migrationRevenueAuditReports.organizationId, ORG_A)));
				return rows.map((r) => r.length);
			},
		);
		assert.deepEqual(countsInOrgB, [0, 0, 0, 0, 0]);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["clinic_mobile_apps"],
						insertTables: ["clinic_mobile_apps"],
					},
					async (tx) => {
						await tx.insert(clinicMobileApps).values({
							organizationId: ORG_A,
							clinicSlug: "cross-tenant-attack",
							appName: "Evil",
							shortName: "Evil",
						});
					},
				),
			(err: unknown) => {
				const code = isPlainRecord(err) ? err.code : undefined;
				const cause = isPlainRecord(err) && isPlainRecord(err.cause) ? err.cause : undefined;
				const causeCode = cause?.code;
				const msg = `${err instanceof Error ? err.message : ""} ${cause ? String(cause.message ?? "") : ""}`;
				return (
					(code === "42501" || causeCode === "42501") &&
					/row-level security|политику защиты на уровне строк/i.test(msg)
				);
			},
		);
	});
});
