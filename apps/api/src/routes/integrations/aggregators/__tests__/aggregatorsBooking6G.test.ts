import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import {
	formatDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { tenantAlsStorage, transactionStorage } from "../../../../db/client.js";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../../../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	publicRouteIndex,
	serviceCatalogItems,
	users,
} from "../../../../db/schema.js";
import { issueStaffSession } from "../../../../security/staffSessionService.js";
import { createDenteApiApp } from "../../../../serverModules/index.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../../tests/support/fixtureOrganizations.js";
import { clinicEncryptedSecrets } from "../../../../db/schema/settingsV2.js";
import { upsertClinicSecret } from "../../../../services/settings/clinicSecretVaultService.js";
import { createIdempotentTenantTestApp } from "../../../../tests/support/tenantTestApp.js";
import { loadAggregatorConfigInTx } from "../aggregatorConfigService.js";
import { AggregatorGatewayError } from "../aggregatorTransport.js";
import { registerAggregatorsRouteEndpoints } from "../aggregatorsRoutes.js";
import type { AggregatorChannel } from "../aggregatorTypes.js";

interface StubRequestLog {
	readonly method: string;
	readonly url: string;
	readonly headers: http.IncomingHttpHeaders;
	readonly body: string;
	readonly txActiveAtArrival: boolean;
}

const TEST_ORG_ID = fixtureUuid("h24-w50-aggr", 1);
const TEST_CLINIC_ID = fixtureUuid("h24-w50-aggr", 2);
const TEST_ADMIN_ID = fixtureUuid("h24-w50-aggr", 3);
const TEST_DOCTOR_ID = fixtureUuid("h24-w50-aggr", 4);
const TEST_CHAIR_ID = fixtureUuid("h24-w50-aggr", 5);
const TEST_SERVICE_ID = fixtureUuid("h24-w50-aggr", 6);
const TEST_TECH_SERVICE_ID = fixtureUuid("h24-w50-aggr", 7);
const TEST_DECOY_PATIENT_ID = fixtureUuid("h24-w50-aggr", 8);

const ORG_SLUG = "dente-ekb-aggr-test";
const CLINIC_TIMEZONE = "Asia/Yekaterinburg";
const ADMIN_SESSION_ID = randomUUID();

const CHANNELS: readonly AggregatorChannel[] = [
	"yandex_maps",
	"two_gis",
	"sberhealth",
	"napopravku",
	"idoctor_kz",
	"one_zero_three_by",
];

function clinicExternalIdFor(channel: AggregatorChannel): string {
	return `ext-${channel}-ekb-01`;
}

function hmacSign(secret: string, rawBody: string): string {
	return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

function secretForChannel(channel: AggregatorChannel): string {
	return `sec-${channel}-hmac-2026-test`;
}

function tokenForChannel(channel: AggregatorChannel): string {
	return `tok-${channel}-api-2026-test`;
}

function signatureHeaderName(channel: AggregatorChannel): string {
	switch (channel) {
		case "yandex_maps":
			return "x-yandex-signature";
		case "two_gis":
			return "x-2gis-signature";
		case "sberhealth":
			return "x-sberhealth-signature";
		case "napopravku":
			return "x-napopravku-signature";
		case "idoctor_kz":
			return "x-idoctor-signature";
		case "one_zero_three_by":
			return "x-103by-signature";
	}
}

describe("H-24 / W50: Aggregators & Maps Booking Bus 6G Suite", () => {
	let stubServer: http.Server;
	let stubBaseUrl = "";
	let app: FastifyInstance;
	let staffToken = "";
	let targetDateYmd = "";
	const requestLogs: StubRequestLog[] = [];

	before(async () => {
		stubServer = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				const rawBody = Buffer.concat(chunks).toString("utf8");
				const url = req.url ?? "/";
				const method = req.method ?? "GET";
				const txActiveAtArrival =
					Boolean(tenantAlsStorage.getStore()) ||
					Boolean(transactionStorage.getStore());

				requestLogs.push({
					method,
					url,
					headers: req.headers,
					body: rawBody,
					txActiveAtArrival,
				});

				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, receivedAt: new Date().toISOString() }));
			});
		});

		await new Promise<void>((resolve) => {
			stubServer.listen(0, "127.0.0.1", () => {
				const addr = stubServer.address();
				if (addr && typeof addr === "object") {
					stubBaseUrl = `http://127.0.0.1:${addr.port}`;
				}
				resolve();
			});
		});

		await purgeFixtureOrganizations([TEST_ORG_ID]);
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(publicRouteIndex)
				.where(eq(publicRouteIndex.organizationId, TEST_ORG_ID));

			targetDateYmd = formatDateKeyInTimeZone(
				new Date(Date.now() + 2 * 86_400_000),
				CLINIC_TIMEZONE,
			);
			const busyStartsAt = wallClockToUtcInTimeZone(
				targetDateYmd,
				10,
				0,
				CLINIC_TIMEZONE,
			);
			assert.ok(busyStartsAt !== null);
			const busyEndsAt = new Date(busyStartsAt.getTime() + 30 * 60_000);

			const fullWeekSchedule = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
				weekday,
				enabled: true,
				start: "09:00",
				end: "18:00",
			}));

			await tx.insert(organizations).values({
				id: TEST_ORG_ID,
				name: "Денте ЕКБ Тест & <Сервис>",
				clinicMode: "small_clinic",
				countryCode: "RU",
				currencyCode: "RUB",
				regulatoryProfile: "rf_323fz",
			});

			await tx.insert(clinics).values({
				id: TEST_CLINIC_ID,
				organizationId: TEST_ORG_ID,
				name: "Клиника Агрегатор & <YML>",
				address: "г. Екатеринбург, ул. Ленина, 10",
				phone: "+73432001020",
				timezone: CLINIC_TIMEZONE,
			});

			await tx.insert(users).values([
				{
					id: TEST_ADMIN_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Администратор Агрегаторов",
					role: "owner",
					email: "admin-aggr@test.local",
					isActive: true,
					isMedicalWorker: false,
				},
				{
					id: TEST_DOCTOR_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Врач Терапевт <Тест>",
					role: "doctor",
					email: "doctor-aggr@test.local",
					isActive: true,
					isMedicalWorker: true,
					specialties: ["therapist"],
					workingHours: fullWeekSchedule,
				},
			]);

			await tx.insert(chairs).values({
				id: TEST_CHAIR_ID,
				organizationId: TEST_ORG_ID,
				clinicId: TEST_CLINIC_ID,
				name: "Кабинет 1",
				isActive: true,
			});

			await tx.insert(serviceCatalogItems).values([
				{
					id: TEST_SERVICE_ID,
					organizationId: TEST_ORG_ID,
					code: "CONS-01",
					title: 'Консультация & <Осмотр> "VIP" \'Профи\'',
					category: "consultation",
					specialty: "therapist",
					priceKopecks: 250050n,
					basePriceKopecks: 250050n,
					durationMinutes: 30,
					isActive: true,
				},
				{
					id: TEST_TECH_SERVICE_ID,
					organizationId: TEST_ORG_ID,
					code: "TECH-SYS",
					title: "[ТЕХНИЧЕСКАЯ] Системный отладочный шаг",
					category: "other",
					specialty: "universal",
					priceKopecks: 10000n,
					basePriceKopecks: 10000n,
					durationMinutes: 15,
					isActive: true,
				},
			]);

			await tx.insert(patients).values({
				id: TEST_DECOY_PATIENT_ID,
				organizationId: TEST_ORG_ID,
				status: "active",
				fullName: "Секретный Пациент Тестович",
				phone: "+79998887766",
				notes: "Острый пульпит секретный диагноз",
			});

			await tx.insert(appointments).values({
				organizationId: TEST_ORG_ID,
				patientId: TEST_DECOY_PATIENT_ID,
				doctorUserId: TEST_DOCTOR_ID,
				chairId: TEST_CHAIR_ID,
				status: "planned",
				startsAt: busyStartsAt,
				endsAt: busyEndsAt,
				reason: "Занятый слот пациента-приманки",
			});

			const issued = await issueStaffSession({
				organizationId: TEST_ORG_ID,
				sessionId: ADMIN_SESSION_ID,
				user: {
					id: TEST_ADMIN_ID,
					fullName: "Администратор Агрегаторов",
					role: "owner",
				},
				tx,
			});
			staffToken = issued.staffToken;
		});

		app = await createIdempotentTenantTestApp();
		await registerAggregatorsRouteEndpoints(app, {
			transport: { allowTestLoopback: true },
		});
		await app.ready();
	});

	after(async () => {
		if (app) {
			await app.close();
		}
		if (stubServer) {
			await new Promise<void>((resolve) => stubServer.close(() => resolve()));
		}
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(publicRouteIndex)
				.where(eq(publicRouteIndex.organizationId, TEST_ORG_ID));
		});
		await purgeFixtureOrganizations([TEST_ORG_ID]);
	});

	test("1. Configures all 6 aggregators and verifies SSRF guards (127.0.0.1 default block + 169.254.169.254 always blocked)", async () => {
		const authHeaders = {
			authorization: `Bearer ${staffToken}`,
		};

		// A. Default SSRF rejection for loopback when server DI does not enable allowTestLoopback
		const strictApp = await createIdempotentTenantTestApp();
		await registerAggregatorsRouteEndpoints(strictApp);
		await strictApp.ready();
		try {
			const rejectedLoopbackFlagRes = await strictApp.inject({
				method: "PUT",
				url: "/api/integrations/aggregators/settings",
				headers: {
					...authHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					channel: "yandex_maps",
					isEnabled: true,
					clinicExternalId: clinicExternalIdFor("yandex_maps"),
					orgSlug: ORG_SLUG,
					webhookUrl: "http://127.0.0.1:9999/hook",
					autoConfirmBookings: true,
					yandexBusinessPaidContract: true,
					commissionModel: "fixed_per_visit",
					commissionKopecks: 50000,
					// Client-supplied allowTestLoopback MUST be rejected by .strict() Zod schema!
					allowTestLoopback: true,
				},
			});
			assert.equal(rejectedLoopbackFlagRes.statusCode, 400);

			const ssrfLoopbackRes = await strictApp.inject({
				method: "PUT",
				url: "/api/integrations/aggregators/settings",
				headers: {
					...authHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					channel: "yandex_maps",
					isEnabled: true,
					clinicExternalId: clinicExternalIdFor("yandex_maps"),
					orgSlug: ORG_SLUG,
					webhookUrl: "http://127.0.0.1:9999/hook",
					autoConfirmBookings: true,
					yandexBusinessPaidContract: true,
					commissionModel: "fixed_per_visit",
					commissionKopecks: 50000,
				},
			});
			assert.equal(ssrfLoopbackRes.statusCode, 403);
			assert.equal(ssrfLoopbackRes.json().error, "AGGREGATOR_SSRF_BLOCKED");
		} finally {
			await strictApp.close();
		}

		// B. Configure all 6 channels pointing to stubServer (allowTestLoopback: true)
		for (const channel of CHANNELS) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/integrations/aggregators/settings",
				headers: {
					...authHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					channel,
					isEnabled: true,
					clinicExternalId: clinicExternalIdFor(channel),
					...(channel === "yandex_maps" ? { orgSlug: ORG_SLUG } : {}),
					webhookUrl: `${stubBaseUrl}/webhook/${channel}`,
					healthProbeUrl: `${stubBaseUrl}/health/${channel}`,
					apiToken: tokenForChannel(channel),
					webhookSecret: secretForChannel(channel),
					autoConfirmBookings: true,
					yandexBusinessPaidContract: channel === "yandex_maps",
					commissionModel:
						channel === "yandex_maps" ? "fixed_per_visit" : "percent_first_visit",
					commissionKopecks: channel === "yandex_maps" ? 50000 : 0,
					commissionBps: channel === "yandex_maps" ? 0 : 1500,
					slotHorizonDays: 14,
					defaultChairId: TEST_CHAIR_ID,
				},
			});
			assert.equal(
				res.statusCode,
				200,
				`Expected 200 configuring ${channel}, got ${res.statusCode}: ${res.body}`,
			);
			const body = res.json();
			assert.equal(body.success, true);
			assert.equal(body.settings.channel, channel);
			assert.equal(body.settings.clinicExternalId, clinicExternalIdFor(channel));
		}

		// C. Cloud metadata SSRF always blocked in health-probe (even if allowTestLoopback=true)
		const ssrfMetadataRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/yandex_maps/health-probe",
			headers: {
				...authHeaders,
				"idempotency-key": randomUUID(),
			},
			payload: {
				healthProbeUrl: "http://169.254.169.254/latest/meta-data/",
			},
		});
		assert.equal(ssrfMetadataRes.statusCode, 403);
		assert.equal(ssrfMetadataRes.json().errorCode, "AGGREGATOR_SSRF_BLOCKED");

		// D. Valid health probe hits stubServer outside PG TX
		const okProbeRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/yandex_maps/health-probe",
			headers: {
				...authHeaders,
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});
		assert.equal(okProbeRes.statusCode, 200);
		assert.equal(okProbeRes.json().ok, true);
	});

	test("2. Concurrency race: 10 parallel Yandex Maps bookings for 1 slot -> strictly 1 wins (201), 9 get 409 SLOT_TAKEN", async () => {
		const raceStartsAt = wallClockToUtcInTimeZone(
			targetDateYmd,
			11,
			0,
			CLINIC_TIMEZONE,
		);
		assert.ok(raceStartsAt !== null);
		const startsAtIso = raceStartsAt.toISOString();

		const requests = Array.from({ length: 10 }, (_, idx) => {
			const extId = `ym-race-${idx + 1}`;
			const payloadObj = {
				event: "booked",
				deliveryId: `deliv-race-${idx + 1}`,
				externalBookingId: extId,
				clinicExternalId: clinicExternalIdFor("yandex_maps"),
				doctorId: TEST_DOCTOR_ID,
				chairId: TEST_CHAIR_ID,
				startsAt: startsAtIso,
				durationMinutes: 30,
				yandexBusinessPaidContract: true,
				servicePriceKopecks: 250050,
				patient: {
					fullName: `Гонщик Яндекс ${idx + 1}`,
					phone: `+791600001${String(idx).padStart(2, "0")}`,
				},
			};
			const rawBody = JSON.stringify(payloadObj);
			return app.inject({
				method: "POST",
				url: "/api/integrations/aggregators/yandex_maps/webhook",
				headers: {
					"content-type": "application/json",
					"x-yandex-signature": `sha256=${hmacSign(secretForChannel("yandex_maps"), rawBody)}`,
				},
				payload: rawBody,
			});
		});

		const responses = await Promise.all(requests);
		const statuses = responses.map((r) => r.statusCode);
		const created = responses.filter((r) => r.statusCode === 201 || r.statusCode === 200);
		const conflicts = responses.filter((r) => r.statusCode === 409);

		assert.equal(
			created.length,
			1,
			`Expected strictly 1 winner, got statuses: ${JSON.stringify(statuses)}`,
		);
		assert.equal(
			conflicts.length,
			9,
			`Expected strictly 9 conflicts, got statuses: ${JSON.stringify(statuses)}`,
		);
		for (const c of conflicts) {
			assert.equal(c.json().error, "SLOT_TAKEN");
		}

		const winnerBody = created[0]?.json();
		assert.equal(winnerBody.acquisitionChannel, "yandex_maps");
		assert.equal(winnerBody.yandexBusinessPaidContract, true);

		// Verify DB contains strictly 1 active appointment at 11:00 and persisted attribution
		await withTenantReadCtx(TEST_ORG_ID, async (tx) => {
			const rows = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					attributionReason: appointments.attributionReason,
					comment: appointments.comment,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, TEST_ORG_ID),
						eq(appointments.startsAt, raceStartsAt),
					),
				)
				.limit(10);
			assert.equal(rows.length, 1);
			assert.equal(rows[0]?.attributionReason, "acquisitionChannel=yandex_maps");

			if (rows[0]?.patientId) {
				const [pat] = await tx
					.select({ administrativeProfile: patients.administrativeProfile })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, TEST_ORG_ID),
							eq(patients.id, rows[0].patientId),
						),
					)
					.limit(1);
				assert.equal(pat?.administrativeProfile?.leadSource, "yandex_maps");
				assert.equal(
					pat?.administrativeProfile?.advertisingSource,
					"yandex_maps:paid_contract",
				);
			}
		});
	});

	test("3. YML feed & public IANA slots: XML escaping, BigInt prices, cache HIT/MISS, Zero-PHI", async () => {
		// A. YML feed MISS then HIT
		const ymlMiss = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${ORG_SLUG}/yandex-medicine.yml?refresh=1`,
		});
		assert.equal(ymlMiss.statusCode, 200);
		assert.equal(
			ymlMiss.headers["content-type"],
			"application/xml; charset=utf-8",
		);
		assert.equal(ymlMiss.headers["x-dente-feed-cache"], "MISS");

		const xml = ymlMiss.body;
		assert.ok(xml.includes('<?xml version="1.0" encoding="UTF-8"?>'));
		assert.ok(
			xml.includes(
				"Консультация &amp; &lt;Осмотр&gt; &quot;VIP&quot; &apos;Профи&apos;",
			),
			"XML special characters must be escaped",
		);
		assert.ok(xml.includes("<price>2500.50</price>"));
		assert.ok(xml.includes(`<param name="Часовой пояс">${CLINIC_TIMEZONE}</param>`));
		// Official Yandex YML for doctors: https://yandex.ru/support/webmaster/search-appearance/doctors.html
		assert.ok(xml.includes("<sets>"));
		assert.ok(xml.includes('<set id="therapist">'));
		assert.ok(xml.includes("<set-ids>therapist</set-ids>"));
		assert.ok(xml.includes(`group_id="doc-${TEST_DOCTOR_ID}"`));
		assert.ok(xml.includes(`<param name="Город">г. Екатеринбург</param>`));
		assert.ok(xml.includes(`<param name="Адрес клиники">г. Екатеринбург, ул. Ленина, 10</param>`));
		assert.ok(xml.includes(`<param name="Взрослый врач">true</param>`));
		assert.ok(xml.includes(`<param name="Детский врач">false</param>`));
		assert.ok(!xml.includes("/api/integrations/aggregators/yandex_maps/slots"));
		assert.ok(!xml.includes("[ТЕХНИЧЕСКАЯ]"), "Technical items must be excluded");

		// Negative Zero-PHI check
		assert.ok(!xml.includes("Секретный Пациент"));
		assert.ok(!xml.includes("79998887766"));
		assert.ok(!xml.includes("Острый пульпит"));

		const ymlHit = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${ORG_SLUG}/yandex-medicine.yml`,
		});
		assert.equal(ymlHit.statusCode, 200);
		assert.equal(ymlHit.headers["x-dente-feed-cache"], "HIT");

		// B. Public slots endpoint in clinic IANA timezone (Zero-PHI + excludes 10:00 busy and 11:00 raced)
		const slotsRes = await app.inject({
			method: "GET",
			url: `/api/integrations/aggregators/yandex_maps/slots?clinicExternalId=${clinicExternalIdFor("yandex_maps")}&startDate=${targetDateYmd}&endDate=${targetDateYmd}&durationMinutes=30`,
		});
		assert.equal(slotsRes.statusCode, 200);
		const slotsBody = slotsRes.json();
		assert.equal(slotsBody.clinicTimeZone, CLINIC_TIMEZONE);
		assert.equal(slotsBody.yandexBusinessPaidContract, true);
		assert.equal(slotsBody.requiresSlotClickTracking, true);
		assert.equal(slotsBody.resources.length, 1);

		const docSlots = slotsBody.resources[0].slots as Array<{
			startsAt: string;
			startsAtLocal: string;
		}>;
		assert.ok(
			!docSlots.some((s) => s.startsAtLocal.includes("10:00")),
			"10:00 decoy busy slot must not appear",
		);
		assert.ok(
			!docSlots.some((s) => s.startsAtLocal.includes("11:00")),
			"11:00 raced slot must not appear",
		);
		assert.ok(
			docSlots.some((s) => s.startsAtLocal.startsWith(`${targetDateYmd}T12:00`)),
			"12:00 clinic-local (Asia/Yekaterinburg) free slot must appear",
		);
		assert.equal(slotsBody.resources[0].servicePriceKopecks, "250050");
		const serializedSlots = JSON.stringify(slotsBody);
		assert.ok(!serializedSlots.includes("Секретный Пациент"));
		assert.ok(!serializedSlots.includes("79998887766"));
	});

	test("4. All 6 channels: slot_clicked, 401 forged HMAC, idempotent replay 200, TX-split status-sync, and ROI", async () => {
		const authHeaders = {
			authorization: `Bearer ${staffToken}`,
		};
		const logsBefore = requestLogs.length;

		// A. Mandatory Yandex Apr-2025 slot_clicked event with TX-split outbound tracking
		const clickSlotUtc = wallClockToUtcInTimeZone(
			targetDateYmd,
			12,
			0,
			CLINIC_TIMEZONE,
		);
		assert.ok(clickSlotUtc !== null);
		const clickIdempotencyKey = randomUUID();
		const clickPayload = {
			channel: "yandex_maps",
			clinicExternalId: clinicExternalIdFor("yandex_maps"),
			doctorId: TEST_DOCTOR_ID,
			slotStartsAt: clickSlotUtc.toISOString(),
			clickId: "ym-click-apr2025-01",
			yandexBusinessPaidContract: true,
		};
		const clickRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/events/slot-clicked",
			headers: {
				...authHeaders,
				"idempotency-key": clickIdempotencyKey,
			},
			payload: clickPayload,
		});
		assert.equal(clickRes.statusCode, 201);
		assert.equal(clickRes.json().recorded, true);
		assert.equal(clickRes.json().outboundResult?.ok, true);

		// Replay with identical Idempotency-Key -> replayed via global idempotencyPlugin without duplicate outbound call
		const logsAfterFirstClick = requestLogs.length;
		const clickReplayRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/events/slot-clicked",
			headers: {
				...authHeaders,
				"idempotency-key": clickIdempotencyKey,
			},
			payload: clickPayload,
		});
		assert.equal(clickReplayRes.statusCode, 201);
		assert.equal(clickReplayRes.headers["idempotency-replayed"], "true");
		assert.equal(requestLogs.length, logsAfterFirstClick);

		// B. Forged signature on every channel returns 401
		for (const channel of CHANNELS) {
			const forgedPayload = JSON.stringify({
				event: "booked",
				externalBookingId: `forged-${channel}`,
				clinicExternalId: clinicExternalIdFor(channel),
				doctorId: TEST_DOCTOR_ID,
				startsAt: clickSlotUtc.toISOString(),
				patient: { fullName: "Тест Подделка", phone: "+79169990011" },
			});
			const forgedRes = await app.inject({
				method: "POST",
				url: `/api/integrations/aggregators/${channel}/webhook`,
				headers: {
					"content-type": "application/json",
					[signatureHeaderName(channel)]: "sha256=deadbeefdeadbeefdeadbeef",
				},
				payload: forgedPayload,
			});
			assert.equal(
				forgedRes.statusCode,
				401,
				`Expected 401 for forged ${channel} signature, got ${forgedRes.statusCode}`,
			);
		}

		// C. Valid bookings across 2ГИС, СберЗдоровье, НаПоправку, iDoctor.kz, 103.by in distinct slots
		const remainingChannels: readonly {
			channel: AggregatorChannel;
			hour: number;
			extId: string;
			phone: string;
		}[] = [
			{ channel: "two_gis", hour: 12, extId: "2gis-b-01", phone: "+79161112201" },
			{ channel: "sberhealth", hour: 13, extId: "sber-b-01", phone: "+79161112202" },
			{ channel: "napopravku", hour: 14, extId: "napop-b-01", phone: "+79161112203" },
			{ channel: "idoctor_kz", hour: 15, extId: "idoctor-b-01", phone: "+77011112204" },
			{ channel: "one_zero_three_by", hour: 16, extId: "103by-b-01", phone: "+375291112205" },
		];

		for (const item of remainingChannels) {
			const slotUtc = wallClockToUtcInTimeZone(
				targetDateYmd,
				item.hour,
				0,
				CLINIC_TIMEZONE,
			);
			assert.ok(slotUtc !== null);
			const rawBody = JSON.stringify({
				event: "booked",
				deliveryId: `deliv-${item.extId}`,
				externalBookingId: item.extId,
				clinicExternalId: clinicExternalIdFor(item.channel),
				doctorId: TEST_DOCTOR_ID,
				chairId: TEST_CHAIR_ID,
				startsAt: slotUtc.toISOString(),
				durationMinutes: 30,
				servicePriceKopecks: 400000,
				patient: {
					fullName: `Пациент ${item.channel}`,
					phone: item.phone,
				},
			});

			const sig = `sha256=${hmacSign(secretForChannel(item.channel), rawBody)}`;
			const bookRes = await app.inject({
				method: "POST",
				url: `/api/integrations/aggregators/${item.channel}/webhook`,
				headers: {
					"content-type": "application/json",
					[signatureHeaderName(item.channel)]: sig,
				},
				payload: rawBody,
			});
			assert.equal(
				bookRes.statusCode,
				201,
				`Expected 201 for ${item.channel}, got ${bookRes.statusCode}: ${bookRes.body}`,
			);
			assert.equal(bookRes.json().acquisitionChannel, item.channel);

			// Replay exact same webhook delivery -> idempotent 200
			const replayRes = await app.inject({
				method: "POST",
				url: `/api/integrations/aggregators/${item.channel}/webhook`,
				headers: {
					"content-type": "application/json",
					[signatureHeaderName(item.channel)]: sig,
				},
				payload: rawBody,
			});
			assert.equal(replayRes.statusCode, 200);
			assert.equal(replayRes.json().duplicate, true);
		}

		// D. Outbound TX-split status-sync: no_show (2ГИС), canceled (СберЗдоровье), visited (Яндекс)
		const twoGisNoShow = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/two_gis/status-sync",
			headers: {
				...authHeaders,
				"idempotency-key": randomUUID(),
			},
			payload: {
				externalBookingId: "2gis-b-01",
				status: "no_show",
				reason: "Пациент не пришёл",
			},
		});
		assert.equal(twoGisNoShow.statusCode, 200);
		assert.equal(twoGisNoShow.json().commissionWaived, true);

		const sberCancel = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/sberhealth/status-sync",
			headers: {
				...authHeaders,
				"idempotency-key": randomUUID(),
			},
			payload: {
				externalBookingId: "sber-b-01",
				status: "canceled",
				reason: "Отмена пациентом",
			},
		});
		assert.equal(sberCancel.statusCode, 200);
		assert.equal(sberCancel.json().commissionWaived, true);

		// Inbound webhook cancel for napopravku should free its 14:00 slot immediately
		const napopCancelBody = JSON.stringify({
			event: "canceled",
			deliveryId: "deliv-napop-cancel-01",
			externalBookingId: "napop-b-01",
			clinicExternalId: clinicExternalIdFor("napopravku"),
			reason: "Отмена через ЛК НаПоправку",
		});
		const napopCancelRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/napopravku/webhook",
			headers: {
				"content-type": "application/json",
				"x-napopravku-signature": `sha256=${hmacSign(secretForChannel("napopravku"), napopCancelBody)}`,
			},
			payload: napopCancelBody,
		});
		assert.equal(napopCancelRes.statusCode, 200);
		assert.equal(napopCancelRes.json().commissionWaived, true);

		const afterCancelSlots = await app.inject({
			method: "GET",
			url: `/api/integrations/aggregators/napopravku/slots?clinicExternalId=${clinicExternalIdFor("napopravku")}&startDate=${targetDateYmd}&endDate=${targetDateYmd}`,
		});
		assert.equal(afterCancelSlots.statusCode, 200);
		const napopSlots = afterCancelSlots.json().doctors[0].slots as Array<{
			startsAtClinicLocal: string;
		}>;
		assert.ok(
			napopSlots.some((s) => s.startsAtClinicLocal.includes("14:00")),
			"Canceled slot 14:00 must return to free public slots",
		);

		// Verify ZERO open PG transactions during EVERY outbound HTTP request to stubServer!
		const outboundLogs = requestLogs.slice(logsBefore);
		assert.ok(outboundLogs.length >= 3, "Expected >=3 outbound HTTP calls to stubServer");
		for (const logEntry of outboundLogs) {
			assert.equal(
				logEntry.txActiveAtArrival,
				false,
				`PG transaction was still open during outbound HTTP ${logEntry.method} ${logEntry.url}`,
			);
		}

		// E. ROI report shows slot clicks, no_show/canceled commission savings, and multi-channel breakdown
		const roiRes = await app.inject({
			method: "GET",
			url: "/api/integrations/aggregators/roi",
			headers: authHeaders,
		});
		assert.equal(roiRes.statusCode, 200);
		const roi = roiRes.json();
		assert.equal(roi.success, true);
		const yandexRoi = (roi.channels as Array<Record<string, unknown>>).find(
			(c) => c.channel === "yandex_maps",
		);
		assert.ok(yandexRoi);
		assert.equal(Number(yandexRoi.clicksCount) >= 1, true);
		assert.equal(yandexRoi.yandexBusinessPaidContract, true);
	});

	test("5. Full live Fastify boot createDenteApiApp() serves aggregator feeds, ROI, and exempt signed webhooks", async () => {
		const fullApp = await createDenteApiApp({
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startDaemonScheduler: false,
			startEgiszWorker: false,
		});
		await fullApp.ready();

		try {
			const feedRes = await fullApp.inject({
				method: "GET",
				url: `/api/public/feeds/${ORG_SLUG}/yandex-medicine.yml`,
			});
			assert.equal(feedRes.statusCode, 200);
			assert.ok(feedRes.body.includes("<yml_catalog"));

			const roiRes = await fullApp.inject({
				method: "GET",
				url: "/api/integrations/aggregators/roi",
				headers: { authorization: `Bearer ${staffToken}` },
			});
			assert.equal(roiRes.statusCode, 200);
			assert.equal(roiRes.json().success, true);

			// Signed webhook route does NOT require Idempotency-Key header in idempotencyPlugin
			const webhookRes = await fullApp.inject({
				method: "POST",
				url: "/api/integrations/aggregators/yandex_maps/webhook",
				headers: {
					"content-type": "application/json",
					"x-yandex-signature": "sha256=invalid",
				},
				payload: JSON.stringify({
					event: "booked",
					externalBookingId: "live-boot-check",
					clinicExternalId: clinicExternalIdFor("yandex_maps"),
				}),
			});
			assert.equal(webhookRes.statusCode, 401);
		} finally {
			await fullApp.close();
		}
	});

	test("6. loadAggregatorConfigInTx fails closed with 500 AGGREGATOR_SECRET_DECRYPT_FAILED on corrupted vault secret", async () => {
		const orgCorrupt = fixtureUuid("aggrVaultFailClosedW4", 1);
		await purgeFixtureOrganizations([orgCorrupt]);
		try {
			await withSuperuserBypass(async (tx) => {
				await tx.insert(organizations).values({
					id: orgCorrupt,
					name: "Клиника битого ключа агрегатора",
				});
			});
			await withTenantWriteCtx(orgCorrupt, async (tx) => {
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: "aggregators.yandex_maps.api_token",
					providerGroup: "network",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			await assert.rejects(
				() =>
					withTenantReadCtx(orgCorrupt, (tx) =>
						loadAggregatorConfigInTx(tx, orgCorrupt, "yandex_maps", true),
					),
				(err: unknown) => {
					if (!(err instanceof AggregatorGatewayError)) return false;
					assert.equal(err.code, "AGGREGATOR_SECRET_DECRYPT_FAILED");
					assert.equal(err.statusCode, 500);
					assert.equal(err.message.includes("aggregators.yandex_maps.api_token"), false);
					return true;
				},
			);

			// Missing secret -> null (no 500), valid secret -> resolved plaintext
			const orgClean = fixtureUuid("aggrVaultFailClosedW4", 2);
			await purgeFixtureOrganizations([orgClean]);
			try {
				await withSuperuserBypass(async (tx) => {
					await tx.insert(organizations).values({
						id: orgClean,
						name: "Клиника без битого ключа агрегатора",
					});
				});
				const missingCfg = await withTenantReadCtx(orgClean, (tx) =>
					loadAggregatorConfigInTx(tx, orgClean, "yandex_maps", true),
				);
				assert.equal(missingCfg.apiToken, null);
				await withTenantWriteCtx(orgClean, async (tx) => {
					await upsertClinicSecret({
						organizationId: orgClean,
						scopeType: "org",
						scopeId: orgClean,
						secretKey: "aggregators.yandex_maps.api_token",
						providerGroup: "network",
						plaintextValue: "valid-aggr-token-2026",
						changeSource: "api",
						tx,
					});
				});
				const validCfg = await withTenantReadCtx(orgClean, (tx) =>
					loadAggregatorConfigInTx(tx, orgClean, "yandex_maps", true),
				);
				assert.equal(validCfg.apiToken, "valid-aggr-token-2026");
			} finally {
				await purgeFixtureOrganizations([orgClean]);
			}
		} finally {
			await purgeFixtureOrganizations([orgCorrupt]);
		}
	});
});
