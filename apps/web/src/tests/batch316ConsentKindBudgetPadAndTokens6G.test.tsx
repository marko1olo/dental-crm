/**
 * batch316ConsentKindBudgetPadAndTokens6G.test.tsx
 *
 * Runtime + React 19 behavioral + 11-theme token contrast verification for Batch 316:
 * 1. `buildConsentShareLegalCopy` (API SSOT) covers all 15 `consentKindSchema` values with distinct
 *    legal text matching `computeCanonicalConsentHash` & `consentModules/*` without changing the
 *    canonical server hash algorithm.
 * 2. `PublicConsentSignPage` renders server-provided `legalParagraphs` / `agreementText` /
 *    `submitButtonText` / `signedHeading`, uses accurate per-kind fallback text when an older server
 *    omits `legalParagraphs`, hashes the displayed statutory text (never always 1051н for refusal/PD/photo),
 *    and shows a neutral non-misleading fallback for unknown `kind`.
 * 3. `PublicBudgetSignaturePad` removes `bg-slate-50 dark:bg-slate-950`, `text-slate-900 dark:text-white`,
 *    and `bg-rose-500/10`, resolves ink color across all 11 live themes (6 dark + 5 light) via
 *    `--ink` luminance + `data-theme` (zero `.dark`-only blindness), re-syncs ink on `MutationObserver`
 *    attribute changes with `disconnect()` on unmount, and exports print-safe dark strokes (`#0f1e1b`)
 *    even when drawn on dark themes.
 * 4. `publicBudgetClient.normalizePublicBudgetPayload` maps missing/empty `clinicName` to `""`
 *    (zero phantom `"Стоматологическая клиника"`), and `PublicBudgetAcceptedCard` /
 *    `PublicBudgetVerificationCard` handle `clinicName: ""` cleanly.
 * 5. `JawOcclusionPresetCard` and `dentalLabWorkflowEngine` contain zero raw hex / dead token fallbacks,
 *    and every referenced token resolves across `:root` and all 11 themes in `01-tokens.css` + odontogram themes.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildConsentShareLegalCopy } from "../../../api/src/routes/consents/hash.js";
import { consentKindSchema, type ConsentKind } from "../../../api/src/routes/consents/types.js";
import {
	LAB_TECHNOLOGICAL_STAGES,
	LAB_TECHNOLOGICAL_STAGE_ORDER,
} from "../components/lab/dentalLabWorkflowEngine.js";
import { JawOcclusionPresetCard } from "../components/odontogram/JawOcclusionPresetCard.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	PublicBudgetSignaturePad,
	exportSignatureCanvasForPrint,
	resolveSignaturePadInkColor,
} from "../pages/public/PublicBudgetSignaturePad.js";
import { PublicConsentSignPage } from "../pages/public/PublicConsentSignPage.js";
import { PublicBudgetAcceptedCard } from "../pages/public/budgetSign/PublicBudgetAcceptedCard.js";
import { PublicBudgetVerificationCard } from "../pages/public/budgetSign/PublicBudgetVerificationCard.js";
import { normalizePublicBudgetPayload } from "../pages/public/budgetSign/publicBudgetClient.js";
import { ClinicBrandingProvider } from "../providers/ClinicBrandingProvider.js";
import { parseTokensCss, resolveToken } from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const ODONTOGRAM_THEME_RAW = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
].join("\n");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const PARSED_ODONTOGRAM_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${ODONTOGRAM_THEME_RAW}`);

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
const DARK_6_THEMES = new Set<Exclude<ThemeMode, "auto">>([
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
]);

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectElements(
	node: React.ReactNode,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
	out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
	if (node === null || node === undefined || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
		return out;
	}
	if (Array.isArray(node)) {
		for (const child of node) collectElements(child, predicate, out);
		return out;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (predicate(node)) out.push(node);
		collectElements(node.props.children as React.ReactNode, predicate, out);
	}
	return out;
}

function collectText(node: React.ReactNode): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(collectText).join("");
	if (React.isValidElement<Record<string, unknown>>(node)) {
		return collectText(node.props.children as React.ReactNode);
	}
	return "";
}

function parseLum(raw: string): number {
	const value = raw.trim().toLowerCase();
	if (/^#[0-9a-f]{3}$/.test(value)) {
		const r = Number.parseInt(`${value[1]}${value[1]}`, 16) / 255;
		const g = Number.parseInt(`${value[2]}${value[2]}`, 16) / 255;
		const b = Number.parseInt(`${value[3]}${value[3]}`, 16) / 255;
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	if (/^#[0-9a-f]{6}$/.test(value)) {
		const r = Number.parseInt(value.slice(1, 3), 16) / 255;
		const g = Number.parseInt(value.slice(3, 5), 16) / 255;
		const b = Number.parseInt(value.slice(5, 7), 16) / 255;
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	}
	const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
	assert.ok(rgb, `Unparseable color: ${raw}`);
	return 0.2126 * (Number(rgb[1]) / 255) + 0.7152 * (Number(rgb[2]) / 255) + 0.0722 * (Number(rgb[3]) / 255);
}

describe("Batch 316: Consent kind text SSOT, BudgetSignaturePad dark/print ink, publicBudgetClient & tokens (6G)", () => {
	it("1. Server buildConsentShareLegalCopy covers all 15 consentKindSchema values accurately", () => {
		const kinds: readonly ConsentKind[] = consentKindSchema.options;
		assert.equal(kinds.length, 15);

		for (const kind of kinds) {
			const copy = buildConsentShareLegalCopy(kind);
			assert.ok(copy.paragraphs.length >= 2, `${kind} must provide >= 2 legal paragraphs`);
			assert.ok(copy.defaultTitle.trim().length > 5, `${kind} must have a default title`);
			assert.ok(copy.agreementText.trim().length > 10, `${kind} must have agreement text`);
			assert.ok(copy.submitButtonText.trim().length > 5, `${kind} must have submit button text`);
			assert.ok(copy.signedHeading.trim().length > 5, `${kind} must have signed heading`);
			assert.ok(copy.signedDescription.trim().length > 10, `${kind} must have signed description`);
		}

		const refusal = buildConsentShareLegalCopy("medical_intervention_refusal");
		assert.ok(refusal.paragraphs.join(" ").includes("Приложение № 2"));
		assert.ok(refusal.paragraphs.join(" ").includes("ч. 3 ст. 20"));
		assert.equal(refusal.submitButtonText, "Подписать отказ");
		assert.equal(refusal.signedHeading, "Отказ подписан");

		const pd = buildConsentShareLegalCopy("personal_data_processing_consent");
		assert.ok(pd.paragraphs.join(" ").includes("152-ФЗ"));
		assert.equal(pd.paragraphs.join(" ").includes("1051н"), false, "PD consent must not show 1051н text");

		const marketing = buildConsentShareLegalCopy("marketing_communications_consent");
		assert.ok(marketing.paragraphs.join(" ").includes("38-ФЗ"));
		assert.equal(marketing.paragraphs.join(" ").includes("1051н"), false, "Marketing consent must not show 1051н text");

		const dissem = buildConsentShareLegalCopy("personal_data_dissemination_consent");
		assert.ok(dissem.paragraphs.join(" ").includes("ст. 10.1"));
		assert.equal(dissem.paragraphs.join(" ").includes("1051н"), false, "Dissemination consent must not show 1051н text");

		const photo = buildConsentShareLegalCopy("photo_video_consent");
		assert.ok(photo.paragraphs.join(" ").includes("ст. 10.1 ФЗ № 152-ФЗ"));
		assert.equal(photo.paragraphs.join(" ").includes("1051н"), false, "Photo consent must not show 1051н text");

		const anesthesia = buildConsentShareLegalCopy("anesthesia_consent_log");
		assert.ok(anesthesia.paragraphs.join(" ").includes("местную анестезию"));
		assert.equal(anesthesia.paragraphs.join(" ").includes("1051н"), false, "Anesthesia consent must not show 1051н text");

		const minor = buildConsentShareLegalCopy("minor_legal_representative_consent");
		assert.ok(minor.paragraphs.join(" ").includes("законный представитель"));
		assert.equal(minor.paragraphs.join(" ").includes("1051н"), false, "Minor consent must not show 1051н text");

		const proc = buildConsentShareLegalCopy("procedure_specific_consent_packet");
		assert.ok(proc.paragraphs.join(" ").includes("Процедур") || proc.paragraphs.join(" ").includes("приложение"));
	});

	it("2. PublicConsentSignPage renders distinct per-kind copy, prefers server SSOT legalParagraphs, and handles unknown kinds safely", async () => {
		const origFetch = globalThis.fetch;
		try {
			const scenarios: ReadonlyArray<{
				readonly label: string;
				readonly kind: string;
				readonly title: string;
				readonly serverParagraphs?: readonly string[];
				readonly mustInclude: string;
				readonly mustExclude: string;
				readonly expectedSubmit: string;
				readonly expectedSignedHeading: string;
				readonly expectedHashedText: string;
			}> = [
				{
					label: "refusal fallback (no server paragraphs)",
					kind: "medical_intervention_refusal",
					title: "Отказ от удаления",
					mustInclude: "Приложение № 2",
					mustExclude: "на медицинское вмешательство согласен(на)",
					expectedSubmit: "Подписать отказ",
					expectedSignedHeading: "Отказ подписан",
					expectedHashedText: buildConsentShareLegalCopy("medical_intervention_refusal").paragraphs.join(" "),
				},
				{
					label: "personal_data_processing_consent fallback",
					kind: "personal_data_processing_consent",
					title: "Обработка ПДн",
					mustInclude: "152-ФЗ",
					mustExclude: "1051н",
					expectedSubmit: "Подписать согласие",
					expectedSignedHeading: "Согласие подписано",
					expectedHashedText: buildConsentShareLegalCopy("personal_data_processing_consent").paragraphs.join(" "),
				},
				{
					label: "photo_video_consent fallback",
					kind: "photo_video_consent",
					title: "Фотопротокол",
					mustInclude: "рентген-снимки и КЛКТ",
					mustExclude: "1051н",
					expectedSubmit: "Подписать согласие",
					expectedSignedHeading: "Согласие подписано",
					expectedHashedText: buildConsentShareLegalCopy("photo_video_consent").paragraphs.join(" "),
				},
				{
					label: "server SSOT legalParagraphs override",
					kind: "marketing_communications_consent",
					title: "Рассылки клиники",
					serverParagraphs: ["Канонический серверный абзац о рекламных сообщениях по 38-ФЗ."],
					mustInclude: "Канонический серверный абзац о рекламных сообщениях по 38-ФЗ.",
					mustExclude: "1051н",
					expectedSubmit: "Подписать согласие",
					expectedSignedHeading: "Согласие подписано",
					expectedHashedText: "Канонический серверный абзац о рекламных сообщениях по 38-ФЗ.",
				},
				{
					label: "unknown kind neutral fallback",
					kind: "future_unknown_consent_v9",
					title: "Особый документ",
					mustInclude: "обратитесь к администратору клиники",
					mustExclude: "1051н",
					expectedSubmit: "Подписать документ",
					expectedSignedHeading: "Документ подписан",
					expectedHashedText:
						"Для просмотра полного текста этого документа обратитесь к администратору клиники или лечащему врачу перед подписанием.",
				},
			];

			for (const sc of scenarios) {
				const sentBodies: Record<string, unknown>[] = [];
				globalThis.fetch = async (input, init) => {
					const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
					if (url.includes("/api/public/consents/share-info")) {
						return new Response(
							JSON.stringify({
								valid: true,
								patientName: "Пациент Проверка",
								clinicName: "Клиника Тест",
								title: sc.title,
								kind: sc.kind,
								patientId: "01950000-0000-7000-8000-000000000316",
								...(sc.serverParagraphs ? { legalParagraphs: sc.serverParagraphs } : {}),
							}),
							{ status: 200, headers: { "Content-Type": "application/json" } },
						);
					}
					if (url.includes("/api/public/consents/sign")) {
						const parsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
						if (isPlainJsonRecord(parsed)) sentBodies.push(parsed);
						return new Response(JSON.stringify({ success: true }), {
							status: 201,
							headers: { "Content-Type": "application/json" },
						});
					}
					return new Response("Not Found", { status: 404 });
				};

				const runner = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
				runner.render({ token: `tok-${sc.kind}` });
				await runner.flushAll();
				const tree = runner.rerender({ token: `tok-${sc.kind}` });
				const fullText = collectText(tree);

				assert.ok(fullText.includes(sc.mustInclude), `[${sc.label}] missing "${sc.mustInclude}"`);
				assert.equal(fullText.includes(sc.mustExclude), false, `[${sc.label}] leaked "${sc.mustExclude}"`);

				const pad = collectElements(tree, (el) => el.type === PublicBudgetSignaturePad)[0];
				assert.ok(pad, `[${sc.label}] signature pad must render`);
				assert.equal(pad.props.submitButtonText, sc.expectedSubmit, `[${sc.label}] submit button mismatch`);
				assert.equal(
					String(pad.props.agreementText).includes(sc.mustExclude),
					false,
					`[${sc.label}] agreementText leaked "${sc.mustExclude}"`,
				);

				const onSign = pad.props.onSign as (data: { signaturePng: string; signerName: string }) => Promise<void>;
				await onSign({ signaturePng: "data:image/png;base64,AA==", signerName: "Пациент Проверка" });
				await runner.flushAll();
				const signedTree = runner.rerender({ token: `tok-${sc.kind}` });
				assert.ok(
					collectText(signedTree).includes(sc.expectedSignedHeading),
					`[${sc.label}] signed heading mismatch`,
				);

				const body = sentBodies[0];
				assert.ok(body, `[${sc.label}] expected POST /sign body`);
				const expectedHash = sha256Hex(
					JSON.stringify({
						title: sc.title,
						clinic: "Клиника Тест",
						patient: "Пациент Проверка",
						patientId: "01950000-0000-7000-8000-000000000316",
						statutoryText: sc.expectedHashedText,
						signer: "Пациент Проверка",
						token: `tok-${sc.kind}`,
					}),
				);
				assert.equal(body.integrityHash, expectedHash, `[${sc.label}] integrityHash must match displayed text`);
				runner.unmount();
			}
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("3. PublicBudgetSignaturePad uses semantic tokens, reads ink across all 11 themes (no .dark-only bug), observes theme changes, and exports print-safe dark strokes", () => {
		const html = renderToStaticMarkup(
			React.createElement(PublicBudgetSignaturePad, {
				defaultSignerName: "Иванов И.",
				isSubmitting: false,
				error: "Ошибка проверки подписи",
				onSign: () => {},
			}),
		);
		assert.equal(html.includes("bg-slate-50"), false, "Must remove raw bg-slate-50");
		assert.equal(html.includes("dark:bg-slate-950"), false, "Must remove raw dark:bg-slate-950");
		assert.equal(html.includes("text-slate-900"), false, "Must remove raw text-slate-900");
		assert.equal(html.includes("dark:text-white"), false, "Must remove raw dark:text-white");
		assert.equal(html.includes("bg-rose-500/10"), false, "Must remove raw bg-rose-500/10");
		assert.ok(html.includes("bg-[var(--paper-soft)]"), "Canvas container must use var(--paper-soft)");
		assert.ok(html.includes("border-[var(--line)]"), "Canvas container must use var(--line)");
		assert.ok(html.includes("bg-[var(--danger-soft)]"), "Error box must use var(--danger-soft)");
		assert.ok(html.includes("text-[var(--danger)]"), "Error box must use var(--danger)");

		// Theme ink resolution across all 11 themes WITHOUT html.dark class
		const origDocument = (globalThis as { document?: unknown }).document;
		const origWindow = (globalThis as { window?: unknown }).window;
		const origObserver = (globalThis as { MutationObserver?: unknown }).MutationObserver;
		try {
			let currentTheme = "light";
			let currentHasDarkClass = false;
			let capturedFillStyle = "";
			let capturedCompositeOps: string[] = [];
			const fakeExportCtx = {
				clearRect: () => {},
				drawImage: () => {},
				fillRect: () => {},
				set globalCompositeOperation(val: string) {
					capturedCompositeOps.push(val);
				},
				set fillStyle(val: string) {
					capturedFillStyle = val;
				},
			};
			const fakeRoot = Object.assign(Object.create(null), {
				getAttribute: (name: string) => (name === "data-theme" ? currentTheme : null),
				classList: { contains: (cls: string) => cls === "dark" && currentHasDarkClass },
			});
			const makeFakeCanvas = (width: number, height: number, dataUrl: () => string) =>
				Object.assign(Object.create(null), {
					width,
					height,
					getContext: () => fakeExportCtx,
					toDataURL: dataUrl,
				});
			let observedOptions: MutationObserverInit | undefined;
			let disconnectCount = 0;

			(globalThis as { document: unknown }).document = {
				documentElement: fakeRoot,
				createElement: (tag: string) => {
					if (tag === "canvas") {
						return makeFakeCanvas(0, 0, () => `data:image/png;base64,INK_${capturedFillStyle}`);
					}
					return {};
				},
			};
			(globalThis as { window: unknown }).window = {
				devicePixelRatio: 1,
				addEventListener: () => {},
				removeEventListener: () => {},
				matchMedia: () => ({ matches: false }),
				getComputedStyle: () => ({
					getPropertyValue: (prop: string) => {
						const tok = resolveToken(PARSED_TOKENS, prop, currentTheme as Exclude<ThemeMode, "auto">);
						return tok?.value ?? "";
					},
				}),
			};
			(globalThis as { MutationObserver: unknown }).MutationObserver = class FakeMutationObserver {
				observe(_target: unknown, options?: MutationObserverInit) {
					observedOptions = options;
				}
				disconnect() {
					disconnectCount += 1;
				}
			};

			for (const theme of ALL_11_THEMES) {
				currentTheme = theme;
				currentHasDarkClass = false; // Simulate theme switch via data-theme alone
				const ink = resolveSignaturePadInkColor(fakeRoot);
				const bg = resolveToken(PARSED_TOKENS, "--paper-soft", theme)?.value ?? "";
				const inkLum = parseLum(ink);
				const bgLum = parseLum(bg);
				assert.ok(
					Math.abs(inkLum - bgLum) >= 0.4,
					`Theme ${theme}: ink ${ink} (${inkLum.toFixed(2)}) too close to bg ${bg} (${bgLum.toFixed(2)})`,
				);
				if (DARK_6_THEMES.has(theme)) {
					assert.ok(inkLum > 0.5, `Dark theme ${theme} must use light ink, got ${ink}`);
				} else {
					assert.ok(inkLum < 0.3, `Light theme ${theme} must use dark ink, got ${ink}`);
				}
			}

			// Verify fallback path when getComputedStyle returns empty (e.g. cold theme switch before style flush)
			const origGetComputedStyle = (globalThis.window as { getComputedStyle: unknown }).getComputedStyle;
			(globalThis.window as { getComputedStyle: unknown }).getComputedStyle = () => ({
				getPropertyValue: () => "",
			});
			try {
				for (const darkTheme of DARK_6_THEMES) {
					currentTheme = darkTheme;
					currentHasDarkClass = false;
					assert.equal(
						resolveSignaturePadInkColor(fakeRoot),
						"#e9f2ef",
						`Fallback dark theme ${darkTheme} without computed style must return light ink`,
					);
				}
				currentTheme = "light";
				currentHasDarkClass = false;
				assert.equal(resolveSignaturePadInkColor(fakeRoot), "#0f1e1b");
			} finally {
				(globalThis.window as { getComputedStyle: unknown }).getComputedStyle = origGetComputedStyle;
			}

			// Verify print export recolors light dark-theme strokes to print-safe dark ink (#0f1e1b)
			const fakeSourceCanvas = makeFakeCanvas(360, 155, () => "data:image/png;base64,RAW_WHITE_STROKE");
			const exported = exportSignatureCanvasForPrint(fakeSourceCanvas);
			assert.equal(capturedCompositeOps.includes("source-in"), true, "Export must recolor alpha mask via source-in");
			assert.equal(capturedCompositeOps.at(-1), "source-over", "Export must restore composite op");
			assert.equal(capturedFillStyle, "#0f1e1b", "Export must bake dark print-safe ink");
			assert.equal(exported, "data:image/png;base64,INK_#0f1e1b");

			// Verify MutationObserver watches ["data-theme", "class"] and disconnects on unmount
			const runner = createHookRunner(() =>
				PublicBudgetSignaturePad({
					defaultSignerName: "Тест",
					isSubmitting: false,
					onSign: () => {},
				}),
			);
			runner.render();
			assert.equal(observedOptions?.attributes, true);
			assert.deepEqual(observedOptions?.attributeFilter, ["data-theme", "class"]);
			runner.unmount();
			assert.equal(disconnectCount, 1, "MutationObserver must disconnect on unmount");
		} finally {
			(globalThis as { document?: unknown }).document = origDocument;
			(globalThis as { window?: unknown }).window = origWindow;
			(globalThis as { MutationObserver?: unknown }).MutationObserver = origObserver;
		}
	});

	it("4. publicBudgetClient returns empty clinicName instead of phantom string, and budget cards hide it cleanly", () => {
		const payloadEmpty = normalizePublicBudgetPayload({
			token: "pbt_test_empty",
			status: "sent",
			requiresVerification: true,
			isVerified: false,
		});
		assert.ok(payloadEmpty);
		assert.equal(payloadEmpty.clinicName, "", "Missing clinicName must normalize to empty string");
		assert.equal(payloadEmpty.branding?.clinicName, "", "Branding clinicName must stay empty string");

		const verifyHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{ initialBranding: payloadEmpty.branding, mode: "standalone", scopeToContainer: true },
				React.createElement(PublicBudgetVerificationCard, {
					budget: payloadEmpty,
					codeInput: "",
					onCodeInputChange: () => {},
					isVerifying: false,
					verifyError: null,
					onSubmit: () => {},
				}),
			),
		);
		assert.equal(verifyHtml.includes("Стоматологическая клиника"), false);
		assert.equal(verifyHtml.includes("<h1"), false, "Empty clinicName must omit <h1> cleanly");

		const acceptedHtml = renderToStaticMarkup(
			React.createElement(
				ClinicBrandingProvider,
				{ initialBranding: payloadEmpty.branding, mode: "standalone", scopeToContainer: true },
				React.createElement(PublicBudgetAcceptedCard, {
					budget: { ...payloadEmpty, status: "accepted" },
					selectedNetTotalKopecks: 150000,
					onPrint: () => {},
				}),
			),
		);
		assert.equal(acceptedHtml.includes("Стоматологическая клиника"), false);
		assert.ok(acceptedHtml.includes("Клиника получила ваше подтверждение"));
	});

	it("5. JawOcclusionPresetCard & dentalLabWorkflowEngine remove raw hex fallbacks and bind valid 11-theme tokens", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(JawOcclusionPresetCard, {
				preset: {
					id: "class-ii",
					titleRu: "Дистальный прикус",
					descriptionRu: "Смещение нижней челюсти кзади",
					target: "C",
					mkb10Code: "K07.2",
					isNorm: false,
				},
				isSelected: false,
				onSelect: () => {},
			}),
		);
		assert.equal(/var\(\s*--odontogram-[\w-]+\s*,/.test(cardHtml), false, "JawOcclusionPresetCard must drop dead fallbacks");
		assert.equal(/#[0-9a-f]{3,8}\b/i.test(cardHtml), false, "JawOcclusionPresetCard must drop raw hex literals");
		for (const tok of [
			"--odontogram-paper",
			"--odontogram-surface-hover",
			"--odontogram-border-subtle",
			"--odontogram-border",
			"--odontogram-ink",
			"--odontogram-surface",
			"--odontogram-ink-muted",
		]) {
			assert.ok(cardHtml.includes(`var(${tok})`), `Missing var(${tok}) in JawOcclusionPresetCard`);
			assert.ok(resolveToken(PARSED_ODONTOGRAM_TOKENS, tok, null), `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_ODONTOGRAM_TOKENS, tok, theme), `Missing ${tok} in ${theme}`);
			}
		}

		for (const stageId of LAB_TECHNOLOGICAL_STAGE_ORDER) {
			const stage = LAB_TECHNOLOGICAL_STAGES[stageId];
			assert.ok(stage, `Missing stage ${stageId}`);
			assert.equal(/var\(\s*--[\w-]+\s*,/.test(stage.colorToken), false, `${stageId}.colorToken has fallback`);
			assert.equal(/#[0-9a-f]{3,8}\b/i.test(stage.colorToken), false, `${stageId}.colorToken has raw hex`);
			const tokName = /^var\((--[\w-]+)\)$/.exec(stage.colorToken)?.[1];
			assert.ok(tokName, `${stageId}.colorToken must be bare var(--...)`);
			assert.ok(resolveToken(PARSED_TOKENS, tokName, null), `${tokName} missing on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tokName, theme), `${tokName} missing in ${theme}`);
			}
		}
	});
});
