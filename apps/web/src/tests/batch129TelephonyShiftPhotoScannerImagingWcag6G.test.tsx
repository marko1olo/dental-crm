/**
 * Batch129 WCAG 11-theme + OLED + A4 white-paper print + honest hardware/PBX status test.
 * Covers all 11 disjoint domains:
 * telephony, shift, photography, scanner, imaging, warranty,
 * prescriptions, sync, theme, dicom, presence.
 * Zero source-grep: uses PostCSS AST, cssTokenContrast.ts, print HTML renderers, and SSR.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../testCssStub.mjs";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
} from "./helpers/cssTokenContrast.js";
import { SoftPresenceIndicator } from "../components/presence/SoftPresenceIndicator.js";
import { DicomArchiveStatusHeader } from "../components/dicom/archiveUploader/DicomArchiveStatusHeader.js";
import { DicomArchiveUploader } from "../components/dicom/DicomArchiveUploader.js";
import { DENTE_THEMES } from "../components/theme/themeData.js";
import { ThemeSwitcherModal } from "../components/theme/ThemeSwitcherModal.js";
import { NetworkStatusIndicator } from "../components/sync/NetworkStatusIndicator.js";
import { OfflineMutationQueueViewer } from "../components/sync/OfflineMutationQueueViewer.js";
import { PrescriptionPrintSheet } from "../components/prescriptions/PrescriptionPrintSheet.js";
import { PrescriptionDrugList } from "../components/prescriptions/PrescriptionDrugList.js";
import { generatePatientMemoPrintHtml } from "../components/prescriptions/prescriptionPrintHtml.js";
import { CANONICAL_DENTAL_DRUGS } from "../components/prescriptions/prescriptionCatalogData.js";
import { WarrantyPreviewPrint } from "../components/warranty/warrantyPassport/WarrantyPreviewPrint.js";
import { WarrantyShareMenu } from "../components/warranty/warrantyPassport/WarrantyShareMenu.js";
import { WarrantyCategoryPresetsBar } from "../components/warranty/warrantyPassport/itemsStep/WarrantyCategoryPresetsBar.js";
import { WarrantyRiskFactorsPanel } from "../components/warranty/warrantyPassport/itemsStep/WarrantyRiskFactorsPanel.js";
import { WarrantyTeethFormula } from "../components/warranty/warrantyPassport/itemsStep/WarrantyTeethFormula.js";
import { WarrantyRemediationForm } from "../components/warranty/warrantyPassport/remediationStep/WarrantyRemediationForm.js";
import { WARRANTY_CERTIFICATE_BASE_CSS } from "../components/warranty/warrantyCertificateBaseStyles.js";
import { WARRANTY_CERTIFICATE_TABLE_CSS } from "../components/warranty/warrantyCertificateTableStyles.js";
import { WARRANTY_REMEDIATION_ACT_CSS } from "../components/warranty/warrantyRemediationActStyles.js";
import { renderCertificateRemediations } from "../components/warranty/warrantyCertificateSections.js";
import { calculateWarrantyTerms } from "../components/warranty/warrantyCalculation.js";
import { VR_PRESET_CONFIGS } from "../components/imaging/dicomMprPresets.js";
import { CLINICAL_IMAGING_COLORS } from "../components/imaging/rvgViewer/types.js";
import { ImagingKindFilterBar } from "../components/imaging/ImagingKindFilterBar.js";
import { ImagingOrientationGroup } from "../components/imaging/imagingToolbar/ImagingOrientationGroup.js";
import { ImagingFilterRulerGroup } from "../components/imaging/imagingToolbar/ImagingFilterRulerGroup.js";
import { ImagingZoomPanGroup } from "../components/imaging/imagingToolbar/ImagingZoomPanGroup.js";
import { RvgSensorVectorVisualizer } from "../components/imaging/viewport/RvgSensorVectorVisualizer.js";
import { DicomViewerModalDropzone } from "../components/imaging/dicomViewerModal/DicomViewerModalDropzone.js";
import { ScannerHeaderBar } from "../components/scanner/ScannerHeaderBar.js";
import { ScannerDocumentPresets } from "../components/scanner/cameraModal/ScannerDocumentPresets.js";
import { ScannerImageControls } from "../components/scanner/cameraModal/ScannerImageControls.js";
import { DsdEmptyState } from "../components/photography/dsd/DsdEmptyState.js";
import { DsdStudioHeader } from "../components/photography/dsd/DsdStudioHeader.js";
import { VitaShadeSelector } from "../components/photography/VitaShadeSelector.js";
import { VitaStratificationPanel } from "../components/photography/VitaStratificationPanel.js";
import { PresentationBlendViewport } from "../components/photography/presentation/PresentationBlendViewport.js";
import { PresentationHeader } from "../components/photography/presentation/PresentationHeader.js";
import { generateBeforeAfterPrintableHtml } from "../components/photography/collage/printableHtmlTemplate.js";
import { CashShiftJournalView } from "../components/shift/CashShiftJournalView.js";
import { DoctorShiftCloseBreakdownCard } from "../components/shift/doctorShiftClose/DoctorShiftCloseBreakdownCard.js";
import { DoctorShiftCloseCompensationModel } from "../components/shift/doctorShiftClose/DoctorShiftCloseCompensationModel.js";
import { DoctorShiftCloseHeader } from "../components/shift/doctorShiftClose/DoctorShiftCloseHeader.js";
import { ShiftDrawerActions } from "../components/shift/studio/ShiftDrawerActions.js";
import { ShiftStudioModal } from "../components/shift/ShiftStudioModal.js";
import { renderDoctorShiftStatementHtml } from "../components/shift/doctorShiftClose/renderDoctorShiftStatementHtml.js";
import { renderEncashmentStatementHtml } from "../components/shift/renderEncashmentStatementHtml.js";
import { TelephonyStudioHeader } from "../components/telephony/TelephonyStudioModal.js";
import { TelephonyCallLogItemActions } from "../components/telephony/drawerModules/TelephonyCallLogItemActions.js";
import { TelephonyDrawerTabs } from "../components/telephony/drawerModules/TelephonyDrawerTabs.js";
import { TelephonySlaBanner } from "../components/telephony/drawerModules/TelephonySlaBanner.js";
import { IncomingCallCapsuleBar } from "../components/telephony/incomingCallPopupModules/IncomingCallCapsuleBar.js";
import type { IncomingCallPopupController } from "../components/telephony/incomingCallPopupModules/types.js";
import type { ImagingViewerState } from "../components/imaging/types.js";

const DEFAULT_VIEWPORT_STATE: ImagingViewerState = {
	zoom: 1,
	pan: { x: 0, y: 0 },
	rotationDeg: 0,
	flipHorizontal: false,
	brightness: 100,
	contrast: 100,
	inverted: false,
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webSrcDir = path.resolve(__dirname, "..");

const EDITED_CSS_FILES = [
	"components/telephony/styles/telephonyStudio.css",
	"components/shift/styles/shiftStudio.css",
	"components/scanner/scannerCockpit.css",
	"components/prescriptions/prescriptionStudio.css",
	"components/photography/clinicalPhotography.css",
	"components/photography/styles/photoGridBadges.css",
	"components/photography/styles/photoGridActions.css",
	"components/photography/styles/photoHeader.css",
	"components/photography/styles/photoSlider.css",
	"components/warranty/warrantyPassport.css",
] as const;

const ALL_THEMES: readonly (string | null)[] = [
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
];

/**
 * Helper to validate CSS files via PostCSS AST without source-grep patterns.
 */
const FORBIDDEN_CSS_HEXES = new Set(["#0d9488", "#2dd4bf", "#1e293b", "#334155", "#0f172a"]);

function extractHexLiterals(value: string): string[] {
	const out: string[] = [];
	for (let i = 0; i < value.length; i += 1) {
		if (value[i] !== "#") continue;
		let j = i + 1;
		while (j < value.length && /[0-9a-f]/i.test(value[j] ?? "")) j += 1;
		if (j - i === 7 || j - i === 4) out.push(value.slice(i, j).toLowerCase());
		i = j - 1;
	}
	return out;
}

function isBareAccentColorValue(value: string): boolean {
	const trimmed = value.trim();
	return (
		trimmed.startsWith("var(--primary)") ||
		trimmed.startsWith("var(--primary,") ||
		trimmed.startsWith("var(--teal)") ||
		trimmed.startsWith("var(--teal,") ||
		trimmed.startsWith("var(--shift-teal)") ||
		trimmed.startsWith("var(--shift-teal,")
	);
}

function collectCssAstViolations(baseDir: string, relPaths: readonly string[]): string[] {
	const violations: string[] = [];
	for (const relPath of relPaths) {
		const fullPath = path.join(baseDir, relPath);
		const cssText = fs.readFileSync(fullPath, "utf8");
		const root = postcss.parse(cssText, { from: fullPath });

		root.walkDecls((decl) => {
			for (const hex of extractHexLiterals(decl.value)) {
				if (FORBIDDEN_CSS_HEXES.has(hex)) {
					violations.push(`${relPath}:${decl.source?.start?.line ?? 0} forbidden hex in ${decl.prop}: ${decl.value}`);
				}
			}
			if (decl.prop === "color" && isBareAccentColorValue(decl.value)) {
				violations.push(`${relPath}:${decl.source?.start?.line ?? 0} bare accent text ${decl.prop}: ${decl.value}`);
			}
			if (decl.important && decl.prop === "color" && relPath.endsWith("shiftStudio.css")) {
				violations.push(`${relPath}:${decl.source?.start?.line ?? 0} disallowed !important on ${decl.prop}: ${decl.value}`);
			}
		});

		root.walkRules((rule) => {
			let bg = "";
			let fg = "";
			rule.walkDecls((d) => {
				if (d.prop === "background" || d.prop === "background-color") bg = d.value.trim();
				if (d.prop === "color") fg = d.value.trim();
			});
			const bgUsesTealVar = bg.startsWith("var(--teal)") || bg.startsWith("var(--teal,");
			const fgHexes = extractHexLiterals(fg);
			if (bgUsesTealVar && (fgHexes.includes("#ffffff") || fgHexes.includes("#fff"))) {
				violations.push(`${relPath}:${rule.selector} uses var(--teal) background with hardcoded white text`);
			}
		});
	}
	return violations;
}

describe("Batch129 WCAG 11 Themes + OLED + A4 Print + Honesty", () => {
	it("1. 01-tokens.css maintains WCAG AA >=4.5:1 across all 11 themes + oled", () => {
		const tokensCss = fs.readFileSync(path.join(webSrcDir, "styles/layers/01-tokens.css"), "utf8");
		const parsed = parseTokensCss(tokensCss);
		const pairs: readonly (readonly [string, string])[] = [
			["--ink", "--paper"],
			["--ink", "--paper-soft"],
			["--ink", "--paper-strong"],
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--teal-surface"],
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-hover"],
			["--warn-fg", "--warn-bg"],
			["--ok-fg", "--ok-bg"],
			["--bad-fg", "--bad-bg"],
		];
		const failures: string[] = [];
		for (const theme of ALL_THEMES) {
			failures.push(...collectWcagFailures(parsed, theme, pairs, ["--paper"]));
		}
		assert.deepEqual(failures, [], failures.join("\n"));
	});

	it("2. PostCSS AST verifies zero raw hex/neon fills and zero bare primary text across all 10 edited CSS files", () => {
		const tokensCss = fs.readFileSync(path.join(webSrcDir, "styles/layers/01-tokens.css"), "utf8");
		const parsedTokens = parseTokensCss(tokensCss);
		const violations = collectCssAstViolations(webSrcDir, EDITED_CSS_FILES);

		// Tie PostCSS verification directly to parsed theme tokens contrast (SUT)
		for (const theme of ALL_THEMES) {
			const failures = collectWcagFailures(parsedTokens, theme, [["--primary-fg", "--primary"]], ["--paper"]);
			violations.push(...failures);
		}
		assert.deepEqual(violations, [], violations.join("\n"));
	});

	it("3. photoGridBadges.css & scannerCockpit.css use var(--primary) + var(--primary-fg) (cyber_xray safe)", () => {
		const photoBadgesRoot = postcss.parse(
			fs.readFileSync(path.join(webSrcDir, "components/photography/styles/photoGridBadges.css"), "utf8"),
		);
		let shadeChecked = false;
		let toothChecked = false;
		photoBadgesRoot.walkRules((rule) => {
			if (rule.selector.includes("shade-badge") || rule.selector.includes("tooth-badge")) {
				let bg = "";
				let color = "";
				rule.walkDecls((d) => {
					if (d.prop === "background") bg = d.value.trim();
					if (d.prop === "color") color = d.value.trim();
				});
				assert.equal(bg, "var(--primary)", `${rule.selector} must use var(--primary)`);
				assert.equal(color, "var(--primary-fg)", `${rule.selector} must use var(--primary-fg)`);
				if (rule.selector.includes("shade-badge")) shadeChecked = true;
				if (rule.selector.includes("tooth-badge")) toothChecked = true;
			}
		});
		assert.ok(shadeChecked && toothChecked);

		const scannerRoot = postcss.parse(
			fs.readFileSync(path.join(webSrcDir, "components/scanner/scannerCockpit.css"), "utf8"),
		);
		let matched = 0;
		scannerRoot.walkRules((rule) => {
			if (
				rule.selector === ".scanner-preset-btn.active" ||
				rule.selector === ".scanner-patient-avatar" ||
				rule.selector === ".scanner-primary-cta"
			) {
				let bg = "";
				let color = "";
				rule.walkDecls((d) => {
					if (d.prop === "background") bg = d.value.trim();
					if (d.prop === "color") color = d.value.trim();
				});
				assert.equal(bg, "var(--primary)", `${rule.selector} bg`);
				assert.equal(color, "var(--primary-fg)", `${rule.selector} color`);
				matched += 1;
			}
		});
		assert.equal(matched, 3);
	});

	it("4. A4 white-paper print stylesheets enforce #0f766e (>=5.47:1) and emerald-graphite inks", () => {
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(parseColor("#0f766e"), white) >= 5.4);
		assert.ok(contrastRatio(parseColor("#0b1110"), white) >= 18);
		assert.ok(contrastRatio(parseColor("#3f544f"), white) >= 7.5);

		const sampleWarrantyCss = [
			WARRANTY_CERTIFICATE_BASE_CSS,
			WARRANTY_CERTIFICATE_TABLE_CSS,
			WARRANTY_REMEDIATION_ACT_CSS,
		].join("\n");
		assert.ok(sampleWarrantyCss.includes("#0f766e"));
		assert.equal(sampleWarrantyCss.includes("#0f172a"), false);
		assert.equal(sampleWarrantyCss.includes("#334155"), false);

		const remediationHtml = renderCertificateRemediations([
			{
				id: "r1",
				orderNumber: "АГ-1",
				toothNumber: "16",
				performedAtIso: "2026-12-01T10:00:00.000Z",
				defectTitle: "Скол края",
				remediationAction: "Полировка",
				materialsDeducted: [],
			},
		]);
		assert.equal(remediationHtml.includes("#0f172a"), false);

		const memoHtml = generatePatientMemoPrintHtml({
			clinic: "Тест",
			address: "ул. Мира, 1",
			phone: "+7 900 000-00-00",
			patientName: "Тест Пациент",
			docName: "Врач",
			prescriptionDate: "30.12.2026",
			activeItems: CANONICAL_DENTAL_DRUGS.slice(0, 1),
		});
		assert.ok(memoHtml.includes("#0f766e"));
		assert.equal(memoHtml.includes("#0d9488"), false);

		const shiftHtml = renderDoctorShiftStatementHtml({
			doctorFullName: "Тест Врач",
			doctorSpecialtyRu: "Терапевт",
			clinicName: "Тест",
			todayLabel: "30.12.2026",
			shiftStats: {
				totalAppointments: 1,
				completedCount: 1,
				inProgressCount: 0,
				totalRevenueRub: 1000,
				doctorCommissionPct: 30,
			},
			cashRub: 1000,
			cardRub: 0,
			sbpRub: 0,
			depositRub: 0,
			effectiveTotalCashRub: 1000,
			emrSigned: 1,
			countedCashRub: 1000,
			cashDifferenceRub: 0,
			isCashBalanced: true,
			cashboxName: "Касса 1",
			fiscalDocNumber: "Z-1",
			compensationModel: "piece_rate",
			calculatedPayoutRub: 300,
			labDeductionsRub: 0,
		});
		assert.ok(shiftHtml.includes("#0f766e"));
		assert.equal(shiftHtml.includes("#0d9488"), false);
		assert.equal(shiftHtml.includes("#0f172a"), false);

		const encashHtml = renderEncashmentStatementHtml({
			doctorFullName: "Тест Врач",
			clinicName: "Тест",
			encashmentAmount: 1000,
			effectiveTotalRub: 1000,
			cashRub: 1000,
			cardRub: 0,
			sbpRub: 0,
			depositRub: 0,
			doctorCommissionPct: 30,
			estimatedDoctorPayoutRub: 300,
		});
		assert.ok(encashHtml.includes("#0f766e"));
		assert.equal(encashHtml.includes("#0d9488"), false);
		assert.equal(encashHtml.includes("#0f172a"), false);

		const photoPrintHtml = generateBeforeAfterPrintableHtml({
			clinicName: "Тест",
			patientName: "Пациент",
			patientCardNumber: "1",
			doctorName: "Врач",
			beforeTitle: "До",
			afterTitle: "После",
		});
		assert.equal(photoPrintHtml.includes("#0f172a"), false);
		assert.equal(photoPrintHtml.includes("#334155"), false);
	});

	it("5. telephony: honest PBX status (no fake online) + 44px mobile targets + semantic tokens", () => {
		const offlineHeader = renderToStaticMarkup(
			React.createElement(TelephonyStudioHeader, {
				activeLineId: "1",
				isWsConnected: false,
				activeMobileTab: "journal",
				onTabChange: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(offlineHeader.includes("АТС не подключена"));
		assert.ok(offlineHeader.includes("Офлайн"));
		assert.equal(offlineHeader.includes("SIP АТС подключена"), false);
		assert.ok(offlineHeader.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));

		const onlineHeader = renderToStaticMarkup(
			React.createElement(TelephonyStudioHeader, {
				activeLineId: "1",
				isAtsConnected: true,
				activeMobileTab: "journal",
				onTabChange: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(onlineHeader.includes("АТС подключена"));
		assert.ok(onlineHeader.includes("Онлайн"));

		const actionsHtml = renderToStaticMarkup(
			React.createElement(TelephonyCallLogItemActions, {
				item: {
					id: "c1",
					callId: "c1",
					direction: "inbound",
					status: "missed",
					phone: "+79991112233",
					timestamp: "2026-12-30T08:00:00.000Z",
				},
				itemKey: "c1",
				matchedPatient: null,
				isKnown: false,
				kind: "missed",
				isAudioOpen: false,
				onToggleAudio: () => {},
				onQuickBook: () => {},
				onCallback: () => {},
			}),
		);
		assert.ok(actionsHtml.includes("max-md:min-h-[44px]"));
		assert.ok(actionsHtml.includes("text-[var(--primary-text)]"));

		const tabsHtml = renderToStaticMarkup(
			React.createElement(TelephonyDrawerTabs, {
				activeTab: "call",
				onSelectTab: () => {},
			}),
		);
		assert.ok(tabsHtml.includes("max-md:min-h-[44px]"));
		assert.ok(tabsHtml.includes("text-[var(--primary-text)]"));

		const slaHtml = renderToStaticMarkup(
			React.createElement(TelephonySlaBanner, {
				slaSummary: {
					totalUnhandledCount: 2,
					overdueCount: 0,
					withinSlaCount: 2,
					nearestRemainingSeconds: 300,
				},
				activeFilter: "all",
				onFilterChange: () => {},
			}),
		);
		assert.ok(slaHtml.includes("max-md:min-h-[44px]"));
		assert.ok(slaHtml.includes("text-[var(--primary-text)]"));

		const capsuleCtrl: IncomingCallPopupController = {
			isCallAnswered: false,
			isCallEnded: false,
			elapsedSeconds: 5,
			callerName: "Тест Абонент",
			formattedPhone: "+7 (999) 111-22-33",
			secondaryLine: {
				lineId: 2,
				state: "ringing",
				call: {
					id: "c2",
					callId: "c2",
					phone: "+79990001122",
					direction: "inbound",
					status: "ringing",
				},
			},
			handleSwitchAndAnswerSecondaryLine: () => {},
			handleResumeSecondaryLine: () => {},
			handleAnswerCall: () => {},
			handleReject: () => {},
			handleEndCall: () => {},
			dismissCall: () => {},
			closeCallDrawer: () => {},
			setIsExpanded: () => {},
			lastVisitSummary: null,
			isKnownPatient: false,
			handleToggleCardDrawer: () => {},
			handleQuickBook: () => {},
		} as IncomingCallPopupController;
		const capsuleHtml = renderToStaticMarkup(
			React.createElement(IncomingCallCapsuleBar, { ctrl: capsuleCtrl }),
		);
		assert.ok(capsuleHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.equal(capsuleHtml.includes("bg-[var(--warning,#f59e0b)] text-white"), false);
		assert.ok(capsuleHtml.includes("text-[var(--primary-text)]"));
	});

	it("6. shift: semantic tokens, .dente-money alignment, zero disabled close CTA", () => {
		const journalHtml = renderToStaticMarkup(
			React.createElement(CashShiftJournalView, {
				clinicName: "Клиника",
				initialShifts: [],
			}),
		);
		assert.ok(journalHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));

		const breakdownHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftCloseBreakdownCard, {
				cashRub: 1000,
				cardRub: 2000,
				sbpRub: 500,
				depositRub: 0,
				effectiveTotalCashRub: 3500,
			}),
		);
		assert.ok(breakdownHtml.includes("dente-money font-sans tabular-nums text-right"));
		assert.equal(breakdownHtml.includes("#0f172a"), false);

		const compHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftCloseCompensationModel, {
				shiftStats: {
					totalAppointments: 1,
					completedCount: 1,
					inProgressCount: 0,
					totalRevenueRub: 10000,
					doctorCommissionPct: 30,
				},
				compensationModel: "piece_rate",
				onSetCompensationModel: () => {},
				commissionPct: 30,
				onSetCommissionPct: () => {},
				labDeductionsRub: 0,
				onSetLabDeductionsRub: () => {},
				fixedRentRub: 0,
				onSetFixedRentRub: () => {},
				baseSalaryRub: 0,
				onSetBaseSalaryRub: () => {},
				calculatedPayoutRub: 3000,
			}),
		);
		assert.ok(compHtml.includes("dente-money font-sans tabular-nums text-right"));
		assert.ok(compHtml.includes("text-[var(--primary-text)]"));

		const closeHeaderHtml = renderToStaticMarkup(
			React.createElement(DoctorShiftCloseHeader, {
				doctorFullName: "Врач",
				doctorSpecialtyRu: "Терапевт",
				todayLabel: "30.12.2026",
				onClose: () => {},
			}),
		);
		assert.ok(closeHeaderHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));
		assert.equal(closeHeaderHtml.includes("#0d9488"), false);

		const drawerHtml = renderToStaticMarkup(
			React.createElement(ShiftDrawerActions, {
				expectedCashInDrawerKop: 100000,
				countedCashRub: 1000,
				setCountedCashRub: () => {},
				cashDiscrepancyKop: 0,
				isCashMatched: true,
				cardRevenueKop: 0,
				isTerminalReconciled: true,
				setIsTerminalReconciled: () => {},
				encashmentOption: "full",
				setEncashmentOption: () => {},
				retainedChangeRub: 0,
				setRetainedChangeRub: () => {},
				printZReport: true,
				setPrintZReport: () => {},
			}),
		);
		assert.ok(drawerHtml.includes("!bg-[var(--teal-surface)] !text-[var(--primary-text)]"));
		assert.equal(drawerHtml.includes("text-[var(--primary)]"), false, "ShiftDrawerActions must not emit bare text-[var(--primary)]");
		assert.equal(drawerHtml.includes("text-[var(--teal)]"), false, "ShiftDrawerActions must not emit bare text-[var(--teal)]");

		const studioHtml = renderToStaticMarkup(
			React.createElement(ShiftStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "closing",
			}),
		);
		assert.ok(studioHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));
		assert.equal(/<button\b[^>]*\sdisabled(?:=["'][^"']*["'])?(?=[\s>])/i.test(studioHtml), false);
	});

	it("7. scanner, imaging (darkroom), photography, warranty, prescriptions, sync, theme, dicom, presence", () => {
		// Scanner honest status
		const scannerIdle = renderToStaticMarkup(
			React.createElement(ScannerHeaderBar, {
				activeSubTab: "scanner",
				onSelectSubTab: () => {},
			}),
		);
		assert.ok(scannerIdle.includes("Ожидание камеры"));
		assert.equal(scannerIdle.includes("Сканер активен"), false);
		assert.ok(scannerIdle.includes("text-[var(--primary-text)]"));

		const scannerReady = renderToStaticMarkup(
			React.createElement(ScannerHeaderBar, {
				activeSubTab: "scanner",
				onSelectSubTab: () => {},
				isCameraReady: true,
			}),
		);
		assert.ok(scannerReady.includes("Камера подключена"));

		const presetsHtml = renderToStaticMarkup(
			React.createElement(ScannerDocumentPresets, {
				selectedDocType: "passport_rf",
				onSelectDocType: () => {},
				availableCameras: [],
				selectedCameraId: "",
				onSelectCameraId: () => {},
			}),
		);
		assert.ok(presetsHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));

		const imgControlsHtml = renderToStaticMarkup(
			React.createElement(ScannerImageControls, {
				filterMode: "original",
				onFilterChange: () => {},
				ocrSummary: "Распознано",
			}),
		);
		assert.ok(imgControlsHtml.includes("bg-[var(--teal-soft)]") && imgControlsHtml.includes("text-[var(--primary-text)]"));

		// Imaging darkroom
		assert.equal(CLINICAL_IMAGING_COLORS.panelDarkBg, "#111918");
		assert.ok(VR_PRESET_CONFIGS.dense_bone.bgStyle.includes("#0b1110"));
		const kindFilterHtml = renderToStaticMarkup(
			React.createElement(ImagingKindFilterBar, {
				imagingKindFilter: "all",
				setImagingKindFilter: () => {},
				imagingKindOptions: ["periapical"],
				imagingKindLabels: { periapical: "Прицельный" },
			}),
		);
		assert.ok(kindFilterHtml.includes("focus:ring-[var(--focus-ring)]"));
		assert.equal(kindFilterHtml.includes("ring-teal-600"), false);

		const rvgHtml = renderToStaticMarkup(React.createElement(RvgSensorVectorVisualizer, {}));
		assert.ok(rvgHtml.includes("var(--palette-teal-300)"));
		assert.equal(rvgHtml.includes("bg-teal-500"), false);

		const dropzoneHtml = renderToStaticMarkup(
			React.createElement(DicomViewerModalDropzone, {
				isDragOver: false,
				setIsDragOver: () => {},
				onDrop: () => {},
				onFileInputClick: () => {},
			}),
		);
		assert.ok(dropzoneHtml.includes("var(--palette-teal-300)"));
		assert.equal(dropzoneHtml.includes("bg-teal-500"), false);

		const orientHtml = renderToStaticMarkup(
			React.createElement(ImagingOrientationGroup, {
				imagingViewerState: { ...DEFAULT_VIEWPORT_STATE, flipHorizontal: true },
				setImagingViewerState: () => {},
			}),
		);
		assert.ok(orientHtml.includes("border-[var(--palette-teal-500)]"));

		const zoomHtml = renderToStaticMarkup(
			React.createElement(ImagingZoomPanGroup, {
				imagingViewerState: DEFAULT_VIEWPORT_STATE,
				setImagingViewerState: () => {},
				isPanActive: true,
				setIsPanActive: () => {},
				setIsRulerActive: () => {},
			}),
		);
		assert.ok(zoomHtml.includes("border-[var(--palette-teal-500)]"));

		const rulerHtml = renderToStaticMarkup(
			React.createElement(ImagingFilterRulerGroup, {
				imagingViewerState: { ...DEFAULT_VIEWPORT_STATE, inverted: true },
				setImagingViewerState: () => {},
				enhancementOn: false,
				setEnhancementOn: () => {},
				isRulerActive: false,
				setIsRulerActive: () => {},
				setIsPanActive: () => {},
				rulerMeasurements: [{ id: "m1", x1: 0, y1: 0, x2: 10, y2: 10, mm: 5 }],
				setRulerMeasurements: () => {},
			}),
		);
		assert.ok(rulerHtml.includes("bg-[var(--palette-teal-700)]"));

		// Photography
		const dsdEmpty = renderToStaticMarkup(React.createElement(DsdEmptyState, { onUploadClick: () => {} }));
		assert.ok(dsdEmpty.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));

		const dsdHeader = renderToStaticMarkup(
			React.createElement(DsdStudioHeader, {
				patientName: "Пациент",
				doctorName: "Врач",
				effectivePhotos: [],
				activePhotoUrl: "",
				setActivePhotoUrl: () => {},
				onUploadPhoto: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(dsdHeader.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));

		const vitaHtml = renderToStaticMarkup(
			React.createElement(VitaShadeSelector, {
				onBeforeShadeChange: () => {},
				onAfterShadeChange: () => {},
			}),
		);
		assert.ok(vitaHtml.includes("text-[var(--primary-text)]"));

		const stratHtml = renderToStaticMarkup(
			React.createElement(VitaStratificationPanel, {
				strat: { cervical: "A3", body: "A2", incisal: "A1" },
				onChange: () => {},
			}),
		);
		assert.ok(stratHtml.includes("var(--primary-text)"));
		assert.equal(stratHtml.includes("#0d9488"), false);

		const blendHtml = renderToStaticMarkup(
			React.createElement(PresentationBlendViewport, {
				state: {
					beforeImageUrl: "a.png",
					afterImageUrl: "b.png",
					beforeLabel: "До",
					afterLabel: "После",
					blendOpacity: 0.5,
					splitDirection: "vertical",
					splitPercent: 50,
					mode: "blend",
					theme: "dark",
					isFullscreen: false,
					clinicName: "Тест",
					patientName: "Пациент",
					clinicalStages: [],
					colors: {
						bg: "#0b1110",
						text: "#e9f2ef",
						mutedText: "#9eb3ad",
						cardBg: "#111918",
						viewportBg: "#0b1110",
						headerBg: "#111918",
						headerBorder: "#1c2926",
						subBarBg: "#111918",
						subBarBorder: "#1c2926",
						frameBorder: "#1c2926",
						titleColor: "#e9f2ef",
					},
				},
			}),
		);
		assert.ok(blendHtml.includes("var(--palette-teal-300)"));
		assert.equal(blendHtml.includes("#2dd4bf"), false);

		const presHeaderHtml = renderToStaticMarkup(
			React.createElement(PresentationHeader, {
				state: {
					beforeImageUrl: "a.png",
					afterImageUrl: "b.png",
					beforeLabel: "До",
					afterLabel: "После",
					blendOpacity: 0.5,
					splitDirection: "vertical",
					splitPercent: 50,
					mode: "split",
					theme: "dark",
					isFullscreen: false,
					clinicName: "Тест",
					patientName: "Пациент",
					clinicalStages: [],
					colors: {
						bg: "#0b1110",
						text: "#e9f2ef",
						mutedText: "#9eb3ad",
						cardBg: "#111918",
						viewportBg: "#0b1110",
						headerBg: "#111918",
						headerBorder: "#1c2926",
						subBarBg: "#111918",
						subBarBorder: "#1c2926",
						frameBorder: "#1c2926",
						titleColor: "#e9f2ef",
					},
				},
				onModeChange: () => {},
				onThemeToggle: () => {},
				onFullscreenToggle: () => {},
				onClose: () => {},
			}),
		);
		// Batch530 (d6c2bc7cc6) upgraded PresentationHeader active tab to Apple segmented pill on var(--paper)
		assert.ok(presHeaderHtml.includes('aria-selected="true"'));
		assert.ok(presHeaderHtml.includes("bg-[var(--paper)] text-[var(--primary-text)]"));
		assert.equal(presHeaderHtml.includes("text-[var(--primary)]"), false);
		assert.equal(presHeaderHtml.includes("#0d9488"), false);

		// Warranty
		const warrantyPreview = renderToStaticMarkup(
			React.createElement(WarrantyPreviewPrint, { certificateHtml: "<p>OK</p>" }),
		);
		assert.ok(warrantyPreview.includes("text-[var(--primary-text)]"));
		assert.equal(warrantyPreview.includes("text-[var(--teal)]"), false);

		const shareHtml = renderToStaticMarkup(
			React.createElement(WarrantyShareMenu, {
				isOpen: true,
				copiedMemo: false,
				copiedLink: false,
				onToggle: () => {},
				onShareWhatsApp: () => {},
				onShareTelegram: () => {},
				onCopyMemo: () => {},
				onCopyLink: () => {},
			}),
		);
		assert.ok(shareHtml.includes("text-[var(--primary-text)]"));

		const catHtml = renderToStaticMarkup(
			React.createElement(WarrantyCategoryPresetsBar, {
				activeCategory: "implant_fixture",
				currentWorkTitle: "",
				onApplyStarQuickPreset: () => {},
				onSelectCategory: () => {},
			}),
		);
		assert.ok(catHtml.includes("text-[var(--primary-text)]"));

		const riskCalc = calculateWarrantyTerms({
			category: "composite_restoration",
			riskFactors: {
				hygieneScore: 0.5,
				bruxism: false,
				smoking: "none",
				diabetes: "none",
				malocclusion: false,
				periodontitis: "none",
			},
			issueDate: "2026-12-30",
		});
		const riskHtml = renderToStaticMarkup(
			React.createElement(WarrantyRiskFactorsPanel, {
				riskFactors: {
					hygieneScore: 0.5,
					bruxism: false,
					smoking: "none",
					diabetes: "none",
					malocclusion: false,
					periodontitis: "none",
				},
				onRiskFactorsChange: () => {},
				calculation: riskCalc,
			}),
		);
		assert.ok(riskHtml.includes("text-[var(--primary-text)]"));

		const teethHtml = renderToStaticMarkup(
			React.createElement(WarrantyTeethFormula, {
				selectedTeeth: [],
				items: [
					{
						id: "w1",
						toothNumber: "16",
						category: "composite_restoration",
						clinicalWorkTitle: "Пломба",
						materialName: "Композит",
						manufacturer: "",
						country: "",
						baseWarrantyMonths: 12,
						baseServiceLifeMonths: 36,
					},
				],
				onToggleTooth: () => {},
			}),
		);
		assert.ok(teethHtml.includes("text-[var(--primary-text)]"));

		const remFormHtml = renderToStaticMarkup(
			React.createElement(WarrantyRemediationForm, {
				items: [],
				selectedRemediationTooth: "",
				onSelectRemediationTooth: () => {},
				selectedDefectType: "chip",
				onSelectDefectType: () => {},
				customRemediationFinding: "",
				onFindingChange: () => {},
				customRemediationAction: "",
				onActionChange: () => {},
				remediationMaterials: [],
				remediationNotes: "",
				onNotesChange: () => {},
				onCreateRemediation: () => {},
			}),
		);
		assert.ok(remFormHtml.includes("text-[var(--primary-text)]"));

		// Prescriptions
		const rxSheet = renderToStaticMarkup(
			React.createElement(PrescriptionPrintSheet, { formType: "standard", items: [] }),
		);
		assert.ok(rxSheet.includes("text-[var(--primary-text)]"));

		const firstDrug = CANONICAL_DENTAL_DRUGS[0];
		assert.ok(firstDrug);
		const rxList = renderToStaticMarkup(
			React.createElement(PrescriptionDrugList, {
				searchQuery: "",
				onSearchChange: () => {},
				activeCategory: "all",
				onSelectCategory: () => {},
				filteredDrugs: [firstDrug],
				selectedDrugIds: [firstDrug.id],
				onToggleDrug: () => {},
				selectedDrugs: [firstDrug],
				onRemoveDrug: () => {},
				onClearDrugs: () => {},
				hasPenicillinAllergy: false,
				hasNsaidAllergy: false,
			}),
		);
		assert.ok(rxList.includes("text-[var(--primary-text)]"));

		// Sync
		const queueHtml = renderToStaticMarkup(
			React.createElement(OfflineMutationQueueViewer, { items: [] }),
		);
		assert.ok(queueHtml.includes("bg-[var(--teal-surface)] text-[var(--primary-text)]"));

		const netHtml = renderToStaticMarkup(React.createElement(NetworkStatusIndicator, {}));
		assert.equal(netHtml.includes("#0d9488"), false);
		assert.equal(netHtml.includes("#059669"), false);
		assert.ok(netHtml.includes("var(--ok-fg)"));

		// Theme
		const lightTheme = DENTE_THEMES.find((t) => t.id === "light");
		const darkTheme = DENTE_THEMES.find((t) => t.id === "dark");
		assert.equal(lightTheme?.primaryDot, "#0f766e");
		assert.equal(darkTheme?.secondaryDot, "#111918");
		assert.equal(darkTheme?.primaryDot, "#2dd4bf");
		const themeModal = renderToStaticMarkup(
			React.createElement(ThemeSwitcherModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(themeModal.includes("text-[var(--primary-text)]"));

		// DICOM
		const dicomHeader = renderToStaticMarkup(
			React.createElement(DicomArchiveStatusHeader, {
				status: "Готово",
				syncBadge: { type: "synced", text: "Сохранено" },
				loading: false,
				progressPercent: null,
			}),
		);
		assert.ok(dicomHeader.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));
		assert.equal(dicomHeader.includes("bg-teal-500"), false);

		const dicomUploader = renderToStaticMarkup(
			React.createElement(DicomArchiveUploader, { onImagesLoaded: () => {} }),
		);
		assert.equal(dicomUploader.includes("border-teal-500"), false);
		assert.equal(dicomUploader.includes("#0f172a"), false);

		// Presence
		const presenceHtml = renderToStaticMarkup(
			React.createElement(SoftPresenceIndicator, {
				activePeers: [
					{
						staffId: "s1",
						staffName: "Анна Петрова",
						role: "doctor",
						lastSeenMs: Date.now(),
					},
				],
				summaryText: "В карте: Анна Петрова",
			}),
		);
		assert.ok(presenceHtml.includes("text-[var(--primary-text)]"));
		assert.equal(presenceHtml.includes("text-[var(--primary)]"), false, "SoftPresenceIndicator must not emit bare text-[var(--primary)]");
		assert.equal(presenceHtml.includes("text-[var(--teal)]"), false, "SoftPresenceIndicator must not emit bare text-[var(--teal)]");
	});
});
