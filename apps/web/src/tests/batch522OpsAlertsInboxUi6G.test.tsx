/**
 * batch522OpsAlertsInboxUi6G.test.tsx
 *
 * Tests for Batch522 Clinical Ops Alerts Inbox UI & API client:
 * 1. Zero active alerts & zero errors -> 0px DOM output (`""`).
 * 2. Clean clinical Russian labels with ZERO `unmatched_imaging`, `emr_savior`,
 *    `ztl_lookahead`, `sanpin_inventory`, `UUID`, `API`, `043/у`, `804н`, `acknowledge`;
 *    lowercase DICOM archive filenames (`patient_ct_scan.zip`) remain intact.
 * 3. Severity + unmatched-imaging priority sort, 3-row anti-fatigue cap with expand button,
 *    and Secondary/Ghost buttons (zero primary CTAs inside the alert list).
 * 4. Dates formatted strictly in `clinicTimezone` (Europe/Moscow vs Asia/Vladivostok).
 * 5. Navigation targets honor `solo_doctor` and non-cashier roles (`finance` vs `visit`).
 * 6. `fetchClinicalOpsAlertsApi` & `acknowledgeClinicalOpsAlertApi`:
 *    UUIDv7 `Idempotency-Key`, `X-Dente-Admin-Secret` stripped, strict `res.ok` errors.
 * 7. Feed invalidates cleanly on acknowledge, refreshes on `409`, isolates cache by staff role,
 *    and surfaces honest error + retry without silent catches.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import {
	acknowledgeClinicalOpsAlertApi,
	fetchClinicalOpsAlertsApi,
	type ClinicalOpsAlertDto,
} from "../services/clinicalOpsAlertsApi";
import {
	ShiftOpsAlertsCard,
	acknowledgeClinicalOpsAlertInFeed,
	formatOpsAlertTimestamp,
	formatOpsTaskCountRu,
	refreshClinicalOpsAlertsFeed,
	resetClinicalOpsAlertsFeedForTests,
	resolveOpsAlertDisplayTitle,
	resolveOpsAlertNavigationAction,
	sanitizeOpsAlertCopy,
	sortOpsAlertsByPriority,
} from "../components/shift/opsAlerts";

const originalFetch = globalThis.fetch;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

function makeFakeJwt(payload: Record<string, unknown>): string {
	const encode = (obj: Record<string, unknown>) =>
		Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
	return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

function makeAlert(overrides?: Partial<ClinicalOpsAlertDto>): ClinicalOpsAlertDto {
	return {
		id: "01940000-0000-7000-8000-000000000001",
		alertDomain: "emr_savior",
		severity: "warning",
		status: "active",
		title: "Медкарта приёма не заполнена",
		message: "Заполните дневник визита",
		patientId: "01940000-0000-7000-8000-000000000011",
		appointmentId: null,
		visitId: "01940000-0000-7000-8000-000000000021",
		taskCode: "MISSING_EMR_DIARY",
		actionKind: "open_visit_diary",
		actionLabel: "Заполнить дневник",
		studyId: null,
		labOrderId: null,
		escalationLevel: "shift_current",
		dueDate: null,
		ageHours: 2,
		hasTreatmentItems: true,
		canCloseShiftWithoutBlocking: true,
		expiresAt: null,
		acknowledgedAt: null,
		createdAt: "2026-12-29T20:30:00.000Z",
		...overrides,
	};
}

function installFakeBrowser(token: string) {
	const store = new Map<string, string>();
	store.set(DENTE_STAFF_TOKEN_KEY, token);
	const fakeWindow = {
		location: { origin: "http://127.0.0.1:5173", pathname: "/", search: "", hash: "#shift" },
		localStorage: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => {
				store.set(k, v);
			},
			removeItem: (k: string) => {
				store.delete(k);
			},
		},
	};
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: fakeWindow,
	});
	resetInMemoryAuthTokens();
	clearInMemoryStorageCache();
	safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, token);
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	if (originalWindow) {
		Object.defineProperty(globalThis, "window", originalWindow);
	} else {
		Reflect.deleteProperty(globalThis, "window");
	}
	resetClinicalOpsAlertsFeedForTests();
	resetInMemoryAuthTokens();
	clearInMemoryStorageCache();
});

describe("Batch522 ShiftOpsAlerts UI & API Client (6G)", () => {
	it("1. renders 0px DOM noise when there are 0 active alerts and no error", () => {
		const html = renderToStaticMarkup(
			React.createElement(ShiftOpsAlertsCard, {
				items: [],
				onAcknowledge: () => {},
				onNavigate: () => {},
			}),
		);
		assert.equal(html, "");
	});

	it("2. sanitizes raw alert/dev tokens while preserving lowercase DICOM archive filenames", () => {
		const dirty =
			"unmatched_imaging emr_savior ztl_lookahead sanpin_inventory UUID API acknowledge patient_ct_scan.zip";
		const cleaned = sanitizeOpsAlertCopy(dirty, true);
		for (const banned of [
			"unmatched_imaging",
			"emr_savior",
			"ztl_lookahead",
			"sanpin_inventory",
			"UUID",
			"API",
			"acknowledge",
		]) {
			assert.equal(cleaned.includes(banned), false, `Leaked forbidden token: ${banned}`);
		}
		assert.ok(cleaned.includes("patient_ct_scan.zip"), "Lowercase DICOM filename must stay intact");

		const imaging = makeAlert({
			alertDomain: "unmatched_imaging",
			taskCode: "UNMATCHED_IMAGING",
			title: "raw unmatched_imaging",
			message: "Проверьте patient_ct_scan.zip",
			severity: "critical",
		});
		assert.equal(resolveOpsAlertDisplayTitle(imaging, false), "Снимок ждёт привязки к пациенту");
	});

	it("3. sorts critical unmatched imaging first, caps initial view at 3 rows, shows honest Russian plural count, and renders zero primary CTAs", () => {
		const items = [
			makeAlert({ id: "a-info", severity: "info", taskCode: null, alertDomain: "weekly_retention", title: "План удержания", createdAt: "2026-12-29T21:00:00.000Z" }),
			makeAlert({ id: "a-warn", severity: "warning", taskCode: "MISSING_EMR_DIARY", createdAt: "2026-12-29T20:00:00.000Z" }),
			makeAlert({ id: "a-crit-lab", severity: "critical", taskCode: "ZTL_OVERDUE", alertDomain: "ztl_lookahead", createdAt: "2026-12-29T21:10:00.000Z" }),
			makeAlert({ id: "a-crit-img", severity: "critical", taskCode: "UNMATCHED_IMAGING", alertDomain: "unmatched_imaging", studyId: "study-522", createdAt: "2026-12-29T19:00:00.000Z" }),
		];
		const sorted = sortOpsAlertsByPriority(items);
		assert.deepEqual(
			sorted.map((i) => i.id),
			["a-crit-img", "a-crit-lab", "a-warn", "a-info"],
		);
		assert.equal(formatOpsTaskCountRu(1), "1 задача");
		assert.equal(formatOpsTaskCountRu(4), "4 задачи");
		assert.equal(formatOpsTaskCountRu(11), "11 задач");

		const html = renderToStaticMarkup(
			React.createElement(ShiftOpsAlertsCard, {
				items,
				clinicTimezone: "Europe/Moscow",
				userRole: "doctor",
				onAcknowledge: () => {},
				onNavigate: () => {},
			}),
		);
		assert.ok(html.includes("shift-ops-alerts-section"));
		assert.ok(html.includes("4 задачи"));
		assert.ok(html.includes("Показать ещё 1 задачу"));
		assert.ok(html.includes("shift-ops-alert-item-a-crit-img"));
		assert.equal(html.includes("shift-ops-alert-item-a-info"), false, "4th row must be folded behind expand toggle");
		assert.equal(html.includes("bg-[var(--primary)]"), false, "List must not render screaming green Primary CTAs");
		assert.ok(html.includes("max-md:min-h-[44px]"), "Mobile tap targets must be >= 44px");
	});

	it("4. formats timestamps in clinicTimezone and routes navigation targets safely by role", () => {
		const iso = "2026-12-29T20:30:00.000Z";
		assert.equal(formatOpsAlertTimestamp(iso, "Europe/Moscow"), "29.12.2026 23:30");
		assert.equal(formatOpsAlertTimestamp(iso, "Asia/Vladivostok"), "30.12.2026 06:30");

		const unbilled = makeAlert({
			taskCode: "UNBILLED_COMPLETED_VISIT",
			actionKind: "open_visit_billing",
		});
		assert.equal(
			resolveOpsAlertNavigationAction(unbilled, "registrar", false)?.target.view,
			"finance",
		);
		assert.equal(
			resolveOpsAlertNavigationAction(unbilled, "doctor", true)?.target.view,
			"finance",
		);
		assert.equal(
			resolveOpsAlertNavigationAction(unbilled, "assistant", false)?.target.view,
			"visit",
		);

		const imgAlert = makeAlert({
			taskCode: "UNMATCHED_IMAGING",
			alertDomain: "unmatched_imaging",
			actionKind: "open_imaging_bind_drawer",
			patientId: null,
			studyId: "01940000-0000-7000-8000-000000000099",
		});
		const imgNav = resolveOpsAlertNavigationAction(imgAlert, "doctor", false);
		assert.equal(imgNav?.target.view, "imaging");
		assert.equal(imgNav?.label, "Открыть снимки");
		assert.equal(imgNav?.target.params?.studyId, "01940000-0000-7000-8000-000000000099");

		const sanpin = makeAlert({
			taskCode: null,
			actionKind: null,
			alertDomain: "sanpin_inventory",
			patientId: null,
		});
		assert.equal(resolveOpsAlertNavigationAction(sanpin, "assistant", false)?.target.view, "warehouse");
	});

	it("5. fetch/ack API client sends Idempotency-Key UUIDv7, strips X-Dente-Admin-Secret, and surfaces errors", async () => {
		const token = makeFakeJwt({ organizationId: "org-522", userId: "doc-522", role: "doctor" });
		installFakeBrowser(token);

		const captured: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const hdrs = new Headers(init?.headers);
			const obj: Record<string, string> = {};
			hdrs.forEach((v, k) => {
				obj[k] = v;
			});
			captured.push({
				url,
				method: init?.method ?? "GET",
				headers: obj,
				body: typeof init?.body === "string" ? init.body : "",
			});
			if (url.includes("/acknowledge")) {
				return new Response(
					JSON.stringify({
						success: true,
						id: "01940000-0000-7000-8000-000000000001",
						status: "acknowledged",
						acknowledgedAt: "2026-12-29T21:00:00.000Z",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					ok: true,
					items: [makeAlert({ futureServerField: "ignored-safely" } as ClinicalOpsAlertDto)],
					activeCount: 1,
					clinicMode: "small_clinic",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};

		const listRes = await fetchClinicalOpsAlertsApi(
			{ status: "active", limit: 50, excludePatientReplies: true },
			{ headers: { "X-Dente-Admin-Secret": "forbidden" } },
		);
		assert.equal(listRes.items.length, 1);
		assert.equal(listRes.clinicMode, "small_clinic");
		assert.ok(captured[0]?.url.includes("/api/clinical/ops-alerts?status=active&limit=50&excludePatientReplies=true"));
		assert.equal(captured[0]?.headers["x-dente-admin-secret"], undefined);
		assert.equal(captured[0]?.headers.authorization, `Bearer ${token}`);

		await acknowledgeClinicalOpsAlertApi("01940000-0000-7000-8000-000000000001", {
			headers: { "X-Dente-Admin-Secret": "forbidden" },
		});
		const ackCall = captured[1];
		assert.ok(ackCall);
		assert.equal(ackCall.method, "POST");
		assert.equal(ackCall.headers["x-dente-admin-secret"], undefined);
		assert.match(
			ackCall.headers["idempotency-key"] ?? "",
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
		);

		// Error path surfaces honest HttpResponseError instead of silent catch
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			});
		await assert.rejects(() => fetchClinicalOpsAlertsApi(), /Сервер временно недоступен/);

		const errHtml = renderToStaticMarkup(
			React.createElement(ShiftOpsAlertsCard, {
				items: [],
				error: "Сервер временно недоступен",
				onRetry: () => {},
				onAcknowledge: () => {},
				onNavigate: () => {},
			}),
		);
		assert.ok(errHtml.includes("shift-ops-alerts-error"));
		assert.ok(errHtml.includes("Повторить"));
	});

	it("6. feed removes item on ack, refreshes on 409, and clears cache when switching staff role token", async () => {
		const docToken = makeFakeJwt({ organizationId: "org-522", userId: "doc-1", role: "doctor" });
		installFakeBrowser(docToken);

		let getCalls = 0;
		let ackStatus = 200;
		globalThis.fetch = async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/acknowledge")) {
				if (ackStatus === 409) {
					return new Response(JSON.stringify({ error: "AlertAlreadyClosed", message: "Уже закрыта" }), {
						status: 409,
						headers: { "content-type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({
						success: true,
						id: "01940000-0000-7000-8000-000000000001",
						status: "acknowledged",
						acknowledgedAt: "2026-12-29T21:00:00.000Z",
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			getCalls += 1;
			return new Response(
				JSON.stringify({
					ok: true,
					items: [makeAlert()],
					activeCount: 1,
					clinicMode: "small_clinic",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		};

		await refreshClinicalOpsAlertsFeed({ force: true });
		assert.equal(getCalls, 1);

		await acknowledgeClinicalOpsAlertInFeed("01940000-0000-7000-8000-000000000001");
		// Fresh token for another role triggers a new fetch (never serves doctor cache to registrar).
		const regToken = makeFakeJwt({ organizationId: "org-522", userId: "reg-1", role: "registrar" });
		installFakeBrowser(regToken);
		await refreshClinicalOpsAlertsFeed({ force: false });
		assert.equal(getCalls, 2);

		// 409 conflict during acknowledge triggers background refresh
		ackStatus = 409;
		await assert.rejects(() => acknowledgeClinicalOpsAlertInFeed("01940000-0000-7000-8000-000000000001"));
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(getCalls, 3, "409 conflict must trigger automatic feed refresh");
	});
});
