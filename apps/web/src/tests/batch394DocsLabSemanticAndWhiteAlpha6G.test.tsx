import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { DocumentAuditFacts, GeneratedDocument } from "@dental/shared";
import { MobileDocumentItemIcon } from "../components/documents/mobile/MobileDocumentItemIcon";
import { MobileDocumentItemStatus } from "../components/documents/mobile/MobileDocumentItemStatus";
import { DocumentSmsSigningPanel } from "../components/documents/studio/DocumentSmsSigningPanel";
import { DocumentTemplateLivePreviewPanel } from "../components/documents/studio/DocumentTemplateLivePreviewPanel";
import { DocumentAuditClinicalLinksSection } from "../components/documents/tabs/auditFacts/DocumentAuditClinicalLinksSection";
import { DocumentAuditSignatureSection } from "../components/documents/tabs/auditFacts/DocumentAuditSignatureSection";
import { MobileLabOrdersTimeline } from "../components/lab/mobile/MobileLabOrdersTimeline";
import { LabOrderCardDetails } from "../components/lab/orderCardModules/LabOrderCardDetails";
import { CopilotTextMessage } from "../components/copilot/message/CopilotTextMessage";
import type { DentalLabOrderData } from "../components/lab/labMath";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_THEMES = [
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

const RAW_STATUS_ALPHA_RE = /\b(?:bg|border)-(?:emerald|rose|amber|cyan|blue|slate)-500\/(?:10|15|20|30)\b/;
const RAW_STATUS_TEXT_RE = /\btext-(?:emerald|rose|amber|cyan|blue|slate)-(?:300|400|600|700)\b/;
const RAW_WHITE_ALPHA_BG_RE = /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.[123]/;
const SOVIET_CODE_UI_RE = /(?:043\/у|804н|257\/у|ФФД 1\.2)/;

const DOC_FILES = [
	"components/documents/mobile/MobileDocumentItemIcon.tsx",
	"components/documents/mobile/MobileDocumentItemStatus.tsx",
	"components/documents/studio/DocumentSmsSigningPanel.tsx",
	"components/documents/studio/DocumentTemplateLivePreviewPanel.tsx",
	"components/documents/tabs/auditFacts/DocumentAuditClinicalLinksSection.tsx",
	"components/documents/tabs/auditFacts/DocumentAuditSignatureSection.tsx",
] as const;

const LAB_FILES = [
	"components/lab/mobile/MobileLabOrdersTimeline.tsx",
	"components/lab/orderCardModules/LabOrderCardDetails.tsx",
] as const;

function collectProdFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		if (entry === "__tests__" || entry === "node_modules") continue;
		const full = path.join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) {
			out.push(...collectProdFiles(full));
		} else if (/\.(?:ts|tsx)$/.test(entry) && !entry.includes(".test.")) {
			out.push(full);
		}
	}
	return out;
}

function extractJsxClassNameStrings(sourceText: string, fileName: string): string[] {
	const sf = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const values: string[] = [];
	const collectExpr = (node: ts.Node): void => {
		if (ts.isStringLiteralLike(node)) {
			values.push(node.text);
			return;
		}
		if (ts.isTemplateExpression(node)) {
			values.push(node.head.text);
			for (const span of node.templateSpans) {
				collectExpr(span.expression);
				values.push(span.literal.text);
			}
			return;
		}
		ts.forEachChild(node, collectExpr);
	};
	const visit = (node: ts.Node): void => {
		if (ts.isJsxAttribute(node) && node.name.getText(sf) === "className" && node.initializer) {
			collectExpr(node.initializer);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return values;
}

function extractInlineBackgrounds(sourceText: string, fileName: string): string[] {
	const sf = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const found: string[] = [];
	const visit = (node: ts.Node): void => {
		if (
			ts.isPropertyAssignment(node) &&
			node.name.getText(sf).replace(/["']/g, "") === "background" &&
			ts.isStringLiteralLike(node.initializer)
		) {
			found.push(node.initializer.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
}

function parseCssRuleDecls(cssText: string, selectorMember: string): Map<string, string> | null {
	const root: Root = postcss.parse(cssText);
	let result: Map<string, string> | null = null;
	const normTarget = selectorMember.replace(/\s+/g, " ").trim();
	root.walkRules((rule: Rule) => {
		if (result !== null) return;
		const fullNorm = rule.selector.replace(/\s+/g, " ").trim();
		const members = fullNorm.split(",").map((m) => m.trim());
		if (fullNorm === normTarget || members.includes(normTarget)) {
			const decls = new Map<string, string>();
			rule.walkDecls((decl) => {
				decls.set(decl.prop.trim().toLowerCase(), decl.value.trim());
			});
			result = decls;
		}
	});
	return result;
}

function alphaOver(top: Rgba, bot: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bot[0],
		top[3] * top[1] + (1 - top[3]) * bot[1],
		top[3] * top[2] + (1 - top[3]) * bot[2],
		1,
	];
}

function loadTreeClassAudit(relPaths: readonly string[]): string[] {
	const violations: string[] = [];
	for (const rel of relPaths) {
		const full = path.join(WEB_SRC, rel);
		const text = readFileSync(full, "utf8");
		for (const cls of extractJsxClassNameStrings(text, rel)) {
			if (RAW_STATUS_ALPHA_RE.test(cls) || RAW_STATUS_TEXT_RE.test(cls)) {
				violations.push(`${rel}: ${cls}`);
			}
		}
	}
	return violations;
}

const DOCS_PROD_RELS = collectProdFiles(path.join(WEB_SRC, "components/documents")).map((f) =>
	path.relative(WEB_SRC, f).replace(/\\/g, "/"),
);
const LAB_PROD_RELS = collectProdFiles(path.join(WEB_SRC, "components/lab")).map((f) =>
	path.relative(WEB_SRC, f).replace(/\\/g, "/"),
);
const DOC_TARGET_VIOLATIONS = loadTreeClassAudit(DOC_FILES);
const LAB_TARGET_VIOLATIONS = loadTreeClassAudit(LAB_FILES);
const DOCS_TREE_ALPHA_VIOLATIONS = DOCS_PROD_RELS.flatMap((rel) => {
	const text = readFileSync(path.join(WEB_SRC, rel), "utf8");
	return extractJsxClassNameStrings(text, rel)
		.filter((cls) => /\b(?:bg|border)-(?:emerald|rose|amber)-500\/(?:10|15)\b/.test(cls))
		.map((cls) => `${rel}: ${cls}`);
});
const LAB_TREE_ALPHA_VIOLATIONS = LAB_PROD_RELS.flatMap((rel) => {
	const text = readFileSync(path.join(WEB_SRC, rel), "utf8");
	return extractJsxClassNameStrings(text, rel)
		.filter((cls) => /\b(?:bg|border)-(?:emerald|rose|amber)-500\/(?:10|15)\b/.test(cls))
		.map((cls) => `${rel}: ${cls}`);
});
const COPILOT_TEXT_BGS = extractInlineBackgrounds(
	readFileSync(path.join(WEB_SRC, "components/copilot/message/CopilotTextMessage.tsx"), "utf8"),
	"CopilotTextMessage.tsx",
);
const BOOKING_HEADER_DECLS = parseCssRuleDecls(
	readFileSync(path.join(WEB_SRC, "components/booking/styles/bookingHeader.css"), "utf8"),
	".dbw-tg-inline-badge",
);
const EMR_DARK_BTN_DECLS = parseCssRuleDecls(
	readFileSync(path.join(WEB_SRC, "components/emr/emrStyles/emrLayoutAndHeader.css"), "utf8"),
	':is([data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark) .emr-studio-btn-secondary',
);
const CASH_SHIFT_CARD_DECLS = parseCssRuleDecls(
	readFileSync(path.join(WEB_SRC, "components/finance/cashShiftStyles/cashShiftBalances.css"), "utf8"),
	".cash-shift-card",
);
const BOOKING_PASS_NIGHT_DECLS = parseCssRuleDecls(
	readFileSync(path.join(WEB_SRC, "components/booking/styles/bookingFloatingPass.css"), "utf8"),
	'[data-theme="night"] .dbw-electronic-ticket.dbw-floating-pass',
);

const SAMPLE_DOC_BASE: GeneratedDocument = {
	id: "doc-b394-1",
	organizationId: "org-b394",
	patientId: "pat-b394",
	kind: "paid_medical_services_contract",
	status: "draft",
	title: "Договор на платные медицинские услуги",
	issuedAt: null,
	totalAmountRub: 12000,
	createdAt: "2026-12-20T10:00:00.000Z",
};

const SAMPLE_AUDIT_FACTS: DocumentAuditFacts = {
	documentId: "doc-audit-b394",
	organizationId: "org-b394",
	patientId: "pat-b394",
	kind: "paid_medical_services_contract",
	status: "issued",
	title: "Договор на платные медицинские услуги",
	createdAt: "2026-12-20T10:00:00.000Z",
	issuedAt: "2026-12-20T10:10:00.000Z",
	totalAmountRub: 12000,
	visitId: "visit-12345678-aaaa",
	treatmentPlanId: "plan-87654321-bbbb",
	sourceStatus: "official_workflow",
	sourceAuthority: "Минздрав России",
	sourceReference: "Утверждённый бланк медицинской организации",
	sourceCheckedAt: "2026-12-20T10:00:00.000Z",
	immutableSnapshotReady: true,
	signatureAttestation: null,
	voidAttestation: null,
	releaseJournalEntry: null,
	generatedAt: "2026-12-20T10:15:00.000Z",
	warnings: ["Проверьте дату выдачи документа"],
	blockers: [],
};

const SAMPLE_LAB_ORDER: DentalLabOrderData = {
	id: "lab-b394-1",
	orderNumber: "ЗТЛ-394",
	patientId: "pat-b394",
	patientName: "Орлов П. С.",
	doctorName: "Воронова Е. А.",
	toothFdi: "16",
	constructionType: "Коронка",
	material: "Цирконий",
	colorVita: "A2",
	status: "in_progress",
	dueDate: "2026-12-28",
	priceKopecks: 1500000,
	paidFromCashOperationId: "cash-op-1",
	isLockedInstalled: true,
	isWarrantyRework: true,
};

describe("Batch394: documents/ + lab/ semantic tokens & rgba(255,255,255,0.[123]) WCAG AA (6G)", () => {
	it("1. MobileDocumentItemIcon & MobileDocumentItemStatus render semantic tokens across all branches with zero raw alpha or 8x codes", () => {
		const taxIcon = renderToStaticMarkup(<MobileDocumentItemIcon kind="tax_deduction_certificate" />);
		assert.ok(taxIcon.includes("bg-[var(--warn-bg)]") && taxIcon.includes("text-[var(--warn-fg)]"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(taxIcon), false);

		const cardIcon = renderToStaticMarkup(<MobileDocumentItemIcon kind="dental_medical_card_043u" />);
		assert.ok(cardIcon.includes("bg-[var(--info-bg)]") && cardIcon.includes("text-[var(--info-fg)]"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(cardIcon), false);

		const fallbackIcon = renderToStaticMarkup(<MobileDocumentItemIcon kind="treatment_plan" />);
		assert.ok(fallbackIcon.includes("bg-[var(--paper-soft)]") && fallbackIcon.includes("text-[var(--muted)]"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(fallbackIcon), false);

		const draftStatus = renderToStaticMarkup(<MobileDocumentItemStatus doc={SAMPLE_DOC_BASE} />);
		assert.ok(draftStatus.includes("bg-[var(--warn-bg)]") && draftStatus.includes("text-[var(--warn-fg)]"));
		assert.ok(draftStatus.includes("border-[var(--warn-fg)]/70"));
		assert.ok(draftStatus.includes("Черновик"));
		assert.equal(SOVIET_CODE_UI_RE.test(draftStatus), false);

		const voidStatus = renderToStaticMarkup(
			<MobileDocumentItemStatus doc={{ ...SAMPLE_DOC_BASE, status: "voided" }} />,
		);
		assert.ok(voidStatus.includes("bg-[var(--bad-bg)]") && voidStatus.includes("text-[var(--bad-fg)]"));
		assert.ok(voidStatus.includes("border-[var(--bad-line)]"));
		assert.ok(voidStatus.includes("Аннулирован"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(voidStatus), false);
	});

	it("2. DocumentAuditClinicalLinksSection & DocumentAuditSignatureSection render semantic warn banners without raw amber-500/10", () => {
		const linksHtml = renderToStaticMarkup(
			<DocumentAuditClinicalLinksSection facts={SAMPLE_AUDIT_FACTS} />,
		);
		assert.ok(linksHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(linksHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(linksHtml.includes("border-[var(--warn-fg)]/70"));
		assert.ok(linksHtml.includes("Проверьте дату выдачи документа"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(linksHtml), false);
		assert.equal(SOVIET_CODE_UI_RE.test(linksHtml), false);

		const sigHtml = renderToStaticMarkup(
			<DocumentAuditSignatureSection
				facts={SAMPLE_AUDIT_FACTS}
				documentIssueSignatureModeLabels={{ paper_signed: "На бумаге" }}
				onReloadFacts={() => {}}
			/>,
		);
		assert.ok(sigHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(sigHtml.includes("border-[var(--warn-fg)]/70"));
		assert.ok(sigHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(sigHtml.includes("Подпись пациента ожидает фиксации"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(sigHtml), false);
		assert.equal(SOVIET_CODE_UI_RE.test(sigHtml), false);
	});

	it("3. DocumentSmsSigningPanel & DocumentTemplateLivePreviewPanel mount cleanly without raw status tokens", () => {
		const smsHtml = renderToStaticMarkup(
			<DocumentSmsSigningPanel
				patientId="pat-b394"
				hasSigned={false}
				onVerified={() => {}}
			/>,
		);
		assert.ok(smsHtml.includes('data-testid="document-sms-signing-panel"'));
		assert.ok(smsHtml.includes("Подписание по SMS-коду"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(smsHtml), false);

		const previewHtml = renderToStaticMarkup(
			<DocumentTemplateLivePreviewPanel templateAlias="paid_medical_services_contract" />,
		);
		assert.ok(previewHtml.includes('data-testid="document-template-live-preview-panel"'));
		assert.ok(previewHtml.includes("Реквизиты и текст бланка"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(previewHtml), false);
	});

	it("4. MobileLabOrdersTimeline error state & LabOrderCardDetails badges render semantic tokens", () => {
		const timelineErr = renderToStaticMarkup(
			<MobileLabOrdersTimeline
				orders={[]}
				isLoading={false}
				error="Не удалось загрузить наряды"
				onRefresh={() => {}}
				onOpenNewOrder={() => {}}
				onOpenTrackerModal={() => {}}
				onStatusChange={() => {}}
				onPrintOrder={() => {}}
				onTechnicianComment={() => {}}
				onAttachScan={() => {}}
				onReclamation={() => {}}
				copyPortalLink={() => {}}
			/>,
		);
		assert.ok(timelineErr.includes("bg-[var(--bad-bg)]"));
		assert.ok(timelineErr.includes("text-[var(--bad-fg)]"));
		assert.ok(timelineErr.includes("border-[var(--bad-line)]"));
		assert.ok(timelineErr.includes("Не удалось загрузить наряды"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(timelineErr), false);

		const detailsHtml = renderToStaticMarkup(
			<LabOrderCardDetails order={SAMPLE_LAB_ORDER} clinicTimezone="Europe/Moscow" />,
		);
		assert.ok(detailsHtml.includes("bg-[var(--ok-bg)]") && detailsHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(detailsHtml.includes("bg-[var(--info-bg)]") && detailsHtml.includes("text-[var(--info-fg)]"));
		assert.ok(detailsHtml.includes("border-[var(--info-border)]/45"));
		assert.ok(detailsHtml.includes("bg-[var(--bad-bg)]") && detailsHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(detailsHtml.includes("border-[var(--bad-line)]"));
		assert.equal(RAW_STATUS_ALPHA_RE.test(detailsHtml), false);
	});

	it("5. CopilotTextMessage context chips use --primary-strong / --primary-fg and bookingHeader badge drops white/22%", () => {
		const html = renderToStaticMarkup(
			<CopilotTextMessage
				message={{
					kind: "text",
					role: "user",
					text: "[UI Context: View='Odontogram', PatientId='uuid-b394-1234', ActiveTooth=36, ActiveDoctor='Д-р Тест']\nПроверь зуб",
				}}
			/>,
		);
		assert.ok(html.includes("background:var(--primary-strong)"));
		assert.ok(html.includes("color:var(--primary-fg)"));
		assert.equal(RAW_WHITE_ALPHA_BG_RE.test(html), false);
		assert.ok(html.includes("Зуб #36"));

		assert.equal(COPILOT_TEXT_BGS.length, 3, "Expected 3 context chip backgrounds in CopilotTextMessage");
		for (const bg of COPILOT_TEXT_BGS) {
			assert.equal(bg, "var(--primary-strong)");
			assert.equal(RAW_WHITE_ALPHA_BG_RE.test(bg), false);
		}

		assert.ok(BOOKING_HEADER_DECLS, "Missing .dbw-tg-inline-badge rule");
		assert.equal(BOOKING_HEADER_DECLS.get("background"), "var(--primary-strong)");
		assert.equal(BOOKING_HEADER_DECLS.get("color"), "var(--primary-fg)");
	});

	it("6. AST scan confirms 0/0 raw 500/(10|15) in documents/ & lab/ production code and verified-clean CSS remains safe", () => {
		assert.deepEqual(DOC_TARGET_VIOLATIONS, []);
		assert.deepEqual(LAB_TARGET_VIOLATIONS, []);
		assert.deepEqual(DOCS_TREE_ALPHA_VIOLATIONS, []);
		assert.deepEqual(LAB_TREE_ALPHA_VIOLATIONS, []);

		// Decorative rgba(255,255,255,0.05..0.15) rules remain present and verified clean
		assert.ok(EMR_DARK_BTN_DECLS?.get("background")?.includes("rgba(255, 255, 255, 0.05)"));
		assert.ok(CASH_SHIFT_CARD_DECLS?.get("border")?.includes("var(--line"));
		assert.ok(BOOKING_PASS_NIGHT_DECLS?.get("box-shadow")?.includes("rgba(255, 255, 255, 0.15)"));
	});

	it("7. Mathematical WCAG 2.1 AA >= 4.5:1 across all 11 themes + negative regression proofs", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--warn-fg", "--warn-bg"],
			["--ink", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--ok-fg", "--ok-bg"],
			["--info-fg", "--info-bg"],
			["--muted", "--paper-soft"],
			["--primary-fg", "--primary-strong"],
		];
		const failures: string[] = [];
		for (const theme of ALL_THEMES) {
			failures.push(
				...collectWcagFailures(PARSED_TOKENS, theme, pairs, ["--paper", "--paper-soft", "--paper-strong"]),
			);
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Negative proof: old white/25% pill over --primary and amber-600/cyan-600 over 500/10 failed AA
		const lightPrimary = resolveToken(PARSED_TOKENS, "--primary", "light");
		assert.ok(lightPrimary);
		const oldPillBg = alphaOver([255, 255, 255, 0.25], parseColor(lightPrimary.value));
		assert.ok(contrastRatio([255, 255, 255, 1], oldPillBg) < 4.5);
		const oldAmberBg = alphaOver([245, 158, 11, 0.1], parseColor("#ffffff"));
		assert.ok(contrastRatio(parseColor("#d97706"), oldAmberBg) < 4.5);
		const oldCyanBg = alphaOver([6, 182, 212, 0.1], parseColor("#ffffff"));
		assert.ok(contrastRatio(parseColor("#0891b2"), oldCyanBg) < 4.5);

		// AST detector negative proof: detects synthetic raw class and raw white alpha
		assert.equal(
			extractJsxClassNameStrings('<div className="bg-amber-500/10 text-amber-600" />', "neg.tsx").some((c) =>
				RAW_STATUS_ALPHA_RE.test(c),
			),
			true,
		);
		assert.equal(
			extractInlineBackgrounds('<span style={{ background: "rgba(255, 255, 255, 0.25)" }} />', "neg.tsx").some(
				(b) => RAW_WHITE_ALPHA_BG_RE.test(b),
			),
			true,
		);
	});
});
