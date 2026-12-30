/**
 * batch284PublicImplantPassportPage6G.test.tsx — 6G контрактные, маршрутные и SSR-тесты
 * для сквозной цепочки QR-паспорта имплантата:
 * publicPortalRoute -> PublicPortalSurfaceContainer -> PublicImplantPassportPage
 * -> GET /api/public/implant-passport/:token + ссылка из PatientImplantPassportsPanel.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildPublicImplantPassportUrl,
	extractTokenFromQrPublicPath,
	IMPLANT_PASSPORT_PORTAL_PATH,
	isValidPublicImplantPassportToken,
	publicPortalRouteFromHash,
	resolvePublicPortalCandidateHash,
} from "../lib/publicPortalRoute";
import {
	fetchPublicImplantPassportApi,
	type PublicImplantPassportViewDto,
} from "../components/surgery/clinicalImplantsPassportApi";
import { PatientImplantPassportsView } from "../components/surgery/modules/PatientImplantPassportsPanel";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	formatPublicPassportDateRu,
	PublicImplantPassportContent,
	PublicImplantPassportPage,
} from "../pages/PublicImplantPassportPage";
import { parseTopLevelSurface } from "../router/routeResolver";
import {
	PublicSurfaceRouter,
	resolveTopLevelShellState,
} from "../router/TopLevelSurfaceRouters";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";

const VALID_TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const FORBIDDEN_VISIBLE_JARGON_RE =
	/\b(?:HTTP\s*\d{3}|SQLSTATE|SQL|UUID|API|GTIN|LOT|UDI|FDI|ISQ|ECONNREFUSED|InternalServerError)\b|токен|152-ФЗ|54-ФЗ|804н|043\/у|257\/у|ФФД\s*1\.2|1\s*клик/i;
const FORBIDDEN_BG_PRIMARY_WHITE_RE =
	/(?:bg-\[var\(--(?:primary|ok-fg|warn-fg|bad-fg|danger)\)\][^"'>]*\btext-white\b|\btext-white\b[^"'>]*bg-\[var\(--(?:primary|ok-fg|warn-fg|bad-fg|danger)\)\])/;

function buildSamplePublicPassport(
	overrides: Partial<PublicImplantPassportViewDto> = {},
): PublicImplantPassportViewDto {
	return {
		passportId: "01945000-0000-7000-8000-000000000777",
		toothNumber: 46,
		gtin: "08806140001234",
		lotNumber: "24C1102",
		serialNumber: "SN-4601",
		catalogArticle: "TS3S4010S",
		expiryDate: "2028-10-31",
		manufacturerName: "Osstem",
		systemName: "TS III SA",
		diameterMm: 4,
		lengthMm: 10,
		installedAt: "2026-12-01T22:30:00.000Z",
		expectedLoadingDate: "2027-02-23",
		loadedAt: null,
		explantedAt: null,
		status: "osseointegrating",
		clinicDisplayName: "Клиника Пример",
		checkpoints: [
			{
				milestoneType: "suture_removal",
				dueDate: "2026-12-11",
				completedAt: "2026-12-10T22:30:00.000Z",
				status: "completed",
			},
			{
				milestoneType: "control_xray_1m",
				dueDate: "2026-12-31",
				completedAt: null,
				status: "pending",
			},
		],
		...overrides,
	};
}

function countPrimaryButtons(html: string): number {
	return (html.match(/<button\b[^>]*bg-\[var\(--primary\)\]/g) ?? []).length;
}

describe("Batch284 — PublicImplantPassportPage & QR link end-to-end (6G)", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		if (originalWindow === undefined) {
			delete (globalThis as { window?: unknown }).window;
		} else {
			Object.defineProperty(globalThis, "window", {
				value: originalWindow,
				configurable: true,
				writable: true,
			});
		}
	});

	it("1. publicPortalRoute parses valid implant-passport routes, rejects empty/XSS/traversal/API paths, and builds canonical URLs", () => {
		assert.equal(IMPLANT_PASSPORT_PORTAL_PATH, "/portal/implant-passport/");

		assert.deepEqual(
			publicPortalRouteFromHash(`#/portal/implant-passport/${VALID_TOKEN}`),
			{ kind: "implant-passport", token: VALID_TOKEN },
		);
		assert.deepEqual(
			publicPortalRouteFromHash(`/implant-passport/${VALID_TOKEN}`),
			{ kind: "implant-passport", token: VALID_TOKEN },
		);
		assert.deepEqual(
			publicPortalRouteFromHash(`#/implant-passport/${VALID_TOKEN}/?utm_source=qr#top`),
			{ kind: "implant-passport", token: VALID_TOKEN },
		);
		assert.deepEqual(
			publicPortalRouteFromHash(`#/portal/implant-passport/${encodeURIComponent("tok_2026-valid")}`),
			{ kind: "implant-passport", token: "tok_2026-valid" },
		);

		// Empty, traversal, XSS, API endpoint, and internal clinic studio hash MUST return null
		for (const rejected of [
			"#/portal/implant-passport/",
			"#/portal/implant-passport",
			"/implant-passport/",
			"/implant-passport",
			"#/portal/implant-passport/.",
			"#/portal/implant-passport/..",
			"#/portal/implant-passport/%2e%2e",
			"#/portal/implant-passport/abc%00def123456",
			"#/portal/implant-passport/<script>alert(1)</script>",
			"#/portal/implant-passport/%3Cscript%3Ealert(1)%3C/script%3E",
			"#/portal/implant-passport/tok\"onclick=alert(1)",
			"#/portal/implant-passport/tok%20with%20space",
			"#/portal/implant-passport/%zz",
			`/api/public/implant-passport/${VALID_TOKEN}`,
			"#implant-passport",
			"#implant-passport?patientId=123",
		]) {
			assert.equal(
				publicPortalRouteFromHash(rejected),
				null,
				`Expected null for ${rejected}`,
			);
		}

		assert.equal(isValidPublicImplantPassportToken(VALID_TOKEN), true);
		assert.equal(isValidPublicImplantPassportToken("short"), false);
		assert.equal(isValidPublicImplantPassportToken("a".repeat(257)), false);
		assert.equal(isValidPublicImplantPassportToken("<script>alert(1)</script>"), false);

		assert.equal(
			extractTokenFromQrPublicPath(`/api/public/implant-passport/${VALID_TOKEN}`),
			VALID_TOKEN,
		);
		assert.equal(
			extractTokenFromQrPublicPath(`https://clinic.ru/api/public/implant-passport/${VALID_TOKEN}/?x=1`),
			VALID_TOKEN,
		);
		assert.equal(
			extractTokenFromQrPublicPath(`/portal/implant-passport/${VALID_TOKEN}`),
			VALID_TOKEN,
		);
		assert.equal(
			extractTokenFromQrPublicPath(`/implant-passport/${VALID_TOKEN}`),
			VALID_TOKEN,
		);
		for (const badPath of [
			"",
			"/api/public/implant-passport/",
			"/api/public/implant-passport/../admin",
			"/api/public/implant-passport/%3Cimg%3E",
			"/api/other/implant-passport/123456789012",
			"javascript:alert(1)",
			"//evil.example/api/public/implant-passport/123456789012",
		]) {
			assert.equal(
				extractTokenFromQrPublicPath(badPath),
				null,
				`Expected null token for ${badPath}`,
			);
		}

		assert.equal(
			buildPublicImplantPassportUrl(VALID_TOKEN, "https://dente.clinic"),
			`https://dente.clinic/#/portal/implant-passport/${VALID_TOKEN}`,
		);
		assert.equal(
			buildPublicImplantPassportUrl(VALID_TOKEN, ""),
			`/#/portal/implant-passport/${VALID_TOKEN}`,
		);
		assert.equal(
			buildPublicImplantPassportUrl(VALID_TOKEN, "null"),
			`/#/portal/implant-passport/${VALID_TOKEN}`,
		);
		assert.equal(buildPublicImplantPassportUrl("", "https://dente.clinic"), null);
		assert.equal(buildPublicImplantPassportUrl("<script>alert(1)</script>", "https://dente.clinic"), null);
		assert.equal(buildPublicImplantPassportUrl("..", "https://dente.clinic"), null);
	});

	it("2. TopLevelSurfaceRouters & routeResolver isolate public implant passport from workspace studio and /api/public", () => {
		for (const loc of [
			{ pathname: "/", search: "", hash: `#/portal/implant-passport/${VALID_TOKEN}` },
			{ pathname: `/portal/implant-passport/${VALID_TOKEN}`, search: "", hash: "" },
			{ pathname: `/implant-passport/${VALID_TOKEN}`, search: "", hash: "" },
			{ pathname: "/", search: "", hash: `#/implant-passport/${VALID_TOKEN}` },
		]) {
			const shell = resolveTopLevelShellState(loc, () => null);
			assert.equal(shell.kind, "public", `Expected public shell for ${JSON.stringify(loc)}`);
			assert.equal(shell.shellKey, `public:implant-passport:${VALID_TOKEN}`);
			const surface = parseTopLevelSurface(loc);
			assert.deepEqual(surface, {
				surface: "public_portal",
				kind: "patient_portal",
				token: VALID_TOKEN,
			});
		}

		// Internal surgery studio hash MUST stay inside clinic_workspace
		const workspaceLoc = { pathname: "/", search: "", hash: "#implant-passport" };
		assert.equal(resolvePublicPortalCandidateHash(workspaceLoc), "#implant-passport");
		const workspaceShell = resolveTopLevelShellState(workspaceLoc, () => null);
		assert.equal(workspaceShell.kind, "workspace");
		const workspaceSurface = parseTopLevelSurface(workspaceLoc);
		assert.equal(workspaceSurface.surface, "clinic_workspace");
		if (workspaceSurface.surface === "clinic_workspace") {
			assert.equal(workspaceSurface.route.studio?.kind, "surgery");
			if (workspaceSurface.route.studio?.kind === "surgery") {
				assert.equal(workspaceSurface.route.studio.initialTab, "passport");
			}
		}

		// API path must NOT be intercepted as public SPA route
		const apiLoc = { pathname: `/api/public/implant-passport/${VALID_TOKEN}`, search: "", hash: "" };
		assert.equal(publicPortalRouteFromHash(resolvePublicPortalCandidateHash(apiLoc)), null);

		// PublicSurfaceRouter mounts lazy page fallback for implant-passport route
		const routeHtml = renderToStaticMarkup(
			React.createElement(PublicSurfaceRouter, {
				route: { kind: "implant-passport", token: VALID_TOKEN },
			}),
		);
		assert.ok(routeHtml.includes("Загрузка страницы"));
	});

	it("3. fetchPublicImplantPassportApi forwards AbortSignal, omits auth headers, handles envelope/raw/404/500/bad JSON/bad Zod/XSS", async () => {
		const sample = buildSamplePublicPassport();
		const captured: Array<{ url: string; method: string; headers: Headers; signal: AbortSignal | null | undefined }> = [];

		globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
			captured.push({
				url: String(input),
				method: init?.method ?? "GET",
				headers: new Headers(init?.headers),
				signal: init?.signal,
			});
			if (init?.signal?.aborted) {
				throw new DOMException("Aborted", "AbortError");
			}
			return new Response(JSON.stringify({ passport: sample }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const controller = new AbortController();
		const rawResult = await fetchPublicImplantPassportApi(VALID_TOKEN, {
			signal: controller.signal,
		});
		assert.equal(rawResult.clinicDisplayName, "Клиника Пример");
		assert.equal(rawResult.toothNumber, 46);
		assert.equal(captured[0]?.url, `/api/public/implant-passport/${VALID_TOKEN}`);
		assert.equal(captured[0]?.method, "GET");
		assert.equal(captured[0]?.signal, controller.signal);
		assert.equal(captured[0]?.headers.has("authorization"), false);
		assert.equal(captured[0]?.headers.has("x-dente-admin-secret"), false);

		// Wrapped envelope + empty clinicDisplayName stays ""
		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					data: { passport: buildSamplePublicPassport({ clinicDisplayName: "" }) },
				}),
				{ status: 200 },
			)) as typeof fetch;
		const envResult = await fetchPublicImplantPassportApi(VALID_TOKEN);
		assert.equal(envResult.clinicDisplayName, "");

		// 404 -> clean ImplantPassportNotFound
		const leak404 = "HTTP 404 SQLSTATE";
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "ImplantPassportNotFound", message: leak404 }), {
				status: 404,
			})) as typeof fetch;
		await assert.rejects(
			() => fetchPublicImplantPassportApi(VALID_TOKEN),
			(err) =>
				err instanceof HttpResponseError &&
				err.status === 404 &&
				err.code === "ImplantPassportNotFound" &&
				!FORBIDDEN_VISIBLE_JARGON_RE.test(err.message),
		);

		// 500 -> clean retryable error
		const leak500 = "SQLSTATE 500 ECONNREFUSED UUID";
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: leak500 }), {
				status: 500,
			})) as typeof fetch;
		await assert.rejects(
			() => fetchPublicImplantPassportApi(VALID_TOKEN),
			(err) =>
				err instanceof HttpResponseError &&
				err.status === 500 &&
				err.retryable === true &&
				!FORBIDDEN_VISIBLE_JARGON_RE.test(err.message),
		);

		// Malformed JSON -> clean error (no null as T)
		globalThis.fetch = (async () => new Response("{broken-json", { status: 200 })) as typeof fetch;
		await assert.rejects(
			() => fetchPublicImplantPassportApi(VALID_TOKEN),
			(err) => err instanceof HttpResponseError && err.status === 200,
		);

		// Invalid Zod schema -> clean error
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ passport: { toothNumber: "bad" } }), {
				status: 200,
			})) as typeof fetch;
		await assert.rejects(
			() => fetchPublicImplantPassportApi(VALID_TOKEN),
			(err) => err instanceof HttpResponseError && err.status === 200,
		);

		// Pre-aborted signal -> AbortError
		const aborted = new AbortController();
		aborted.abort();
		globalThis.fetch = (async (_input: URL | RequestInfo, init?: RequestInit) => {
			if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
			return new Response(JSON.stringify({ passport: sample }), { status: 200 });
		}) as typeof fetch;
		await assert.rejects(
			() => fetchPublicImplantPassportApi(VALID_TOKEN, { signal: aborted.signal }),
			(err) => err instanceof Error && err.name === "AbortError",
		);

		// Invalid/short/XSS tokens reject 404 WITHOUT calling fetch
		let networkCalls = 0;
		globalThis.fetch = (async () => {
			networkCalls += 1;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		for (const badToken of ["", "short", "<script>alert(1)</script>", "../../etc/passwd"]) {
			await assert.rejects(
				() => fetchPublicImplantPassportApi(badToken),
				(err) => err instanceof HttpResponseError && err.status === 404,
			);
		}
		assert.equal(networkCalls, 0);
	});

	it("4. PublicImplantPassportContent renders all 4 states cleanly, respects clinicTimezone, hides blank clinicDisplayName, and keeps zero jargon/disabled", () => {
		const noop = () => {};

		// Loading
		const loadingHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportContent, {
				state: { kind: "loading" },
				onRetry: noop,
				onPrint: noop,
			}),
		);
		assert.ok(loadingHtml.includes("public-implant-passport-loading"));
		assert.ok(loadingHtml.includes('role="status"'));
		assert.equal(hasDisabledButtonAttr(loadingHtml), false);

		// Not found
		const notFoundHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportContent, {
				state: {
					kind: "not_found",
					message: "Проверьте ссылку паспорта или отсканируйте код на выданном бланке ещё раз.",
				},
				onRetry: noop,
				onPrint: noop,
			}),
		);
		assert.ok(notFoundHtml.includes("public-implant-passport-not-found"));
		assert.equal(notFoundHtml.includes("Нет данных"), false);
		assert.equal(FORBIDDEN_VISIBLE_JARGON_RE.test(notFoundHtml), false);

		// Error + Retry button
		const errorHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportContent, {
				state: {
					kind: "error",
					message: "Нет связи с сервером — не удалось загрузить паспорт. Нажмите «Повторить».",
				},
				onRetry: noop,
				onPrint: noop,
			}),
		);
		assert.ok(errorHtml.includes("public-implant-passport-error"));
		assert.ok(errorHtml.includes("btn-retry-public-implant-passport"));
		assert.ok(errorHtml.includes("Повторить"));
		assert.equal(hasDisabledButtonAttr(errorHtml), false);
		assert.equal(FORBIDDEN_VISIBLE_JARGON_RE.test(errorHtml), false);

		// Loaded WITH clinicDisplayName + Europe/Moscow midnight boundary
		const loadedMskHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportContent, {
				state: { kind: "loaded", passport: buildSamplePublicPassport() },
				clinicTimeZone: "Europe/Moscow",
				onRetry: noop,
				onPrint: noop,
			}),
		);
		assert.ok(loadedMskHtml.includes("public-implant-passport-card"));
		assert.ok(loadedMskHtml.includes("public-implant-passport-clinic"));
		assert.ok(loadedMskHtml.includes("Клиника Пример"));
		assert.ok(loadedMskHtml.includes("Зуб #46"));
		assert.ok(loadedMskHtml.includes("Osstem TS III SA"));
		assert.ok(loadedMskHtml.includes("Ø4 × 10 мм"));
		assert.ok(loadedMskHtml.includes("02.12.2026"), "2026-12-01T22:30Z must render 02.12.2026 in Europe/Moscow");
		assert.ok(loadedMskHtml.includes("11.12.2026"), "Completed checkpoint date shifts to MSK");
		assert.ok(loadedMskHtml.includes("23.02.2027"));
		assert.ok(loadedMskHtml.includes("31.10.2028"));
		assert.ok(loadedMskHtml.includes("24C1102"));
		assert.ok(loadedMskHtml.includes("08806140001234"));
		assert.ok(loadedMskHtml.includes("SN-4601"));
		assert.ok(loadedMskHtml.includes("TS3S4010S"));
		assert.ok(loadedMskHtml.includes("btn-print-public-implant-passport"));
		assert.ok(loadedMskHtml.includes("Распечатать"));
		assert.ok(loadedMskHtml.includes("print:hidden"));
		assert.equal(countPrimaryButtons(loadedMskHtml), 1);
		assert.equal(hasDisabledButtonAttr(loadedMskHtml), false);
		assert.equal(FORBIDDEN_BG_PRIMARY_WHITE_RE.test(loadedMskHtml), false);
		assert.equal(
			FORBIDDEN_VISIBLE_JARGON_RE.test(loadedMskHtml),
			false,
			`Unexpected jargon match: ${loadedMskHtml.match(FORBIDDEN_VISIBLE_JARGON_RE)?.[0] ?? ""}`,
		);

		// Timezone sanity proof: same ISO renders 01.12.2026 in UTC
		assert.equal(formatPublicPassportDateRu("2026-12-01T22:30:00.000Z", "UTC"), "01.12.2026");
		assert.equal(formatPublicPassportDateRu("2026-12-01T22:30:00.000Z", "Europe/Moscow"), "02.12.2026");
		assert.equal(formatPublicPassportDateRu("2027-02-23", "Asia/Vladivostok"), "23.02.2027");

		// Loaded WITH EMPTY clinicDisplayName ("") and minimal nullable fields
		const emptyClinicHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportContent, {
				state: {
					kind: "loaded",
					passport: buildSamplePublicPassport({
						clinicDisplayName: "",
						manufacturerName: null,
						systemName: null,
						diameterMm: null,
						lengthMm: null,
						serialNumber: null,
						catalogArticle: null,
						expiryDate: null,
						expectedLoadingDate: null,
						loadedAt: "2027-03-01T10:00:00.000Z",
						status: "loaded",
						checkpoints: [],
					}),
				},
				onRetry: noop,
				onPrint: noop,
			}),
		);
		assert.equal(emptyClinicHtml.includes("public-implant-passport-clinic"), false);
		assert.equal(emptyClinicHtml.includes("Стоматологическая клиника"), false);
		assert.equal(emptyClinicHtml.includes("public-implant-field-system"), false);
		assert.equal(emptyClinicHtml.includes("public-implant-field-dimensions"), false);
		assert.equal(emptyClinicHtml.includes("public-implant-field-serial"), false);
		assert.equal(emptyClinicHtml.includes("public-implant-field-article"), false);
		assert.equal(emptyClinicHtml.includes("public-implant-field-expiry"), false);
		assert.equal(emptyClinicHtml.includes("public-implant-passport-checkpoints"), false);
		assert.ok(emptyClinicHtml.includes("Нагружен"));
		assert.ok(emptyClinicHtml.includes("01.03.2027"));
		assert.equal(emptyClinicHtml.includes("·"), false, "No dangling middle dot when optional fields are blank");

		// Explanted status semantic badge (no text-white on bright dark-mode fg)
		const explantedHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportContent, {
				state: {
					kind: "loaded",
					passport: buildSamplePublicPassport({
						status: "explanted",
						explantedAt: "2027-01-10T10:00:00.000Z",
					}),
				},
				onRetry: noop,
				onPrint: noop,
			}),
		);
		assert.ok(explantedHtml.includes("Удалён"));
		assert.ok(explantedHtml.includes("10.01.2027"));
		assert.equal(FORBIDDEN_BG_PRIMARY_WHITE_RE.test(explantedHtml), false);

		// Invalid token directly into page container immediately renders not_found SSR
		const invalidPageHtml = renderToStaticMarkup(
			React.createElement(PublicImplantPassportPage, { token: "short" }),
		);
		assert.ok(invalidPageHtml.includes("public-implant-passport-not-found"));
	});

	it("5. PatientImplantPassportsView links scanSuccess to SPA passport route (never raw /api/public) and hides unsafe URLs", () => {
		const baseProps = {
			patientId: "01945000-0000-7000-8000-000000000101",
			defaultToothFdi: 46,
			passports: [],
			isLoadingPassports: false,
			passportsError: null,
			onRetryLoad: () => {},
			installations: [],
			isLoadingInstallations: false,
			isScanFormOpen: true,
			onToggleScanForm: () => {},
			scanMode: "barcode" as const,
			onChangeScanMode: () => {},
			scanTooth: "46",
			onChangeScanTooth: () => {},
			rawBarcode: "",
			onChangeRawBarcode: () => {},
			manualGtin: "",
			onChangeManualGtin: () => {},
			manualLot: "",
			onChangeManualLot: () => {},
			isSubmittingScan: false,
			scanError: null,
			onSubmitScan: () => {},
			isIsqFormOpen: false,
			onToggleIsqForm: () => {},
			selectedInstallationId: "",
			onChangeSelectedInstallationId: () => {},
			daysPostOp: "0",
			onChangeDaysPostOp: () => {},
			isqAlong: "",
			onChangeIsqAlong: () => {},
			isqAcross: "",
			onChangeIsqAcross: () => {},
			isSubmittingIsq: false,
			isqError: null,
			isqSuccess: null,
			onSubmitIsq: () => {},
		};

		const basePassport = {
			id: "01945000-0000-7000-8000-000000000303",
			organizationId: "01945000-0000-7000-8000-000000000001",
			patientId: "01945000-0000-7000-8000-000000000101",
			visitId: null,
			installedByDoctorId: null,
			toothNumber: 46,
			stockItemId: null,
			stockBatchId: null,
			gtin: "08806140001234",
			lotNumber: "24C1102",
			serialNumber: null,
			catalogArticle: null,
			expiryDate: null,
			manufacturerName: null,
			systemName: null,
			diameterMm: null,
			lengthMm: null,
			boneDensityType: null,
			sinusLiftPerformed: false,
			primaryTorqueNcm: null,
			primaryIsq: null,
			secondaryIsq: null,
			installedAt: "2026-12-01T10:00:00.000Z",
			expectedLoadingDate: null,
			loadedAt: null,
			explantedAt: null,
			explantationReason: null,
			status: "osseointegrating" as const,
			warrantyCertificateId: null,
			manufacturerClaimJson: null,
			createdAt: "2026-12-01T10:00:00.000Z",
			updatedAt: "2026-12-01T10:00:00.000Z",
		};

		const validLinkHtml = renderToStaticMarkup(
			React.createElement(PatientImplantPassportsView, {
				...baseProps,
				scanSuccess: {
					passport: basePassport,
					checkpoints: [],
					qrToken: VALID_TOKEN,
					qrPublicPath: `/api/public/implant-passport/${VALID_TOKEN}`,
					parsedUdi: null,
					stockDeducted: true,
					mdlpEnqueued: false,
				},
			}),
		);
		assert.ok(validLinkHtml.includes("scan-install-qr-link"));
		assert.ok(
			validLinkHtml.includes(`href="/#/portal/implant-passport/${VALID_TOKEN}"`),
			`Expected SPA implant-passport href, got: ${validLinkHtml}`,
		);
		assert.equal(validLinkHtml.includes("/api/public/implant-passport/"), false);

		const unsafeLinkHtml = renderToStaticMarkup(
			React.createElement(PatientImplantPassportsView, {
				...baseProps,
				scanSuccess: {
					passport: basePassport,
					checkpoints: [],
					qrToken: "",
					qrPublicPath: "javascript:alert(1)",
					parsedUdi: null,
					stockDeducted: false,
					mdlpEnqueued: false,
				},
			}),
		);
		assert.equal(unsafeLinkHtml.includes("scan-install-qr-link"), false);
		assert.equal(unsafeLinkHtml.includes("javascript:"), false);
	});
});
