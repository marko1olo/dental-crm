import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	fetchBookingChannelsApi,
	resyncBookingChannelSlotsApi,
	upsertBookingChannelApi,
} from "../aggregatorsApi";
import {
	fetchCalendarSyncConfigApi,
	fetchCalendarSyncFeedUrlApi,
	probeCalendarSyncApi,
	rotateCalendarSyncFeedUrlApi,
	saveCalendarSyncConfigApi,
} from "../integrationsSyncApi";
import {
	accrueLoyaltyCashbackApi,
	attributeReferralCodeApi,
	confirmLoyaltyHoldApi,
	createPatientAbonementApi,
	fetchPatientAbonementsApi,
	holdLoyaltyPointsApi,
	processExpiredLoyaltyBonusesApi,
	redeemPatientAbonementApi,
	refundPatientAbonementApi,
	releaseLoyaltyHoldApi,
	rewardReferralFirstVisitApi,
	toSafeKopecksInt,
} from "../loyaltyApi";
import {
	closePerioSnapshotApi,
	createPatientPerioDraftApi,
	deletePerioSnapshotApi,
	fetchPatientPerioDraftApi,
	fetchPatientPerioSnapshotsApi,
	fetchPerioSnapshotByIdApi,
	patchPerioSnapshotSingleSiteApi,
	patchPerioSnapshotSitesApi,
	patchPerioSnapshotTeethApi,
	patchPerioSnapshotToothApi,
} from "../perioApi";
import { LoyaltyAbonementsTab } from "../../components/loyalty/LoyaltyAbonementsTab";
import { LoyaltyReferralActionsCard } from "../../components/loyalty/LoyaltyReferralActionsCard";
import { PerioSnapshotsHistorySection } from "../../components/perio/PerioSnapshotsHistorySection";
import { normalizePerioDentition } from "../../components/perio/perioCatalogData";
import { BookingChannelsSettingsCard } from "../../components/settings/integrations/BookingChannelsSettingsCard";
import { CalendarSyncSettingsCard } from "../../components/settings/integrations/CalendarSyncSettingsCard";

const UUID_V7_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SAMPLE_PATIENT_ID = "01950000-0000-7000-8000-000000000011";
const SAMPLE_CLINIC_ID = "01950000-0000-7000-8000-000000000022";
const SAMPLE_DOCTOR_ID = "01950000-0000-7000-8000-000000000033";
const SAMPLE_SNAP_ID = "01950000-0000-7000-8000-000000000044";
const SAMPLE_ABONEMENT_ID = "01950000-0000-7000-8000-000000000055";
const SAMPLE_PAYMENT_ID = "01950000-0000-7000-8000-000000000066";
const SAMPLE_HOLD_ID = "01950000-0000-7000-8000-000000000077";

interface CapturedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly bodyText: string;
}

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function installFetchStub(
	responder: (call: CapturedCall) => {
		readonly status?: number | undefined;
		readonly body?: unknown;
	},
): CapturedCall[] {
	const calls: CapturedCall[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input.toString();
		const method = (init?.method ?? "GET").toUpperCase();
		const headersObj: Record<string, string> = {};
		const rawHeaders = init?.headers;
		if (rawHeaders instanceof Headers) {
			rawHeaders.forEach((v, k) => {
				headersObj[k.toLowerCase()] = v;
			});
		} else if (Array.isArray(rawHeaders)) {
			for (const [k, v] of rawHeaders) {
				headersObj[k.toLowerCase()] = v;
			}
		} else if (rawHeaders) {
			for (const [k, v] of Object.entries(rawHeaders)) {
				headersObj[k.toLowerCase()] = String(v);
			}
		}
		const bodyText = typeof init?.body === "string" ? init.body : "";
		const captured: CapturedCall = { url, method, headers: headersObj, bodyText };
		calls.push(captured);
		const reply = responder(captured);
		const status = reply.status ?? 200;
		if (status === 204) {
			return new Response(null, { status: 204 });
		}
		const payload =
			typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body ?? {});
		return new Response(payload, {
			status,
			headers: { "Content-Type": "application/json" },
		});
	}) as typeof fetch;
	return calls;
}

describe("Batch 10B: Perio v2, Loyalty/Abonements/Referrals, Calendar Sync & Booking Channels (29 routes)", () => {
	it("1. Perio v2 client wires all 10 routes with unwrapEnvelope, UUIDv7 Idempotency-Key, and strict validation", async () => {
		const calls = installFetchStub((call) => {
			if (call.method === "DELETE") {
				return { status: 204 };
			}
			if (call.url.endsWith("/snapshots")) {
				return {
					body: {
						success: true,
						data: [{ id: SAMPLE_SNAP_ID, status: "closed", recordedAt: "2026-12-01T10:00:00Z" }],
					},
				};
			}
			if (call.url.endsWith("/sites")) {
				return {
					body: {
						success: true,
						data: [{ toothNumber: 16, siteCode: "MV", probingDepthMm: 4 }],
					},
				};
			}
			if (call.url.endsWith("/teeth")) {
				return {
					body: {
						success: true,
						data: [{ toothNumber: 16, isPresent: true, mobility: 1 }],
					},
				};
			}
			if (call.url.includes("/sites/")) {
				return {
					body: {
						success: true,
						data: { toothNumber: 16, siteCode: "DV", probingDepthMm: 5, bleedingOnProbing: true },
					},
				};
			}
			if (call.url.includes("/teeth/")) {
				return {
					body: {
						success: true,
						data: { toothNumber: 16, isPresent: true, mobility: 2 },
					},
				};
			}
			return {
				body: {
					success: true,
					data: { id: SAMPLE_SNAP_ID, status: "draft", teeth: [] },
				},
			};
		});

		const draft = await fetchPatientPerioDraftApi(SAMPLE_PATIENT_ID, {
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(draft?.id, SAMPLE_SNAP_ID);

		const created = await createPatientPerioDraftApi(SAMPLE_PATIENT_ID, {
			headers: { "x-dente-admin-secret": "must-strip" },
		});
		assert.equal(created.status, "draft");

		const history = await fetchPatientPerioSnapshotsApi(SAMPLE_PATIENT_ID);
		assert.equal(history.length, 1);

		const byId = await fetchPerioSnapshotByIdApi(SAMPLE_SNAP_ID);
		assert.equal(byId.id, SAMPLE_SNAP_ID);

		const patchedSites = await patchPerioSnapshotSitesApi(SAMPLE_SNAP_ID, [
			{ toothNumber: 16, siteCode: "MV", probingDepthMm: 4 },
		]);
		assert.equal(patchedSites[0]?.probingDepthMm, 4);

		const patchedTeeth = await patchPerioSnapshotTeethApi(SAMPLE_SNAP_ID, [
			{ toothNumber: 16, isPresent: true, mobility: 1 },
		]);
		assert.equal(patchedTeeth[0]?.mobility, 1);

		const patchedTooth = await patchPerioSnapshotToothApi(SAMPLE_SNAP_ID, 16, { mobility: 2 });
		assert.equal(patchedTooth.mobility, 2);

		const patchedSite = await patchPerioSnapshotSingleSiteApi(SAMPLE_SNAP_ID, 16, "DV", {
			probingDepthMm: 5,
			bleedingOnProbing: true,
		});
		assert.equal(patchedSite.probingDepthMm, 5);

		const closed = await closePerioSnapshotApi(SAMPLE_SNAP_ID, { notes: "Контроль через 3 мес" });
		assert.equal(closed.id, SAMPLE_SNAP_ID);

		await deletePerioSnapshotApi(SAMPLE_SNAP_ID);

		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.url}`),
			[
				`GET /api/periodontogram/patients/${SAMPLE_PATIENT_ID}/draft`,
				`POST /api/periodontogram/patients/${SAMPLE_PATIENT_ID}/draft`,
				`GET /api/periodontogram/patients/${SAMPLE_PATIENT_ID}/snapshots`,
				`GET /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}`,
				`PATCH /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}/sites`,
				`PATCH /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}/teeth`,
				`PATCH /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}/teeth/16`,
				`PATCH /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}/teeth/16/sites/DV`,
				`POST /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}/close`,
				`DELETE /api/periodontogram/snapshots/${SAMPLE_SNAP_ID}`,
			],
		);

		for (const call of calls) {
			assert.equal(call.headers["x-dente-admin-secret"], undefined);
			if (call.method !== "GET") {
				assert.match(call.headers["idempotency-key"] ?? "", UUID_V7_RE);
			}
		}

		// Boundary & error cases
		await assert.rejects(() => fetchPatientPerioDraftApi("  "), HttpResponseError);
		await assert.rejects(() => patchPerioSnapshotToothApi(SAMPLE_SNAP_ID, 99, { mobility: 1 }), /11–48/);

		installFetchStub(() => ({
			status: 409,
			body: { error: "CannotDiscardClosedSnapshot", message: "Удалить можно только черновик осмотра" },
		}));
		await assert.rejects(
			() => deletePerioSnapshotApi(SAMPLE_SNAP_ID),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 409 &&
				err.message.includes("только черновик"),
		);
	});

	it("2. Loyalty, Abonements & Referrals client wires all 11 routes with UUIDv7, kopecks parsing & error surfacing", async () => {
		const calls = installFetchStub((call) => {
			if (call.url.startsWith("/api/loyalty/abonements") && call.method === "GET") {
				return {
					body: {
						ok: true,
						items: [
							{
								id: SAMPLE_ABONEMENT_ID,
								patientId: SAMPLE_PATIENT_ID,
								title: "Гигиена × 4",
								totalUnits: 4,
								remainingUnits: 3,
								purchasePriceKopecks: "1600000",
								status: "active",
							},
						],
					},
				};
			}
			if (call.url === "/api/loyalty/abonements" && call.method === "POST") {
				return {
					status: 201,
					body: {
						ok: true,
						abonement: {
							id: SAMPLE_ABONEMENT_ID,
							patientId: SAMPLE_PATIENT_ID,
							title: "Гигиена × 4",
							totalUnits: 4,
							remainingUnits: 4,
							purchasePriceKopecks: 1600000,
							status: "active",
						},
					},
				};
			}
			if (call.url.endsWith("/redeem")) {
				return {
					body: {
						ok: true,
						abonementId: SAMPLE_ABONEMENT_ID,
						remainingUnits: 2,
						status: "active",
						allocatedRevenueKopecks: 400000,
					},
				};
			}
			if (call.url.endsWith("/refund")) {
				return {
					body: {
						ok: true,
						abonementId: SAMPLE_ABONEMENT_ID,
						status: "refunded",
						netCashRefundKopecks: "800000",
					},
				};
			}
			if (call.url === "/api/loyalty/accrue-cashback") {
				return { status: 201, body: { success: true, accruedPoints: 150, activePoints: 650 } };
			}
			if (call.url === "/api/loyalty/hold") {
				return { body: { holdId: SAMPLE_HOLD_ID, heldPoints: 500, activePoints: 150 } };
			}
			if (call.url === "/api/loyalty/confirm" || call.url === "/api/loyalty/release") {
				return { body: { success: true, activePoints: 150 } };
			}
			if (call.url === "/api/loyalty/process-expired") {
				return { body: { success: true, expiredTransactionsCount: 2, totalExpiredPoints: 300 } };
			}
			if (call.url === "/api/referrals/attribute") {
				return { status: 201, body: { success: true, referralId: "ref-1", referrerPatientId: SAMPLE_DOCTOR_ID } };
			}
			return {
				body: {
					success: true,
					rewarded: true,
					referrerTier1RewardedPoints: 1000,
					referrerTier1RewardedKopecks: 100000,
				},
			};
		});

		const list = await fetchPatientAbonementsApi({ patientId: SAMPLE_PATIENT_ID });
		assert.equal(list.length, 1);
		assert.equal(toSafeKopecksInt(list[0]?.purchasePriceKopecks), 1600000);

		const created = await createPatientAbonementApi({
			patientId: SAMPLE_PATIENT_ID,
			sellingClinicId: SAMPLE_CLINIC_ID,
			title: "Гигиена × 4",
			totalUnits: 4,
			purchasePriceKopecks: 1600000,
			listPricePerUnitKopecks: 450000,
		});
		assert.equal(created.id, SAMPLE_ABONEMENT_ID);

		const redeemed = await redeemPatientAbonementApi(SAMPLE_ABONEMENT_ID, {
			redeemingClinicId: SAMPLE_CLINIC_ID,
			doctorUserId: SAMPLE_DOCTOR_ID,
			unitsToDeduct: 1,
		});
		assert.equal(redeemed.remainingUnits, 2);

		const refunded = await refundPatientAbonementApi(SAMPLE_ABONEMENT_ID, {
			calculationMode: "pro_rata_package_price",
		});
		assert.equal(refunded.status, "refunded");
		assert.equal(toSafeKopecksInt(refunded.netCashRefundKopecks), 800000);

		const cashback = await accrueLoyaltyCashbackApi({
			patientId: SAMPLE_PATIENT_ID,
			paidAmountRub: 5000,
			paymentId: SAMPLE_PAYMENT_ID,
			cashbackPercent: 3,
		});
		assert.equal(cashback.accruedPoints, 150);

		const hold = await holdLoyaltyPointsApi({
			patientId: SAMPLE_PATIENT_ID,
			invoiceAmountRub: 5000,
			pointsToHold: 500,
		});
		assert.equal(hold.holdId, SAMPLE_HOLD_ID);

		await confirmLoyaltyHoldApi({ holdId: SAMPLE_HOLD_ID, paymentId: SAMPLE_PAYMENT_ID });
		await releaseLoyaltyHoldApi({ holdId: SAMPLE_HOLD_ID, reason: "Отмена чека" });

		const expired = await processExpiredLoyaltyBonusesApi();
		assert.equal(expired.expiredTransactionsCount, 2);

		const attributed = await attributeReferralCodeApi({
			refereePatientId: SAMPLE_PATIENT_ID,
			referralCode: "DENTE-IVAN-1234",
		});
		assert.equal(attributed.success, true);

		const rewarded = await rewardReferralFirstVisitApi({
			refereePatientId: SAMPLE_PATIENT_ID,
			paymentId: SAMPLE_PAYMENT_ID,
		});
		assert.equal(rewarded.rewarded, true);

		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.url}`),
			[
				`GET /api/loyalty/abonements?patientId=${SAMPLE_PATIENT_ID}`,
				"POST /api/loyalty/abonements",
				`POST /api/loyalty/abonements/${SAMPLE_ABONEMENT_ID}/redeem`,
				`POST /api/loyalty/abonements/${SAMPLE_ABONEMENT_ID}/refund`,
				"POST /api/loyalty/accrue-cashback",
				"POST /api/loyalty/hold",
				"POST /api/loyalty/confirm",
				"POST /api/loyalty/release",
				"POST /api/loyalty/process-expired",
				"POST /api/referrals/attribute",
				"POST /api/referrals/reward-first-visit",
			],
		);

		for (const call of calls.filter((c) => c.method === "POST")) {
			assert.match(call.headers["idempotency-key"] ?? "", UUID_V7_RE);
			assert.equal(call.headers["x-dente-admin-secret"], undefined);
		}

		// Validation & !res.ok negatives
		await assert.rejects(
			() =>
				createPatientAbonementApi({
					patientId: SAMPLE_PATIENT_ID,
					sellingClinicId: SAMPLE_CLINIC_ID,
					title: "Пакет",
					totalUnits: 2,
					purchasePriceKopecks: 0,
					listPricePerUnitKopecks: 1000,
				}),
			/больше нуля/i,
		);
		await assert.rejects(
			() => accrueLoyaltyCashbackApi({ patientId: SAMPLE_PATIENT_ID, paidAmountRub: 5000 }),
			/платежа или счёта/i,
		);
		await assert.rejects(
			() => attributeReferralCodeApi({ refereePatientId: SAMPLE_PATIENT_ID, referralCode: "AB" }),
			/минимум 3/i,
		);

		installFetchStub(() => ({
			status: 403,
			body: { error: "Forbidden", message: "Нет прав на возврат абонемента" },
		}));
		await assert.rejects(
			() => refundPatientAbonementApi(SAMPLE_ABONEMENT_ID),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	it("3. Calendar Sync (5 routes) & Booking Channels (3 routes) hit exact canonical endpoints", async () => {
		const calls = installFetchStub((call) => {
			if (call.url.startsWith("/api/integrations/calendar-sync/config") && call.method === "GET") {
				return {
					body: {
						doctorUserId: SAMPLE_DOCTOR_ID,
						clinicTimezone: "Europe/Moscow",
						hasCredential: true,
						config: {
							provider: "yandex_caldav",
							calendarUrl: "https://caldav.yandex.ru/calendars/doc",
							zeroPhiMode: true,
							syncEnabled: true,
							tokenVersion: 2,
						},
					},
				};
			}
			if (call.url === "/api/integrations/calendar-sync/config" && call.method === "POST") {
				return { body: { success: true, doctorUserId: SAMPLE_DOCTOR_ID } };
			}
			if (call.url.startsWith("/api/integrations/calendar-sync/feed-url")) {
				return {
					body: {
						success: true,
						doctorUserId: SAMPLE_DOCTOR_ID,
						tokenVersion: call.method === "POST" ? 3 : 2,
						feedUrl: "/api/schedule/caldav/feed/tok.ics",
						webcalUrl: "webcal://clinic.local/api/schedule/caldav/feed/tok.ics",
					},
				};
			}
			if (call.url === "/api/integrations/calendar-sync/probe") {
				return { body: { ok: true, latencyMs: 18, humanMessageRu: "Календарь отвечает" } };
			}
			if (call.url === "/api/integrations/booking-channels" && call.method === "GET") {
				return {
					body: {
						channels: [
							{
								channelCode: "prodoctorov_medflex",
								displayName: "ПроДокторов",
								connections: [],
							},
						],
					},
				};
			}
			if (call.method === "PUT") {
				return {
					body: {
						connection: {
							id: "conn-1",
							clinicId: SAMPLE_CLINIC_ID,
							channelCode: "prodoctorov_medflex",
							externalClinicId: "clinic-99",
							commissionModel: "none",
							commissionValue: 0,
							slotHorizonDays: 30,
							isEnabled: true,
						},
					},
				};
			}
			return {
				body: {
					channelCode: "prodoctorov_medflex",
					horizonDays: 30,
					slotsExportedCount: 42,
					outcomes: [{ connectionId: "conn-1", ok: true, errorMessage: null }],
				},
			};
		});

		const cfg = await fetchCalendarSyncConfigApi(SAMPLE_DOCTOR_ID);
		assert.equal(cfg.config.provider, "yandex_caldav");

		await saveCalendarSyncConfigApi({
			doctorUserId: SAMPLE_DOCTOR_ID,
			provider: "yandex_caldav",
			calendarUrl: "https://caldav.yandex.ru/calendars/doc",
			username: "doc@clinic.ru",
		});

		const feed = await fetchCalendarSyncFeedUrlApi(SAMPLE_DOCTOR_ID);
		assert.equal(feed.tokenVersion, 2);

		const rotated = await rotateCalendarSyncFeedUrlApi(SAMPLE_DOCTOR_ID);
		assert.equal(rotated.tokenVersion, 3);

		const probe = await probeCalendarSyncApi(SAMPLE_DOCTOR_ID);
		assert.equal(probe.ok, true);

		const channels = await fetchBookingChannelsApi();
		assert.equal(channels[0]?.channelCode, "prodoctorov_medflex");

		const savedConn = await upsertBookingChannelApi("prodoctorov_medflex", {
			clinicId: SAMPLE_CLINIC_ID,
			externalClinicId: "clinic-99",
			slotHorizonDays: 30,
			isEnabled: true,
		});
		assert.equal(savedConn.externalClinicId, "clinic-99");

		const resync = await resyncBookingChannelSlotsApi("prodoctorov_medflex", {
			clinicId: SAMPLE_CLINIC_ID,
			horizonDays: 30,
		});
		assert.equal(resync.slotsExportedCount, 42);

		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.url}`),
			[
				`GET /api/integrations/calendar-sync/config?doctorUserId=${SAMPLE_DOCTOR_ID}`,
				"POST /api/integrations/calendar-sync/config",
				`GET /api/integrations/calendar-sync/feed-url?doctorUserId=${SAMPLE_DOCTOR_ID}`,
				"POST /api/integrations/calendar-sync/feed-url/rotate",
				"POST /api/integrations/calendar-sync/probe",
				"GET /api/integrations/booking-channels",
				"PUT /api/integrations/booking-channels/prodoctorov_medflex",
				"POST /api/integrations/booking-channels/prodoctorov_medflex/resync-slots",
			],
		);

		for (const call of calls.filter((c) => c.method === "POST" || c.method === "PUT")) {
			assert.match(call.headers["idempotency-key"] ?? "", UUID_V7_RE);
		}

		// SSRF 403 & empty URL guard
		await assert.rejects(
			() => saveCalendarSyncConfigApi({ provider: "generic_caldav", calendarUrl: "   " }),
			HttpResponseError,
		);
		installFetchStub(() => ({
			status: 403,
			body: { error: "CALDAV_SSRF_BLOCKED", message: "Адрес CalDAV-сервера заблокирован" },
		}));
		await assert.rejects(
			() =>
				saveCalendarSyncConfigApi({
					provider: "generic_caldav",
					calendarUrl: "http://169.254.169.254/latest",
				}),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	it("4. Wired UI panels render cleanly without dev jargon, disabled buttons, or missing testIds", () => {
		const perioHtml = renderToStaticMarkup(
			React.createElement(PerioSnapshotsHistorySection, {
				patientId: SAMPLE_PATIENT_ID,
				teeth: normalizePerioDentition(null),
				selectedToothNum: 16,
				selectedSiteKey: "distoBuccal",
				onLoadSnapshotTeeth: () => {},
			}),
		);
		assert.ok(perioHtml.includes('data-testid="perio-snapshots-history-section"'));
		assert.ok(perioHtml.includes("Черновик и история осмотров"));

		const abonementsHtml = renderToStaticMarkup(
			React.createElement(LoyaltyAbonementsTab, { patientId: SAMPLE_PATIENT_ID }),
		);
		assert.ok(abonementsHtml.includes('data-testid="loyalty-abonements-tab"'));
		assert.ok(abonementsHtml.includes("Оформить абонемент"));
		assert.equal(/\sdisabled(?:\s*=|[\s>])/i.test(abonementsHtml), false);

		const refHtml = renderToStaticMarkup(
			React.createElement(LoyaltyReferralActionsCard, {
				patientId: SAMPLE_PATIENT_ID,
				onReferralUpdated: () => {},
			}),
		);
		assert.ok(refHtml.includes('data-testid="loyalty-referral-actions-card"'));

		const calHtml = renderToStaticMarkup(
			React.createElement(CalendarSyncSettingsCard, { doctorUserId: SAMPLE_DOCTOR_ID }),
		);
		assert.ok(calHtml.includes('data-testid="calendar-sync-settings-card"'));
		assert.ok(calHtml.includes("Проверить подключение"));

		const bookingHtml = renderToStaticMarkup(React.createElement(BookingChannelsSettingsCard));
		assert.ok(bookingHtml.includes('data-testid="booking-channels-settings-card"'));
		assert.ok(bookingHtml.includes("Пересинхронизировать слоты"));

		const combined = perioHtml + abonementsHtml + refHtml + calHtml + bookingHtml;
		for (const banned of ["UUID", "1 клик", "54-ФЗ", "804н", "043/у"]) {
			assert.equal(combined.includes(banned), false, `UI must not expose banned token: ${banned}`);
		}
	});
});
