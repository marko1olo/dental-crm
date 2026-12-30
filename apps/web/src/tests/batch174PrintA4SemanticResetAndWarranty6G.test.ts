/**
 * batch174PrintA4SemanticResetAndWarranty6G.test.ts
 *
 * 6G verification suite for Batch174:
 * 1. PostCSS AST audit of `06-print-a4.css` verifying BOTH white A4 sheet scope
 *    and `@media print` root reset define all 6 semantic `-fg` tokens with
 *    WCAG 2.1 AA >= 4.5:1 contrast on `#ffffff` and `#f9fafb`, plus dark-theme
 *    failure regression proofs and synthetic negative AST detection.
 * 2. Live render proof that `FinanceToolbarLeft` uses clean `var(--ok-fg)` without hex fallback.
 * 3. Warranty build hook, certificate HTML, patient memo, remediation state hook,
 *    and remediation act HTML omit all phantom clinic/patient/card/doctor placeholders
 *    while preserving populated values intact.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FinanceToolbarLeft } from "../components/finance/toolbar/FinanceToolbarLeft.js";
import {
	generateWarrantyCertificateHtml,
	generateWarrantyPatientMemo,
	generateWarrantyRemediationActHtml,
	type WarrantyRemediationOrder,
} from "../components/warranty/warrantyEngine.js";
import { useWarrantyCertificateBuild } from "../components/warranty/warrantyPassport/hooks/useWarrantyCertificateBuild.js";
import { useWarrantyRemediationState } from "../components/warranty/warrantyPassport/hooks/useWarrantyRemediationState.js";
import { contrastRatio, parseColor, parseTokensCss, resolveToken } from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PRINT_CSS_PATH = path.join(WEB_SRC, "styles/layers/06-print-a4.css");
const TOKENS_CSS_PATH = path.join(WEB_SRC, "styles/layers/01-tokens.css");
const PRINT_A4_AST = postcss.parse(readFileSync(PRINT_CSS_PATH, "utf8"), { from: PRINT_CSS_PATH });
const PARSED_TOKENS = parseTokensCss(readFileSync(TOKENS_CSS_PATH, "utf8"));

const EXPECTED_PRINT_FG_TOKENS: Readonly<Record<string, string>> = {
	"--ok-fg": "#15803d",
	"--warn-fg": "#b45309",
	"--bad-fg": "#b91c1c",
	"--info-fg": "#0369a1",
	"--primary-text": "#0f766e",
	"--teal-text": "#0f766e",
};

const REQUIRED_SHEET_SELECTORS = [
	".dente-a4-doc",
	".print-paper-sheet",
	".pro-a4-physical-sheet",
	".pro-a4-page-sheet",
	".dente-a4-paper-sheet",
	".dente-a4-paper",
	".premium-doc-sheet",
	"[data-paper-sheet]",
] as const;

const REQUIRED_PRINT_ROOT_SELECTORS = [
	":root",
	":root[data-theme]",
	"html",
	"html.dark",
	"body",
	"body.dark",
	"#root",
] as const;

const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;

const PHANTOM_WARRANTY_STRINGS = [
	"Лицензия на медицинскую деятельность",
	"Адрес клиники",
	"Телефон клиники",
	"Пациент стоматологической клиники",
	"МК-2026",
] as const;

function splitSelectors(rule: Rule): string[] {
	return rule.selector.split(",").map((s) => s.trim()).filter(Boolean);
}

function extractDecls(rule: Rule): Record<string, string> {
	const map: Record<string, string> = {};
	rule.walkDecls((decl) => {
		map[decl.prop.trim().toLowerCase()] = decl.value.trim();
	});
	return map;
}

function isInsideMediaPrint(rule: Rule): boolean {
	let cur = rule.parent;
	while (cur) {
		if (cur.type === "atrule" && cur.name.toLowerCase() === "media" && /\bprint\b/i.test(cur.params)) {
			return true;
		}
		cur = cur.parent;
	}
	return false;
}

interface PrintSemanticFinding {
	readonly scope: "sheet" | "print-root";
	readonly kind: "missing-block" | "missing-token" | "unexpected-value" | "low-contrast-white" | "low-contrast-soft";
	readonly token?: string | undefined;
	readonly value?: string | undefined;
	readonly ratio?: number | undefined;
}

function auditPrintSemanticResets(root: Root): PrintSemanticFinding[] {
	const findings: PrintSemanticFinding[] = [];
	let sheetRule: Rule | null = null;
	let printRootRule: Rule | null = null;

	root.walkRules((rule) => {
		const sels = splitSelectors(rule);
		if (!isInsideMediaPrint(rule)) {
			if (REQUIRED_SHEET_SELECTORS.every((s) => sels.includes(s))) {
				sheetRule = rule;
			}
		} else if (REQUIRED_PRINT_ROOT_SELECTORS.every((s) => sels.includes(s))) {
			printRootRule = rule;
		}
	});

	if (!sheetRule) {
		findings.push({ scope: "sheet", kind: "missing-block" });
	}
	if (!printRootRule) {
		findings.push({ scope: "print-root", kind: "missing-block" });
	}

	const white = parseColor("#ffffff");
	const softWhite = parseColor("#f9fafb");
	for (const [scope, rule] of [
		["sheet", sheetRule],
		["print-root", printRootRule],
	] as const) {
		if (!rule) continue;
		const decls = extractDecls(rule);
		for (const [token, expectedHex] of Object.entries(EXPECTED_PRINT_FG_TOKENS)) {
			const val = decls[token];
			if (!val) {
				findings.push({ scope, kind: "missing-token", token });
				continue;
			}
			if (val.toLowerCase() !== expectedHex) {
				findings.push({ scope, kind: "unexpected-value", token, value: val });
			}
			const parsed = parseColor(val);
			const whiteRatio = contrastRatio(parsed, white);
			const softRatio = contrastRatio(parsed, softWhite);
			if (whiteRatio < 4.5) {
				findings.push({ scope, kind: "low-contrast-white", token, value: val, ratio: whiteRatio });
			}
			if (softRatio < 4.5) {
				findings.push({ scope, kind: "low-contrast-soft", token, value: val, ratio: softRatio });
			}
		}
	}

	return findings;
}

describe("Batch174: Dark->A4 Print semantic reset, FinanceToolbarLeft clean token, Warranty phantom purge (6G)", () => {
	it("1. 06-print-a4.css resets all 6 semantic -fg tokens in both sheet and @media print blocks with >= 4.5:1 AA on white paper", () => {
		assert.deepEqual(auditPrintSemanticResets(PRINT_A4_AST), []);

		// Regression proof: all 6 dark themes leak low-contrast fg tokens on #ffffff without the print reset
		const white = parseColor("#ffffff");
		for (const theme of DARK_THEMES) {
			const okEntry = resolveToken(PARSED_TOKENS, "--ok-fg", theme);
			assert.ok(okEntry, `Missing --ok-fg in ${theme}`);
			const ratio = contrastRatio(parseColor(okEntry.value), white);
			assert.ok(ratio < 4.5, `Expected ${theme} --ok-fg (${okEntry.value}) to fail AA on #ffffff, got ${ratio.toFixed(2)}:1`);
		}
		const cyberOk = resolveToken(PARSED_TOKENS, "--ok-fg", "cyber_xray");
		assert.equal(cyberOk?.value.toLowerCase(), "#00ff88");

		// Negative AST proof: missing token and neon hex must fail auditor
		const missingTokenAst = postcss.parse(`
			${REQUIRED_SHEET_SELECTORS.join(", ")} {
				--ok-fg: #15803d;
				--warn-fg: #b45309;
				--bad-fg: #b91c1c;
				--info-fg: #0369a1;
				--primary-text: #0f766e;
			}
			@media print {
				${REQUIRED_PRINT_ROOT_SELECTORS.join(", ")} {
					--ok-fg: #4ade80;
					--warn-fg: #fbbf24;
					--bad-fg: #fca5a5;
					--info-fg: #38bdf8;
					--primary-text: #2dd4bf;
					--teal-text: #00ff88;
				}
			}
		`);
		const findings = auditPrintSemanticResets(missingTokenAst);
		assert.equal(
			findings.some((f) => f.scope === "sheet" && f.kind === "missing-token" && f.token === "--teal-text"),
			true,
		);
		assert.equal(
			findings.some((f) => f.scope === "print-root" && f.kind === "low-contrast-white" && f.token === "--ok-fg" && f.value === "#4ade80"),
			true,
		);
		assert.equal(
			findings.some((f) => f.scope === "print-root" && f.kind === "low-contrast-white" && f.token === "--teal-text" && f.value === "#00ff88"),
			true,
		);
	});

	it("2. FinanceToolbarLeft emits clean var(--ok-fg) with zero hex fallback when shift is open", () => {
		const openHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarLeft, {
				documentPatient: null,
				isCashShiftOpen: false,
				onToggleCashShift: () => {},
				isShiftOpen: true,
			}),
		);
		assert.ok(openHtml.includes("Смена открыта"));
		assert.ok(openHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(openHtml.includes("var(--ok-fg,"), false);
		assert.equal(openHtml.includes("#047857"), false);

		const closedHtml = renderToStaticMarkup(
			React.createElement(FinanceToolbarLeft, {
				documentPatient: null,
				isCashShiftOpen: false,
				onToggleCashShift: () => {},
				isShiftOpen: false,
			}),
		);
		assert.ok(closedHtml.includes("Смена закрыта"));
		assert.equal(closedHtml.includes("text-[var(--ok-fg)]"), false);
	});

	it("3. useWarrantyCertificateBuild, certificate HTML & patient memo omit phantom defaults and collapse empty rows", () => {
		const blankRunner = createHookRunner(() =>
			useWarrantyCertificateBuild({
				patient: { id: "", fullName: "   ", cardNumber: "   " },
				doctorName: "   ",
				clinicName: "   ",
				clinicLegalName: "   ",
				clinicLicenseNumber: "   ",
				clinicAddress: "   ",
				clinicPhone: "   ",
				items: [],
				attachedStatus: false,
				remediations: [],
			}),
		);
		try {
			const built = blankRunner.render({});
			assert.equal(built.certificateData.clinic.licenseNumber, "");
			assert.equal(built.certificateData.clinic.address, "");
			assert.equal(built.certificateData.clinic.phone, "");
			assert.equal(built.certificateData.patient.fullName, "");
			assert.equal(built.certificateData.patient.cardNumber, "");
			assert.equal(built.certificateData.doctor.fullName, "");
			assert.equal(built.certificateData.verificationUrl.includes("&card="), false);

			for (const phantom of PHANTOM_WARRANTY_STRINGS) {
				assert.equal(built.certificateHtml.includes(phantom), false, `Certificate leaked phantom: ${phantom}`);
			}
			assert.equal(built.certificateHtml.includes('<div class="sign-name">Лечащий врач-стоматолог</div>'), false);
			assert.equal(built.certificateHtml.includes('<div class="val">Лечащий врач-стоматолог</div>'), false);
			assert.equal(built.certificateHtml.includes("Лицензия №"), false);
			assert.equal(built.certificateHtml.includes("Тел:"), false);
			assert.equal(built.certificateHtml.includes("Медицинская карта:"), false);
			assert.ok(built.certificateHtml.includes("grid-template-columns: 2fr 1fr;"));
			assert.ok(built.certificateHtml.includes("________________________"));

			const blankMemo = generateWarrantyPatientMemo(built.certificateData);
			assert.equal(blankMemo.includes("Клиника:"), false);
			assert.equal(blankMemo.includes("Телефон:"), false);
			assert.equal(blankMemo.includes("Пациент:"), false);
			assert.equal(blankMemo.includes("Лечащий врач:"), false);
		} finally {
			blankRunner.unmount();
		}

		const populatedHtml = generateWarrantyCertificateHtml({
			certificateId: "WAR-2026-174",
			issueDate: "2026-12-30",
			patient: { fullName: "Соколов Дмитрий", cardNumber: "МК-174" },
			doctor: { fullName: "Орлова М.С.", specialty: "Терапевт" },
			clinic: {
				name: "Клиника Восток",
				legalName: "ООО «Клиника Восток»",
				licenseNumber: "ЛО-77-01-999999",
				address: "ул. Садовая, д. 12",
				phone: "+7 495 111-22-33",
			},
			items: [],
			calculation: {
				baseWarrantyMonths: 12,
				baseServiceLifeMonths: 36,
				adjustedWarrantyMonths: 12,
				adjustedServiceLifeMonths: 36,
				totalRiskMultiplier: 1,
				riskLevel: "low",
				warrantyStatus: "full",
				checkupIntervalMonths: 6,
				issueDate: "2026-12-30",
				warrantyExpirationDate: "2027-12-30",
				serviceLifeExpirationDate: "2029-12-30",
				nextCheckupDueDate: "2027-06-30",
				checkupSchedule: [],
				riskFactorsApplied: [],
				clinicalRationale: [],
				specialProvisions: [],
			},
			verificationUrl: "/portal/warranty?cert=WAR-2026-174&card=%D0%9C%D0%9A-174",
			qrCodeSvg: "",
			integrityHash: "deadbeef",
			signedByDoctor: true,
			signedByChief: false,
			attachedToMedicalRecord: false,
		});
		assert.ok(populatedHtml.includes("Лицензия № ЛО-77-01-999999"));
		assert.ok(populatedHtml.includes("ул. Садовая, д. 12 • Тел: +7 495 111-22-33"));
		assert.ok(populatedHtml.includes("Медицинская карта:"));
		assert.ok(populatedHtml.includes("МК-174"));

		const populatedRunner = createHookRunner(() =>
			useWarrantyCertificateBuild({
				patient: { id: "01950000-0000-7000-8000-00000000ab12", fullName: "Соколов Дмитрий" },
				doctorName: "Орлова М.С.",
				clinicName: "Клиника Восток",
				clinicLicenseNumber: "ЛО-77-01-999999",
				clinicAddress: "ул. Садовая, д. 12",
				clinicPhone: "+7 495 111-22-33",
				items: [],
				attachedStatus: false,
				remediations: [],
			}),
		);
		try {
			const built = populatedRunner.render({});
			assert.equal(built.certificateData.patient.cardNumber, "МК-00AB12");
			assert.ok(built.certificateData.verificationUrl.includes("&card=%D0%9C%D0%9A-00AB12"));
			const memo = generateWarrantyPatientMemo(built.certificateData);
			assert.ok(memo.includes("Клиника: Клиника Восток"));
			assert.ok(memo.includes("Телефон: +7 495 111-22-33"));
			assert.ok(memo.includes("Пациент: Соколов Дмитрий (карта № МК-00AB12)"));
			assert.ok(memo.includes("Лечащий врач: Орлова М.С."));
		} finally {
			populatedRunner.unmount();
		}
	});

	it("4. useWarrantyRemediationState & act HTML emit zero phantom actor/patient/card values when blank", async () => {
		let createdBlank: WarrantyRemediationOrder | null = null;
		const blankRunner = createHookRunner(() =>
			useWarrantyRemediationState({
				certificateId: "WAR-2026-174B",
				patient: { id: "", fullName: "   ", cardNumber: "   " },
				doctorName: "   ",
				doctorSpecialty: "   ",
				clinicName: "   ",
				items: [],
				onRemediationCreated: (order) => {
					createdBlank = order;
				},
			}),
		);
		try {
			const state = blankRunner.render({});
			await state.handleCreateRemediation();
			assert.ok(createdBlank !== null);
			const blankOrder: WarrantyRemediationOrder = createdBlank;
			assert.equal(blankOrder.doctorName, "");
			assert.equal(blankOrder.doctorSpecialty, undefined);
			assert.equal(blankOrder.patientFullName, "");
			assert.equal(blankOrder.patientCardNumber, "");
			assert.equal(blankOrder.clinicName, "");

			const actHtml = generateWarrantyRemediationActHtml(blankOrder);
			for (const phantom of PHANTOM_WARRANTY_STRINGS) {
				assert.equal(actHtml.includes(phantom), false, `Act HTML leaked phantom: ${phantom}`);
			}
			assert.equal(actHtml.includes('<div style="font-size: 9pt; font-weight: 700;">Лечащий врач-стоматолог</div>'), false);
			assert.equal(actHtml.includes("(карта №"), false);
			assert.ok(actHtml.includes("________________________"));
		} finally {
			blankRunner.unmount();
		}

		let createdPopulated: WarrantyRemediationOrder | null = null;
		const popRunner = createHookRunner(() =>
			useWarrantyRemediationState({
				certificateId: "WAR-2026-174P",
				patient: { id: "", fullName: "Кириллов О.Н.", cardNumber: "МК-901" },
				doctorName: "Орлова М.С.",
				doctorSpecialty: "Ортопед",
				clinicName: "Клиника Восток",
				items: [],
				onRemediationCreated: (order) => {
					createdPopulated = order;
				},
			}),
		);
		try {
			const state = popRunner.render({});
			await state.handleCreateRemediation();
			assert.ok(createdPopulated !== null);
			const popOrder: WarrantyRemediationOrder = createdPopulated;
			assert.equal(popOrder.doctorName, "Орлова М.С.");
			assert.equal(popOrder.doctorSpecialty, "Ортопед");
			assert.equal(popOrder.patientFullName, "Кириллов О.Н.");
			assert.equal(popOrder.patientCardNumber, "МК-901");

			const popActHtml = generateWarrantyRemediationActHtml(popOrder);
			assert.ok(popActHtml.includes("Кириллов О.Н. (карта № МК-901)"));
			assert.ok(popActHtml.includes("Орлова М.С."));
		} finally {
			popRunner.unmount();
		}
	});
});
