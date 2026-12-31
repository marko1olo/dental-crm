/**
 * batch366SemanticBadgesWave2Tailwind6G.test.tsx
 *
 * TS AST + 11-theme × 5-backdrop WCAG 2.1 AA + live React 19 SSR verification for Batch 366:
 * 15 non-radiology files migrated from raw Tailwind `(emerald|rose|amber)-500/15` (and sibling
 * raw status/fallback classes) to canonical semantic tokens (`--ok-*`, `--warn-*`, `--bad-*`,
 * `--info-*`, `--primary-*`, `--teal-*`) + `DARKROOM_TOKEN_SCOPE` SSOT for `ceph-template-mode-badge`.
 *
 * Rules guarded:
 * - Zero raw Tailwind `(emerald|rose|amber|indigo|blue|sky|teal|slate|zinc|red|green)-*` classes.
 * - Zero `var(--ghost, #hex)` / `var(--token, fallback)` fallbacks across all 15 files (`B339`).
 * - Zero `kopecksTo*(Number(` precision losses (`B339`).
 * - Every icon inside semantic status badges carries `text-current shrink-0` (`B337`).
 * - Calm clinical UI (`8y`): zero `animate-ping`/`animate-pulse` on status dots/pills,
 *   `.dente-money tabular-nums` on `FamilyWalletHistoryRow` amounts.
 * - All `readFileSync` calls stay strictly at module scope (`B344`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { StaffChatMessage } from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { AuditLogsPanel } from "../AuditLogsPanel.js";
import { StaffChatMessageItem } from "../components/communications/staffMessenger/StaffChatMessageItem.js";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import {
	syncStatusBadge,
	YandexCalendarSyncsWidget,
} from "../components/integrations/YandexCalendarSyncsWidget.js";
import { TimelineHeader } from "../components/lab/timelineModules/TimelineHeader.js";
import { JawOcclusionPresetCard } from "../components/odontogram/JawOcclusionPresetCard.js";
import { OrthodonticsTabsContent } from "../components/orthodontics/OrthodonticsTabsContent.js";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData.js";
import { PatientCommunicationConsentsPanel } from "../components/patients/PatientCommunicationConsentsPanel.js";
import { FamilyMemberRowItem } from "../components/patients/family/familyWalletModal/FamilyMemberRowItem.js";
import { FamilyWalletHistoryRow } from "../components/patients/family/familyWalletModal/FamilyWalletHistoryRow.js";
import { PatientTopHeaderIdentity } from "../components/patients/header/PatientTopHeaderIdentity.js";
import { PatientHeaderIdentity } from "../components/patients/headerModules/PatientHeaderIdentity.js";
import { MobilePatientHistoryTab } from "../components/patients/mobileProfile/MobilePatientHistoryTab.js";
import { PatientReclamationsHistoryTab } from "../components/patients/tabs/PatientReclamationsHistoryTab.js";
import { RepresentativeAlertBanner } from "../components/patients/tabs/generalInfo/RepresentativeAlertBanner.js";
import { RepresentativeRelationshipChips } from "../components/patients/tabs/generalInfo/RepresentativeRelationshipChips.js";
import { REPRESENTATIVE_RELATIONSHIP_CATALOG } from "../components/patients/tabs/generalInfo/constants.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const ODONTO_TOKENS_RAW =
	readFileSync(
		path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"),
		"utf8",
	) +
	"\n" +
	readFileSync(
		path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"),
		"utf8",
	);

const DECLARED_ODONTO_TOKENS = new Set<string>();
postcss.parse(ODONTO_TOKENS_RAW, { from: "odontogramThemeTokens.css" }).walkDecls((decl) => {
	if (decl.prop.startsWith("--")) DECLARED_ODONTO_TOKENS.add(decl.prop.trim());
});

const TARGET_15_FILES = [
	"AuditLogsPanel.tsx",
	"components/communications/staffMessenger/StaffChatMessageItem.tsx",
	"components/integrations/YandexCalendarSyncsWidget.tsx",
	"components/lab/timelineModules/TimelineHeader.tsx",
	"components/odontogram/JawOcclusionPresetCard.tsx",
	"components/orthodontics/OrthodonticsTabsContent.tsx",
	"components/patients/PatientCommunicationConsentsPanel.tsx",
	"components/patients/family/familyWalletModal/FamilyMemberRowItem.tsx",
	"components/patients/family/familyWalletModal/FamilyWalletHistoryRow.tsx",
	"components/patients/header/PatientTopHeaderIdentity.tsx",
	"components/patients/headerModules/PatientHeaderIdentity.tsx",
	"components/patients/mobileProfile/MobilePatientHistoryTab.tsx",
	"components/patients/tabs/PatientReclamationsHistoryTab.tsx",
	"components/patients/tabs/generalInfo/RepresentativeAlertBanner.tsx",
	"components/patients/tabs/generalInfo/RepresentativeRelationshipChips.tsx",
] as const;

const SOURCE_RECORDS = TARGET_15_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|ring)-(?:emerald|rose|amber|indigo|blue|sky|teal|slate|zinc|red|green)-\d{2,3}(?:\/\d+)?\b/;
const RAW_TARGET_15_RE = /\b(?:emerald|rose|amber)-500\/15\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const KOPECKS_NUMBER_RE = /kopecksTo\w*\(\s*Number\(/;
const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in ${theme}`);
	return parseColor(entry.value);
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference: ${expr}`);
	const trimmed = expr.trim();
	const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(trimmed);
	if (match?.[1]) {
		const tok = match[1];
		const scoped = DARKROOM_TOKEN_SCOPE[tok as `--${string}`];
		if (scoped) return resolveDarkroomColor(scoped, depth + 1);
		return resolveColor(tok, "light");
	}
	return parseColor(trimmed);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function assertIconsHaveCurrentShrink(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const tag of svgs) {
		assert.equal(
			tag.includes("text-current") && tag.includes("shrink-0"),
			true,
			`${label} SVG icon must carry text-current shrink-0: ${tag}`,
		);
	}
}

describe("Batch 366 — 15 non-radiology semantic badges, zero raw Tailwind 500/15, B337/B339 & WCAG AA (6G)", () => {
	it("1. TS AST: all 15 files have 0 raw Tailwind palette classes, 0 var() fallbacks, 0 kopecksTo*(Number(), and 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TARGET_15_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			if (KOPECKS_NUMBER_RE.test(source)) {
				violations.push(`${relPath}: forbidden kopecksTo*(Number(`);
			}

			for (const literal of scanTsStringLiterals(relPath, source, VAR_REF_RE)) {
				for (const m of literal.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (tok.startsWith("--odontogram-") && DECLARED_ODONTO_TOKENS.has(tok)) continue;
					if (tok in DARKROOM_TOKEN_SCOPE) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath} ${tok} (:root)`);
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
			}
		}

		assert.deepEqual(violations, [], `AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls proving AST detectors catch regressions immediately
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "bg-emerald-500/15 text-emerald-800";', RAW_TW_PALETTE_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "bg-rose-500/15 border-rose-500/40";', RAW_TARGET_15_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "border-amber-500/40 bg-amber-500/15";', RAW_TW_PALETTE_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const a = "text-[var(--muted,#64748b)]";', VAR_FALLBACK_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("ok.tsx", '// bg-emerald-500/15\nconst a = "bg-[var(--ok-bg)] text-[var(--ok-fg)]";', RAW_TW_PALETTE_RE).length,
			0,
		);
	});

	it("2. StaffChatMessageItem, TimelineHeader, JawOcclusionPresetCard & OrthodonticsTabsContent render semantic tokens + text-current icons", () => {
		const msg: StaffChatMessage = {
			id: "msg-366",
			organizationId: "org-366",
			channelId: "ch-366",
			senderId: "u-366",
			senderName: "Доктор Тестовый",
			senderRole: "Врач",
			messageType: "intercom_ping",
			urgency: "urgent",
			content: "Нужен ассистент в кабинет 2",
			createdAt: "2026-12-30T10:00:00.000Z",
			patientAttachment: {
				patientId: "pat-366",
				fullName: "Тестов Пациент",
				hasAllergyAlert: true,
				cabinetNumber: "Каб. 2",
				doctorName: "Тестовый",
			},
			intercomAcks: [
				{
					staffId: "u-367",
					staffName: "Ассистент Тестовый",
					ackType: "on_my_way",
					ackedAt: "2026-12-30T10:01:00.000Z",
				},
			],
		};

		const urgentHtml = renderToStaticMarkup(
			React.createElement(StaffChatMessageItem, { message: msg, onIntercomAck: NOOP }),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(urgentHtml), false);
		assert.ok(urgentHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(urgentHtml.includes("bg-[var(--ok-bg)] border border-[var(--ok-border)] text-[var(--ok-fg)]"));
		assert.ok(urgentHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		const urgentBadge = /<span[^>]*bg-\[var\(--warn-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(urgentHtml)?.[1] ?? "";
		const ackBadge = /<span[^>]*bg-\[var\(--ok-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(urgentHtml)?.[1] ?? "";
		assertIconsHaveCurrentShrink("StaffChatMessageItem(urgent)", urgentBadge);
		assertIconsHaveCurrentShrink("StaffChatMessageItem(ack)", ackBadge);

		const critHtml = renderToStaticMarkup(
			React.createElement(StaffChatMessageItem, {
				message: { ...msg, urgency: "critical", intercomAcks: [] },
				onIntercomAck: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(critHtml), false);
		const critBadge = /<span[^>]*bg-\[var\(--bad-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(critHtml)?.[1] ?? "";
		assertIconsHaveCurrentShrink("StaffChatMessageItem(critical)", critBadge);

		const timelineHtml = renderToStaticMarkup(
			React.createElement(TimelineHeader, {
				order: {
					id: "ord-366",
					orderNumber: "ЗТЛ-366",
					patientId: "pat-366",
					patientName: "Тестов Пациент",
					doctorName: "Доктор Тестовый",
					toothFdi: "11",
					constructionType: "Коронка",
					status: "in_progress",
					dueDate: "2026-12-30T10:00:00.000Z",
				},
				collision: { hasCollision: true, warningRu: "Примерка раньше готовности" },
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(timelineHtml), false);
		assert.ok(timelineHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)]"));
		assert.ok(timelineHtml.includes("text-[var(--ink)]"));
		const collisionBlock = /data-testid="timeline-fitting-collision-alert"[^>]*>([\s\S]*?)<\/div>\s*$/.exec(timelineHtml)?.[1] ?? "";
		assertIconsHaveCurrentShrink("TimelineHeader(collision)", collisionBlock);

		const normCardHtml = renderToStaticMarkup(
			React.createElement(JawOcclusionPresetCard, {
				preset: {
					id: "norm-1",
					titleRu: "Ортогнатический прикус",
					descriptionRu: "Физиологическое смыкание",
					isNorm: true,
				},
				isSelected: false,
				onSelect: NOOP,
			}),
		);
		const selectedCardHtml = renderToStaticMarkup(
			React.createElement(JawOcclusionPresetCard, {
				preset: {
					id: "path-1",
					titleRu: "Дистальный прикус",
					descriptionRu: "Сагиттальное несоответствие",
					isNorm: false,
					mkb10Code: "K07.2",
				},
				isSelected: true,
				onSelect: NOOP,
			}),
		);
		const selectedNormCardHtml = renderToStaticMarkup(
			React.createElement(JawOcclusionPresetCard, {
				preset: {
					id: "norm-selected",
					titleRu: "Ортогнатический прикус",
					descriptionRu: "Физиологическое смыкание",
					isNorm: true,
				},
				isSelected: true,
				onSelect: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(normCardHtml), false);
		assert.equal(RAW_TW_PALETTE_RE.test(selectedCardHtml), false);
		assert.equal(RAW_TW_PALETTE_RE.test(selectedNormCardHtml), false);
		assert.ok(normCardHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		assert.ok(
			selectedNormCardHtml.includes(
				'bg-[var(--paper)] shrink-0"><span class="text-[11px] font-black px-2 py-0.5 rounded bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"',
			),
			"Selected JawOcclusionPresetCard norm badge must sit on opaque var(--paper) to keep AA >= 4.5:1 in ocean/emerald",
		);
		assert.ok(selectedCardHtml.includes("bg-[var(--primary-soft)] border-[var(--primary)]"));
		assertIconsHaveCurrentShrink("JawOcclusionPresetCard(norm)", normCardHtml);
		assertIconsHaveCurrentShrink("JawOcclusionPresetCard(selected)", selectedCardHtml);

		const orthoHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, {
				activeTab: "photo_trg",
				patientId: "pat-366",
				patientName: "Тестов Пациент",
				doctorName: "Доктор Тестовый",
				protocol: createDefaultOrthoProtocolState(),
				setProtocol: NOOP,
				selectedElasticSize: "3/16 Medium",
				setSelectedElasticSize: NOOP,
				handleToggleAction: NOOP,
				handleSyncUpperToLower: NOOP,
				handleAdvanceAlignerStep: NOOP,
				handleTogglePhotoSlot: NOOP,
				handleCopyText: NOOP,
				soapSummary: "",
				memoText: "",
				onOpenPhotoModal: NOOP,
				onOpenCephModal: NOOP,
			}),
		);
		const badgeMatch = /<span[^>]*data-testid="ceph-template-mode-badge"[^>]*>/.exec(orthoHtml)?.[0] ?? "";
		assert.ok(badgeMatch.length > 0, "Missing ceph-template-mode-badge");
		assert.equal(RAW_TW_PALETTE_RE.test(badgeMatch), false);
		assert.ok(badgeMatch.includes("bg-[var(--warn-bg)]"));
		assert.ok(badgeMatch.includes("text-[var(--warn-fg)]"));
		assert.ok(badgeMatch.includes("--warn-bg:rgba(251, 191, 36, 0.14)"));
		assert.ok(badgeMatch.includes("--warn-fg:#fbbf24"));
	});

	it("3. YandexCalendarSyncsWidget, AuditLogsPanel & PatientCommunicationConsentsPanel use semantic tokens with zero ghost fallbacks", () => {
		const statusList = [
			"reauth_required",
			"network_error",
			"synced",
			"error",
			"pending",
			"not_configured",
			"mystery",
		] as const;
		for (const status of statusList) {
			const badge = syncStatusBadge(status);
			assert.equal(RAW_TW_PALETTE_RE.test(badge.className), false, `Raw TW leaked for ${status}: ${badge.className}`);
			assert.equal(VAR_FALLBACK_RE.test(badge.className), false, `Fallback var() leaked for ${status}: ${badge.className}`);
		}

		const yandexHtml = renderToStaticMarkup(
			React.createElement(YandexCalendarSyncsWidget, {
				initialState: {
					kind: "ok",
					items: [
						{
							id: "sync-1",
							organizationId: "org-366",
							doctorName: "Доктор Тестовый",
							yandexCalendarId: "cal-1",
							syncStatus: "reauth_required",
							lastSyncedAt: null,
						},
					],
				},
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(yandexHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(yandexHtml), false);
		assert.ok(yandexHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(yandexHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));

		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const auditHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: {} },
					React.createElement(AuditLogsPanel, {
						visibility: { role: "owner", clinicMode: "solo_doctor", isSoloDoctor: true },
					}),
				),
			),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(auditHtml), false);
		assert.ok(auditHtml.includes("audit-logs-discount-50-chip"));

		const consentsHtml = renderToStaticMarkup(
			React.createElement(PatientCommunicationConsentsPanel, { patientId: "pat-366" }),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(consentsHtml), false);
	});

	it("4. Family wallet, patient headers, mobile history, reclamations & representative banners honour 8y calm UI, .dente-money & text-current", () => {
		const famMemberHtml = renderToStaticMarkup(
			React.createElement(FamilyMemberRowItem, {
				member: { id: "m-1", fullName: "Тестова Анна", roleRu: "Мать", personalBalanceRub: 1000 },
				isCurrent: false,
				isHead: true,
				canSpend: true,
				onTogglePermission: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(famMemberHtml), false);
		assert.ok(famMemberHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(famMemberHtml.includes("border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assertIconsHaveCurrentShrink("FamilyMemberRowItem", famMemberHtml);

		const spendHtml = renderToStaticMarkup(
			React.createElement(FamilyWalletHistoryRow, {
				tx: {
					id: "tx-1",
					operationType: "spend",
					amountRub: 4500,
					date: "2026-12-30T10:00:00.000Z",
				},
			}),
		);
		const transferHtml = renderToStaticMarkup(
			React.createElement(FamilyWalletHistoryRow, {
				tx: {
					id: "tx-2",
					operationType: "transfer",
					amountRub: 1200,
					date: "2026-12-30T10:00:00.000Z",
				},
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(spendHtml), false);
		assert.equal(RAW_TW_PALETTE_RE.test(transferHtml), false);
		assert.ok(spendHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(spendHtml.includes("dente-money tabular-nums"));
		assert.ok(transferHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));
		assertIconsHaveCurrentShrink("FamilyWalletHistoryRow(spend)", spendHtml);
		assertIconsHaveCurrentShrink("FamilyWalletHistoryRow(transfer)", transferHtml);

		const topHeaderHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeaderIdentity, {
				fullName: "Тестов Алексей",
				initials: "ТА",
				birthDateStr: "15.05.1990",
				phone: "+7 999 000-00-00",
				cardNumber: "К-1",
				allergyText: "Латекс",
				isActiveVisit: true,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(topHeaderHtml), false);
		assert.equal(topHeaderHtml.includes("animate-ping"), false, "Calm clinical UI forbids animate-ping");
		assert.ok(topHeaderHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		assert.ok(topHeaderHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assertIconsHaveCurrentShrink("PatientTopHeaderIdentity", topHeaderHtml);

		const headerHtml = renderToStaticMarkup(
			React.createElement(PatientHeaderIdentity, {
				resolvedPatient: null,
				fullName: "Тестов Алексей",
				initials: "ТА",
				birthDateStr: "15.05.1990",
				phone: "",
				diagnosisText: "",
				isActiveVisit: true,
				nextAppointment: null,
			}),
		);
		assert.equal(headerHtml.includes("animate-ping"), false, "Calm clinical UI forbids animate-ping");
		assert.ok(headerHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));

		const mobileHistoryHtml = renderToStaticMarkup(
			React.createElement(MobilePatientHistoryTab, {
				patientAppointments: [
					{
						id: "ap-done",
						patientId: "pat-366",
						startsAt: "2026-12-30T09:00:00.000Z",
						endsAt: "2026-12-30T09:30:00.000Z",
						status: "completed",
					},
					{
						id: "ap-now",
						patientId: "pat-366",
						startsAt: "2026-12-30T10:00:00.000Z",
						endsAt: "2026-12-30T10:30:00.000Z",
						status: "in_treatment",
					},
				],
				onBookAppointment: NOOP,
				onStartVisit: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(mobileHistoryHtml), false);
		assert.equal(VAR_FALLBACK_RE.test(mobileHistoryHtml), false);
		assert.equal(mobileHistoryHtml.includes("animate-pulse"), false);
		assert.ok(mobileHistoryHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));

		const recHtml = renderToStaticMarkup(
			React.createElement(PatientReclamationsHistoryTab, {
				patientId: null,
				patientName: "Тестов Алексей",
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(recHtml), false);
		assert.ok(recHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(recHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		const recIconBoxes = recHtml.match(/<div[^>]*bg-\[var\(--(?:warn|ok)-bg\)\][^>]*>[\s\S]*?<\/div>/g) ?? [];
		assert.ok(recIconBoxes.length >= 2);
		for (const box of recIconBoxes) assertIconsHaveCurrentShrink("PatientReclamationsHistoryTab", box);

		const motherMeta = REPRESENTATIVE_RELATIONSHIP_CATALOG.find((r) => r.code === "mother") ?? null;
		const grandmaMeta = REPRESENTATIVE_RELATIONSHIP_CATALOG.find((r) => !r.isLegalRepresentative) ?? null;
		const repLegalHtml = renderToStaticMarkup(
			React.createElement(RepresentativeAlertBanner, { isMinorChild: true, selectedRep: motherMeta }),
		);
		const repOtherHtml = renderToStaticMarkup(
			React.createElement(RepresentativeAlertBanner, { isMinorChild: false, selectedRep: grandmaMeta }),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(repLegalHtml), false);
		assert.equal(RAW_TW_PALETTE_RE.test(repOtherHtml), false);
		assertIconsHaveCurrentShrink("RepresentativeAlertBanner(legal)", repLegalHtml);
		assertIconsHaveCurrentShrink("RepresentativeAlertBanner(other)", repOtherHtml);

		const chipsSelectedHtml = renderToStaticMarkup(
			React.createElement(RepresentativeRelationshipChips, {
				patient: { representativeType: "Мать" },
				onUpdatePatient: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(chipsSelectedHtml), false);
		assert.ok(chipsSelectedHtml.includes("bg-[var(--primary-strong)] text-[var(--primary-fg)]"));
		assert.ok(chipsSelectedHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
	});

	it("5. WCAG 2.1 AA >= 4.5:1 holds across ALL 11 themes × 5 backdrops + Darkroom ceph badge + negative proofs", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
			["--ink", "--warn-bg"],
			["--primary-fg", "--primary-strong"],
		];
		const failures: string[] = [];

		for (const theme of ALL_11_THEMES) {
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdrop = resolveColor(backdropTok, theme);
				for (const [fgTok, bgTok] of pairs) {
					const rawBg = resolveColor(bgTok, theme);
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
					const rawFg = resolveColor(fgTok, theme);
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`${theme}/${backdropTok} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
			// Solid --paper pills inside RepresentativeAlertBanner
			const paper = resolveColor("--paper", theme);
			for (const fgTok of ["--ok-fg", "--warn-fg", "--bad-fg", "--ink-2"] as const) {
				const ratio = contrastRatio(resolveColor(fgTok, theme), paper);
				if (ratio < 4.5) {
					failures.push(`${theme} ${fgTok} on --paper: ${ratio.toFixed(2)}:1`);
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Darkroom ceph-template-mode-badge over --palette-graphite-950
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const dkWarnBg = alphaOver(resolveDarkroomColor("var(--warn-bg)"), g950);
		const dkWarnFg = resolveDarkroomColor("var(--warn-fg)");
		assert.ok(contrastRatio(dkWarnFg, dkWarnBg) >= 4.5, "Darkroom ceph warn badge must pass AA >= 4.5:1");

		// Negative proofs showing why legacy fills/icons & unbacked badges on --primary-soft failed AA
		const oceanSelectedBg = alphaOver(
			resolveColor("--teal-soft", "ocean"),
			resolveColor("--paper-strong", "ocean"),
		);
		const oceanOkUnbacked = alphaOver(resolveColor("--ok-bg", "ocean"), oceanSelectedBg);
		assert.ok(
			contrastRatio(resolveColor("--ok-fg", "ocean"), oceanOkUnbacked) < 4.5,
			"B357 guard: ocean --ok-fg on unbacked --ok-bg over --primary-soft fails AA (< 4.5:1)",
		);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#d97706")) < 4.5, "amber-600 white text fails AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#059669")) < 4.5, "emerald-600 white text fails AA");
		assert.ok(
			contrastRatio(resolveColor("--ok-fg", "light"), resolveColor("--teal-soft", "light")) < 4.5,
			"B337 guard: light --ok-fg on --teal-soft fails AA",
		);
		assert.throws(() => assertIconsHaveCurrentShrink("neg", '<svg class="w-4 h-4 shrink-0"></svg>'));
	});
});
