/**
 * batch98LabSanpinRecallsWcag6G.test.tsx
 *
 * PostCSS AST, 11-theme × 5-backdrop WCAG 2.1 AA, live SSR & brand-hygiene verification
 * for Batch 98 (`apps/web/src/components/{lab,sanpin,recalls}/**`).
 * Zero source-grep assertions on production TSX/TS — strictly PostCSS AST + rendered DOM + math.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { POPULAR_STERILIZER_BRAND_PRESETS } from "@dental/shared";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DentalLabCreateOrderSection } from "../components/lab/DentalLabCreateOrderSection";
import { DentalLabKanbanCard } from "../components/lab/DentalLabKanbanCard";
import { DentalLabReadyInClinicModal } from "../components/lab/DentalLabReadyInClinicModal";
import { createDentalLabOrder, generateOdontogramSvg } from "../components/lab/dentalLabWorkflowEngine";
import { DentalLabFinancialGateBanner } from "../components/lab/financialGateModules/DentalLabFinancialGateBanner";
import { DentalLabFinancialGateModal } from "../components/lab/financialGateModules/DentalLabFinancialGateModal";
import { GuestLabPortalCourierWaybill } from "../components/lab/guestPortal/GuestLabPortalCourierWaybill";
import { GuestLabPortalStatusActions } from "../components/lab/guestPortal/GuestLabPortalStatusActions";
import { LabAttachScanModal } from "../components/lab/LabAttachScanModal";
import { MobileLabOrderCard } from "../components/lab/mobile/MobileLabOrderCard";
import { MobileLabTimelineHeader } from "../components/lab/mobile/MobileLabTimelineHeader";
import { DentalLabRegistryPanel } from "../components/lab/studio/DentalLabRegistryPanel";
import { DentalLabStudioHeader } from "../components/lab/studio/DentalLabStudioHeader";
import { LabTrackingDrawerHeader } from "../components/lab/trackingDrawerModules/LabTrackingDrawerHeader";
import { LabTrackingPipelineStages } from "../components/lab/trackingDrawerModules/LabTrackingPipelineStages";
import { VitaShadePicker } from "../components/lab/VitaShadePicker";
import { PatientRecallsTaskCallCard } from "../components/recalls/PatientRecallsTaskCallCard";
import { RecallPatientRowCardActions } from "../components/recalls/RecallPatientRowCardActions";
import { AutoclaveLogImportCard } from "../components/sanpin/AutoclaveLogImportCard";
import { RetroactiveBatchHeroBanner } from "../components/sanpin/RetroactiveBatchHeroBanner";
import { RetroactiveCabinetsSelector } from "../components/sanpin/retroactive/RetroactiveCabinetsSelector";
import { RetroactiveHeroHeader } from "../components/sanpin/retroactive/RetroactiveHeroHeader";
import { SterilizerBrandPresetsBar } from "../components/sanpin/sterilizerEquipment/SterilizerBrandPresetsBar";
import { SterilizerRegimeBanner } from "../components/sanpin/sterilizerEquipment/SterilizerRegimeBanner";
import { SterilizerRegulatedChecklistCard } from "../components/sanpin/sterilizerEquipment/SterilizerRegulatedChecklistCard";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOMAIN_DIRS = [
	path.join(WEB_SRC, "components/lab"),
	path.join(WEB_SRC, "components/sanpin"),
	path.join(WEB_SRC, "components/recalls"),
] as const;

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
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set(["color", "fill", "stroke", "caret-color", "text-decoration-color"]);
const BARE_ACCENT_VAR_RE = /^var\(\s*--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)$/;
const FORBIDDEN_CSS_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|475569|0f172a|e11d48|d97706|059669)\b/gi;
const LOW_CONTRAST_COLOR_MIX_RE = /color-mix\(\s*in\s+srgb\s*,\s*var\(\s*--(?:primary|teal)(?:\s*,[^)]+)?\)\s*(?:5|8|10|12|15|20)%\s*,/gi;
const CYCLIC_VAR_RE = /^var\(\s*(--[\w-]+)(?:\s*,[^)]+)?\)$/;

const TW_BARE_ACCENT_RE = /(?:^|[\s"':])text-\[var\(--(?:primary|teal)(?:,[^)]+)?\)\]/;
const TW_LOW_TINT_RE = /bg-\[var\(--(?:primary|teal)\)\]\/(?:5|8|10|12|15|20)\b/;
const TW_BAD_RAW_RE = /\b(?:text-teal-(?:500|600|700)|text-emerald-(?:500|600|700)|text-rose-600|bg-teal-100|bg-emerald-100)\b/;
const HTML_BAD_HEX_RE = /#(?:0d9488|2dd4bf|d97706)\b/i;
const VISIBLE_BANNED_COPY_RE = /\b(?:Melag|Euronda|Vacuklav|Дезар|257\/у|ЦСО|100%\s*норм|Обзор\.\.\.|Загрузка\.\.\.)/i;

function walkCssFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			walkCssFiles(path.join(dir, entry.name), out);
		} else if (entry.name.endsWith(".css")) {
			out.push(path.join(dir, entry.name));
		}
	}
	return out.sort();
}

function parseCssAst(relOrAbsCss: string): Root {
	const abs = path.isAbsolute(relOrAbsCss) ? relOrAbsCss : path.join(WEB_SRC, relOrAbsCss);
	return postcss.parse(readFileSync(abs, "utf8"), { from: relOrAbsCss });
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveThemeColor(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function resolveCssColorExpr(expr: string, theme: ThemeId): Rgba {
	const trimmed = expr.trim();
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(trimmed);
	if (varMatch?.[1]) {
		const entry = resolveToken(PARSED_TOKENS, varMatch[1], theme);
		if (entry) return parseColor(entry.value);
		if (varMatch[2]) return resolveColorExprFallback(varMatch[2].trim(), theme);
		throw new Error(`Unresolved token ${varMatch[1]} in theme ${theme}`);
	}
	return parseColor(trimmed);
}

function resolveColorExprFallback(fallback: string, theme: ThemeId): Rgba {
	return fallback.startsWith("var(") ? resolveCssColorExpr(fallback, theme) : parseColor(fallback);
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule) => {
		const parts = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((s) => s.trim());
		if (!parts.includes(selector)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.trim().toLowerCase() === prop.toLowerCase()) {
				found = decl.value.trim();
			}
		});
	});
	return found;
}

describe("Batch 98: lab/, sanpin/, recalls/ WCAG 11-theme AA & brand hygiene", () => {
	it("1. All CSS ASTs across lab/, sanpin/, recalls/ have zero forbidden hexes, bare fg tokens, bg:var(--teal), low color-mix, or !important", () => {
		const cssFiles = DOMAIN_DIRS.flatMap((d) => walkCssFiles(d));
		assert.ok(cssFiles.length >= 40, `Expected >= 40 CSS files, got ${cssFiles.length}`);

		const violations: string[] = [];
		let importantCount = 0;

		for (const absPath of cssFiles) {
			const rel = path.relative(WEB_SRC, absPath).replace(/\\/g, "/");
			const root = parseCssAst(absPath);

			root.walkDecls((decl) => {
				const prop = decl.prop.trim().toLowerCase();
				const value = decl.value.trim();
				const line = decl.source?.start?.line ?? 0;

				if (decl.important) {
					importantCount += 1;
					violations.push(`${rel}:${line} !important in ${prop}: ${value}`);
				}
				if (FORBIDDEN_CSS_HEX_RE.test(value)) {
					violations.push(`${rel}:${line} forbidden hex in ${prop}: ${value}`);
				}
				FORBIDDEN_CSS_HEX_RE.lastIndex = 0;
				if (LOW_CONTRAST_COLOR_MIX_RE.test(value) && (prop === "background" || prop === "background-color")) {
					violations.push(`${rel}:${line} low-contrast color-mix bg in ${prop}: ${value}`);
				}
				LOW_CONTRAST_COLOR_MIX_RE.lastIndex = 0;
				if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
					violations.push(`${rel}:${line} bare accent fg ${prop}: ${value}`);
				}
				if ((prop === "background" || prop === "background-color") && /^var\(\s*--(?:teal|teal-dark)(?:\s*,[^)]+)?\)$/.test(value)) {
					violations.push(`${rel}:${line} raw var(--teal) background in ${prop}: ${value}`);
				}
				if (prop.startsWith("--")) {
					const m = CYCLIC_VAR_RE.exec(value);
					if (m?.[1] === prop) {
						violations.push(`${rel}:${line} cyclic custom property ${prop}: ${value}`);
					}
				}
			});
		}

		assert.equal(importantCount, 0, `Expected 0 !important in lab/sanpin/recalls CSS, got ${importantCount}`);
		assert.deepEqual(violations, [], `CSS AST violations:\n${violations.join("\n")}`);
	});

	it("2. Extracted PostCSS rule pairs & semantic tinted surfaces pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes × 5 backdrops", () => {
		const rulesToCheck: Array<{
			file: string;
			selector: string;
			bgProp?: string;
			fallbackBgToken?: string;
		}> = [
			{ file: "components/lab/mobile/styles/mobileLabRoot.css", selector: ".mobile-lab-brand-icon", bgProp: "background" },
			{ file: "components/lab/mobile/styles/mobileLabTimeline.css", selector: ".mobile-lab-order-id", fallbackBgToken: "--paper-strong" },
			{ file: "components/lab/mobile/styles/mobileLabTimeline.css", selector: ".mobile-lab-fdi-chip", bgProp: "background" },
			{ file: "components/lab/mobile/styles/mobileLabSearch.css", selector: ".mobile-lab-chip.is-active", bgProp: "background" },
			{ file: "components/lab/mobile/styles/mobileLabSearch.css", selector: ".mobile-lab-chip.is-active .mobile-lab-chip-count", bgProp: "background" },
			{ file: "components/lab/mobile/styles/mobileLabProgress.css", selector: ".mobile-lab-stage-item.is-done .mobile-lab-stage-circle", bgProp: "background" },
			{ file: "components/lab/mobile/styles/mobileLabProgress.css", selector: ".mobile-lab-deadline-badge.is-urgent", fallbackBgToken: "--paper-strong" },
			{ file: "components/lab/mobile/styles/mobileLabProgress.css", selector: ".mobile-lab-deadline-badge.is-ready", fallbackBgToken: "--paper-strong" },
			{ file: "components/lab/mobile/styles/mobileLabContact.css", selector: ".mobile-lab-call-btn:active", bgProp: "background" },
			{ file: "components/lab/mobile/styles/mobileLabSheetBody.css", selector: ".mobile-lab-status-action-btn.is-active", bgProp: "background" },
			{ file: "components/lab/guestPortal/styles/guestPortalPhotosAndChat.css", selector: ".guest-portal-scan-icon-wrapper", bgProp: "background" },
			{ file: "components/lab/guestPortal/styles/guestPortalShell.css", selector: ".guest-portal-spinner", fallbackBgToken: "--paper" },
			{ file: "components/lab/guestPortal/styles/guestPortalActions.css", selector: ".guest-portal-actions .secondary-button.active", bgProp: "background" },
			{ file: "components/lab/guestPortal/styles/guestPortalScanActions.css", selector: ".guest-portal-download-btn", bgProp: "background" },
			{ file: "components/lab/styles/dentalLabFilterChips.css", selector: ".ztl-chip.active", bgProp: "background" },
			{ file: "components/lab/styles/dentalLabKanbanCards.css", selector: ".ztl-card-order-num", bgProp: "background" },
			{ file: "components/lab/styles/dentalLabShades.css", selector: ".vita-shade-chip.is-selected", bgProp: "background" },
			{ file: "components/lab/styles/dentalLabTeeth.css", selector: ".lab-tooth-btn.is-selected", bgProp: "background" },
			{ file: "components/lab/styles/dentalLabToolbar.css", selector: ".dente-btn-pill.is-active", bgProp: "background" },
			{ file: "components/lab/styles/dentalLabStudio.css", selector: ".dental-lab-primary-cta", bgProp: "background" },
			{ file: "components/sanpin/styles/sanpinButtons.css", selector: ".sanpin-btn-primary-cta", bgProp: "background" },
			{ file: "components/sanpin/styles/sanpinModals.css", selector: ".sanpin-btn-primary", bgProp: "background" },
			{ file: "components/sanpin/styles/sanpinNavigation.css", selector: ".sanpin-tab-btn.active", bgProp: "background" },
			{ file: "components/sanpin/sanpin.css", selector: ".sanpin-primary-cta", bgProp: "background-color" },
			{ file: "components/recalls/styles/recallStudio.css", selector: ".recall-studio-kpi-chip--retention", bgProp: "background" },
			{ file: "components/recalls/styles/recallStudio.css", selector: ".recall-studio-cycle-btn.is-active", bgProp: "background" },
			{ file: "components/recalls/styles/recallStudio.css", selector: ".recall-studio-badge--reached", bgProp: "background" },
			{ file: "components/recalls/styles/recallStudio.css", selector: ".recall-studio-badge--scheduled", bgProp: "background" },
			{ file: "components/recalls/styles/recallStudio.css", selector: ".recall-studio-btn-primary", bgProp: "background" },
			{ file: "components/recalls/styles/recallBadgesAndActions.css", selector: ".recall-action-btn--book", bgProp: "background" },
		];

		const roots = new Map<string, Root>();
		const getRoot = (file: string): Root => {
			let r = roots.get(file);
			if (!r) {
				r = parseCssAst(file);
				roots.set(file, r);
			}
			return r;
		};

		const failures: string[] = [];
		for (const spec of rulesToCheck) {
			const root = getRoot(spec.file);
			const fgExpr = readRuleDecl(root, spec.selector, "color");
			const bgExpr = spec.bgProp
				? readRuleDecl(root, spec.selector, spec.bgProp)
				: `var(${spec.fallbackBgToken ?? "--paper"})`;
			assert.ok(fgExpr, `Missing color declaration for ${spec.file} ${spec.selector}`);
			assert.ok(bgExpr, `Missing background declaration for ${spec.file} ${spec.selector}`);

			for (const theme of ALL_11_THEMES) {
				const rawFg = resolveCssColorExpr(fgExpr, theme);
				const rawBg = resolveCssColorExpr(bgExpr, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme} ${spec.file} ${spec.selector} over ${backdropTok}: ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme} ${spec.file} ${spec.selector}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		for (const theme of ALL_11_THEMES) {
			for (const fgTok of ["--primary-text", "--teal-text"] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				for (const surfaceTok of ["--teal-soft", "--teal-surface"] as const) {
					const rawBg = resolveThemeColor(surfaceTok, theme);
					if (rawBg[3] < 1) {
						for (const backdropTok of SOLID_BACKDROPS) {
							const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
							const ratio = contrastRatio(fg, bg);
							if (ratio < 4.5) {
								failures.push(`${theme}: ${fgTok} on ${surfaceTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
							}
						}
					} else {
						const ratio = contrastRatio(fg, rawBg);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${surfaceTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);
	});

	it("3. Live SSR markup of migrated lab/, sanpin/, and recalls/ components has AA tokens, preserved CTAs, and clean clinical copy", () => {
		const noop = () => {};
		const asyncNoop = async () => {};
		const workflowOrder = createDentalLabOrder({
			patientId: "p-1",
			patientName: "Тестов Пациент",
			doctorId: "d-1",
			doctorName: "Врач Тест",
			labName: "Цифровая лаборатория",
			workTypeId: "crown_emax",
			selectedTeeth: [11, 21],
			shadeCode: "A2",
			initialStatus: "ready_in_clinic",
		});
		const labOrderData = {
			id: "ord-1",
			orderNumber: "ЗТЛ-101",
			patientId: "p-1",
			patientName: "Тестов Пациент",
			doctorName: "Врач Тест",
			toothFdi: "11",
			material: "zirconia_multilayer",
			colorVita: "A2",
			status: "in_progress",
			priceRub: 12000,
			secureToken: "tok-123456",
		};
		const recallCandidate = {
			id: "rec-1",
			patientId: "p-1",
			fullName: "Тестов Пациент",
			phone: "+7 900 000-00-00",
			cycleType: "standard_prophylaxis" as const,
			lastVisitDate: "2026-06-01",
			dueDate: "2026-12-01",
			daysOverdue: 5,
			urgencyStatus: "due_now" as const,
			status: "due_now" as const,
			attendingDoctorId: "d-1",
			attendingDoctorName: "Врач Тест",
			historicalRevenueRub: 10000,
			visitsCount: 2,
		};

		const renders: Array<readonly [string, string]> = [
			[
				"DentalLabCreateOrderSection",
				renderToStaticMarkup(
					<DentalLabCreateOrderSection
						activeMainTab="new_order"
						patientInput="Тестов"
						setPatientInput={noop}
						availablePatients={[]}
						selectedTeeth={[11]}
						setSelectedTeeth={noop}
						toggleTooth={noop}
						selectedMaterialId="zirconia_multilayer"
						setSelectedMaterialId={noop}
						selectedShade="A2"
						setSelectedShade={noop}
						selectedLab="Лаб 1"
						setSelectedLab={noop}
						allLaboratories={["Лаб 1"]}
						customLabs={[]}
						setCustomLabs={noop}
						effectiveDueDate="2026-12-31"
						setCustomDueDate={noop}
						isUrgent={false}
						setIsUrgent={noop}
						notes=""
						setNotes={noop}
						teethCount={1}
						totalLabCostKopecks={750000}
						totalPatientPriceKopecks={2400000}
						netClinicRevenueKopecks={1650000}
						handleCreateOrder={noop}
						handlePrintA5Blank={noop}
						handleCourierBlank={noop}
						initialShowTeethGrid
						initialShowExtras
					/>,
				),
			],
			[
				"DentalLabKanbanCard",
				renderToStaticMarkup(
					<DentalLabKanbanCard
						order={{ ...workflowOrder, isDelayedAlert: true, isPartialDelivery: true }}
						columnId="installed_completed"
						isMenuOpen={false}
						onToggleMenu={noop}
						onCloseMenu={noop}
						onInspectOrder={noop}
						onAdvanceStage={noop}
						onPrintBlank={noop}
						onAttachBitePhoto={noop}
						onTechnicianComment={noop}
						onRepeatFitting={noop}
						onRequestWarrantyRework={noop}
						onRescheduleAppointment={noop}
					/>,
				),
			],
			[
				"DentalLabReadyInClinicModal",
				renderToStaticMarkup(
					<DentalLabReadyInClinicModal
						isOpen
						onClose={noop}
						order={{ orderNumber: "ЗТЛ-101", patientName: "Тестов", toothFdi: "11" }}
					/>,
				),
			],
			[
				"LabAttachScanModal",
				renderToStaticMarkup(
					<LabAttachScanModal isOpen onClose={noop} order={labOrderData} onSave={asyncNoop} />,
				),
			],
			[
				"VitaShadePicker",
				renderToStaticMarkup(<VitaShadePicker selectedShade="A2" onSelectShade={noop} />),
			],
			[
				"DentalLabFinancialGateBanner",
				renderToStaticMarkup(
					<DentalLabFinancialGateBanner
						gateResult={{
							isGatePassed: false,
							requiredAdvanceKopecks: 500000,
							paidKopecks: 0,
							deficitKopecks: 500000,
							isPlanExpiredNotice: false,
							canSendInOneClick: true,
							minAdvancePercent: 50,
							paidPercent: 0,
							totalCoveredKopecks: 0,
							messageRu: "Требуется аванс",
						}}
						isPaid={false}
						label="Аванс не внесён"
						onConfirmOverride={noop}
					/>,
				),
			],
			[
				"DentalLabFinancialGateModal",
				renderToStaticMarkup(
					<DentalLabFinancialGateModal isPaid={false} label="Аванс не внесён" onConfirmOverride={noop} />,
				),
			],
			[
				"GuestLabPortalStatusActions",
				renderToStaticMarkup(
					<GuestLabPortalStatusActions currentStatus="shipped" isUpdating={false} onUpdateStatus={noop} />,
				),
			],
			[
				"GuestLabPortalCourierWaybill",
				renderToStaticMarkup(
					<GuestLabPortalCourierWaybill
						order={{ id: "ord-1", orderNumber: "ЗТЛ-101", status: "shipped", patientFullName: "Тестов" }}
						showWaybill
						onToggleWaybill={noop}
					/>,
				),
			],
			[
				"MobileLabOrderCard",
				renderToStaticMarkup(<MobileLabOrderCard order={labOrderData} onSelect={noop} />),
			],
			[
				"MobileLabTimelineHeader",
				renderToStaticMarkup(
					<MobileLabTimelineHeader
						searchQuery=""
						setSearchQuery={noop}
						statusFilter="all"
						setStatusFilter={noop}
						filterTabs={[{ id: "all", label: "Все", count: 1 }]}
						isLoading={false}
						onRefresh={noop}
						onOpenNewOrder={noop}
						onOpenTrackerModal={noop}
					/>,
				),
			],
			[
				"DentalLabStudioHeader",
				renderToStaticMarkup(
					<DentalLabStudioHeader
						currentPatientName="Тестов"
						effectiveDoctorName="Врач Тест"
						isInstalled
						targetOrder={labOrderData}
						onOpenPassport={noop}
						onClose={noop}
						activeMainTab="new_order"
						onChangeTab={noop}
						feedbackToast={null}
						onDismissToast={noop}
					/>,
				),
			],
			[
				"DentalLabRegistryPanel",
				renderToStaticMarkup(
					<DentalLabRegistryPanel
						sectionClassName=""
						listClassName=""
						activeMainTab="registry"
						activeFilter="all"
						onChangeFilter={noop}
						searchQuery=""
						onSearchChange={noop}
						filteredOrders={[]}
						onMarkInClinic={noop}
						onCallPatient={noop}
						onPrintOrder={noop}
						onAdvanceStage={noop}
						onView3DScan={noop}
					/>,
				),
			],
			[
				"LabTrackingDrawerHeader",
				renderToStaticMarkup(<LabTrackingDrawerHeader order={labOrderData} onClose={noop} />),
			],
			[
				"LabTrackingPipelineStages",
				renderToStaticMarkup(
					<LabTrackingPipelineStages activeStage="fitting" currentStageIndex={2} handleAdvanceStage={noop} />,
				),
			],
			[
				"RetroactiveHeroHeader",
				renderToStaticMarkup(<RetroactiveHeroHeader onRecordDayCycle={noop} />),
			],
			[
				"RetroactiveBatchHeroBanner",
				renderToStaticMarkup(
					<RetroactiveBatchHeroBanner
						periodPreset="last_week"
						setPeriodPreset={noop}
						customStartDate="2026-12-01"
						setCustomStartDate={noop}
						customEndDate="2026-12-07"
						setCustomEndDate={noop}
						selectedCabinetIds={["cab-1"]}
						toggleCabinet={noop}
						selectAllCabinets={noop}
						nurseFullName=""
						setNurseFullName={noop}
						sterilizerModel="Автоклав класса B"
						setSterilizerModel={noop}
						availableSterilizers={[{ id: "s1", label: "Автоклав класса B", modelName: "Автоклав класса B" }]}
						onOpenEquipmentModal={noop}
						autoclaveRegimeId="steam_134_5min"
						setAutoclaveRegimeId={noop}
						onGenerateBatch={noop}
						onRecordDayCycle={noop}
					/>,
				),
			],
			[
				"RetroactiveCabinetsSelector",
				renderToStaticMarkup(
					<RetroactiveCabinetsSelector
						selectedCabinetIds={["cab-1"]}
						toggleCabinet={noop}
						selectAllCabinets={noop}
					/>,
				),
			],
			[
				"SterilizerBrandPresetsBar",
				renderToStaticMarkup(
					<SterilizerBrandPresetsBar
						selectedPresetId={POPULAR_STERILIZER_BRAND_PRESETS[0]?.id ?? null}
						onApplyPreset={noop}
					/>,
				),
			],
			[
				"SterilizerRegimeBanner",
				renderToStaticMarkup(<SterilizerRegimeBanner loggingCycle={false} onQuickLogCycle={noop} />),
			],
			[
				"SterilizerRegulatedChecklistCard",
				renderToStaticMarkup(<SterilizerRegulatedChecklistCard />),
			],
			[
				"AutoclaveLogImportCard",
				renderToStaticMarkup(<AutoclaveLogImportCard />),
			],
			[
				"PatientRecallsTaskCallCard",
				renderToStaticMarkup(
					<PatientRecallsTaskCallCard
						candidate={recallCandidate}
						taskType="recall_hygiene"
						isScriptActive
						onToggleScript={noop}
						onWhatsApp={noop}
						onTelegram={noop}
						onBook={noop}
						onStatusUpdate={noop}
					/>,
				),
			],
			[
				"RecallPatientRowCardActions",
				renderToStaticMarkup(
					<RecallPatientRowCardActions
						candidate={recallCandidate}
						isScriptActive
						onBook={noop}
						onToggleScript={noop}
						onWhatsApp={noop}
						onTelegram={noop}
						onCopySms={noop}
						onInviteCheckup={noop}
						onStatusUpdate={noop}
					/>,
				),
			],
		];

		const byName = new Map<string, string>();
		for (const [name, html] of renders) {
			byName.set(name, html);
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} emitted bare text-[var(--primary|--teal)]`);
			assert.equal(TW_LOW_TINT_RE.test(html), false, `${name} emitted low-contrast bg-[var(--primary|teal)]/alpha`);
			assert.equal(TW_BAD_RAW_RE.test(html), false, `${name} emitted low-contrast Tailwind teal/emerald/rose class`);
			assert.equal(HTML_BAD_HEX_RE.test(html), false, `${name} emitted forbidden hex (#0d9488/#2dd4bf/#d97706)`);
			assert.equal(VISIBLE_BANNED_COPY_RE.test(html), false, `${name} emitted banned brand/code/ellipsis copy`);
		}

		// Ensure migrated semantic tokens actually appear in rendered output
		for (const key of [
			"DentalLabCreateOrderSection",
			"DentalLabKanbanCard",
			"DentalLabReadyInClinicModal",
			"LabAttachScanModal",
			"VitaShadePicker",
			"DentalLabFinancialGateBanner",
			"DentalLabFinancialGateModal",
			"GuestLabPortalStatusActions",
			"GuestLabPortalCourierWaybill",
			"MobileLabOrderCard",
			"MobileLabTimelineHeader",
			"DentalLabStudioHeader",
			"DentalLabRegistryPanel",
			"LabTrackingDrawerHeader",
			"LabTrackingPipelineStages",
			"RetroactiveHeroHeader",
			"SterilizerBrandPresetsBar",
			"SterilizerRegimeBanner",
			"SterilizerRegulatedChecklistCard",
			"AutoclaveLogImportCard",
			"PatientRecallsTaskCallCard",
			"RecallPatientRowCardActions",
		]) {
			const html = byName.get(key) ?? "";
			assert.equal(
				html.includes("var(--primary-text)") || html.includes("var(--teal-text)"),
				true,
				`${key} expected var(--primary-text) or var(--teal-text) in rendered HTML`,
			);
		}

		// Preserved solid Primary CTA fills
		for (const key of ["DentalLabCreateOrderSection", "LabAttachScanModal", "RetroactiveBatchHeroBanner", "SterilizerRegimeBanner"]) {
			const html = byName.get(key) ?? "";
			assert.equal(html.includes("bg-[var(--primary)]"), true, `${key} lost bg-[var(--primary)] CTA fill`);
		}

		// Odontogram export SVG uses AA #0f766e on white (#ffffff), never #0d9488
		const svg = generateOdontogramSvg([11, 21, 46]);
		assert.equal(svg.includes('fill="#0f766e"'), true);
		assert.equal(svg.includes("#0d9488"), false);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#0f766e")) >= 4.5);

		// Shared sterilizer presets stay free of foreign brands
		const presetsJson = JSON.stringify(POPULAR_STERILIZER_BRAND_PRESETS);
		assert.equal(/Melag|Euronda|Vacuklav|Дезар/i.test(presetsJson), false);
	});

	it("4. Negative guards prove legacy Batch98 tokens failed WCAG 2.1 AA", () => {
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --primary on ${theme} --paper to fail AA`,
			);
		}
		for (const theme of ["dark", "night", "oled", "sakura"] as const) {
			assert.ok(
				contrastRatio(resolveThemeColor("--paper-strong", theme), resolveThemeColor("--teal", theme)) < 4.5,
				`Expected --paper-strong on --teal to fail AA in ${theme}`,
			);
		}
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const bg = alphaOver([p[0], p[1], p[2], 0.15], resolveThemeColor("--paper-soft", theme));
			assert.ok(contrastRatio(resolveThemeColor("--primary-text", theme), bg) < 4.5);
		}
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		assert.ok(contrastRatio(white, parseColor("#059669")) < 4.5);
		assert.ok(contrastRatio(white, parseColor("#d97706")) < 4.5);
		assert.ok(contrastRatio(parseColor("#e11d48"), resolveThemeColor("--paper", "dark")) < 4.5);
	});
});
