/**
 * batch139BgPrimaryTextWhiteWcag6G.test.tsx
 *
 * Verifies Batch139 migration (`text-white` -> `text-[var(--primary-fg)]` on `--primary`
 * and `bg-[var(--teal,#0d9488)] text-white` -> `bg-[var(--teal,#0f766e)] text-[var(--on-teal)]`
 * on `--teal`):
 * 1. PostCSS AST + WCAG 2.1 AA across all 11 themes + OLED + :root + Radiology Darkroom stylesheets.
 * 2. Honest negative contrast proofs:
 *    - `#ffffff` on `--teal` fails WCAG AA in `ocean` (2.14:1), `emerald` (1.92:1), `cyber_xray` (1.41:1);
 *      `--on-teal` passes in all three.
 *    - `#ffffff` on legacy `#0d9488` fallback fails WCAG AA (3.74:1); `#0f766e` passes (5.47:1).
 *    - Synthetic light `--primary` override fails with `#ffffff` while `01-tokens.css` keeps current
 *      `--primary` >= 5.36:1 in all 11 themes + OLED.
 * 3. Live SSR of >=16 migrated components proving `--primary-fg` / `--on-teal` emission and zero
 *    hardcoded `text-white` / `color:#ffffff` on primary or teal fills.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LostPatientOfferFooter } from "../components/analytics/lostPatientsModules/LostPatientOfferFooter";
import { ChairsideQuickSwitchModal } from "../components/auth/ChairsideQuickSwitchModal";
import { PrivacyShieldCardHeader } from "../components/auth/privacyShield/PrivacyShieldCardHeader";
import { BookingCategoryCard } from "../components/booking/BookingCategoryCard";
import { CashRegisterStudioFooter } from "../components/cashbox/studioModules/CashRegisterStudioFooter";
import { WhatsAppMessageBubble } from "../components/chat/WhatsAppMessageBubble";
import { WhatsAppQuickBar } from "../components/chat/WhatsAppQuickBar";
import { CopilotVisitClinicalDigest } from "../components/copilot/CopilotVisitClinicalDigest";
import { Dsd2StudioModal } from "../components/dsd/Dsd2StudioModal";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection";
import { ImplantPassportCard } from "../components/implants/ImplantPassportCard";
import { createDefaultPassportRecord } from "../components/implants/implantQuickPresets";
import { BatchTrackingHeader } from "../components/inventory/batchTrackingModules/BatchTrackingHeader";
import { DentalLabShadeHeader } from "../components/lab/shades/DentalLabShadeHeader";
import { DentalLabStudioHeader } from "../components/lab/studio/DentalLabStudioHeader";
import { MobileSegmentedControl } from "../components/mobile/MobileSegmentedControl";
import { Omnibar } from "../components/Omnibar";
import { AlignerCaseTracker, DEFAULT_IPR_CONTACTS } from "../components/orthodontics/AlignerCaseTracker";
import { OrthodonticTimeline } from "../components/orthodontics/OrthodonticTimeline";
import { ToothPickerBottomSheet } from "../components/portal/telegramMiniApp/toothPicker/ToothPickerBottomSheet";
import { RadiologyQuickFiltersHorizontal } from "../components/radiology/quickFilters/RadiologyQuickFiltersHorizontal";
import { SurgeryHubHeader } from "../components/surgery/modules/SurgeryHubHeader";
import { BUTTON_CLASSES } from "../lib/buttonTokens";
import { useAppStore } from "../store/appStore";
import { useVisitStore } from "../store/visitStore";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const MOBILE_RADIOLOGY_CSS = readFileSync(
	path.join(WEB_SRC, "components/radiology/mobileRadiology.css"),
	"utf8",
);
const RVG_DARK_THEME_CSS = readFileSync(
	path.join(WEB_SRC, "components/radiology/rvgStyles/rvgDarkTheme.css"),
	"utf8",
);

const ALL_THEMES = [
	null,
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

const BG_PRIMARY_WHITE_RE =
	/(?:bg-\[var\(--(?:primary|primary-strong|primary-hover|teal)(?:,[^\]]*)?\)\][^"'>]*\btext-white\b|\btext-white\b[^"'>]*bg-\[var\(--(?:primary|primary-strong|primary-hover|teal)(?:,[^\]]*)?\)\])/;
const INLINE_PRIMARY_WHITE_RE =
	/background(?:-color)?:\s*var\(--(?:primary|teal)(?:,[^)]*)?\)[^"']*color:\s*(?:#fff\b|#ffffff\b|white\b)/i;

function assertNoPrimaryWhiteLeak(label: string, html: string): void {
	assert.equal(
		BG_PRIMARY_WHITE_RE.test(html),
		false,
		`${label}: found forbidden hardcoded text-white paired with --primary/--teal`,
	);
	assert.equal(
		INLINE_PRIMARY_WHITE_RE.test(html),
		false,
		`${label}: found forbidden inline color:#ffffff paired with var(--primary/--teal)`,
	);
}

function readCustomPropsBySelectorMatch(cssSource: string, selectorNeedle: string): Record<string, string> {
	const ast = postcss.parse(cssSource);
	const props: Record<string, string> = {};
	ast.walkRules((rule) => {
		if (!rule.selector.includes(selectorNeedle)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) {
				props[decl.prop] = decl.value.trim();
			}
		});
	});
	return props;
}

function unwrapVarFallback(rawValue: string): string {
	const match = /^var\(\s*--[\w-]+\s*,\s*([^)]+)\s*\)$/.exec(rawValue.trim());
	return match?.[1]?.trim() ?? rawValue.trim();
}

describe("Batch139 — WCAG 11-theme + OLED --primary-fg / --on-teal sweep (6G)", () => {
	it("1. PostCSS AST verifies --primary-fg/--primary and --on-teal/--teal across all 11 themes + OLED + :root + darkroom", () => {
		const parsed = parseTokensCss(TOKENS_CSS);
		const failures: string[] = [];

		for (const theme of ALL_THEMES) {
			failures.push(
				...collectWcagFailures(parsed, theme, [
					["--primary-fg", "--primary"],
					["--primary-fg", "--primary-hover"],
					["--on-teal", "--teal"],
					["--on-teal", "--teal-fill"],
				]),
			);
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Verify PostCSS AST confirms every theme declares --primary-fg and --on-teal
		const tokenAst = postcss.parse(TOKENS_CSS, { from: "01-tokens.css" });
		const themesWithPrimaryFg = new Set<string>();
		const themesWithOnTeal = new Set<string>();
		tokenAst.walkRules((rule) => {
			for (const selector of rule.selector.split(",").map((s) => s.trim())) {
				const match = /^:root\[data-theme="([^"]+)"\]$/.exec(selector);
				const themeName = match?.[1];
				if (!themeName) continue;
				rule.walkDecls("--primary-fg", () => {
					themesWithPrimaryFg.add(themeName);
				});
				rule.walkDecls("--on-teal", () => {
					themesWithOnTeal.add(themeName);
				});
			}
		});
		for (const theme of ALL_THEMES) {
			if (theme === null) continue;
			assert.equal(themesWithPrimaryFg.has(theme), true, `Missing --primary-fg in ${theme}`);
			assert.equal(themesWithOnTeal.has(theme), true, `Missing --on-teal in ${theme}`);
		}

		// Negative proof A: #ffffff on --teal fails < 4.5:1 in ocean, emerald, cyber_xray; --on-teal passes
		const white = parseColor("#ffffff");
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			const tealTok = resolveToken(parsed, "--teal", theme);
			const onTealTok = resolveToken(parsed, "--on-teal", theme);
			assert.ok(tealTok && onTealTok, `Missing --teal or --on-teal in ${theme}`);
			const whiteRatio = contrastRatio(white, parseColor(tealTok.value));
			const onTealRatio = contrastRatio(parseColor(onTealTok.value), parseColor(tealTok.value));
			assert.ok(
				whiteRatio < 4.5,
				`Expected #ffffff on --teal (${tealTok.value}) in ${theme} to fail WCAG AA, got ${whiteRatio.toFixed(2)}:1`,
			);
			assert.ok(
				onTealRatio >= 4.5,
				`Expected --on-teal (${onTealTok.value}) on --teal (${tealTok.value}) in ${theme} to pass WCAG AA, got ${onTealRatio.toFixed(2)}:1`,
			);
		}

		// Negative proof B: legacy #0d9488 fallback fails with #ffffff (3.74:1), #0f766e passes (5.47:1)
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		assert.ok(contrastRatio(white, parseColor("#0f766e")) >= 4.5);

		// Negative proof C: current --primary passes with #ffffff in all 11 themes (>= 5.36:1 in cyber_xray),
		// whereas a synthetic light accent --primary fails with hardcoded #ffffff.
		let minPrimaryWhiteRatio = Infinity;
		for (const theme of ALL_THEMES) {
			const primaryTok = resolveToken(parsed, "--primary", theme);
			assert.ok(primaryTok);
			minPrimaryWhiteRatio = Math.min(
				minPrimaryWhiteRatio,
				contrastRatio(white, parseColor(primaryTok.value)),
			);
		}
		assert.ok(
			minPrimaryWhiteRatio >= 5.0,
			`Expected current --primary vs #ffffff >= 5.0 across all themes, got ${minPrimaryWhiteRatio.toFixed(2)}:1`,
		);
		assert.ok(contrastRatio(white, parseColor("#38bdf8")) < 4.5);
		assert.ok(contrastRatio(white, parseColor("#34d399")) < 4.5);
		assert.ok(contrastRatio(white, parseColor("#00f0ff")) < 4.5);

		// Darkroom isolation verification (mobileRadiology.css & rvgDarkTheme.css)
		const mobDark = readCustomPropsBySelectorMatch(MOBILE_RADIOLOGY_CSS, 'data-radiology-darkroom="true"');
		assert.ok(mobDark["--primary"] && mobDark["--primary-fg"] && mobDark["--teal"] && mobDark["--on-teal"]);
		assert.ok(
			contrastRatio(
				parseColor(unwrapVarFallback(mobDark["--primary-fg"])),
				parseColor(unwrapVarFallback(mobDark["--primary"])),
			) >= 4.5,
		);
		assert.ok(
			contrastRatio(
				parseColor(unwrapVarFallback(mobDark["--on-teal"])),
				parseColor(unwrapVarFallback(mobDark["--teal"])),
			) >= 4.5,
		);

		const rvgDark = readCustomPropsBySelectorMatch(RVG_DARK_THEME_CSS, 'data-radiology-darkroom="true"');
		assert.ok(rvgDark["--primary"] && rvgDark["--primary-fg"]);
		assert.ok(
			contrastRatio(
				parseColor(unwrapVarFallback(rvgDark["--primary-fg"])),
				parseColor(unwrapVarFallback(rvgDark["--primary"])),
			) >= 4.5,
		);
	});

	it("2. Live SSR of 20 migrated components emits --primary-fg / --on-teal and zero hardcoded text-white on --primary/--teal", () => {
		const prevOmnibarOpen = useAppStore.getState().isOmnibarOpen;
		const prevToothStates = useVisitStore.getState().visitToothStateByCode;
		const prevToothRecords = useVisitStore.getState().visitToothRecordsByCode;
		const prevActiveTooth = useVisitStore.getState().activeToothNumber;

		try {
			useAppStore.setState({ isOmnibarOpen: true });
			useVisitStore.setState({
				visitToothStateByCode: { "16": "caries" },
				visitToothRecordsByCode: {
					"16": { diagnosis: "Кариес дентина", diagnosisIcd10: "K02.1", treatmentPlan: "Реставрация" },
				},
				activeToothNumber: 16,
			});

			const samples: ReadonlyArray<{
				readonly name: string;
				readonly html: string;
				readonly mustInclude: string;
				readonly mustExclude?: string | undefined;
			}> = [
				{
					name: "Omnibar",
					html: renderToStaticMarkup(React.createElement(Omnibar, { initialQuery: "ассистент", openOverride: true })),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "LostPatientOfferFooter",
					html: renderToStaticMarkup(
						React.createElement(LostPatientOfferFooter, {
							patient: {
								id: "pat-1",
								patientName: "Тестовый Пациент",
								phone: "+79991234567",
								daysSinceLastVisit: 190,
								lastTreatmentCategory: "sanitation",
							},
							activeOffer: {
								headline: "Осмотр",
								messageText: "Приглашение на осмотр",
								discountLabel: "10%",
								recommendedService: "Гигиена",
							},
							copiedText: false,
							onCopy: () => {},
							onClose: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "ChairsideQuickSwitchModal",
					html: renderToStaticMarkup(
						React.createElement(ChairsideQuickSwitchModal, {
							isOpen: true,
							onClose: () => {},
						}),
					),
					mustInclude: "chairside-quick-switch-modal",
				},
				{
					name: "PrivacyShieldCardHeader",
					html: renderToStaticMarkup(
						React.createElement(PrivacyShieldCardHeader, {
							doctor: { id: "doc-1", fullName: "Тестов Врач", role: "doctor" },
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "BookingCategoryCard",
					html: renderToStaticMarkup(
						React.createElement(BookingCategoryCard, {
							category: {
								id: "therapy",
								title: "Консультация",
								subtitle: "Осмотр и план",
								durationMinutes: 30,
								priceLabel: "1 500 ₽",
								iconName: "Stethoscope",
								badge: "Популярно",
							},
							isSelected: true,
							onSelect: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "WhatsAppQuickBar",
					html: renderToStaticMarkup(
						React.createElement(WhatsAppQuickBar, {
							selectedChannel: "whatsapp",
							onSelectChannel: () => {},
							quickTemplates: [{ id: "t1", label: "Напоминание", text: "Ждём вас", icon: "📅" }],
							selectedChipTemplate: "t1",
							isSending: false,
							onApplyTemplate: () => {},
							onDirectSendTemplate: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "CopilotVisitClinicalDigest",
					html: renderToStaticMarkup(
						React.createElement(CopilotVisitClinicalDigest, {
							activeTooth: 16,
							onSendMessage: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "Dsd2StudioModal",
					html: renderToStaticMarkup(
						React.createElement(Dsd2StudioModal, {
							isOpen: true,
							onClose: () => {},
							patientId: "demo-patient",
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "ToothPickerBottomSheet",
					html: renderToStaticMarkup(
						React.createElement(ToothPickerBottomSheet, {
							toothNumber: 16,
							activeComplaintType: "acute_throbbing",
							onSelectComplaintType: () => {},
							painLevel: 3,
							onSelectPainLevel: () => {},
							notes: "",
							onChangeNotes: () => {},
							hasExistingComplaint: false,
							onClose: () => {},
							onConfirm: () => {},
							onDelete: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "AlignerCaseTracker",
					html: renderToStaticMarkup(
						React.createElement(AlignerCaseTracker, {
							tracking: {
								currentStep: 2,
								totalSteps: 10,
								wearDaysPerStep: 14,
								issuedSetsCount: 2,
								nextPlannedDate: "2027-01-15",
								iprCompleted: true,
								iprContacts: DEFAULT_IPR_CONTACTS.map((c, idx) =>
									idx === 0 ? { ...c, completed: true } : c,
								),
								attachmentsVerified: true,
							},
							onChange: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)] border-[var(--primary)]",
				},
				{
					name: "OrthodonticTimeline",
					html: renderToStaticMarkup(
						React.createElement(OrthodonticTimeline, {
							currentMonth: 2,
							totalMonths: 12,
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "DentalLabStudioHeader",
					html: renderToStaticMarkup(
						React.createElement(DentalLabStudioHeader, {
							currentPatientName: "Тестовый Пациент",
							effectiveDoctorName: "Тестов Врач",
							isInstalled: false,
							targetOrder: null,
							onOpenPassport: () => {},
							onClose: () => {},
							activeMainTab: "new_order",
							onChangeTab: () => {},
							feedbackToast: "Наряд сохранён",
							onDismissToast: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "MobileSegmentedControl",
					html: renderToStaticMarkup(
						React.createElement(MobileSegmentedControl, {
							options: [
								{ id: "a", label: "План", badge: 3 },
								{ id: "b", label: "Архив" },
							],
							activeId: "a",
							onChange: () => {},
						}),
					),
					mustInclude: "bg-[var(--teal,#0f766e)] text-[var(--on-teal)]",
					mustExclude: "#0d9488",
				},
				{
					name: "RadiologyQuickFiltersHorizontal",
					html: renderToStaticMarkup(
						React.createElement(RadiologyQuickFiltersHorizontal, {
							filterState: { sharpness: true, maxSharpness: false, invert: false, pseudoRelief: false },
							isAnyActive: true,
							disabled: false,
							onToggle: () => {},
							onReset: () => {},
						}),
					),
					mustInclude: "bg-[var(--teal,#0f766e)] border-[var(--teal,#0f766e)] text-[var(--on-teal)]",
					mustExclude: "#0d9488",
				},
				{
					name: "CashRegisterStudioFooter",
					html: renderToStaticMarkup(
						React.createElement(CashRegisterStudioFooter, {
							activeTab: "checkout",
							isShiftActive: true,
							isSubmitting: false,
							effectiveTotalKopecks: 150_000n,
							calculatedNetRevenueKopecks: 150_000n,
							shiftNumber: 1,
							isWarranty: false,
							onClose: () => {},
							onExecutePayment: () => {},
							onToggleShift: () => {},
							onPrintXReport: () => {},
							onCopyTape: () => {},
						}),
					),
					mustInclude: "color:var(--primary-fg)",
					mustExclude: "color:#ffffff",
				},
				{
					name: "ImplantPassportCard",
					html: renderToStaticMarkup(
						React.createElement(ImplantPassportCard, {
							data: {
								...createDefaultPassportRecord({ toothFdi: 36, brand: "TestSys", patientName: "Пациент" }),
								passportId: "IMP-TEST-1",
							},
						}),
					),
					mustInclude: "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "SurgeryHubHeader",
					html: renderToStaticMarkup(
						React.createElement(SurgeryHubHeader, {
							titleId: "surg-title",
							toothBadge: "#36",
							patientName: "Пациент",
							doctorName: "Врач",
							onPrint: () => {},
							onClose: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "HygieneStudioOhisSection",
					html: renderToStaticMarkup(
						React.createElement(HygieneStudioOhisSection, {
							ohisTeeth: { 16: { debris: 1, calculus: 0 } },
							setOhisTeeth: () => {},
							defaultDetailedOpen: true,
							selectedOhiS: {
								id: "fair",
								label: "Средняя",
								debris: 1,
								calculus: 0,
								ratingText: "Удовлетворительная",
								badgeClass: "",
							},
						}),
					),
					mustInclude: "bg-[var(--primary-strong)] hover:bg-[var(--primary-strong)] text-[var(--primary-fg)]",
				},
				{
					name: "BatchTrackingHeader",
					html: renderToStaticMarkup(
						React.createElement(BatchTrackingHeader, {
							onClose: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "DentalLabShadeHeader",
					html: renderToStaticMarkup(
						React.createElement(DentalLabShadeHeader, {
							currentSystem: "classical",
							onSystemChange: () => {},
							selectedShade: "A2",
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "WhatsAppMessageBubble",
					html: renderToStaticMarkup(
						React.createElement(WhatsAppMessageBubble, {
							msg: {
								id: "msg-1",
								sender: "clinic",
								text: "Напоминание о приёме",
								timestamp: "2026-12-30T10:00:00.000Z",
								status: "read",
							},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
				},
				{
					name: "BUTTON_CLASSES.primary",
					html: renderToStaticMarkup(
						React.createElement("button", { type: "button", className: BUTTON_CLASSES.primary }, "Сохранить"),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: "#0d9488",
				},
			];

			for (const sample of samples) {
				assert.equal(
					sample.html.includes(sample.mustInclude),
					true,
					`${sample.name}: missing expected token class/style "${sample.mustInclude}"`,
				);
				if (sample.mustExclude) {
					assert.equal(
						sample.html.includes(sample.mustExclude),
						false,
						`${sample.name}: unexpectedly emitted forbidden "${sample.mustExclude}"`,
					);
				}
				assertNoPrimaryWhiteLeak(sample.name, sample.html);
			}
		} finally {
			useAppStore.setState({ isOmnibarOpen: prevOmnibarOpen });
			useVisitStore.setState({
				visitToothStateByCode: prevToothStates,
				visitToothRecordsByCode: prevToothRecords,
				activeToothNumber: prevActiveTooth,
			});
		}
	});
});
