/**
 * Batch503 — Ortho `!important` removal, middle-truncate SHA/hash SSOT,
 * RTL logical properties (`inset-inline-*`), and saving/committing copy hygiene.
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
import { HygieneStudioFooter } from "../components/hygiene/HygieneStudioFooter";
import { BiteClassificationCard } from "../components/orthodontics/BiteClassificationCard";
import { CephCollageStudioPanel } from "../components/orthodontics/CephCollageStudioPanel";
import { CephalometricCanvas } from "../components/orthodontics/CephalometricCanvas";
import { OrthoPhotoTimelapseStudio } from "../components/orthodontics/OrthoPhotoTimelapseStudio";
import { QuickAddDoctorModal } from "../components/schedule/QuickAddDoctorModal";
import { ScheduleTimeReservationModal } from "../components/schedule/ScheduleTimeReservationModal";
import { WaitlistAddPatientForm } from "../components/schedule/waitlist/modules/WaitlistAddPatientForm";
import { truncateHash } from "../components/security/auditTrailHubModalModules/auditUtils";
import { OfflineBackupExportSection } from "../components/settings/backup/OfflineBackupExportSection";
import { BackupSnapshotList } from "../components/settings/backupVaultModules/BackupSnapshotList";
import { TelephonyDrawerFinancialAndUpcoming } from "../components/telephony/TelephonyDrawerFinancialAndUpcoming";
import { VisitBillingActionsFooter } from "../components/visit/billing/VisitBillingActionsFooter";
import { EmkVisitCard } from "../components/visit/emkControlBoard/EmkVisitCard";
import { evaluateVisitForCmoAudit } from "../components/visit/emkControlBoard/cmoAuditEngine";
import { formatMiddleChecksum } from "../utils/formatters";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOOP = () => {};
const TW_IMPORTANT_RE = /(?:^|\s|:)!(?:w|h|px|py|p|m|bg|border|text|min-h|min-w|max-h|max-w|justify|items)-/;

function extractClassAttrs(html: string): string[] {
	return Array.from(html.matchAll(/class="([^"]*)"/g), (m) => m[1] ?? "");
}

function parseWebCss(relPath: string): postcss.Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function auditLogicalHorizontalOffsets(
	root: postcss.Root,
	selectorSubstr: string,
): { readonly matched: boolean; readonly physicalProps: string[]; readonly decls: string[] } {
	const physicalProps: string[] = [];
	const decls: string[] = [];
	let matched = false;
	root.walkRules((rule) => {
		if (!rule.selector.includes(selectorSubstr)) return;
		matched = true;
		rule.walkDecls((decl) => {
			decls.push(`${decl.prop}:${decl.value}`);
			if (decl.prop === "left" || decl.prop === "right") {
				physicalProps.push(`${decl.prop}:${decl.value}`);
			}
		});
	});
	return { matched, physicalProps, decls };
}

const ORTHO_STUDIO_CSS_AST = parseWebCss("components/orthodontics/styles/orthodonticsStudio.css");
const CHECKOUT_CAPTURE_CSS_AST = parseWebCss("styles/checkoutStyles/checkoutPaymentCapture.css");
const RESPONSIVE_NAV_CSS_AST = parseWebCss("styles/modules/dente/responsive-nav.css");
const TOPBAR_CSS_AST = parseWebCss("styles/modules/dente/topbar.css");
const OVERFLOW_MOBILE_SHIELDS_CSS_AST = parseWebCss("styles/overflowStyles/overflowMobileGridShields.css");

describe("Batch503: Ortho !important, checksum SSOT, RTL CSS & saving copy (6G)", () => {
	it("1. 4 ortho components emit zero Tailwind !important overrides and bind real orthodonticsStudio.css classes", () => {
		const definedClasses = new Set<string>();
		ORTHO_STUDIO_CSS_AST.walkDecls((decl) => {
			assert.equal(Boolean(decl.important), false, `orthodonticsStudio.css must not use !important on ${decl.prop}`);
		});
		ORTHO_STUDIO_CSS_AST.walkRules((rule) => {
			for (const match of rule.selector.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
				if (match[1]) definedClasses.add(match[1]);
			}
		});

		const orthoRenders = [
			{
				name: "BiteClassificationCard",
				html: renderToStaticMarkup(
					React.createElement(BiteClassificationCard, {
						angleClass: "class_1",
						anbDeg: 2,
						overjetMm: 2,
						overbitePercent: 30,
						onAngleClassChange: NOOP,
						onOverjetMmChange: NOOP,
						onOverbitePercentChange: NOOP,
					}),
				),
				expectedClasses: ["ortho-compact-input"],
			},
			{
				name: "CephCollageStudioPanel",
				html: renderToStaticMarkup(
					React.createElement(CephCollageStudioPanel, {
						patientId: "pat-503",
						snaDeg: 82,
						snbDeg: 80,
						anbDeg: 2,
					}),
				),
				expectedClasses: ["ortho-darkroom-btn", "ortho-darkroom-btn-ghost"],
			},
			{
				name: "CephalometricCanvas",
				html: renderToStaticMarkup(
					React.createElement(CephalometricCanvas, {
						darkroom: true,
						imageUrl: "/radiology/sample_trg_cephalogram.jpg",
						scaleMmPerPixel: 0.125,
					}),
				),
				expectedClasses: ["ortho-darkroom-icon-btn", "ortho-darkroom-icon-ghost", "ortho-darkroom-ruler-btn"],
			},
			{
				name: "OrthoPhotoTimelapseStudio",
				html: renderToStaticMarkup(
					React.createElement(OrthoPhotoTimelapseStudio, { patientId: "pat-503" }),
				),
				expectedClasses: ["ortho-darkroom-btn-active", "ortho-darkroom-btn-muted"],
			},
		];

		for (const item of orthoRenders) {
			for (const cls of extractClassAttrs(item.html)) {
				assert.equal(
					TW_IMPORTANT_RE.test(cls),
					false,
					`${item.name} emitted Tailwind !important class: ${cls}`,
				);
			}
			for (const expected of item.expectedClasses) {
				assert.ok(definedClasses.has(expected), `Missing CSS rule .${expected} in orthodonticsStudio.css`);
				assert.ok(item.html.includes(expected), `${item.name} must emit class ${expected}`);
			}
		}

		// Verify synthetic Tailwind !important detector catches regression
		assert.equal(TW_IMPORTANT_RE.test("h-7 !px-1 font-mono"), true);
		assert.equal(TW_IMPORTANT_RE.test("hover:!bg-[var(--palette-graphite-750)]"), true);
		assert.equal(TW_IMPORTANT_RE.test("max-md:!text-xs"), true);
	});

	it("2. formatMiddleChecksum unifies Unicode ellipsis middle-truncation across audit & backup views", () => {
		const fullSha = "abcdef123456789000112233445566778899aabbccddeeff0011229988776655";
		assert.equal(formatMiddleChecksum(""), "");
		assert.equal(formatMiddleChecksum("0123456789abcdef"), "0123456789abcdef");
		assert.equal(formatMiddleChecksum(fullSha), "abcdef12…88776655");
		assert.equal(formatMiddleChecksum(fullSha, 8, 6), "abcdef12…776655");
		assert.equal(formatMiddleChecksum(fullSha, 8, 0), "abcdef12…");
		assert.equal(formatMiddleChecksum(fullSha, 0, 0), "");
		assert.equal(truncateHash(fullSha, 8, 4), "abcdef12…6655");
		assert.equal(truncateHash("0123456789ab", 8, 4), "0123456789ab");

		const shortSha = "0123456789ab";
		const listHtml = renderToStaticMarkup(
			React.createElement(BackupSnapshotList, {
				vaultSnapshots: [
					{
						id: "snap-1",
						filename: "clinic_503.dentalbackup",
						timestampMs: Date.UTC(2026, 9, 1, 10, 0, 0),
						sizeBytes: 4096,
						payloadSha256: fullSha,
						autoSnapshot: false,
						encrypted: true,
					},
					{
						id: "snap-2",
						filename: "clinic_short.dentalbackup",
						timestampMs: Date.UTC(2026, 9, 1, 11, 0, 0),
						sizeBytes: 2048,
						payloadSha256: shortSha,
						autoSnapshot: true,
						encrypted: true,
					},
				],
				handleRestoreSnapshot: NOOP,
				handleDeleteSnapshot: NOOP,
				serverBackups: [
					{
						id: "srv-1",
						filename: "srv_503.dentetb2",
						sizeBytes: 8192,
						createdAt: "2026-10-01T10:00:00.000Z",
						sha256: fullSha,
					},
				],
			}),
		);
		assert.ok(listHtml.includes("abcdef12…776655"));
		assert.ok(listHtml.includes("abcdef12…88776655"));
		assert.ok(listHtml.includes(`title="${fullSha}"`));
		assert.ok(listHtml.includes(shortSha));
		assert.equal(listHtml.includes("01234567–6789ab"), false, "Short SHA must not duplicate overlapping slices");
		assert.equal(listHtml.includes("abcdef12–776655"), false);
		assert.equal(listHtml.includes("..."), false);

		const exportHtml = renderToStaticMarkup(
			React.createElement(OfflineBackupExportSection, {
				exportPassphrase: "",
				setExportPassphrase: NOOP,
				showExportPassphrase: false,
				setShowExportPassphrase: NOOP,
				exportNotes: "",
				setExportNotes: NOOP,
				isExporting: false,
				handleExport: NOOP,
				exportError: null,
				lastExportResult: {
					filename: "export_503.dentalbackup",
					blob: new Blob(["ok"]),
					rawJson: "{}",
					header: {
						format: "DENTE_OFFLINE_BACKUP",
						version: 2,
						createdAt: "2026-10-01T10:00:00.000Z",
						appVersion: "1.0.0",
						payloadSha256: fullSha,
						encrypted: false,
						notes: "",
					},
					stats: { mutations: 0, drafts: 0, clinicalCache: 0 },
				},
			}),
		);
		assert.ok(exportHtml.includes("abcdef12…88776655"));
	});

	it("3. checkoutPaymentCapture.css and responsive-nav.css use RTL inset-inline-* properties", () => {
		const checkoutAudit = auditLogicalHorizontalOffsets(CHECKOUT_CAPTURE_CSS_AST, ".payment-checkout-bar");
		assert.equal(checkoutAudit.matched, true, "Selector .payment-checkout-bar not found");
		assert.deepEqual(checkoutAudit.physicalProps, [], "checkoutPaymentCapture.css must not use physical left/right");
		assert.ok(checkoutAudit.decls.includes("inset-inline-start:var(--sidebar-width, 200px)"));
		assert.ok(checkoutAudit.decls.includes("inset-inline-end:0"));

		const navAudit = auditLogicalHorizontalOffsets(RESPONSIVE_NAV_CSS_AST, ".dnt-bottom-nav");
		assert.equal(navAudit.matched, true, "Selector .dnt-bottom-nav not found");
		assert.deepEqual(navAudit.physicalProps, [], "responsive-nav.css must not use physical left/right");
		assert.ok(navAudit.decls.includes("inset-inline-start:0"));
		assert.ok(navAudit.decls.includes("inset-inline-end:0"));

		// Synthetic negative guard confirms physical left/right regressions fail the AST check
		const badAst = postcss.parse(".payment-checkout-bar { left: 200px; right: 0; }");
		const badAudit = auditLogicalHorizontalOffsets(badAst, ".payment-checkout-bar");
		assert.deepEqual(badAudit.physicalProps, ["left:200px", "right:0"]);
	});

	it("4. Saving and committing buttons render live verbs ('Сохраняем' / 'Фиксируем') without ellipsis jargon", () => {
		const evaluatedVisit = evaluateVisitForCmoAudit({
			id: "visit-503",
			patientId: "pat-503",
			patientFullName: "Тестов Пациент",
			doctorUserId: "doc-1",
			doctorFullName: "Врач Тест",
			qualityControlStatus: "pending",
		});

		const savingHtmls = [
			renderToStaticMarkup(
				React.createElement(WaitlistAddPatientForm, {
					onSubmit: NOOP,
					isSubmitting: true,
					clinicPatients: [],
					staffDoctors: [],
					newPatientId: "",
					onSelectPatientId: NOOP,
					newPatientName: "",
					onPatientNameChange: NOOP,
					newDoctorId: "",
					onDoctorIdChange: NOOP,
					newUrgency: "routine",
					onUrgencyChange: NOOP,
					newCategory: "",
					onCategoryChange: NOOP,
					newTimeOfDay: "any",
					onTimeOfDayChange: NOOP,
					newNotes: "",
					onNotesChange: NOOP,
					onCancel: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(TelephonyDrawerFinancialAndUpcoming, {
					isKnownPatient: true,
					financialSummary: {
						balanceRub: 0,
						formattedBalance: "0 ₽",
						hasDebt: false,
						debtRub: 0,
						formattedDebt: "0 ₽",
						hasInsurance: false,
						insuranceName: null,
						policyNumber: null,
					},
					upcomingAppointment: {
						id: "appt-503",
						formattedDate: "12.10.2026",
						formattedTime: "10:00",
						doctorName: "Врач Тест",
						isToday: true,
						isTomorrow: false,
					},
					lastVisitSummary: null,
					onConfirmAppointment: NOOP,
					isConfirmingAppointment: true,
					isAppointmentConfirmed: false,
					onSendWhatsApp: NOOP,
					onCopySms: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(VisitBillingActionsFooter, {
					isSaving: true,
					totals: {
						rawTotalRub: 5000,
						discountRub: 0,
						totalDueRub: 5000,
						effectiveDiscountPercent: 0,
						isWarranty100: false,
						itemsCount: 1,
					},
					effectiveDmsCoverage: 0,
					onSave: NOOP,
					onPrintEstimate: NOOP,
					onOpenDmsModal: NOOP,
					onOpenPaymentModal: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(EmkVisitCard, {
					visit: evaluatedVisit,
					isExpanded: false,
					submittingId: "visit-503",
					onToggleExpand: NOOP,
					onApprove: NOOP,
					onReject: NOOP,
				}),
			),
		];

		for (const html of savingHtmls) {
			assert.ok(html.includes("Сохраняем"), "Saving button must render 'Сохраняем'");
			assert.equal(html.includes("Сохранение..."), false);
			assert.equal(html.includes("Идет сохранение расчёта визита..."), false);
		}

		const hygieneHtml = renderToStaticMarkup(
			React.createElement(HygieneStudioFooter, {
				onClose: NOOP,
				handlePrint: NOOP,
				handleCopyMemo: NOOP,
				handleCommit: NOOP,
				isSubmitting: true,
			}),
		);
		assert.ok(hygieneHtml.includes("Фиксируем"));
		assert.equal(hygieneHtml.includes("Фиксация..."), false);

		// Idle modals render cleanly without legacy ellipsis strings
		const quickDocHtml = renderToStaticMarkup(
			React.createElement(QuickAddDoctorModal, {
				isOpen: true,
				onClose: NOOP,
				chairs: [],
			}),
		);
		assert.ok(quickDocHtml.includes("Сохранить врача"));
		assert.equal(quickDocHtml.includes("Сохранение..."), false);

		const reserveHtml = renderToStaticMarkup(
			React.createElement(ScheduleTimeReservationModal, {
				isOpen: true,
				onClose: NOOP,
			}),
		);
		assert.ok(reserveHtml.includes("Забронировать время"));
		assert.equal(reserveHtml.includes("Сохранение..."), false);
	});

	it("5. Batch509: responsive-nav has 0 !important and logical padding, overrides layer preserves mobile topbar/banners, ortho inputs hit 44px on mobile/touch-shell only", () => {
		const navImportantDecls: string[] = [];
		const navPhysicalPaddingOrOffset: string[] = [];
		RESPONSIVE_NAV_CSS_AST.walkDecls((decl) => {
			if (decl.important) {
				navImportantDecls.push(`${decl.prop}:${decl.value}`);
			}
			if (
				decl.prop === "padding-left" ||
				decl.prop === "padding-right" ||
				decl.prop === "left" ||
				decl.prop === "right"
			) {
				navPhysicalPaddingOrOffset.push(`${decl.prop}:${decl.value}`);
			}
		});
		assert.deepEqual(navImportantDecls, [], "responsive-nav.css must contain zero !important declarations");
		assert.deepEqual(navPhysicalPaddingOrOffset, [], "responsive-nav.css must use logical padding-inline-* / inset-inline-*");

		TOPBAR_CSS_AST.walkAtRules("media", (atRule) => {
			if (!atRule.params.includes("767px")) return;
			atRule.walkRules((rule) => {
				if (rule.selector.trim() !== ".topbar") return;
				rule.walkDecls((decl) => {
					if (decl.prop === "padding" || decl.prop === "gap") {
						assert.equal(Boolean(decl.important), false, `topbar.css mobile .topbar ${decl.prop} must not use !important`);
					}
				});
			});
		});

		let hasSafeAreaTop = false;
		let hasDemoBannerHidden = false;
		let hasCoachCardHidden = false;
		let hasTopActionSecondaryHidden = false;
		OVERFLOW_MOBILE_SHIELDS_CSS_AST.walkAtRules("media", (atRule) => {
			if (!atRule.params.includes("767px")) return;
			atRule.walkRules((rule) => {
				if (rule.selector.trim() === ".topbar") {
					rule.walkDecls((decl) => {
						if (decl.prop === "padding-top" && decl.value.includes("safe-area-inset-top")) {
							hasSafeAreaTop = true;
							assert.equal(Boolean(decl.important), false);
						}
					});
				}
				if (rule.selector.includes('[data-testid="demo-mode-banner"]')) {
					rule.walkDecls("display", (decl) => {
						if (decl.value.trim() === "none") hasDemoBannerHidden = true;
					});
				}
				if (rule.selector.includes('[data-testid="doctor-training-coach-mark-card"]')) {
					rule.walkDecls("display", (decl) => {
						if (decl.value.trim() === "none") hasCoachCardHidden = true;
					});
				}
				if (rule.selector.includes(".topbar .top-actions .secondary-button")) {
					rule.walkDecls("display", (decl) => {
						if (decl.value.trim() === "none") hasTopActionSecondaryHidden = true;
					});
				}
			});
		});
		assert.equal(hasSafeAreaTop, true);
		assert.equal(hasDemoBannerHidden, true);
		assert.equal(hasCoachCardHidden, true);
		assert.equal(hasTopActionSecondaryHidden, true);

		// Ortho input desktop vs <=767px / html.mobile-touch-shell heights (zero global pointer: coarse, zero 768px trap)
		let desktopCompactMinH = "";
		let desktopDarkroomMinH = "";
		let mobile767CompactMinH = "";
		let mobile767DarkroomMinH = "";
		let touchShellCompactMinH = "";
		let touchShellDarkroomMinH = "";
		ORTHO_STUDIO_CSS_AST.walkAtRules("media", (atRule) => {
			assert.equal(/pointer\s*:\s*coarse/i.test(atRule.params), false, "Ban global pointer: coarse in orthodonticsStudio.css");
			assert.equal(/max-width:\s*768px/.test(atRule.params), false, "Ban 1px max-width: 768px trap in orthodonticsStudio.css");
		});
		ORTHO_STUDIO_CSS_AST.walkRules((rule) => {
			const parentMedia =
				rule.parent && rule.parent.type === "atrule" && rule.parent.name === "media"
					? rule.parent.params
					: null;
			rule.walkDecls("min-height", (decl) => {
				if (!parentMedia && rule.selector.trim() === ".ortho-compact-input") desktopCompactMinH = decl.value.trim();
				if (!parentMedia && rule.selector.trim() === ".ortho-darkroom-input") desktopDarkroomMinH = decl.value.trim();
				if (parentMedia && parentMedia.includes("max-width: 767px")) {
					if (rule.selector.includes(".ortho-compact-input")) mobile767CompactMinH = decl.value.trim();
					if (rule.selector.includes(".ortho-darkroom-input")) mobile767DarkroomMinH = decl.value.trim();
				}
				if (!parentMedia && rule.selector.includes("html.mobile-touch-shell")) {
					if (rule.selector.includes(".ortho-compact-input")) touchShellCompactMinH = decl.value.trim();
					if (rule.selector.includes(".ortho-darkroom-input")) touchShellDarkroomMinH = decl.value.trim();
				}
			});
		});
		assert.equal(desktopCompactMinH, "1.75rem", "Desktop .ortho-compact-input must stay 28px");
		assert.equal(desktopDarkroomMinH, "2rem", "Desktop .ortho-darkroom-input must stay 32px");
		assert.equal(mobile767CompactMinH, "44px", "Mobile <=767px .ortho-compact-input must be 44px");
		assert.equal(mobile767DarkroomMinH, "44px", "Mobile <=767px .ortho-darkroom-input must be 44px");
		assert.equal(touchShellCompactMinH, "44px", "html.mobile-touch-shell .ortho-compact-input must be 44px");
		assert.equal(touchShellDarkroomMinH, "44px", "html.mobile-touch-shell .ortho-darkroom-input must be 44px");
	});
});
