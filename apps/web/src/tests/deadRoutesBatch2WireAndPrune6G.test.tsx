import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClinicMobileAppAndLicenseCard } from "../components/settings/clinicTabModules/ClinicMobileAppAndLicenseCard";
import { InterBranchClearingPanel } from "../features/network-hq/InterBranchClearingPanel";
import {
	AutopilotActionFeed,
	RevenueAutopilotHeader,
	createClinicalHandoffRequest,
	fetchClinicalHandoffsList,
	runRevenueGrowthTickRequest,
} from "../features/revenue-autopilot/index";
import {
	triggerClinicMobileAppBuildApi,
	uploadClinicMobileAppSigningKeyApi,
} from "../services/settingsApi";
import { useAppStore } from "../store/appStore";

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ROLE = useAppStore.getState().selectedWorkspaceRole;

interface CapturedReq {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

function mockFetch(
	handler: (req: CapturedReq) => Response | Promise<Response>,
): CapturedReq[] {
	const log: CapturedReq[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headers: Record<string, string> = {};
		const raw = init?.headers;
		if (raw instanceof Headers) {
			raw.forEach((v, k) => {
				headers[k.toLowerCase()] = v;
			});
		} else if (Array.isArray(raw)) {
			for (const [k, v] of raw) headers[k.toLowerCase()] = v;
		} else if (raw && typeof raw === "object") {
			for (const [k, v] of Object.entries(raw)) {
				if (typeof v === "string") headers[k.toLowerCase()] = v;
			}
		}
		const body = typeof init?.body === "string" ? init.body : null;
		const rec: CapturedReq = { url, method, headers, body };
		log.push(rec);
		return handler(rec);
	}) as typeof fetch;
	return log;
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	useAppStore.setState({ selectedWorkspaceRole: ORIGINAL_ROLE });
});

describe("DeadRoutes Batch 2 — Whitelabel, Revenue Handoffs/Tick & Network HQ Wiring (6G)", () => {
	it("1. Whitelabel signing key & Android build API send UUIDv7 Idempotency-Key and throw honestly on 403/500", async () => {
		const calls = mockFetch((req) => {
			if (req.url === "/api/settings/mobile-app/keystore" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: { hasSigningKeystore: true, keyAlias: "clinic-release" },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (req.url === "/api/settings/mobile-app/build-apk" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							status: "queued",
							androidPackageId: "ru.dente.clinic",
							specStorageKey: "whitelabel/apk-specs/clinic/v2",
							specSha256: "a".repeat(64),
							errorMessage: null,
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ message: "Неизвестный запрос" }), { status: 404 });
		});

		const keyRes = await uploadClinicMobileAppSigningKeyApi({
			keystoreBase64: "A".repeat(128),
			keyAlias: "clinic-release",
			keyPassword: "test-only-password",
		});
		assert.equal(keyRes.hasSigningKeystore, true);
		assert.equal(keyRes.keyAlias, "clinic-release");

		const buildRes = await triggerClinicMobileAppBuildApi({
			androidPackageId: "ru.dente.clinic",
		});
		assert.equal(buildRes.status, "queued");
		assert.equal(buildRes.androidPackageId, "ru.dente.clinic");

		assert.equal(calls.length, 2);
		for (const req of calls) {
			assert.ok(
				typeof req.headers["idempotency-key"] === "string" &&
					req.headers["idempotency-key"].length >= 32,
				`${req.method} ${req.url} must include UUIDv7 Idempotency-Key`,
			);
			assert.equal(req.headers["x-dente-admin-secret"], undefined);
		}

		// Negative: 403 and 500 propagate errors without silent null/mock fallback
		mockFetch(
			() =>
				new Response(JSON.stringify({ message: "Недостаточно прав" }), {
					status: 403,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await assert.rejects(
			() =>
				uploadClinicMobileAppSigningKeyApi({
					keystoreBase64: "A".repeat(128),
					keyAlias: "clinic-release",
					keyPassword: "test-only-password",
				}),
			/Недостаточно прав/,
		);

		mockFetch(
			() =>
				new Response(JSON.stringify({ message: "Сбой сборочного сервиса" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await assert.rejects(
			() => triggerClinicMobileAppBuildApi({ androidPackageId: "ru.dente.clinic" }),
			/Сбой сборочного сервиса/,
		);
	});

	it("2. ClinicMobileAppAndLicenseCard enforces RBAC (owner sees Android build; non-solo doctor gets 0px; solo doctor sees it)", () => {
		const ownerHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "owner",
				clinicModeOverride: "small_clinic",
			}),
		);
		assert.ok(ownerHtml.includes('data-testid="clinic-mobile-app-android-section"'));
		assert.ok(ownerHtml.includes("Собрать приложение для Android"));
		assert.equal(ownerHtml.toLowerCase().includes("keystore"), false);
		assert.equal(ownerHtml.toLowerCase().includes("apk-build"), false);

		const doctorHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "doctor",
				clinicModeOverride: "small_clinic",
			}),
		);
		assert.equal(doctorHtml.includes('data-testid="clinic-mobile-app-android-section"'), false);
		assert.equal(doctorHtml.includes("Собрать приложение для Android"), false);

		const soloDoctorHtml = renderToStaticMarkup(
			React.createElement(ClinicMobileAppAndLicenseCard, {
				roleOverride: "doctor",
				clinicModeOverride: "solo_doctor",
			}),
		);
		assert.ok(soloDoctorHtml.includes('data-testid="clinic-mobile-app-android-section"'));
	});

	it("3. Revenue handoffs GET/POST & growth run-tick POST send Idempotency-Key and handle solo_doctor / 403 / 500", async () => {
		const handoffId = "00000000-0000-4000-8000-000000000101";
		const patientId = "00000000-0000-4000-8000-000000000102";
		const doctorId = "00000000-0000-4000-8000-000000000103";

		const calls = mockFetch((req) => {
			if (req.url.startsWith("/api/revenue/handoffs") && req.method === "GET") {
				return new Response(
					JSON.stringify({
						ok: true,
						hiddenInSoloMode: false,
						items: [
							{
								id: handoffId,
								patientId,
								fromDoctorId: doctorId,
								targetSpecialty: "Ортопедия",
								urgency: "urgent",
								reason: "Санация завершена, требуется коронка на 36 зуб",
								status: "pending",
								slaDueAt: "2026-12-26T12:00:00.000Z",
								createdAt: "2026-12-24T10:00:00.000Z",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (req.url === "/api/revenue/handoffs" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						handoff: {
							id: handoffId,
							patientId,
							fromDoctorId: doctorId,
							targetSpecialty: "Хирургия",
							urgency: "routine",
							reason: "Удаление 48 зуба перед ортодонтией",
							status: "pending",
							createdAt: "2026-12-24T11:00:00.000Z",
						},
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}
			if (req.url === "/api/revenue/growth/run-tick" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						growth: {
							warrantyRecallsEnrolled: 2,
							ndflCampaignsEnrolled: 1,
							birthdayCongratsEnrolled: 0,
							overdueHandoffsMarkedLost: 1,
						},
						clinical: {
							ztlEnrolled: 1,
							osseointegrationEnrolled: 0,
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
		});

		const list = await fetchClinicalHandoffsList({ limit: 25 });
		assert.equal(list.length, 1);
		assert.equal(list[0]?.targetSpecialty, "Ортопедия");

		const created = await createClinicalHandoffRequest({
			patientId,
			fromDoctorId: doctorId,
			targetSpecialty: "Хирургия",
			urgency: "routine",
			reason: "Удаление 48 зуба перед ортодонтией",
		});
		assert.equal(created.id, handoffId);

		const tick = await runRevenueGrowthTickRequest({ includeHandoffs: true });
		assert.equal(tick.growth.warrantyRecallsEnrolled, 2);
		assert.equal(tick.clinical.ztlEnrolled, 1);

		assert.equal(calls.length, 3);
		assert.ok(calls[1]?.headers["idempotency-key"]);
		assert.ok(calls[2]?.headers["idempotency-key"]);

		// Negative: solo_doctor 403 on POST handoffs & 500 on run-tick
		mockFetch(
			() =>
				new Response(
					JSON.stringify({
						error: "SoloDoctorModeRestriction",
						message: "Межврачебные эстафеты недоступны в режиме соло-практики",
					}),
					{ status: 403, headers: { "Content-Type": "application/json" } },
				),
		);
		await assert.rejects(
			() =>
				createClinicalHandoffRequest({
					patientId,
					fromDoctorId: doctorId,
					targetSpecialty: "Хирургия",
					urgency: "routine",
					reason: "Проверка solo_doctor",
				}),
			/соло-практики/,
		);

		mockFetch(
			() =>
				new Response(JSON.stringify({ message: "Ошибка планировщика" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				}),
		);
		await assert.rejects(() => runRevenueGrowthTickRequest(), /Ошибка планировщика/);
	});

	it("4. RevenueAutopilotHeader & AutopilotActionFeed render growth tick CTA and hide Handoffs in solo_doctor", () => {
		const noop = () => {};
		const asyncNoop = async () => {};

		const headerHtml = renderToStaticMarkup(
			React.createElement(RevenueAutopilotHeader, {
				period: "30d",
				onPeriodChange: noop,
				masterEnabled: true,
				quietHoursStart: "21:00",
				quietHoursEnd: "09:00",
				isTogglingMaster: false,
				isRefreshing: false,
				isRunningGrowthTick: false,
				onToggleMaster: noop,
				onRefresh: noop,
				onRunGrowthTick: noop,
			}),
		);
		assert.ok(headerHtml.includes('data-testid="autopilot-run-growth-tick-btn"'));
		assert.ok(headerHtml.includes("Проверить сценарии"));

		const multiHtml = renderToStaticMarkup(
			React.createElement(AutopilotActionFeed, {
				isSoloDoctor: false,
				npsItems: [],
				calls: [],
				offers: [],
				sequences: [],
				handoffs: [],
				channels: [],
				outboxByStatus: [],
				busyItemId: null,
				onResolveNps: asyncNoop,
				onSendCallRescue: asyncNoop,
				onDismissCall: asyncNoop,
				onLaunchGapOffer: asyncNoop,
				onStopSequence: asyncNoop,
				onCreateHandoff: asyncNoop,
			}),
		);
		assert.ok(multiHtml.includes('data-testid="autopilot-feed-tab-handoffs"'));
		assert.ok(multiHtml.includes("Передачи"));

		const soloHtml = renderToStaticMarkup(
			React.createElement(AutopilotActionFeed, {
				isSoloDoctor: true,
				npsItems: [],
				calls: [],
				offers: [],
				sequences: [],
				handoffs: [],
				channels: [],
				outboxByStatus: [],
				busyItemId: null,
				onResolveNps: asyncNoop,
				onSendCallRescue: asyncNoop,
				onDismissCall: asyncNoop,
				onLaunchGapOffer: asyncNoop,
				onStopSequence: asyncNoop,
				onCreateHandoff: asyncNoop,
			}),
		);
		assert.equal(soloHtml.includes('data-testid="autopilot-feed-tab-handoffs"'), false);
	});

	it("5. InterBranchClearingPanel exposes segmented toggle for warranty remake clearing recharge", () => {
		const qc = new QueryClient();
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(InterBranchClearingPanel, { forceVisible: true }),
			),
		);
		assert.ok(html.includes('data-testid="clearing-mode-advance"'));
		assert.ok(html.includes('data-testid="clearing-mode-warranty-remake"'));
		assert.ok(html.includes("Гарантийная переделка"));
	});
});
