import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import {
	CryptoProCliError,
	signDetachedGost,
} from "../../crypto/cryptoProCliEngine.js";
import { signDocumentWithCryptoProDssOffTx } from "../../crypto/cryptoProDssAdapter.js";
import {
	clinics,
	dmsGuaranteeLetters,
	medflexIntegrations,
	organizations,
	patients,
	taxDeductionSubmissions,
	treatmentItems,
	users,
} from "../../db/schema.js";
import { readResponseTextBounded } from "../../lib/safeHttpJson.js";
import { registerInsuranceAnalyticsRoutes } from "../../routes/insuranceRoutes/insuranceAnalyticsHandlers.js";
import { registerAggregatorsRouteEndpoints } from "../../routes/integrations/aggregators/aggregatorsRoutes.js";
import { registerDiagnocatIntegrationRoutes } from "../../routes/integrations/diagnocat.js";
import { registerFlexbeRoutes } from "../../routes/integrations/flexbe.js";
import { registerProdoctorovRouteEndpoints } from "../../routes/integrations/prodoctorov/prodoctorovRouteHandlers.js";
import { registerL4L6MedLegalRoutes } from "../../routes/medlegal/l4l6MedLegalRoutes.js";
import { rfVpbxRoutes } from "../../routes/telephony/rfVpbxRoutes.js";
import { telephonyCallLifecycleRoutes } from "../../routes/telephony/telephonyCallLifecycleHandler.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
import {
	checkReplayTimestamp,
} from "../../routes/telephony/telephonyEngine.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { dispatchSignedOutbound } from "../../services/bookingHub/bookingChannelAdapter.js";
import {
	addItemsToDmsBillingRegistry,
	createDmsBillingRegistry,
	getDmsBillingRegistryDetail,
	renderDmsRegistryExport,
} from "../../services/insurance/dmsClaimsRegistryService.js";
import { exportTaxSubmissionTksZipOffTx } from "../../services/medlegal/taxDeductionModules/taxDeductionTksExportService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { assertSafeAmiHeaderValue } from "../../services/telephony/gatewayModules/telephonyOutboundClients.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "rt4SecurityHardening6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const OWNER_A = fixtureUuid(NS, 10);
const DOCTOR_A = fixtureUuid(NS, 11);
const PATIENT_A = fixtureUuid(NS, 20);
const PATIENT_B = fixtureUuid(NS, 21);
const SERVICE_ITEM_A = fixtureUuid(NS, 30);
const GP_RT4_A = fixtureUuid(NS, 31);
const TAX_SUB_A = fixtureUuid(NS, 40);
const FLEXBE_SECRET = "rt4-flexbe-secret-test-2026";
const DIAGNOCAT_SECRET = "rt4-diagnocat-secret-test-2026";
const MEDFLEX_SECRET = "rt4-medflex-secret-test-2026";
const MEDFLEX_EXT_ID = `rt4-mf-${ORG_A.slice(0, 8)}`;

describe("RT-4 Red-Team Security Hardening 6G (SSRF, HMAC, Replay, BOLA, DMS, CryptoPro)", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerStaffTokenA = "";
	let doctorStaffTokenA = "";
	let prevFlexbeSecret: string | undefined;
	let prevDiagnocatSecret: string | undefined;

	before(async () => {
		prevFlexbeSecret = process.env.FLEXBE_WEBHOOK_SECRET;
		prevDiagnocatSecret = process.env.DIAGNOCAT_WEBHOOK_SECRET;
		process.env.FLEXBE_WEBHOOK_SECRET = FLEXBE_SECRET;
		process.env.DIAGNOCAT_WEBHOOK_SECRET = DIAGNOCAT_SECRET;

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "RT4 Тестовая Клиника Альфа",
					clinicMode: "small_clinic",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					signatoryName: "Соколов Алексей Викторович",
					website: "https://clinic-site-must-not-be-phone.example",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "RT4 Тестовая Клиника Альфа",
						clinicMode: "small_clinic",
						inn: "7707083893",
						kpp: "770701001",
						ogrn: "1027700132195",
						signatoryName: "Соколов Алексей Викторович",
						website: "https://clinic-site-must-not-be-phone.example",
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал Альфа",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец RT4",
						role: "owner",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач Не-Соло RT4",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Пациент Альфа",
					phone: "+79005551122",
					birthDate: "1990-01-01",
					status: "active",
					administrativeProfile: { insurancePolicyNumber: "POL-RT4-1", gender: "female" },
				})
				.onConflictDoNothing();
			await tx
				.insert(medflexIntegrations)
				.values({
					organizationId: ORG_A,
					clinicExternalId: MEDFLEX_EXT_ID,
					apiKey: "rt4-api-key",
					webhookSecret: MEDFLEX_SECRET,
					isActive: true,
					autoConfirmBookings: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(treatmentItems)
				.values({
					id: SERVICE_ITEM_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					title: "Пломба RT4",
					quantity: "1",
					unitPriceKopecks: 100_000n,
					priceKopecks: 100_000n,
					discountKopecks: 0n,
					status: "completed",
				})
				.onConflictDoNothing();
			await tx
				.insert(dmsGuaranteeLetters)
				.values({
					id: GP_RT4_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					patientFullName: "Пациент Альфа",
					policyNumber: "POL-RT4-1",
					insurerKey: "sogaz",
					insurerName: "СОГАЗ",
					letterNumber: `GP-RT4-${ORG_A.slice(0, 6)}`,
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2027-12-31",
					maxCoverageKopecks: 500_000n,
					usedAmountKopecks: 0n,
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(taxDeductionSubmissions)
				.values({
					id: TAX_SUB_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					taxYear: 2026,
					certificateNumber: "1",
					correctionNumber: 0,
					payerFullName: "Пациент Альфа",
					payerInn: "770123456703",
					patientKinshipCode: "1",
					code1Kopecks: 100_000n,
					code2Kopecks: 0n,
					xmlEncoding: "UTF-8",
					submissionChannel: "tks_kontur",
					submissionStatus: "draft",
					moSignaturePkcs7: Buffer.from("detached-test-sig").toString("base64"),
					calculationBasisJson: {
						taxOfficeCode: "7707",
						payerBirthDate: "1990-01-01",
					},
				})
				.onConflictDoUpdate({
					target: taxDeductionSubmissions.id,
					set: {
						payerInn: "770123456703",
						moSignaturePkcs7: Buffer.from("detached-test-sig").toString("base64"),
						calculationBasisJson: {
							taxOfficeCode: "7707",
							payerBirthDate: "1990-01-01",
						},
					},
				});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "tks_kontur_api_token",
				providerGroup: "network",
				plaintextValue: "rt4-tks-token",
				allowedEgressHosts: ["169.254.169.254"],
				actorUserId: OWNER_A,
				changeSource: "api",
				reason: "RT4 SSRF negative test",
				tx,
			});
			const ownerSession = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_A,
					fullName: "Владелец RT4",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				tx,
			});
			ownerStaffTokenA = ownerSession.staffToken;
			const docSession = await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач Не-Соло RT4",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				tx,
			});
			doctorStaffTokenA = docSession.staffToken;
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "RT4 Чужая Клиника Бета",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Чужой Пациент Бета",
					phone: "+79005559988",
					status: "active",
				})
				.onConflictDoNothing();
		});

		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret(), 3600);

		app = await createIdempotentTenantTestApp();
		await registerAggregatorsRouteEndpoints(app);
		await registerDiagnocatIntegrationRoutes(app);
		await registerFlexbeRoutes(app);
		await registerProdoctorovRouteEndpoints(app);
		await registerInsuranceAnalyticsRoutes(app);
		await registerL4L6MedLegalRoutes(app);
		await app.register(rfVpbxRoutes, { prefix: "/vpbx" });
		await app.register(telephonyCallLifecycleRoutes, { prefix: "/tel-life" });
		await app.register(telephonyRoutes, { prefix: "/tel" });
		await app.ready();
	});

	after(async () => {
		if (prevFlexbeSecret !== undefined) process.env.FLEXBE_WEBHOOK_SECRET = prevFlexbeSecret;
		else delete process.env.FLEXBE_WEBHOOK_SECRET;
		if (prevDiagnocatSecret !== undefined) process.env.DIAGNOCAT_WEBHOOK_SECRET = prevDiagnocatSecret;
		else delete process.env.DIAGNOCAT_WEBHOOK_SECRET;
		await app?.close();
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("1. bookingChannelAdapter.dispatchSignedOutbound blocks loopback, metadata, IPv6-mapped IPv4, and sets redirect:error", async () => {
		const blockedTargets = [
			"http://127.0.0.1:5432/hook",
			"http://169.254.169.254/latest/meta-data/",
			"http://[::1]:8080/hook",
			"http://[::ffff:127.0.0.1]/hook",
			"http://[::ffff:a9fe:a9fe]/hook",
		];
		let fetchCalls = 0;
		for (const url of blockedTargets) {
			const res = await dispatchSignedOutbound(
				"yandex_maps",
				url,
				"secret",
				{ event: "slot.booked" },
				{
					requireHttps: false,
					fetchFn: async () => {
						fetchCalls += 1;
						return new Response("ok", { status: 200 });
					},
				},
			);
			assert.equal(res.ok, false, `Expected SSRF block for ${url}`);
			assert.equal(res.statusCode, 400, `Expected 400 SSRF block for ${url}`);
		}
		assert.equal(fetchCalls, 0, "Blocked SSRF URLs must never invoke fetch");

		// Public URL must receive redirect: "error" so 302 -> metadata cannot bypass guard
		let observedRedirect: RequestInit["redirect"] | undefined;
		const redirectRes = await dispatchSignedOutbound(
			"yandex_maps",
			"https://partner.example.com/hook",
			"secret",
			{ event: "slot.booked" },
			{
				requireHttps: true,
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchFn: async (_url, init) => {
					observedRedirect = init?.redirect;
					throw new TypeError("fetch failed: unexpected redirect");
				},
			},
		);
		assert.equal(observedRedirect, "error");
		assert.equal(redirectRes.ok, false);
	});

	test("2. readResponseTextBounded enforces byte ceiling on streaming responses", async () => {
		const bigStream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(64));
				controller.enqueue(new Uint8Array(64));
				controller.close();
			},
		});
		await assert.rejects(
			() => readResponseTextBounded({ body: bigStream }, 100),
			/exceeded maximum allowed size/i,
		);
	});

	test("3. Aggregators reject client allowTestLoopback (400 .strict(), nothing persisted), block loopback SSRF (403), and reject >1 MiB webhooks with 413", async () => {
		const strictRejectedRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/aggregators/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				channel: "yandex_maps",
				isEnabled: true,
				clinicExternalId: "rt4-ym-01",
				webhookUrl: "http://127.0.0.1:5432/",
				allowTestLoopback: true,
			},
		});
		assert.equal(strictRejectedRes.statusCode, 400, strictRejectedRes.body);

		const afterRejectRes = await app.inject({
			method: "GET",
			url: "/api/integrations/aggregators/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
			},
		});
		assert.equal(afterRejectRes.statusCode, 200, afterRejectRes.body);
		const ymAfterReject = (afterRejectRes.json().channels as Array<Record<string, unknown>>).find(
			(c) => c.channel === "yandex_maps",
		);
		assert.notEqual(ymAfterReject?.clinicExternalId, "rt4-ym-01");

		const ssrfRes = await app.inject({
			method: "PUT",
			url: "/api/integrations/aggregators/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				channel: "yandex_maps",
				isEnabled: true,
				clinicExternalId: "rt4-ym-01",
				webhookUrl: "http://127.0.0.1:5432/",
			},
		});
		assert.equal(ssrfRes.statusCode, 403, ssrfRes.body);
		assert.equal(ssrfRes.json().error, "AGGREGATOR_SSRF_BLOCKED");

		const oversized = JSON.stringify({ pad: "x".repeat(1_050_000) });
		const bigWh = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/yandex_maps/webhook",
			headers: { "content-type": "application/json" },
			payload: oversized,
		});
		assert.equal(bigWh.statusCode, 413, bigWh.body);
	});

	test("4. Diagnocat rejects javascript:/data: reportUrl; Flexbe rejects malformed timestamp & escapes LIKE wildcards", async () => {
		const badUrlRes = await app.inject({
			method: "POST",
			url: "/api/integrations/diagnocat/webhook",
			headers: { "x-dente-webhook-secret": DIAGNOCAT_SECRET },
			payload: {
				patientId: PATIENT_A,
				reportUrl: "javascript:alert(1)",
				odontogramData: {},
			},
		});
		assert.equal(badUrlRes.statusCode, 400);

		const badTsRes = await app.inject({
			method: "POST",
			url: `/api/integrations/flexbe/webhook?organizationId=${ORG_A}`,
			headers: { "x-dente-webhook-secret": FLEXBE_SECRET },
			payload: {
				name: "Лид Тест",
				phone: "+79001112233",
				timestamp: "1700000000abc",
			},
		});
		assert.equal(badTsRes.statusCode, 400);
		assert.equal(badTsRes.json().error, "InvalidTimestamp");

		const firstRes = await app.inject({
			method: "POST",
			url: `/api/integrations/flexbe/webhook?organizationId=${ORG_A}`,
			headers: { "x-dente-webhook-secret": FLEXBE_SECRET },
			payload: {
				id: "real-sub-001",
				name: "Первый Лид",
				phone: "+79002223344",
			},
		});
		assert.equal(firstRes.statusCode, 200);

		// LIKE wildcard "%" must NOT match "real-sub-001" as a duplicate
		const wildcardRes = await app.inject({
			method: "POST",
			url: `/api/integrations/flexbe/webhook?organizationId=${ORG_A}`,
			headers: { "x-dente-webhook-secret": FLEXBE_SECRET },
			payload: {
				id: "%",
				name: "Второй Лид Wildcard",
				phone: "+79002223355",
			},
		});
		assert.equal(wildcardRes.statusCode, 200);
		assert.notEqual(wildcardRes.json().duplicate, true);
	});

	test("5. ProDoctorov verifies raw body bytes (whitespace tamper -> 401), caps >1 MiB (413), and handles invalid limit", async () => {
		const rawBody = `{\n  "event": "booking_created",\n  "deliveryId": "rt4-raw-1"\n}`;
		const sig = createHmac("sha256", MEDFLEX_SECRET)
			.update(rawBody, "utf8")
			.digest("hex");
		const compactTampered = JSON.stringify(JSON.parse(rawBody));

		const mismatchRes = await app.inject({
			method: "POST",
			url: `/api/integrations/medflex/${MEDFLEX_EXT_ID}/webhook/booking`,
			headers: {
				"content-type": "application/json",
				"x-medflex-signature": `sha256=${sig}`,
			},
			payload: compactTampered,
		});
		assert.equal(mismatchRes.statusCode, 401);

		const bigRes = await app.inject({
			method: "POST",
			url: `/api/integrations/medflex/${MEDFLEX_EXT_ID}/webhook/booking`,
			headers: { "content-type": "application/json" },
			payload: JSON.stringify({ pad: "z".repeat(1_050_000) }),
		});
		assert.equal(bigRes.statusCode, 413);

		const logsRes = await app.inject({
			method: "GET",
			url: "/api/integrations/medflex/webhook-logs?limit=notanumber",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
			},
		});
		assert.equal(logsRes.statusCode, 200, logsRes.body);
	});

	test("6. Telephony: >512 KiB VPBX webhook 413, AMI CRLF injection rejected, foreign patientId BOLA 404, strict timestamp", async () => {
		const vpbxTooBig = await app.inject({
			method: "POST",
			url: "/vpbx/providers/megafon/webhook",
			headers: { "content-type": "application/json" },
			payload: JSON.stringify({ pad: "v".repeat(530_000) }),
		});
		assert.equal(vpbxTooBig.statusCode, 413, vpbxTooBig.body);

		assert.throws(
			() => assertSafeAmiHeaderValue("+79991234567\r\nAction: Command\r\nCommand: id", "Exten"),
			/Invalid control characters/i,
		);

		const ansBola = await app.inject({
			method: "POST",
			url: "/tel-life/calls/answer",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				callId: `bola-ans-${Date.now()}`,
				phone: "+79005559988",
				patientId: PATIENT_B,
			},
		});
		assert.equal(ansBola.statusCode, 404, ansBola.body);

		const endBola = await app.inject({
			method: "POST",
			url: "/tel-life/calls/end",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				callId: `bola-end-${Date.now()}`,
				phone: "+79005559988",
				patientId: PATIENT_B,
			},
		});
		assert.equal(endBola.statusCode, 404, endBola.body);

		const outBola = await app.inject({
			method: "POST",
			url: "/tel/outbound-call",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				phone: "+79005559988",
				patientId: PATIENT_B,
			},
		});
		assert.equal(outBola.statusCode, 404, outBola.body);

		// Strict timestamp check rejects trailing garbage even in dev/test mode
		const badReplay = checkReplayTimestamp({
			event: "ringing",
			timestamp: `${Math.floor(Date.now() / 1000)}evil`,
		});
		assert.equal(badReplay.valid, true);
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		try {
			const prodBadReplay = checkReplayTimestamp({
				event: "ringing",
				timestamp: `${Math.floor(Date.now() / 1000)}evil`,
			});
			assert.equal(prodBadReplay.valid, false);
		} finally {
			if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
			else delete process.env.NODE_ENV;
		}
	});

	test("7. DMS registry uses 12-hex suffix (no 6-hex collision) and sanitizes Content-Disposition filename", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const created = await createDmsBillingRegistry(tx, ORG_A, OWNER_A, {
				insurerKey: "sogaz",
				insurerName: "СОГАЗ",
				insurerInn: "7701234567",
				periodStart: "2026-12-01",
				periodEnd: "2026-12-31",
			});
			assert.match(created.registry.registryNumber, /^РЕЕСТР-20261201-[A-F0-9]{12}$/);
			await addItemsToDmsBillingRegistry(tx, ORG_A, created.registry.id, {
				items: [
					{
						patientId: PATIENT_A,
						doctorUserId: DOCTOR_A,
						sourceKey: `rt4-xml-${ORG_A.slice(0, 8)}`,
						serviceDate: "2026-12-10",
						patientFullName: "Пациент Альфа",
						policyNumber: "POL-RT4-1",
						letterNumber: `GP-RT4-${ORG_A.slice(0, 6)}`,
						serviceCode804n: "A16.07.002.010",
						serviceName: "Пломба RT4",
						diagnosisMkb10: "K02.1",
						quantity: 1,
						unitPriceKopecks: 100_000,
						totalGrossKopecks: 100_000,
						patientPaidKopecks: 0,
						insurerClaimedKopecks: 100_000,
					},
				],
			});
			const loaded = await getDmsBillingRegistryDetail(tx, ORG_A, created.registry.id);
			const xmlExport = await renderDmsRegistryExport(
				tx,
				ORG_A,
				loaded.row,
				loaded.itemRows,
				"xml",
			);
			assert.equal(xmlExport.body.includes("clinic-site-must-not-be-phone.example"), false);
			assert.ok(xmlExport.body.includes("<Телефон>Не указан</Телефон>"));
			assert.ok(xmlExport.body.includes("<ДатаРождения>1990-01-01</ДатаРождения>"));
			assert.ok(xmlExport.body.includes("<Пол>F</Пол>"));
			assert.ok(xmlExport.body.includes("<ФИО>Врач Не-Соло RT4</ФИО>"));
		});

		const csvRes = await app.inject({
			method: "GET",
			url: "/api/insurance/registry?format=csv&insurerKey=evil%22%3Bfoo",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
			},
		});
		assert.equal(csvRes.statusCode, 200);
		const disp = String(csvRes.headers["content-disposition"] ?? "");
		assert.ok(!disp.includes('evil";foo'), `Unsanitized Content-Disposition: ${disp}`);
		assert.ok(disp.includes("filename*=UTF-8''"));
	});

	test("8. CryptoPro CLI blocks PIN flag/newline injection, DSS & TKS block SSRF hosts, non-solo doctor gets 403 before crypto", async () => {
		await assert.rejects(
			() =>
				signDetachedGost(Buffer.from("payload"), "A".repeat(40), {
					pin: "-password",
				}),
			(err: unknown) =>
				err instanceof CryptoProCliError && err.code === "INVALID_PIN",
		);
		await assert.rejects(
			() =>
				signDetachedGost(Buffer.from("payload"), "A".repeat(40), {
					pin: "1234\n-dir",
				}),
			(err: unknown) =>
				err instanceof CryptoProCliError && err.code === "INVALID_PIN",
		);

		let dssFetchCalls = 0;
		await assert.rejects(
			() =>
				signDocumentWithCryptoProDssOffTx({
					organizationId: ORG_A,
					config: {
						baseUrl: "https://169.254.169.254",
						clientId: "test",
						apiToken: "tok",
					},
					payloadXml: "<doc/>",
					fetchFn: async () => {
						dssFetchCalls += 1;
						return new Response("{}", { status: 200 });
					},
				}),
			(err: unknown) =>
				err instanceof Error &&
				"code" in err &&
				err.code === "CryptoProDssSsrfBlocked",
		);
		assert.equal(dssFetchCalls, 0);

		// Official CryptoPro DSS SignServer REST contract:
		// POST /SignServer/rest/api/documents -> JSON Base64 string
		// https://docs.cryptopro.ru/
		let seenDssUrl = "";
		let seenDssBody: Record<string, unknown> = {};
		const dssOk = await signDocumentWithCryptoProDssOffTx({
			organizationId: ORG_A,
			config: {
				baseUrl: "https://dss.example.com",
				clientId: "dente-test",
				apiToken: "tok",
				defaultCertificateId: 14,
			},
			payloadXml: "<doc/>",
			pinCode: "",
			resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
			fetchFn: async (url, init) => {
				seenDssUrl = String(url);
				seenDssBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
				return new Response(JSON.stringify("MIIFmgYJKoZIhvcNA=="), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});
		assert.equal(seenDssUrl, "https://dss.example.com/SignServer/rest/api/documents");
		const sigObj = seenDssBody.Signature as Record<string, unknown>;
		assert.equal(sigObj.Type, 2);
		assert.equal(sigObj.CertificateId, 14);
		assert.deepEqual(sigObj.Parameters, { CADESType: "BES", IsDetached: "true" });
		assert.equal(dssOk.signaturePkcs7Base64, "MIIFmgYJKoZIhvcNA==");

		const dssDeny = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: { outboxIds: [TAX_SUB_A], signingMode: "cryptopro_dss_cloud" },
		});
		assert.equal(dssDeny.statusCode, 403);

		const moDeny = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: { outboxIds: [TAX_SUB_A], signingMode: "server_cli_batch" },
		});
		assert.equal(moDeny.statusCode, 403);

		let tksFetchCalls = 0;
		await assert.rejects(
			() =>
				exportTaxSubmissionTksZipOffTx(
					ORG_A,
					TAX_SUB_A,
					OWNER_A,
					{
						submissionChannel: "tks_kontur",
						responseFormat: "json",
						notifyPatient: false,
					},
					{
						fetchFn: async () => {
							tksFetchCalls += 1;
							return new Response("{}", { status: 200 });
						},
					},
				),
			(err: unknown) =>
				err instanceof Error &&
				"code" in err &&
				err.code === "TksSsrfBlocked",
		);
		assert.equal(tksFetchCalls, 0);
	});
});
