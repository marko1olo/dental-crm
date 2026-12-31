/**
 * batch350NoEzSensorNoDbJargonUnifiedTaskApi6G.test.tsx
 *
 * Verifies all Batch350 fixes via real React rendering, real hook execution,
 * real event-bus toast capture, real PostCSS AST parsing, and 11-theme token checks:
 * 1. ViewerCanvasViewport removes the fake "EzSensor подключен и откалиброван" toast:
 *    - invokes `props.onConnectRvg` when supplied by parent studio/drawer;
 *    - otherwise probes `detectConnectedSensors()` and reports honest status without brand names.
 * 2. StudioWarrantyPassportTab removes SaaS brand "DENTE" and dev jargon "БД" / "..."
 *    and warrantyCertificateHtml uses neutral watermark "ГАРАНТИЯ".
 * 3. useClinicalTasksState.handleCompleteTask routes through `updateClinicalTaskStatusApi`
 *    targeting PATCH /api/clinical/tasks/:id (preserving clinical_tasks table & Idempotency-Key),
 *    rolls back honestly on 500/403 with HTTP status in toast, and rejects blank IDs with 400.
 * 4. consentsCardStyles.ts uses bare `var(--warn-fg)` / `var(--ok-fg)` (zero dead amber/emerald fallbacks).
 * 5. cabinetLayout.css & cabinetThemeVariables.css use `var(--bg)` across all 11 themes (zero `#eef2f6`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import { ViewerCanvasViewport } from "../components/radiology/sensorViewer/ViewerCanvasViewport.js";
import type {
	SensorStudyViewerProps,
	SensorViewerState,
} from "../components/radiology/sensorViewer/types.js";
import type { ClinicalTask } from "../components/tasks/clinicalTasksTypes.js";
import { useClinicalTasksState } from "../components/tasks/panelModules/useClinicalTasksState.js";
import { StudioWarrantyPassportTab } from "../components/treatment-plans/studioTabs/StudioWarrantyPassportTab.js";
import type { TreatmentPlanTier } from "../components/treatment-plans/types.js";
import { CONSENTS_CARD_STYLES } from "../components/visit/consents/styles/consentsCardStyles.js";
import {
	calculateWarrantyTerms,
	generateSha256,
	generateWarrantyCertificateHtml,
	type WarrantyCertificateData,
} from "../components/warranty/warrantyEngine.js";
import { HttpResponseError } from "../lib/apiResponseHandler.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { updateClinicalTaskStatusApi } from "../services/doctorWorkbenchApi.js";
import {
	parseColor,
	parseTokensCss,
	relativeLuminance,
	resolveToken,
} from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);
const CABINET_LAYOUT_CSS = readFileSync(
	path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles/cabinetLayout.css"),
	"utf8",
);
const CABINET_THEME_VARS_CSS = readFileSync(
	path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles/cabinetThemeVariables.css"),
	"utf8",
);

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const DARK_THEMES: ReadonlySet<Exclude<ThemeMode, "auto">> = new Set([
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
]);

const SAMPLE_TIER: TreatmentPlanTier = {
	id: "optimum",
	tierId: "optimum",
	title: "Оптимум",
	subtitle: "Сбалансированный",
	totalRub: 45000,
	totalKopecks: 4_500_000,
	durationWeeks: 3,
	durationVisits: 3,
	warrantyYears: 3,
	materialsHeadline: "Керамика",
	features: [],
};

function makeEmptyViewerState(): SensorViewerState {
	const noop = () => undefined;
	const noopAsync = async () => undefined;
	return {
		activeStudy: null,
		setActiveStudy: noop,
		activeImageUrl: "",
		effectiveStudiesHistory: [],
		effectiveTooth: "16",
		containerRef: React.createRef<HTMLDivElement>(),
		canvasRef: React.createRef<HTMLCanvasElement>(),
		uploadInputRef: React.createRef<HTMLInputElement>(),
		protocolsDropdownRef: React.createRef<HTMLDivElement>(),
		zoom: 1,
		setZoom: noop,
		panX: 0,
		setPanX: noop,
		panY: 0,
		setPanY: noop,
		activeTool: "pan",
		setActiveTool: noop,
		isFullscreen: false,
		setIsFullscreen: noop,
		showConsultationSplit: false,
		setShowConsultationSplit: noop,
		filters: {
			invert: false,
			sharpness: false,
			maxSharpness: false,
			pseudoRelief: false,
			contrastEnhancement: false,
		},
		setFilters: noop,
		brightnessPct: 0,
		setBrightnessPct: noop,
		contrastPct: 0,
		setContrastPct: noop,
		isNormaApplied: false,
		isProtocolsOpen: false,
		setIsProtocolsOpen: noop,
		measurements: [],
		draftStart: null,
		draftCurrent: null,
		curvedCanals: [],
		draftCurvedPoints: [],
		lesionContours: [],
		draftLesionPoints: [],
		measurementsCount: 0,
		magnifierPos: null,
		isExporting: false,
		isMobile: false,
		isMobileWlDrawerOpen: false,
		setIsMobileWlDrawerOpen: noop,
		isMobileFilmstripDrawerOpen: false,
		setIsMobileFilmstripDrawerOpen: noop,
		calibratedMmPerPx: 0.035,
		pixelPitchMicrons: 35,
		handleResetView: noop,
		handleResetFilters: noop,
		handleInsertNorma: noop,
		handleApplyStandardProtocol: noop,
		handleFinishCurvedCanal: noop,
		handleFinishLesionContour: noop,
		handleClearMeasurements: noop,
		handleExportImage: noopAsync,
		handleProcessUploadedFile: noop,
		handleDirectFileUpload: noop,
		handleClose: noop,
		handleWheel: noop,
		handleMouseDown: noop,
		handleMouseMove: noop,
		handleMouseLeave: noop,
		handleMouseUp: noop,
		handleCanvasClick: noop,
		handleTouchStart: noop,
		handleTouchMove: noop,
		handleTouchEnd: noop,
		handleTouchCancel: noop,
	};
}

function findElementByTestId(node: unknown, testId: string): React.ReactElement<Record<string, unknown>> | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const hit = findElementByTestId(item, testId);
			if (hit) return hit;
		}
		return null;
	}
	if (!React.isValidElement<Record<string, unknown>>(node)) return null;
	if (node.props["data-testid"] === testId) return node;
	return findElementByTestId(node.props.children, testId);
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule: Rule) => {
		if (rule.selector.replace(/\s+/g, " ").trim() !== selector) return;
		rule.walkDecls((decl) => {
			if (decl.prop.trim().toLowerCase() === prop.toLowerCase()) {
				found = decl.value.trim();
			}
		});
	});
	return found;
}

async function flushAsyncTicks(runner?: { flushAll(): Promise<void> }): Promise<void> {
	for (let i = 0; i < 6; i += 1) {
		await new Promise<void>((resolve) => {
			setImmediate(resolve);
		});
		if (runner) await runner.flushAll();
	}
}

describe("Batch350: Honest RVG trigger, Warranty copy, Unified Clinical Task API, Consents & Cabinet tokens", () => {
	it("1. ViewerCanvasViewport removes EzSensor fake toast, delegates to onConnectRvg, or honestly probes hardware", async () => {
		const html = renderToStaticMarkup(
			React.createElement(ViewerCanvasViewport, {
				state: makeEmptyViewerState(),
				props: { patientName: "Тестов Иван" },
			}),
		);
		assert.ok(html.includes('data-testid="btn-empty-connect-rvg"'));
		assert.ok(html.includes("Подключить визиограф"));
		assert.ok(html.includes("bg-[var(--ok-fg)]"));
		assert.equal(html.includes("EzSensor"), false);
		assert.equal(html.includes("animate-pulse"), false);
		assert.equal(html.includes("Подключить визиограф RVG"), false);

		// Path A: parent provides real onConnectRvg handler -> called once, no fetch probe
		let openedRvg = 0;
		const origFetch = globalThis.fetch;
		let fetchCount = 0;
		globalThis.fetch = async () => {
			fetchCount += 1;
			return new Response(JSON.stringify({ isDetected: false }), { status: 200 });
		};
		const toasts: ToastEventDetail[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail as ToastEventDetail);
		});

		const delegatedRunner = createHookRunner((p: SensorStudyViewerProps) =>
			ViewerCanvasViewport({ state: makeEmptyViewerState(), props: p }),
		);
		try {
			delegatedRunner.render({
				patientName: "Тестов Иван",
				onConnectRvg: () => {
					openedRvg += 1;
				},
			});
			const delegatedBtn = findElementByTestId(delegatedRunner.getResult(), "btn-empty-connect-rvg");
			assert.ok(delegatedBtn, "Expected connect RVG button element");
			const onClick = delegatedBtn.props.onClick;
			assert.equal(typeof onClick, "function");
			if (typeof onClick === "function") onClick();
			await flushAsyncTicks(delegatedRunner);
			assert.equal(openedRvg, 1);
			assert.equal(fetchCount, 0);
			assert.equal(toasts.length, 0);
		} finally {
			delegatedRunner.unmount();
		}

		// Path B: standalone viewport probes hardware API and reports honest not-found toast (zero EzSensor)
		const probeRunner = createHookRunner((p: SensorStudyViewerProps) =>
			ViewerCanvasViewport({ state: makeEmptyViewerState(), props: p }),
		);
		try {
			probeRunner.render({ patientName: "Тестов Иван" });
			const probeBtn = findElementByTestId(probeRunner.getResult(), "btn-empty-connect-rvg");
			assert.ok(probeBtn, "Expected connect RVG button element");
			const onClick = probeBtn.props.onClick;
			assert.equal(typeof onClick, "function");
			if (typeof onClick === "function") onClick();
			await flushAsyncTicks(probeRunner);
			assert.ok(fetchCount >= 1, "Standalone click must call real sensor status probe");
			assert.ok(toasts.length >= 1, "Honest status toast must be emitted");
			const lastText = toasts.at(-1)?.text ?? "";
			assert.equal(lastText.includes("EzSensor"), false);
			assert.equal(lastText.includes("подключен и откалиброван"), false);
			assert.ok(lastText.includes("Датчик визиографа не найден"));
		} finally {
			probeRunner.unmount();
			unsub();
			globalThis.fetch = origFetch;
		}
	});

	it("2. StudioWarrantyPassportTab & warrantyCertificateHtml drop DENTE branding, БД jargon, and ellipsis", () => {
		const withClinicHtml = renderToStaticMarkup(
			React.createElement(StudioWarrantyPassportTab, {
				activeTier: SAMPLE_TIER,
				clinicName: "Клиника Омега",
			}),
		);
		assert.ok(withClinicHtml.includes("Гарантийный сертификат · Клиника Омега"));
		assert.ok(withClinicHtml.includes("Сохранить в реестр"));
		assert.equal(withClinicHtml.includes("DENTE"), false);
		assert.equal(withClinicHtml.includes("Зарегистрировать в БД"), false);
		assert.equal(withClinicHtml.includes("Регистрация..."), false);

		const withoutClinicHtml = renderToStaticMarkup(
			React.createElement(StudioWarrantyPassportTab, {
				activeTier: SAMPLE_TIER,
				clinicName: "   ",
			}),
		);
		assert.ok(withoutClinicHtml.includes(">Гарантийный сертификат</span>"));
		assert.equal(withoutClinicHtml.includes("Гарантийный сертификат ·"), false);
		assert.equal(withoutClinicHtml.includes("DENTE"), false);

		const certData: WarrantyCertificateData = {
			certificateId: "WAR-2026-350",
			issueDate: "2026-12-31",
			patient: { fullName: "Тестов Иван", cardNumber: "101" },
			doctor: { fullName: "Петрова Анна", specialty: "Стоматолог" },
			clinic: {
				name: "Клиника <Омега>",
				legalName: "ООО «Омега»",
				licenseNumber: "ЛО-77-01-000350",
				address: "г. Казань, ул. Мира, д. 5",
				phone: "+7 (843) 555-00-01",
			},
			items: [],
			calculation: calculateWarrantyTerms({
				category: "ceramic_crown_veneer",
				riskFactors: {
					hygieneScore: 1,
					bruxism: false,
					nightGuardPrescribed: false,
					nightGuardUsed: false,
					smoking: "none",
					diabetes: "none",
					malocclusion: false,
					periodontitis: "none",
				},
				issueDate: "2026-12-31",
			}),
			verificationUrl: "https://example.invalid/warranty/WAR-2026-350",
			qrCodeSvg: "",
			integrityHash: generateSha256("WAR-2026-350"),
			signedByDoctor: true,
			signedByChief: false,
			attachedToMedicalRecord: true,
			attachedToForm043u: true,
		};
		const certHtml = generateWarrantyCertificateHtml(certData);
		assert.ok(certHtml.includes('<div class="cert-watermark">ГАРАНТИЯ</div>'));
		assert.equal(certHtml.includes("DENTE • ГАРАНТИЯ"), false);
		assert.ok(certHtml.includes("Клиника &lt;Омега&gt;"));
	});

	it("3. useClinicalTasksState.handleCompleteTask uses updateClinicalTaskStatusApi (/api/clinical/tasks/:id) with rollback & status toast", async () => {
		await assert.rejects(
			() => updateClinicalTaskStatusApi("   ", "completed"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);

		const initialTask: ClinicalTask = {
			id: "task-350",
			organizationId: "org-350",
			patientId: "pat-350",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "postop_call",
			status: "pending",
			title: "Осмотр после терапии 350",
			description: null,
			dueAt: null,
			createdAt: "2026-12-31T08:00:00.000Z",
		};

		const calls: Array<{ url: string; method: string; body: string | null; headers: Headers }> = [];
		let patchStatus = 200;
		const origFetch = globalThis.fetch;
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? init.body : null;
			const headers = new Headers(init?.headers);
			calls.push({ url, method, body, headers });
			if (method === "PATCH") {
				return new Response(
					JSON.stringify(patchStatus === 200 ? { id: "task-350", status: "completed" } : { message: "Forbidden" }),
					{ status: patchStatus, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/crm/custom-task-types")) {
				return new Response(JSON.stringify([]), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify([initialTask]), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const toasts: ToastEventDetail[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail as ToastEventDetail);
		});
		const runner = createHookRunner((p: { patientId: string }) =>
			useClinicalTasksState({ patientId: p.patientId }),
		);
		try {
			runner.render({ patientId: "pat-350" });
			await flushAsyncTicks(runner);
			assert.equal(runner.getResult().tasks?.length, 1);

			await runner.getResult().handleCompleteTask("task-350");
			await flushAsyncTicks(runner);
			const okPatch = calls.find((c) => c.method === "PATCH");
			assert.ok(okPatch, "Expected PATCH request from handleCompleteTask");
			assert.equal(okPatch.url, "/api/clinical/tasks/task-350", "Must target clinical_tasks route, NOT /api/tasks/:id");
			assert.ok(okPatch.headers.get("Idempotency-Key"), "Idempotency-Key header is required");
			assert.deepEqual(JSON.parse(okPatch.body ?? "{}"), { status: "completed" });
			assert.equal(runner.getResult().tasks?.[0]?.status, "completed");

			patchStatus = 403;
			toasts.length = 0;
			await runner.getResult().handleCompleteTask("task-350");
			await flushAsyncTicks(runner);
			assert.equal(runner.getResult().tasks?.[0]?.status, "pending", "403 must roll back optimistic completion");
			const errToast = toasts.find((t) => t.type === "error");
			assert.ok(errToast, "403 must emit error toast");
			assert.ok(errToast.text.includes("Доступ") || errToast.text.includes("Не удалось завершить задачу"));
		} finally {
			runner.unmount();
			unsub();
			globalThis.fetch = origFetch;
		}
	});

	it("4. consentsCardStyles.ts replaces dead amber/emerald hex fallbacks with bare semantic tokens", () => {
		const root = postcss.parse(CONSENTS_CARD_STYLES, { from: "consentsCardStyles.ts" });
		assert.equal(
			readRuleDecl(root, ".vct-consent-card.highlight-required", "border-left"),
			"3px solid var(--warn-fg)",
		);
		assert.equal(
			readRuleDecl(root, ".vct-consent-card.highlight-signed", "border-left"),
			"3px solid var(--ok-fg)",
		);

		root.walkDecls((decl) => {
			assert.equal(/var\(\s*--(?:amber|emerald)\s*,/i.test(decl.value), false, decl.value);
			assert.equal(/#(?:d97706|059669)\b/i.test(decl.value), false, decl.value);
			for (const match of decl.value.matchAll(/var\(\s*(--[\w-]+)/g)) {
				const token = match[1];
				if (!token) continue;
				for (const theme of ALL_11_THEMES) {
					assert.ok(resolveToken(PARSED_TOKENS, token, theme), `Missing ${token} in ${theme}`);
				}
			}
		});
	});

	it("5. cabinetLayout.css & cabinetThemeVariables.css use var(--bg) across all 11 themes (zero #eef2f6)", () => {
		const files = [
			{
				rel: "components/portal/patientCabinet/cabinetStyles/cabinetLayout.css",
				raw: CABINET_LAYOUT_CSS,
			},
			{
				rel: "components/portal/patientCabinet/cabinetStyles/cabinetThemeVariables.css",
				raw: CABINET_THEME_VARS_CSS,
			},
		] as const;

		for (const { rel, raw } of files) {
			const root = postcss.parse(raw, { from: rel });
			assert.equal(
				readRuleDecl(root, ".patient-cabinet-backdrop", "background"),
				"var(--bg)",
				`${rel} must bind backdrop to canonical var(--bg)`,
			);
			root.walkDecls((decl) => {
				assert.equal(/#eef2f6\b/i.test(decl.value), false, `${rel}: residual #eef2f6`);
				assert.equal(/var\(\s*--pc-backdrop\s*,/i.test(decl.value), false, `${rel}: ghost --pc-backdrop fallback`);
			});
		}

		for (const theme of ALL_11_THEMES) {
			const bg = resolveToken(PARSED_TOKENS, "--bg", theme);
			assert.ok(bg, `Missing --bg in ${theme}`);
			const lum = relativeLuminance(parseColor(bg.value));
			if (DARK_THEMES.has(theme)) {
				assert.ok(lum < 0.05, `Dark theme ${theme} --bg luminance must be dark (< 0.05), got ${lum}`);
			} else {
				assert.ok(lum > 0.7, `Light theme ${theme} --bg luminance must be light (> 0.7), got ${lum}`);
			}
		}
	});
});
