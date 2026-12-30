/**
 * batch99PortalMiniAppPrintHexWcag6G.test.tsx
 *
 * Comprehensive behavioral, PostCSS AST, 11-theme + OLED WCAG 2.1 AA, A4 print-hex,
 * canvas signer strokeStyle, touch-target, and SSR render suite for Batch 99:
 * 1. PostCSS AST over ALL CSS in telegramMiniAppStyles/, selfCheckinStyles/, cabinetStyles/
 *    and patientOdontogramStyles.ts: zero bare foreground var(--primary|--teal|--pc-primary|--tg-accent),
 *    zero #0d9488/#2dd4bf/#1e293b/#334155/#0f172a leaks, zero gradients on controls/avatars,
 *    >=44px touch targets and safe-area-inset-bottom + overflow-x: clip on sheets/quadrants.
 * 2. Mathematical WCAG 2.1 AA (>=4.5:1) across ALL 11 themes + OLED for --tg-* and --pc-* tokens,
 *    confirming zero prefers-color-scheme: light / bare html.dark clobbers and proving legacy
 *    bare --primary (dark) and #0d9488 (white A4) fail AA.
 * 3. A4 print CSS & HTML generators (surgicalOperationProtocol/css.ts, blankContractStyles.ts,
 *    useCanvasSigner.ts, and all 9 portal A4 print generators): zero #0d9488, #0f766e >= 4.5:1
 *    on white paper and #f0fdfa, preserving white-paper A4 layout.
 * 4. Real SSR renderToStaticMarkup across portal cabinet, self-checkin, and Telegram Mini App
 *    components: zero primary/teal text leaks, zero bg tint leaks, zero slate/teal Tailwind leaks,
 *    zero cartoon emojis, zero ellipses in visible buttons/labels/placeholders, zero phantom/reg leaks,
 *    proper Russian tooth plurals, data-preserve-white on QR, and distinct useId() SVG gradients.
 * 5. Direct runtime checks for patientGuaranteesAndStandards and buildSelfCheckinTouchSignatureSvg.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React, { createElement } from "react";
globalThis.React = React;
import { renderToStaticMarkup } from "react-dom/server";
import postcss, { type Root } from "postcss";
import { getBlankPrintStyles } from "../components/documents/paidContract/blankContractStyles";
import { useCanvasSigner } from "../components/documents/studio/useCanvasSigner";
import { SURGICAL_OPERATION_PROTOCOL_CSS } from "../components/documents/surgicalOperationProtocol/css";
import { generateSurgicalOperationProtocolHtml } from "../components/documents/surgicalOperationProtocol/renderProtocol";
import { generateCompletedWorksActHtml } from "../components/portal/patientCabinet/documents/documentsCompletedWorksAct";
import { generateConsentPrintHtml } from "../components/portal/patientCabinet/documents/documentsConsentPrint";
import { generateDetailedReceiptHtml } from "../components/portal/patientCabinet/documents/documentsDetailedReceipt";
import { generateDocumentSnapshotHtml } from "../components/portal/patientCabinet/documents/documentsSnapshotPrint";
import { PatientCabinetMobileNav } from "../components/portal/patientCabinet/modal/PatientCabinetMobileNav";
import { DEMO_PATIENT_CABINET } from "../components/portal/patientCabinet/patientCabinetPresets";
import { generateCareMemo } from "../components/portal/patientCabinet/patientCareInstructionsEngine";
import { generatePaymentInvoiceHtml } from "../components/portal/patientCabinet/patientInvoiceDocuments";
import { generateMedicalCardExtractHtml } from "../components/portal/patientCabinet/patientMedicalCardExtractDocuments";
import { generatePrescription107PrintHtml } from "../components/portal/patientCabinet/patientPrescriptionDocuments";
import { generateTreatmentPlanEstimateHtml } from "../components/portal/patientCabinet/patientTreatmentPlanDocuments";
import { PatientToothDetailBox } from "../components/portal/patientCabinet/PatientToothDetailBox";
import { AppointmentsTab } from "../components/portal/patientCabinet/tabs/AppointmentsTab";
import { DocumentsClinicalDocsSection } from "../components/portal/patientCabinet/tabs/documents/DocumentsClinicalDocsSection";
import { DocumentsPrescriptionsSection } from "../components/portal/patientCabinet/tabs/documents/DocumentsPrescriptionsSection";
import { FamilyMemberCard } from "../components/portal/patientCabinet/tabs/family/FamilyMemberCard";
import { FamilySummaryBanner } from "../components/portal/patientCabinet/tabs/family/FamilySummaryBanner";
import {
	CLINIC_GUARANTEE_ITEMS,
	PATIENT_COMFORT_STANDARDS,
} from "../components/portal/patientGuaranteesAndStandards";
import { PatientHealthIndexCard } from "../components/portal/patientOdontogram/PatientHealthIndexCard";
import { PATIENT_ODONTOGRAM_CSS } from "../components/portal/patientOdontogram/patientOdontogramStyles";
import { PatientStatusFilterBar } from "../components/portal/patientOdontogram/PatientStatusFilterBar";
import { MobileCheckinAppointmentCard } from "../components/portal/selfCheckin/MobileCheckinAppointmentCard";
import { SelfCheckinConsentsSection, DEFAULT_CONSENTS } from "../components/portal/selfCheckin/SelfCheckinConsentsSection";
import { SelfCheckinExpressCard } from "../components/portal/selfCheckin/SelfCheckinExpressCard";
import { SelfCheckinKioskModeTiles } from "../components/portal/selfCheckin/SelfCheckinKioskModeTiles";
import { SelfCheckinOptionalDocs } from "../components/portal/selfCheckin/SelfCheckinOptionalDocs";
import { SelfCheckinSignatureCanvas } from "../components/portal/selfCheckin/SelfCheckinSignatureCanvas";
import { SelfCheckinSomaticSection } from "../components/portal/selfCheckin/SelfCheckinSomaticSection";
import { SelfCheckinTicketSection } from "../components/portal/selfCheckin/SelfCheckinTicketSection";
import { SelfCheckinWelcomeCard } from "../components/portal/selfCheckin/SelfCheckinWelcomeCard";
import { buildSelfCheckinTouchSignatureSvg } from "../components/portal/selfCheckin/SelfCheckinSignatureCanvas";
import { CabinetAppointmentsTab } from "../components/portal/telegramMiniApp/cabinet/CabinetAppointmentsTab";
import { CabinetFinanceTab } from "../components/portal/telegramMiniApp/cabinet/CabinetFinanceTab";
import { CabinetHeader } from "../components/portal/telegramMiniApp/cabinet/CabinetHeader";
import { CabinetImagingTab } from "../components/portal/telegramMiniApp/cabinet/CabinetImagingTab";
import { CabinetTaxSheet } from "../components/portal/telegramMiniApp/cabinet/CabinetTaxSheet";
import { CabinetTaxTab } from "../components/portal/telegramMiniApp/cabinet/CabinetTaxTab";
import { CabinetTreatmentPlansTab } from "../components/portal/telegramMiniApp/cabinet/CabinetTreatmentPlansTab";
import { DEMO_IMAGING_SCANS } from "../components/portal/telegramMiniApp/cabinet/types";
import { TelegramEmrTab } from "../components/portal/telegramMiniApp/TelegramEmrTab";
import { TelegramMiniAppBooking } from "../components/portal/telegramMiniApp/TelegramMiniAppBooking";
import { TelegramMiniAppTopHeader } from "../components/portal/telegramMiniApp/TelegramMiniAppTopHeader";
import { ToothPickerArchView } from "../components/portal/telegramMiniApp/toothPicker/ToothPickerArchView";
import { ToothPickerBottomSheet } from "../components/portal/telegramMiniApp/toothPicker/ToothPickerBottomSheet";
import { ToothPickerComplaintsSummary } from "../components/portal/telegramMiniApp/toothPicker/ToothPickerComplaintsSummary";
import { ToothPickerQuadrantView } from "../components/portal/telegramMiniApp/toothPicker/ToothPickerQuadrantView";
import {
	TOOTH_COMPLAINT_CATALOG,
	type ToothComplaint,
} from "../components/portal/telegramMiniApp/toothPicker/toothPickerTypes";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES = [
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
] as const;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set([
	"color",
	"fill",
	"stroke",
	"caret-color",
	"text-decoration-color",
]);

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function parseCssDir(relDir: string): Array<readonly [string, Root]> {
	const absDir = path.join(WEB_SRC, relDir);
	return readdirSync(absDir)
		.filter((name) => name.endsWith(".css"))
		.sort()
		.map((name) => [name, postcss.parse(readFileSync(path.join(absDir, name), "utf8"), { from: name })]);
}

function extractInlineStyleBlock(html: string): string {
	return [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? "").join("\n");
}

function collectStyleDeclarations(root: Root, selectorMatch: (sel: string) => boolean, prop: string): string[] {
	const values: string[] = [];
	root.walkRules((rule) => {
		const sels = rule.selector.split(",").map((s) => s.replace(/\s+/g, " ").trim());
		if (!sels.some(selectorMatch)) return;
		rule.walkDecls(prop, (decl) => {
			values.push(decl.value.trim());
		});
	});
	return values;
}

describe("Batch99: Portal, Patient Cabinet, Telegram Mini App, Self-Checkin & A4 Print-Hex WCAG AA", () => {
	it("1. PostCSS AST verifies all portal CSS suites have zero bare foreground tokens, zero legacy hexes, and >=44px TG touch targets", () => {
		const suites = [
			["cabinetStyles", parseCssDir("components/portal/patientCabinet/cabinetStyles")],
			["selfCheckinStyles", parseCssDir("components/portal/selfCheckin/selfCheckinStyles")],
			["telegramMiniAppStyles", parseCssDir("components/portal/telegramMiniApp/telegramMiniAppStyles")],
			["patientOdontogramStyles", [["patientOdontogramStyles.ts", postcss.parse(PATIENT_ODONTOGRAM_CSS)] as const]],
		] as const;

		const violations: string[] = [];
		const bareFgRe = /^var\(\s*--(primary|teal|pc-primary|tg-accent)(?:\s*,|\s*\))/;
		const forbiddenHexRe = /#(0d9488|2dd4bf|1e293b|334155|0f172a)\b/i;

		for (const [suiteName, entries] of suites) {
			for (const [file, root] of entries) {
				root.walkDecls((decl) => {
					const prop = decl.prop.trim().toLowerCase();
					const val = decl.value.trim();
					const loc = `${suiteName}/${file}:${decl.source?.start?.line ?? 0} ${prop}: ${val}`;
					if (forbiddenHexRe.test(val)) {
						violations.push(`FORBIDDEN_HEX ${loc}`);
					}
					if (TEXT_COLOR_PROPS.has(prop) && bareFgRe.test(val)) {
						violations.push(`BARE_TEXT_TOKEN ${loc}`);
					}
					if (suiteName === "telegramMiniAppStyles" && prop === "background" && val.includes("linear-gradient(")) {
						const sel = decl.parent && "selector" in decl.parent ? decl.parent.selector : "";
						if (/\.(tg-book-accent-btn|tg-doctor-circle|tg-app-logo|tg-doctor-avatar)\b/.test(sel)) {
							violations.push(`CONTROL_GRADIENT ${loc}`);
						}
					}
				});
			}
		}
		assert.deepEqual(violations, [], `Portal CSS AST violations:\n${violations.join("\n")}`);

		// Verify Telegram Mini App touch targets >= 44px and Bottom Sheet safe-area/overflow guards
		const tgFiles = new Map(parseCssDir("components/portal/telegramMiniApp/telegramMiniAppStyles"));
		const touchChecks: Array<readonly [string, string, number]> = [
			["telegramMiniAppToothPicker.css", ".tg-quadrant-tab", 44],
			["telegramMiniAppToothPicker.css", ".tg-tooth-cell", 44],
			["telegramMiniAppCabinet.css", ".tg-segment-btn", 44],
			["telegramMiniAppViewer.css", ".tg-viewer-tool-btn", 44],
			["telegramMiniAppBottomNav.css", ".tg-nav-btn", 44],
			["telegramMiniAppAppointmentDetails.css", ".tg-book-accent-btn", 44],
			["telegramMiniAppFinance.css", ".tg-chip-selector-btn", 44],
			["telegramMiniAppCalendar.css", ".tg-day-btn", 44],
			["telegramMiniAppCalendar.css", ".tg-slot-btn", 44],
		];
		for (const [file, sel, minPx] of touchChecks) {
			const ast = tgFiles.get(file);
			assert.ok(ast, `Missing ${file}`);
			const heights = collectStyleDeclarations(ast, (s) => s === sel || s.endsWith(` ${sel}`), "min-height");
			assert.ok(heights.length > 0, `Expected min-height on ${sel} in ${file}`);
			for (const h of heights) {
				const parsed = Number.parseFloat(h);
				assert.ok(Number.isFinite(parsed) && parsed >= minPx, `${file} ${sel} min-height=${h} < ${minPx}px`);
			}
		}

		const sheetAst = tgFiles.get("telegramMiniAppComplaintSheet.css");
		assert.ok(sheetAst);
		const sheetPadding = collectStyleDeclarations(sheetAst, (s) => s === ".tg-bottom-sheet", "padding");
		assert.ok(sheetPadding.some((p) => p.includes("safe-area-inset-bottom")), ".tg-bottom-sheet must reserve safe-area-inset-bottom");
		const sheetOverflowX = collectStyleDeclarations(sheetAst, (s) => s === ".tg-bottom-sheet", "overflow-x");
		assert.ok(sheetOverflowX.includes("clip"), ".tg-bottom-sheet must set overflow-x: clip");
		const sheetMaxH = collectStyleDeclarations(sheetAst, (s) => s === ".tg-bottom-sheet", "max-height");
		assert.ok(sheetMaxH.includes("88dvh"), ".tg-bottom-sheet must cap max-height at 88dvh");

		const quadrantAst = tgFiles.get("telegramMiniAppToothPicker.css");
		assert.ok(quadrantAst);
		assert.ok(
			collectStyleDeclarations(quadrantAst, (s) => s === ".tg-quadrant-card", "overflow-x").includes("clip"),
			".tg-quadrant-card must set overflow-x: clip",
		);
	});

	it("2. Telegram Mini App & token pairs pass mathematical WCAG 2.1 AA >=4.5:1 across all 11 themes + OLED", () => {
		const tgTokensCss = readFileSync(
			path.join(WEB_SRC, "components/portal/telegramMiniApp/telegramMiniAppStyles/telegramMiniAppThemeTokens.css"),
			"utf8",
		);
		const tgTokensAst = postcss.parse(tgTokensCss, { from: "telegramMiniAppThemeTokens.css" });

		// No prefers-color-scheme: light clobber and no bare html.dark clobber
		const clobbers: string[] = [];
		tgTokensAst.walkAtRules("media", (at) => {
			if (at.params.includes("prefers-color-scheme")) clobbers.push(`@media ${at.params}`);
		});
		tgTokensAst.walkRules((rule) => {
			if (rule.selector.split(",").some((s) => s.trim() === "html.dark")) {
				clobbers.push(`unscoped html.dark: ${rule.selector}`);
			}
		});
		assert.deepEqual(clobbers, [], `telegramMiniAppThemeTokens.css must not clobber themed dark modes: ${clobbers.join("; ")}`);

		// Confirm --tg-accent-fg resolves to var(--primary-text) and --tg-accent stays var(--primary)
		const rootVars = new Map<string, string>();
		tgTokensAst.walkRules((rule) => {
			if (rule.selector.trim() !== ":root") return;
			rule.walkDecls((d) => rootVars.set(d.prop.trim(), d.value.trim()));
		});
		assert.equal(rootVars.get("--tg-accent-fg"), "var(--primary-text)");
		assert.equal(rootVars.get("--tg-accent"), "var(--primary)");

		for (const theme of ALL_11_THEMES) {
			const paper = resolveColor("--paper", theme);
			const paperSoft = resolveColor("--paper-soft", theme);
			const bg = resolveColor("--bg", theme);
			const ink = resolveColor("--ink", theme);
			const muted = resolveColor("--muted", theme);
			const primary = resolveColor("--primary", theme);
			const primaryFg = resolveColor("--primary-fg", theme);
			const primaryText = resolveColor("--primary-text", theme);
			const tealSoftRaw = resolveColor("--teal-soft", theme);
			const tealSurfaceRaw = resolveColor("--teal-surface", theme);
			const tealSoft = tealSoftRaw[3] < 1 ? alphaOver(tealSoftRaw, paper) : tealSoftRaw;
			const tealSurface = tealSurfaceRaw[3] < 1 ? alphaOver(tealSurfaceRaw, paper) : tealSurfaceRaw;

			const checks: Array<readonly [string, Rgba, Rgba]> = [
				["--primary-text on --paper", primaryText, paper],
				["--primary-text on --paper-soft", primaryText, paperSoft],
				["--primary-text on --bg", primaryText, bg],
				["--primary-text on --teal-soft", primaryText, tealSoft],
				["--primary-text on --teal-surface", primaryText, tealSurface],
				["--ink on --paper", ink, paper],
				["--ink on --paper-soft", ink, paperSoft],
				["--muted on --paper", muted, paper],
				["--primary-fg on --primary", primaryFg, primary],
			];
			for (const [label, fg, surf] of checks) {
				const ratio = contrastRatio(fg, surf);
				assert.ok(ratio >= 4.5, `${theme}: ${label} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}

			for (const sem of ["ok", "warn", "bad"] as const) {
				const fg = resolveColor(`--${sem}-fg`, theme);
				const bgRaw = resolveColor(`--${sem}-bg`, theme);
				const composed = bgRaw[3] < 1 ? alphaOver(bgRaw, paper) : bgRaw;
				const ratio = contrastRatio(fg, composed);
				assert.ok(ratio >= 4.5, `${theme}: --${sem}-fg on --${sem}-bg = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// Negative regression proof: bare --primary fails on all 6 dark themes, and #0d9488 fails on white paper
		for (const darkTheme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveColor("--primary", darkTheme), resolveColor("--paper", darkTheme)) < 4.5,
				`Expected bare --primary to fail AA in ${darkTheme}`,
			);
		}
		assert.ok(contrastRatio(parseColor("#0d9488"), parseColor("#ffffff")) < 4.5);
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#ffffff")) >= 4.5);
	});

	it("3. A4 print CSS/HTML generators and useCanvasSigner replace #0d9488 with WCAG AA #0f766e while keeping black-on-white A4", () => {
		const surgAst = postcss.parse(SURGICAL_OPERATION_PROTOCOL_CSS);
		const blankAst = postcss.parse(getBlankPrintStyles());
		for (const [name, ast] of [
			["SURGICAL_OPERATION_PROTOCOL_CSS", surgAst],
			["getBlankPrintStyles", blankAst],
		] as const) {
			ast.walkDecls((decl) => {
				assert.equal(decl.value.toLowerCase().includes("#0d9488"), false, `${name} leaked #0d9488 at ${decl.prop}: ${decl.value}`);
			});
			const bodyBg = collectStyleDeclarations(ast, (s) => s === "body", "background");
			assert.ok(bodyBg.includes("#ffffff"), `${name} must preserve white A4 background`);
		}
		assert.equal(collectStyleDeclarations(surgAst, (s) => s === ".section-title", "color")[0], "#0f766e");
		assert.equal(collectStyleDeclarations(surgAst, (s) => s === ".stamp-signed", "color")[0], "#0f766e");
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#ffffff")) >= 5.4);
		assert.ok(contrastRatio(parseColor("#134e4a"), parseColor("#f0fdfa")) >= 4.5);

		// Execute real useCanvasSigner hook draw path via SSR wrapper to verify strokeStyle === "#0f766e"
		let capturedApi: ReturnType<typeof useCanvasSigner> | null = null;
		const Harness: React.FC = () => {
			capturedApi = useCanvasSigner();
			return null;
		};
		renderToStaticMarkup(createElement(Harness));
		assert.ok(capturedApi, "useCanvasSigner must initialize");
		const api = capturedApi as ReturnType<typeof useCanvasSigner>;
		const fakeCtx = {
			lineWidth: 0,
			lineCap: "",
			lineJoin: "",
			strokeStyle: "",
			beginPath: () => {},
			moveTo: () => {},
			lineTo: () => {},
			stroke: () => {},
			setTransform: () => {},
			clearRect: () => {},
		};
		const fakeCanvas = {
			width: 320,
			height: 90,
			getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 90 }),
			getContext: () => fakeCtx,
		};
		(api.canvasRef as { current: unknown }).current = fakeCanvas;
		api.startDrawing({ clientX: 10, clientY: 10 } as React.MouseEvent<HTMLCanvasElement>);
		api.draw({ clientX: 40, clientY: 30 } as React.MouseEvent<HTMLCanvasElement>);
		assert.equal(fakeCtx.strokeStyle, "#0f766e");
		assert.ok(contrastRatio(parseColor(fakeCtx.strokeStyle), parseColor("#ffffff")) >= 5.4);

		// Render all 9 portal A4 print HTML generators + surgical protocol HTML
		const sampleData = DEMO_PATIENT_CABINET;
		const sampleInvoice = sampleData.invoices[0];
		const sampleConsent = sampleData.consents[0];
		const samplePlan = sampleData.treatmentPlans[0];
		const sampleDoc = {
			id: "doc-1",
			kind: "medical_card_extract_043",
			title: "Выписка из медкарты",
			dateIso: "2026-12-10",
			status: "issued" as const,
			sha256: "abc123",
		};
		const sampleRx = {
			id: "rx-1",
			medicationName: "Амоксициллин",
			dosageRu: "500 мг",
			instructionRu: "По 1 капсуле 3 раза в день после еды",
			durationRu: "5 дней",
			validityDays: 60,
			dateIso: "2026-12-10",
			doctorName: "Врач Тестов",
		};
		assert.ok(sampleInvoice && sampleConsent && samplePlan);
		const careMemo = generateCareMemo({
			patientName: "Тестов Иван",
			clinicName: "Тестовая клиника",
			procedureName: "Лечение кариеса",
			toothFdi: "36",
			doctorName: "Врач Тестов",
		});

		const printDocs: Array<readonly [string, string]> = [
			["surgicalOperationProtocol", generateSurgicalOperationProtocolHtml({
				patient: { fullName: "Тестов Иван", cardNumber: "МК-1" },
				doctorName: "Врач Тестов",
				operationTitle: "Имплантация",
				toothNumbers: [36],
				clinicName: "Тестовая клиника",
				isSigned: true,
			})],
			["completedWorksAct", generateCompletedWorksActHtml(sampleInvoice, sampleData)],
			["consentPrint", generateConsentPrintHtml({ ...sampleConsent, status: "signed" }, sampleData)],
			["detailedReceipt", generateDetailedReceiptHtml(sampleInvoice, sampleData)],
			["snapshotPrint", generateDocumentSnapshotHtml({ ...sampleDoc, kind: "contract" }, sampleData)],
			["careMemoPrint", careMemo.printHtml],
			["paymentInvoice", generatePaymentInvoiceHtml(sampleInvoice, sampleData)],
			["medicalCardExtract", generateMedicalCardExtractHtml(sampleDoc, sampleData)],
			["prescription107", generatePrescription107PrintHtml(sampleRx, sampleData)],
			["treatmentPlanEstimate", generateTreatmentPlanEstimateHtml(samplePlan, sampleData)],
		];

		for (const [label, html] of printDocs) {
			assert.equal(html.toLowerCase().includes("#0d9488"), false, `${label} leaked low-contrast #0d9488`);
			assert.equal(html.includes("#0f766e"), true, `${label} must emit AA-compliant #0f766e`);
			const styleAst = postcss.parse(extractInlineStyleBlock(html));
			styleAst.walkDecls((d) => {
				if (d.prop === "color" && d.value.trim().toLowerCase() === "#0d9488") {
					assert.fail(`${label} style block leaked color: #0d9488`);
				}
			});
		}
	});

	it("4. Real SSR renders across portal, self-checkin, and Telegram Mini App are WCAG-clean, emoji-free, and ellipsis-free", () => {
		const noop = () => {};
		const complaints: ToothComplaint[] = [
			{
				toothNumber: 16,
				complaintType: "acute_throbbing",
				symptomLabel: "Острая пульсирующая боль",
				painLevel: 5,
				cito: true,
			},
		];
		const baseTooth = {
			fdiCode: "16",
			status: "healthy" as const,
			humanNameRu: "Первый моляр №16",
			clinicalStateRu: "Здоров",
		};
		const baseHealth = {
			totalTeeth: 32,
			healthyCount: 28,
			inTreatmentCount: 2,
			needsTreatmentCount: 1,
			missingOrImplantCount: 1,
			sanitationPercent: 88,
			badgeStatus: "good" as const,
			statusLabelRu: "Хорошо",
			formattedIndexRu: "28 здоровых",
			encouragingNoteRu: "Продолжайте профилактические осмотры",
		};
		const sampleAppointment = DEMO_PATIENT_CABINET.appointments[0];
		const sampleMember = {
			id: "fam-1",
			fullName: "Тестова Анна",
			relationshipRu: "Супруга",
			birthDate: "1992-05-01",
			allowSpendFromFamilyBalance: true,
			allowBooking: true,
			personalBalanceRub: 1000,
			bonusBalance: 200,
		};
		assert.ok(sampleAppointment);

		const renders: Array<readonly [string, string]> = [
			["PatientCabinetMobileNav", renderToStaticMarkup(createElement(PatientCabinetMobileNav, { activeTab: "overview", onSelectTab: noop }))],
			["AppointmentsTab", renderToStaticMarkup(createElement(AppointmentsTab, { data: DEMO_PATIENT_CABINET, onOpenBooking: noop }))],
			["DocumentsPrescriptionsSection", renderToStaticMarkup(createElement(DocumentsPrescriptionsSection, {
				prescriptions: [{ id: "rx-1", medicationName: "Ибупрофен", dosageRu: "400 мг", instructionRu: "После еды", durationRu: "3 дня", validityDays: 60, dateIso: "2026-12-01", doctorName: "Врач Тестов" }],
				data: DEMO_PATIENT_CABINET,
				onShowToast: noop,
			}))],
			["DocumentsClinicalDocsSection", renderToStaticMarkup(createElement(DocumentsClinicalDocsSection, {
				documents: [{ id: "doc-1", kind: "medical_card_extract_043", title: "Выписка", dateIso: "2026-12-01", status: "issued" }],
				data: DEMO_PATIENT_CABINET,
				onShowToast: noop,
			}))],
			["FamilySummaryBanner", renderToStaticMarkup(createElement(FamilySummaryBanner, { membersCount: 3, familyBalance: 10000, familyBonusPool: 500 }))],
			["FamilyMemberCard", renderToStaticMarkup(createElement(FamilyMemberCard, { member: sampleMember, onToggleBalancePermission: noop }))],
			["PatientStatusFilterBar", renderToStaticMarkup(createElement(PatientStatusFilterBar, { statusFilter: "all", onStatusFilterChange: noop, healthIndex: baseHealth }))],
			["PatientHealthIndexCard_32", renderToStaticMarkup(createElement(PatientHealthIndexCard, { healthIndex: baseHealth }))],
			["PatientHealthIndexCard_1", renderToStaticMarkup(createElement(PatientHealthIndexCard, { healthIndex: { ...baseHealth, totalTeeth: 1 } }))],
			["PatientHealthIndexCard_5", renderToStaticMarkup(createElement(PatientHealthIndexCard, { healthIndex: { ...baseHealth, totalTeeth: 5 } }))],
			["PatientToothDetailBox", renderToStaticMarkup(createElement(PatientToothDetailBox, { selectedTooth: { ...baseTooth, procedureDescriptionRu: "Пломба" }, onClose: noop }))],
			["MobileCheckinAppointmentCard", renderToStaticMarkup(createElement(MobileCheckinAppointmentCard, { patientName: "Тестов", appointmentTime: "10:00", doctorName: "Врач", queueTicket: "А-1", statusBadge: "Готов" }))],
			["SelfCheckinConsentsSection", renderToStaticMarkup(createElement(SelfCheckinConsentsSection, {
				consents: DEFAULT_CONSENTS,
				activeConsentIndex: 0,
				onSelectConsentIndex: noop,
				onSignAllConsentsWithPep: noop,
				onSignCurrentConsent: noop,
				onSignCurrentConsentWithPaper: noop,
				consentNotice: "Подпишите документ",
				allConsentsSigned: false,
				onProceedToSomatic: noop,
			}))],
			["SelfCheckinExpressCard", renderToStaticMarkup(createElement(SelfCheckinExpressCard, {
				patientName: "Тестов",
				phoneDigits: "1234",
				setPhoneDigits: noop,
				setAuthError: noop,
				isSubmitting: true,
				activeMode: "scheduled",
				onApplyPhysiologicalNorm: noop,
				onOneTouchCheckin: noop,
				onDigitPress: noop,
				onBackspace: noop,
				onClear: noop,
			}))],
			["SelfCheckinKioskModeTiles", renderToStaticMarkup(createElement(SelfCheckinKioskModeTiles, { activeMode: "scheduled", onSelectMode: noop }))],
			["SelfCheckinOptionalDocs", renderToStaticMarkup(createElement(SelfCheckinOptionalDocs, { showOptionalDocs: true, setShowOptionalDocs: noop, onGoToConsents: noop, onGoToSomatic: noop, onApplyPhysiologicalNorm: noop }))],
			["SelfCheckinSignatureCanvas", renderToStaticMarkup(createElement(SelfCheckinSignatureCanvas, { consentTitle: "Согласие", isSubmitting: true, onConfirmSignature: noop }))],
			["SelfCheckinSomaticSection", renderToStaticMarkup(createElement(SelfCheckinSomaticSection, { isNormApplied: true, allergyDetails: "", setAllergyDetails: noop, chronicConditions: "", setChronicConditions: noop, onApplyPhysiologicalNorm: noop, onApplyPhysiologicalNormAndFinish: noop, onCompleteCheckin: noop, isSubmitting: true }))],
			["SelfCheckinTicketSection", renderToStaticMarkup(createElement(SelfCheckinTicketSection, { displayQueueTicket: "А-01", patientName: "Тестов", appointmentTime: "10:00", doctorWaitMessage: "Врач ждёт", checkinQrSvg: "<svg></svg>", checkinCode: "CK-1", onClose: noop }))],
			["SelfCheckinWelcomeCard", renderToStaticMarkup(createElement(SelfCheckinWelcomeCard, { patientName: "Иванов Иван", appointmentTime: "10:00", doctorName: "Врач" }))],
			["TelegramMiniAppBooking", (() => {
				const full = renderToStaticMarkup(createElement(TelegramMiniAppBooking, { organizationId: "org-1", patientId: "pat-1", attachedComplaints: complaints, onBackToTeeth: noop }));
				const widgetIdx = full.indexOf("dente-booking-widget");
				assert.ok(widgetIdx > 0, "TelegramMiniAppBooking must mount PublicBookingWidget");
				return full.slice(0, widgetIdx);
			})()],
			["TelegramMiniAppTopHeader", renderToStaticMarkup(createElement(TelegramMiniAppTopHeader, { patientName: "Иван", bonusPoints: 100, familyMembers: [{ id: "m1", name: "Иван", relation: "Я" }], activeFamilyMemberId: "m1", onSelectFamilyMember: noop }))],
			["TelegramEmrTab", renderToStaticMarkup(createElement(TelegramEmrTab, { npsScore: null, npsSubmitted: false, onRateNps: noop, treatmentPlanItems: [{ label: "Осмотр", completed: true }, { label: "Гигиена", completed: false }] }))],
			["CabinetAppointmentsTab", renderToStaticMarkup(createElement(CabinetAppointmentsTab, { appointments: [{ id: "a1", dateStr: "20 мая", timeStr: "10:00", doctorName: "Орлова", doctorRole: "Терапевт", cabinet: "1", procedureTitle: "Осмотр", durationMinutes: 30, isConfirmed: false, isPast: false }], appointmentFilter: "upcoming", onChangeAppointmentFilter: noop, onConfirmAppointment: noop, onBookNew: noop }))],
			["CabinetFinanceTab", renderToStaticMarkup(createElement(CabinetFinanceTab, { bonusBalance: 500, depositBalance: 1000, isDemo: false }))],
			["CabinetHeader", renderToStaticMarkup(createElement(CabinetHeader, { bonusBalance: 500, familyMembers: [{ id: "m1", name: "Иван", relation: "Я" }], activeFamilyMemberId: "m1", onSelectFamilyMember: noop, onOpenFinance: noop }))],
			["CabinetImagingTab", renderToStaticMarkup(createElement("div", null,
				createElement(CabinetImagingTab, { imagingList: DEMO_IMAGING_SCANS, selectedScanId: DEMO_IMAGING_SCANS[0]?.id ?? "", onSelectScanId: noop, zoomLevel: 1, onZoomChange: noop, isInverted: false, onToggleInvert: noop, showDoctorNotes: true, onToggleDoctorNotes: noop, onShare: noop }),
				createElement(CabinetImagingTab, { imagingList: DEMO_IMAGING_SCANS, selectedScanId: DEMO_IMAGING_SCANS[1]?.id ?? "", onSelectScanId: noop, zoomLevel: 1, onZoomChange: noop, isInverted: false, onToggleInvert: noop, showDoctorNotes: true, onToggleDoctorNotes: noop, onShare: noop }),
			))],
			["CabinetTaxTab", renderToStaticMarkup(createElement(CabinetTaxTab, { taxYear: 2026, totalYearExpense: 10000, calculatedDeduction: 1300, onOpenTaxSheet: noop }))],
			["CabinetTaxSheet", renderToStaticMarkup(createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Тестов Иван",
				onChangePayerFullName: noop,
				payerInn: "123456789012",
				onChangePayerInn: noop,
				payerPassport: "0000 000000",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: true,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 1300,
				totalYearExpense: 10000,
				taxCopiedNotice: true,
				onDownloadTaxCert: noop,
			}))],
			["CabinetTreatmentPlansTab", renderToStaticMarkup(createElement(CabinetTreatmentPlansTab, {
				plans: [{ id: "p1", title: "План", totalCostRub: 10000, paidCostRub: 5000, status: "approved", stages: [{ id: "s1", title: "Этап", costRub: 10000, status: "completed" }] }],
			}))],
			["ToothPickerArchView", renderToStaticMarkup(createElement(ToothPickerArchView, { dentitionMode: "adult", selectedComplaints: complaints, activeSheetTooth: 16, onOpenTooth: noop }))],
			["ToothPickerQuadrantView", renderToStaticMarkup(createElement(ToothPickerQuadrantView, { dentitionMode: "adult", activeQuadrant: 1, onSelectQuadrant: noop, currentQuadrantTeeth: { title: "Квадрант 1", teeth: [18, 17, 16, 15, 14, 13, 12, 11] }, selectedComplaints: complaints, activeSheetTooth: 16, onOpenTooth: noop }))],
			["ToothPickerBottomSheet", renderToStaticMarkup(createElement(ToothPickerBottomSheet, { toothNumber: 16, activeComplaintType: "acute_throbbing", onSelectComplaintType: noop, painLevel: 4, onSelectPainLevel: noop, notes: "", onChangeNotes: noop, hasExistingComplaint: true, onClose: noop, onConfirm: noop, onDelete: noop }))],
			["ToothPickerComplaintsSummary", renderToStaticMarkup(createElement(ToothPickerComplaintsSummary, { selectedComplaints: complaints, onRemoveComplaint: noop, onProceedToBooking: noop }))],
		];

		const bannedPatterns: Array<readonly [string, RegExp]> = [
			["bare text-[var(--primary)]", /text-\[var\(--(?:primary|teal|pc-primary|tg-accent)\)\]/],
			["tg-accent/primary tint bg", /bg-\[var\(--(?:tg-accent|primary|teal)\)\]\/\d+/],
			["hardcoded dark:text-[#...]", /dark:text-\[#/],
			["hardcoded #0d9488/#2dd4bf", /#(0d9488|2dd4bf)\b/i],
			["hardcoded slate/teal/emerald/amber Tailwind", /\b(text-slate-|border-slate-|bg-slate-700|text-teal-|text-emerald-[456]00|text-amber-[45]00)/],
			["cartoon emoji", /[\u{26A1}\u{1F381}\u{1F9CA}\u{1F9B7}\u{1F573}\u{1F451}\u{1F195}]/u],
			["ellipsis in UI", /[а-яА-ЯёЁa-zA-Z](\.\.\.|…)/],
			["phantom/bureaucracy leak", /(Стоматология ДЕНТЕ|Уважаемый пациент|100% норма|\b043\/у\b|\b804н\b|\b257\/у\b|ФФД 1\.2)/i],
		];

		for (const [name, html] of renders) {
			for (const [rule, re] of bannedPatterns) {
				assert.equal(re.test(html), false, `${name} violated ${rule}: ${html.match(re)?.[0] ?? ""}`);
			}
		}

		// Verify pluralization on PatientHealthIndexCard (strip SSR comment separators, enforce word boundary)
		const byName = new Map(renders);
		const stripComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ");
		assert.match(stripComments(byName.get("PatientHealthIndexCard_32") ?? ""), /• 32 зуба(?![а-яё])/i);
		assert.match(stripComments(byName.get("PatientHealthIndexCard_1") ?? ""), /• 1 зуб(?![а-яё])/i);
		assert.match(stripComments(byName.get("PatientHealthIndexCard_5") ?? ""), /• 5 зубов(?![а-яё])/i);

		// Verify QR preserves white background in CabinetTaxSheet
		assert.ok(byName.get("CabinetTaxSheet")?.includes('data-preserve-white="true"'));

		// Verify distinct useId() SVG gradient IDs across dual CabinetImagingTab instances
		const imgIds = [...(byName.get("CabinetImagingTab") ?? "").matchAll(/id="([^"]*-boneGlow)"/g)].map((m) => m[1]);
		assert.equal(imgIds.length, 2);
		assert.notEqual(imgIds[0], imgIds[1]);

		// Verify ToothPickerBottomSheet uses semantic --teal-soft + --tg-accent-fg
		assert.ok(byName.get("ToothPickerBottomSheet")?.includes("bg-[var(--teal-soft)] text-[var(--tg-accent-fg)]"));
	});

	it("5. Guarantee tokens, complaint catalog, and touch signature SVG avoid forbidden low-contrast tokens", () => {
		const guaranteeColors = [
			...CLINIC_GUARANTEE_ITEMS.map((i) => i.badgeColor),
			...PATIENT_COMFORT_STANDARDS.map((i) => i.iconColor),
		];
		for (const col of guaranteeColors) {
			assert.equal(/#(0d9488|10b981|f59e0b|6366f1)|--teal/.test(col), false, `Forbidden guarantee color: ${col}`);
		}
		for (const item of TOOTH_COMPLAINT_CATALOG) {
			assert.equal(/bg-\w+-950/.test(item.colorClass), false, `Catalog item ${item.id} uses dark-only bg: ${item.colorClass}`);
		}
		const svg = buildSelfCheckinTouchSignatureSvg({
			signaturePng: "data:image/png;base64,AAAA",
			signerPhone: "+79990001234",
			clinicTimezone: "Europe/Moscow",
		});
		assert.ok(svg.includes("#15803d"));
		assert.ok(contrastRatio(parseColor("#15803d"), parseColor("#f0fdf4")) >= 4.5);
	});
});
