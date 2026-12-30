/**
 * Batch141: Residual rgba(13,148,136,...) tokens, NetworkStatusIndicator fallback,
 * FamilyMemberRowItem copy & tokens, PatientTimeline darkroom/secondary tokens,
 * and bookingTelegramCard.css flat semantic surface (6G Live SUT + PostCSS AST).
 *
 * Zero source-grep, zero `any`, zero `as unknown as`, zero non-null assertions.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	DENTE_BACKUP_MAGIC_V2,
	type DryRunRestoreResult,
	type ImagingStudy,
} from "@dental/shared";
import { FileText } from "lucide-react";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../testCssStub.mjs";
import { BookingTelegram1Tap } from "../components/booking/BookingTelegram1Tap";
import { CatalogCard } from "../components/documents/catalog/CatalogCard";
import { FamilyMemberRowItem } from "../components/patients/family/familyWalletModal/FamilyMemberRowItem";
import { PatientTimelineCardActions } from "../components/patients/patientTimeline/PatientTimelineCardActions";
import { PatientTimelineFilters } from "../components/patients/patientTimeline/PatientTimelineFilters";
import { OfflineBackupVaultPanel } from "../components/settings/OfflineBackupVaultPanel";
import { WizardVerifyStage } from "../components/settings/backupVaultModules/WizardVerifyStage";
import { ClinicLicenseActivitiesGrid } from "../components/settings/clinic/legalModules/ClinicLicenseActivitiesGrid";
import { TaxSystemSelector } from "../components/settings/clinic/taxationModules/TaxSystemSelector";
import { NetworkStatusIndicator } from "../components/sync/NetworkStatusIndicator";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const BOOKING_TG_CSS = readFileSync(
	path.join(WEB_SRC, "components/booking/styles/bookingTelegramCard.css"),
	"utf8",
);
const INFORMED_CONSENT_CSS = readFileSync(
	path.join(WEB_SRC, "components/consents/informedConsent.css"),
	"utf8",
);
const BOTTOM_NAV_TRIGGER_CSS = readFileSync(
	path.join(WEB_SRC, "components/workspaceActions/workspaceActionStyles/bottomNavTrigger.css"),
	"utf8",
);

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

const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);
const BOOKING_TG_AST = postcss.parse(BOOKING_TG_CSS, { from: "bookingTelegramCard.css" });
const INFORMED_CONSENT_AST = postcss.parse(INFORMED_CONSENT_CSS, { from: "informedConsent.css" });
const BOTTOM_NAV_TRIGGER_AST = postcss.parse(BOTTOM_NAV_TRIGGER_CSS, {
	from: "bottomNavTrigger.css",
});

const SAMPLE_DRY_RUN_BASE: DryRunRestoreResult = {
	dryRunSuccess: true,
	checksumVerified: true,
	integrityGrade: "EXCELLENT",
	totalRecordsCount: 12,
	estimatedPayloadSizeBytes: 4096,
	warnings: [],
	errors: [],
	header: {
		magic: DENTE_BACKUP_MAGIC_V2,
		version: 2,
		organizationId: "org-b141",
		clinicName: "Тест",
		createdAt: "2026-12-30T10:00:00.000Z",
		algorithm: "AES-GCM-256",
		salt: "salt",
		iv: "iv",
		payloadSha256: "abc123",
		itemsCount: {
			mutations: 2,
			drafts: 1,
			clinicalCache: 3,
			schedules: 2,
			patients: 4,
			odontograms: 0,
			pricelists: 0,
			icd10: 0,
			payments: 0,
		},
	},
	previewStats: {
		mutations: 2,
		drafts: 1,
		clinicalCache: 3,
		schedules: 2,
		patients: 4,
		odontograms: 0,
		pricelists: 0,
		icd10: 0,
		payments: 0,
	},
	schemaValidation: {
		mutationsValid: true,
		draftsValid: true,
		clinicalCacheValid: true,
		schedulesValid: true,
		patientsValid: true,
		odontogramsValid: true,
		pricelistsValid: true,
		icd10Valid: true,
		paymentsValid: true,
	},
};

const SAMPLE_CBCT_STUDY: ImagingStudy = {
	id: "b141-cbct-001",
	organizationId: "org-b141",
	patientId: "pat-b141",
	patientFullName: "Тестова Анна Сергеевна",
	dicomPatientName: "Testova A.",
	dicomPatientId: "DICOM-B141-1",
	dicomBirthDate: "1990-01-01",
	kind: "cbct",
	title: "КЛКТ верхней челюсти",
	modality: "CT",
	seriesDescription: "FOV 10x10",
	studyDate: "2026-12-30",
	capturedAt: "2026-12-30T10:00:00.000Z",
	sliceCount: 400,
	dimensions: "512x512x400",
	voxelSpacing: "0.2mm",
	fileSizeBytes: 100000000,
	bindingStatus: "auto_bound",
	bindingConfidence: 100,
	sourceKind: "folder_watch",
	sourceName: "Scanner",
	status: "available",
	visitId: null,
	toothCode: "16",
	region: "maxilla",
	aiSummary: null,
	previewUrl: null,
	viewerUrl: null,
};

const SAMPLE_OPG_STUDY: ImagingStudy = {
	...SAMPLE_CBCT_STUDY,
	id: "b141-opg-002",
	kind: "opg",
	title: "Ортопантомограмма",
	modality: "PAN",
	sliceCount: 1,
	toothCode: null,
	region: "full_arch",
};

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function getRuleDecls(ast: postcss.Root, selector: string): Record<string, string> {
	const out: Record<string, string> = {};
	ast.walkRules((rule) => {
		const matched = rule.selectors.some((sel) => sel.trim() === selector);
		if (matched) {
			rule.walkDecls((decl) => {
				out[decl.prop.trim().toLowerCase()] = decl.value.trim();
			});
		}
	});
	return out;
}

function getBookingDecls(selector: string): Record<string, string> {
	return getRuleDecls(BOOKING_TG_AST, selector);
}

describe("Batch141 — Residual rgba tokens, Family copy, Timeline colors & Telegram card", () => {
	it("1. 01-tokens.css defines required tokens & keeps WCAG AA >=4.5:1 across all 11 themes + oled", () => {
		const requiredRootTokens = [
			"--teal-surface",
			"--teal-soft",
			"--teal-border",
			"--ok-fg",
			"--ok-bg",
			"--warn-fg",
			"--bad-fg",
			"--primary",
			"--primary-hover",
			"--primary-fg",
			"--primary-text",
			"--paper-soft",
			"--line",
			"--shadow-1",
			"--shadow-2",
		];
		for (const token of requiredRootTokens) {
			const resolved = resolveToken(PARSED_TOKENS, token, null);
			assert.ok(resolved, `Missing :root token ${token}`);
		}

		const pairs: readonly (readonly [string, string])[] = [
			["--ink", "--paper"],
			["--ink", "--paper-soft"],
			["--ink", "--paper-strong"],
			["--ink", "--teal-surface"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--teal-surface"],
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-hover"],
			["--ok-fg", "--ok-bg"],
			["--ok-fg", "--paper"],
			["--ok-fg", "--paper-soft"],
			["--warn-fg", "--paper"],
			["--warn-fg", "--paper-soft"],
			["--bad-fg", "--paper-soft"],
		];
		const failures: string[] = [];
		const darkroomPresetBg = parseColor("#080d18");
		const white = parseColor("#ffffff");

		for (const theme of ALL_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, pairs, ["--paper", "--paper-soft"]));
			const tealSurface = resolveToken(PARSED_TOKENS, "--teal-surface", theme);
			assert.ok(tealSurface, `Missing --teal-surface for ${theme ?? ":root"}`);
			const compositedHover = alphaOver(parseColor(tealSurface.value), darkroomPresetBg);
			const hoverRatio = contrastRatio(white, compositedHover);
			if (hoverRatio < 4.5) {
				failures.push(`${theme ?? ":root"}: #ffffff on --teal-surface over #080d18 = ${hoverRatio.toFixed(2)}:1 < 4.5:1`);
			}
		}
		assert.deepEqual(failures, [], failures.join("\n"));
	});

	it("2. bookingTelegramCard.css PostCSS AST enforces flat semantic surface with zero gradient or raw Telegram blue", () => {
		const cardDecls = getBookingDecls(".dbw-tg-1tap-card");
		assert.equal(cardDecls["background"], "var(--paper-soft)");
		assert.equal(cardDecls["border"], "1px solid var(--line)");

		const btnDecls = getBookingDecls(".dbw-tg-share-btn");
		assert.equal(btnDecls["border"], undefined, ".dbw-tg-share-btn must not erase secondary button border");
		assert.equal(btnDecls["box-shadow"], "var(--shadow-1)");

		const btnHoverDecls = getBookingDecls(".dbw-tg-share-btn:hover");
		assert.equal(btnHoverDecls["box-shadow"], "var(--shadow-2)");

		const forbiddenDecls: string[] = [];
		BOOKING_TG_AST.walkDecls((decl) => {
			if (decl.value.includes("linear-gradient")) {
				forbiddenDecls.push(`${decl.prop}: ${decl.value}`);
			}
			if (decl.value.includes("34, 158, 217")) {
				forbiddenDecls.push(`${decl.prop}: ${decl.value}`);
			}
		});
		assert.deepEqual(forbiddenDecls, [], forbiddenDecls.join("\n"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(BookingTelegram1Tap, {
				patientName: "Анна",
				onShareContact: () => {},
			}),
		);
		assert.ok(cardHtml.includes("dbw-tg-1tap-card"));
		assert.ok(cardHtml.includes("dbw-tg-share-btn"));
		assert.equal(cardHtml.includes("linear-gradient"), false);
	});

	it("3. Settings residual rgba(13,148,136,...) components emit semantic tokens and honest checksum error color", () => {
		const licenseHtml = renderToStaticMarkup(
			React.createElement(ClinicLicenseActivitiesGrid, {
				activeActivities: ["therapy"],
				toggleActivity: () => {},
			}),
		);
		assert.ok(licenseHtml.includes("bg-[var(--teal-surface)]"));
		assert.equal(licenseHtml.includes("13,148,136"), false);

		const taxHtml = renderToStaticMarkup(
			React.createElement(TaxSystemSelector, {
				activeTaxation: "usn_income",
				onSelectTaxation: () => {},
			}),
		);
		assert.ok(taxHtml.includes("bg-[var(--teal-surface)]"));
		assert.equal(taxHtml.includes("13,148,136"), false);

		const vaultHtml = renderToStaticMarkup(
			React.createElement(OfflineBackupVaultPanel, {
				organizationId: "org-b141",
				clinicName: "Клиника",
			}),
		);
		assert.ok(vaultHtml.includes("bg-[var(--teal-surface)]"));
		assert.equal(vaultHtml.includes("13,148,136"), false);
		assert.equal(vaultHtml.includes("var(--teal-surface,"), false);

		const wizardStep2Ok = renderToStaticMarkup(
			React.createElement(WizardVerifyStage, {
				step: 2,
				dryRunResult: SAMPLE_DRY_RUN_BASE,
				pendingMutationsCount: 0,
				autoPreBackupConfirmed: true,
				setAutoPreBackupConfirmed: () => {},
				onBack: () => {},
				onNext: () => {},
				onExecuteRestore: () => {},
				isExecuting: false,
			}),
		);
		assert.ok(wizardStep2Ok.includes("color:var(--ok-fg)"));
		assert.equal(wizardStep2Ok.includes("#10b981"), false);

		const wizardStep2Bad = renderToStaticMarkup(
			React.createElement(WizardVerifyStage, {
				step: 2,
				dryRunResult: { ...SAMPLE_DRY_RUN_BASE, checksumVerified: false },
				pendingMutationsCount: 0,
				autoPreBackupConfirmed: true,
				setAutoPreBackupConfirmed: () => {},
				onBack: () => {},
				onNext: () => {},
				onExecuteRestore: () => {},
				isExecuting: false,
			}),
		);
		assert.ok(wizardStep2Bad.includes("color:var(--bad-fg)"));
		assert.equal(wizardStep2Bad.includes("color:var(--ok-fg)"), false);
		assert.equal(wizardStep2Bad.includes("#10b981"), false);

		const wizardStep3 = renderToStaticMarkup(
			React.createElement(WizardVerifyStage, {
				step: 3,
				dryRunResult: SAMPLE_DRY_RUN_BASE,
				pendingMutationsCount: 2,
				autoPreBackupConfirmed: true,
				setAutoPreBackupConfirmed: () => {},
				onBack: () => {},
				onNext: () => {},
				onExecuteRestore: () => {},
				isExecuting: false,
			}),
		);
		assert.ok(wizardStep3.includes("background:var(--teal-surface)"));
		assert.ok(wizardStep3.includes("border:1px solid var(--teal-border)"));
		assert.equal(wizardStep3.includes("13, 148, 136"), false);
	});

	it("4. NetworkStatusIndicator drops hardcoded #059669 fallback and emits clean var(--ok-fg)", () => {
		const netHtml = renderToStaticMarkup(React.createElement(NetworkStatusIndicator, {}));
		assert.ok(netHtml.includes("background:var(--ok-fg)"));
		assert.equal(netHtml.includes("#059669"), false);
		assert.equal(netHtml.includes("var(--ok-fg,"), false);

		const cloudHtml = renderToStaticMarkup(
			React.createElement(NetworkStatusIndicator, {
				initialClinicNetwork: {
					mode: "cloud_wan",
					activeOrigin: "https://clinic.example.test",
					lanReachable: false,
					cloudReachable: true,
					latencyMs: 24,
					checkedAtIso: "2026-12-30T10:00:00.000Z",
				},
			}),
		);
		assert.ok(cloudHtml.includes("background:var(--ok-fg)"));
		assert.equal(cloudHtml.includes("#059669"), false);
		assert.equal(cloudHtml.includes("var(--ok-fg,"), false);
	});

	it("5. FamilyMemberRowItem replaces '✓ 100% покрытие' with 'Доступ открыт' and semantic status tokens", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(FamilyMemberRowItem, {
				member: { id: "m-open", fullName: "Тестова Анна", roleRu: "Мать", personalBalanceRub: 1000 },
				isCurrent: false,
				isHead: true,
				canSpend: true,
				onTogglePermission: () => {},
			}),
		);
		assert.ok(openHtml.includes("Доступ открыт"));
		assert.ok(openHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(openHtml.includes("100% покрытие"), false);
		assert.equal(openHtml.includes("✓"), false);
		assert.equal(openHtml.includes("text-emerald-600"), false);

		const lockedHtml = renderToStaticMarkup(
			React.createElement(FamilyMemberRowItem, {
				member: { id: "m-lock", fullName: "Тестов Пётр", roleRu: "Сын", personalBalanceRub: 0 },
				isCurrent: false,
				isHead: false,
				canSpend: false,
				onTogglePermission: () => {},
			}),
		);
		assert.ok(lockedHtml.includes("Списание ограничено"));
		assert.ok(lockedHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(lockedHtml.includes("Доступ открыт"), false);
		assert.equal(lockedHtml.includes("text-amber-600"), false);
	});

	it("6. PatientTimelineFilters & PatientTimelineCardActions use semantic tokens with zero raw #131f33/#2E8B57/indigo/emerald fills", () => {
		const filtersHtml = renderToStaticMarkup(
			React.createElement(PatientTimelineFilters, {
				filteredCount: 2,
				selectedDatePreset: "today",
				onSelectDatePreset: () => {},
				selectedDateFilter: "all",
				onSelectDateFilter: () => {},
				availableDates: [],
				selectedToothFilter: "all",
				onSelectToothFilter: () => {},
				availableTeeth: [],
				selectedModalityFilter: "all",
				onSelectModalityFilter: () => {},
				onOpenTactileSearch: () => {},
			}),
		);
		assert.ok(filtersHtml.includes("hover:bg-[var(--teal-surface)]"));
		assert.ok(
			filtersHtml.includes(
				"bg-[var(--primary)] hover:bg-[var(--primary-hover)] border-[var(--primary)] text-[var(--primary-fg)]",
			),
		);
		assert.equal(filtersHtml.includes("#131f33"), false);
		assert.equal(filtersHtml.includes("#2E8B57"), false);
		assert.equal(filtersHtml.includes("#237A4B"), false);

		const cbctActionsHtml = renderToStaticMarkup(
			React.createElement(PatientTimelineCardActions, {
				study: SAMPLE_CBCT_STUDY,
				isCbct: true,
				is3DScan: false,
				onOpenStudio: () => {},
			}),
		);
		assert.ok(cbctActionsHtml.includes("bg-[var(--teal-soft)]"));
		assert.ok(cbctActionsHtml.includes("border-[var(--teal-border)]"));
		assert.ok(cbctActionsHtml.includes("text-[var(--primary-text)]"));
		assert.equal(cbctActionsHtml.includes("bg-indigo-600"), false);
		assert.equal(cbctActionsHtml.includes("border-indigo-600"), false);
		assert.equal(cbctActionsHtml.includes("bg-[var(--primary)]"), false);

		const opgActionsHtml = renderToStaticMarkup(
			React.createElement(PatientTimelineCardActions, {
				study: SAMPLE_OPG_STUDY,
				isCbct: false,
				is3DScan: false,
				onOpenViewer: () => {},
			}),
		);
		assert.ok(opgActionsHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(opgActionsHtml.includes("border-[var(--line)]"));
		assert.ok(opgActionsHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(opgActionsHtml.includes("bg-emerald-600"), false);
		assert.equal(opgActionsHtml.includes("border-emerald-600"), false);
		assert.equal(opgActionsHtml.includes("bg-[var(--primary)]"), false);
	});

	it("7. Negative contrast guards justify --teal-surface over #080d18 and #0f766e over legacy #2E8B57 / #0d9488", () => {
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5, "White on #0d9488 must fail WCAG AA");
		assert.ok(contrastRatio(white, parseColor("#2E8B57")) < 4.5, "White on #2E8B57 must fail WCAG AA");

		const lightPaperSoft = resolveToken(PARSED_TOKENS, "--paper-soft", "light");
		assert.ok(lightPaperSoft);
		assert.ok(
			contrastRatio(white, parseColor(lightPaperSoft.value)) < 4.5,
			"hover:text-white on light --paper-soft fails WCAG AA (justifies --teal-surface on darkroom bar)",
		);
	});

	it("8. DocsSync-Wave13 tails: informedConsent.css, bottomNavTrigger.css & documents/catalog/CatalogCard.tsx use semantic tokens", () => {
		const darkSheetDecls = getRuleDecls(INFORMED_CONSENT_AST, '[data-theme="dark"] .consent-document-sheet');
		assert.equal(darkSheetDecls["background"], "var(--paper-strong)");
		assert.equal(darkSheetDecls["border-color"], "var(--line-strong)");

		const tokenAnchorDecls = getRuleDecls(INFORMED_CONSENT_AST, ".consent-token-anchor");
		assert.equal(tokenAnchorDecls["color"], "var(--teal-text)");
		assert.notEqual(tokenAnchorDecls["color"], "var(--teal)");

		const darkTriggerDecls = getRuleDecls(
			BOTTOM_NAV_TRIGGER_AST,
			'[data-theme="dark"] .dnt-actions__trigger--open',
		);
		const nightTriggerDecls = getRuleDecls(
			BOTTOM_NAV_TRIGGER_AST,
			'[data-theme="night"] .dnt-actions__trigger--open',
		);
		assert.equal(darkTriggerDecls["color"], "var(--teal-text)");
		assert.equal(nightTriggerDecls["color"], "var(--teal-text)");

		const consentFailures: string[] = [];
		for (const theme of ALL_THEMES) {
			consentFailures.push(
				...collectWcagFailures(
					PARSED_TOKENS,
					theme,
					[["--teal-text", "--paper"]],
					["--paper"],
				),
			);
		}
		assert.deepEqual(consentFailures, [], consentFailures.join("\n"));
		for (const theme of ["dark", "night"] as const) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[["--teal-text", "--teal-soft"]],
				["--paper"],
			);
			assert.deepEqual(failures, [], failures.join("\n"));
			const legacyTeal = resolveToken(PARSED_TOKENS, "--teal", theme);
			const paper = resolveToken(PARSED_TOKENS, "--paper", theme);
			assert.ok(legacyTeal && paper);
			assert.ok(
				contrastRatio(parseColor(legacyTeal.value), parseColor(paper.value)) < 4.5,
				`Legacy var(--teal) on ${theme} --paper fails WCAG AA (justifies var(--teal-text))`,
			);
		}

		const cardHtml = renderToStaticMarkup(
			React.createElement(CatalogCard, {
				item: {
					id: "consent-demo",
					titleRu: "Информированное согласие",
					descriptionRu: "Согласие на лечение",
					badgeRu: "Бланк",
					icon: FileText,
					category: "consents",
					printSupported: true,
					kind: "informed_consent",
					onQuickAction: () => {},
				},
			}),
		);
		assert.ok(cardHtml.includes("shadow-[var(--shadow-1)]"));
		assert.ok(cardHtml.includes("hover:shadow-[var(--shadow-2)]"));
		assert.equal(cardHtml.includes("13,148,136"), false);
		assert.equal(cardHtml.includes("15,23,42"), false);
	});
});
