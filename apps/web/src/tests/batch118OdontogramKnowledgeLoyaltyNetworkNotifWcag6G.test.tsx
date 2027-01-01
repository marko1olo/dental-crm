import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import postcss, { type ChildNode, type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateCariogramRisk, calculateEruptionTimelineByAge } from "@dental/shared";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";
import { KnowledgeBaseHubModal } from "../components/knowledge/KnowledgeBaseHubModal";
import { LoyaltyStudioModal } from "../components/loyalty/LoyaltyStudioModal";
import { LanQrConnectionModal } from "../components/network/LanQrConnectionModal";
import { generateLanPairingQr } from "../components/network/lanQrEngine";
import { LanClientJoinWizard } from "../components/network/lanQrModal/LanClientJoinWizard";
import { LanConnectionActions } from "../components/network/lanQrModal/LanConnectionActions";
import { LanQrCodeSvg } from "../components/network/lanQrModal/LanQrCodeSvg";
import { LanTelemetryStatus } from "../components/network/lanQrModal/LanTelemetryStatus";
import { LanTroubleshootingGuide } from "../components/network/lanQrModal/LanTroubleshootingGuide";
import { NotificationBell } from "../components/notifications/NotificationBell";
import { PatientNotificationCenter } from "../components/notifications/PatientNotificationCenter";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import {
	createTestAppContext,
	createTestAppointment,
	createTestDashboard,
} from "../components/schedule/__tests__/scheduleTestFixtures";
import { YandexCalendarSyncsWidget } from "../components/integrations/YandexCalendarSyncsWidget";
import { EgiszAuditLogDrawer } from "../components/integrations/egiszModules/EgiszAuditLogDrawer";
import { EgiszBlankPermissionsWidget } from "../components/integrations/egiszModules/EgiszBlankPermissionsWidget";
import { EgiszRolePermissionsTable } from "../components/integrations/egiszModules/EgiszRolePermissionsTable";
import { EgiszSyncStatusBadge } from "../components/integrations/egiszModules/EgiszSyncStatusBadge";
import { TONE_STYLES } from "../components/integrations/egiszModules/egiszWidgetTypes";
import { ClinicalDiaryAndVoiceButtons } from "../components/odontogram/ClinicalDiaryAndVoiceButtons";
import { ClinicalExamButtons } from "../components/odontogram/ClinicalExamButtons";
import { DisplayModesSelection } from "../components/odontogram/DisplayModesSelection";
import { DisplayModesToggles } from "../components/odontogram/DisplayModesToggles";
import { JawOcclusionHeader } from "../components/odontogram/JawOcclusionHeader";
import { JawOcclusionPresetCard } from "../components/odontogram/JawOcclusionPresetCard";
import { LiveInvoiceCategoryBreakdown } from "../components/odontogram/LiveInvoiceCategoryBreakdown";
import { LiveInvoiceHeader } from "../components/odontogram/LiveInvoiceHeader";
import { LiveInvoiceItemRow } from "../components/odontogram/LiveInvoiceItemRow";
import { LiveInvoiceItemsList } from "../components/odontogram/LiveInvoiceItemsList";
import { LiveInvoiceSummaryFooter } from "../components/odontogram/LiveInvoiceSummaryFooter";
import { MobileQuadrantGrid } from "../components/odontogram/MobileQuadrantGrid";
import { OdontogramBatchBar } from "../components/odontogram/OdontogramBatchBar";
import { OdontogramQuickBar } from "../components/odontogram/OdontogramQuickBar";
import { OdontogramQuickTextInput } from "../components/odontogram/OdontogramQuickTextInput";
import { OdontogramStampPalette } from "../components/odontogram/OdontogramStampPalette";
import { OdontogramToolbarMoreMenu } from "../components/odontogram/OdontogramToolbarMoreMenu";
import { OdontogramToolbarQuickActions } from "../components/odontogram/OdontogramToolbarQuickActions";
import { STAMP_ITEMS } from "../components/odontogram/OdontogramViewTypes";
import { PediatricCariogramTab } from "../components/odontogram/PediatricCariogramTab";
import { PediatricResorptionTab } from "../components/odontogram/PediatricResorptionTab";
import { SmartOpgDraftModal } from "../components/odontogram/SmartOpgDraftModal";
import { ToothChart } from "../components/odontogram/ToothChart";
import { ToothStateAuditPanel } from "../components/odontogram/ToothStateAuditPanel";
import { WheelerToothArch } from "../components/odontogram/WheelerToothArch";
import { PediatricArchVisualizer } from "../components/odontogram/pediatricModal/PediatricArchVisualizer";
import { PediatricFranklSection } from "../components/odontogram/pediatricModal/PediatricFranklSection";
import { PediatricQuickProtocols } from "../components/odontogram/pediatricModal/PediatricQuickProtocols";
import { PediatricResorptionTimeline } from "../components/odontogram/pediatricModal/PediatricResorptionTimeline";
import { Tooth46CariesBar } from "../components/odontogram/gate0/Tooth46CariesBar";
import { Tooth46StandHeader } from "../components/odontogram/gate0/Tooth46StandHeader";
import { Tooth46InspectionStand } from "../components/odontogram/gate0/Tooth46InspectionStand";
import { CLINICAL_TOOTH_STATES } from "../components/odontogram/clinical/clinicalToothStates";
import { CLINICAL_STATUSES_SSOT } from "../components/odontogram/odontogramCatalogData";
import { getFilledToothColors } from "../components/odontogram/chart/colors/toothMaterialColors";
import { buildMobileQuadrants } from "../components/odontogram/mobileQuadrantData";

const WEB_SRC_ROOT = path.resolve(import.meta.dirname, "..");
const TOKENS_CSS_PATH = path.join(WEB_SRC_ROOT, "styles/layers/01-tokens.css");
const ODONTOGRAM_DIR = path.join(WEB_SRC_ROOT, "components/odontogram");
const LOYALTY_CSS_PATH = path.join(WEB_SRC_ROOT, "components/loyalty/loyaltyStudio.css");

const ALL_11_THEMES_PLUS_OLED = [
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
const LIGHT_TINT_FAIL_THEMES = ["light", "calm_teal", "sakura"] as const;
const FG_PROPS = new Set(["color", "fill", "stroke", "caret-color", "text-decoration-color"]);
const FORBIDDEN_FG_VAR_RE =
	/var\(\s*--(?:primary|teal|teal-500|teal-600|teal-dark|primary-strong|primary-hover)(?:\s*,|\s*\))/;
const FORBIDDEN_BG_TEAL_RE =
	/^var\(\s*--(?:teal|teal-dark|teal-500|teal-600)(?:\s*,[^)]+)?\s*\)$/;
const FORBIDDEN_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|0f172a)\b/i;

const noop = () => {};

function alphaOverRgb(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function collectCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...collectCssFiles(full));
		else if (entry.name.endsWith(".css")) out.push(full);
	}
	return out.sort();
}

function loadParsedCss(filePath: string): Root {
	return postcss.parse(fs.readFileSync(filePath, "utf8"), { from: filePath });
}

function hasVarReference(value: string, tokenName: string): boolean {
	const escaped = tokenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`var\\(\\s*${escaped}(?:\\s*,|\\s*\\))`).test(value);
}

const PARSED_CSS_SHEETS = [...collectCssFiles(ODONTOGRAM_DIR), LOYALTY_CSS_PATH].map((file) => ({
	rel: path.relative(WEB_SRC_ROOT, file).replace(/\\/g, "/"),
	root: loadParsedCss(file),
}));
const RESTORATIONS_AST = loadParsedCss(path.join(ODONTOGRAM_DIR, "odontogramStyles/odontogramRestorations.css"));
const TOOLBAR_CTA_ASTS = [
	"odontogramStyles/odontogramToolbar.css",
	"odontogramStyles/odontogramToolbarStamps.css",
].map((rel) => ({
	rel,
	root: loadParsedCss(path.join(ODONTOGRAM_DIR, rel)),
}));

function getAtRuleCtx(node: ChildNode): string {
	const parts: string[] = [];
	let cur = node.parent;
	while (cur) {
		if (cur.type === "atrule") parts.unshift(`@${cur.name} ${cur.params}`.trim());
		cur = cur.parent;
	}
	return parts.join(" | ");
}

function splitTopLevelCommas(str: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let cur = "";
	for (const ch of str) {
		if (ch === "(" || ch === "[") depth += 1;
		else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
		if (ch === "," && depth === 0) {
			parts.push(cur);
			cur = "";
		} else {
			cur += ch;
		}
	}
	if (cur.length > 0 || parts.length === 0) parts.push(cur);
	return parts;
}

function assertCleanRenderedMarkup(label: string, html: string) {
	assert.equal(
		/text-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]/.test(html),
		false,
		`[${label}] must not render bare text-[var(--primary)] or text-[var(--teal)]`,
	);
	assert.equal(
		/(?:hover:)?bg-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]\/[\d.]+/.test(html),
		false,
		`[${label}] must not render translucent bg-[var(--primary|--teal)]/* tint`,
	);
	assert.equal(
		/(?:dark:|hover:|focus:)?(?:bg|text|border)-teal-[34567]00\b/.test(html),
		false,
		`[${label}] must not render non-themed Tailwind teal-300..700 utility`,
	);
	assert.equal(
		/dark:bg-slate-[89]\d\d\b/.test(html),
		false,
		`[${label}] must not render non-themed dark:bg-slate-800/900`,
	);
	assert.equal(/#2dd4bf/i.test(html), false, `[${label}] must not render raw #2dd4bf`);
	assert.equal(/#0d9488/i.test(html), false, `[${label}] must not render raw #0d9488`);
	assert.equal(/#1e293b/i.test(html), false, `[${label}] must not render raw #1e293b`);
	assert.equal(/#334155/i.test(html), false, `[${label}] must not render raw #334155`);
	assert.equal(/#0f172a/i.test(html), false, `[${label}] must not render raw #0f172a`);
}

function auditCssAst(root: Root, label: string, opts?: { skipThemePaletteTokens?: boolean }) {
	root.walkDecls((decl) => {
		const prop = decl.prop.trim().toLowerCase();
		const value = decl.value.trim();
		const line = decl.source?.start?.line ?? 0;
		const selector =
			decl.parent && "selector" in decl.parent
				? decl.parent.selector.replace(/\s+/g, " ").trim()
				: "<root>";
		const ctx = getAtRuleCtx(decl);
		if (/@media\s+print/i.test(ctx) || /data-preserve-white/.test(selector)) return;

		if (FG_PROPS.has(prop) && FORBIDDEN_FG_VAR_RE.test(value)) {
			assert.fail(`${label}:${line} [${selector}] bare fg var ${prop}: ${value}`);
		}
		if ((prop === "background" || prop === "background-color") && FORBIDDEN_BG_TEAL_RE.test(value)) {
			assert.fail(`${label}:${line} [${selector}] solid bg var(--teal) ${prop}: ${value}`);
		}
		if (!opts?.skipThemePaletteTokens && FORBIDDEN_HEX_RE.test(value)) {
			assert.fail(`${label}:${line} [${selector}] forbidden raw hex ${prop}: ${value}`);
		}
	});

	if (!opts?.skipThemePaletteTokens) {
		root.walkRules((rule) => {
			const selector = rule.selector.replace(/\s+/g, " ").trim();
			const line = rule.source?.start?.line ?? 0;
			if (/\bhtml\.dark(?!:not\(\s*\[data-theme\s*(?:=|\]))/.test(selector)) {
				assert.fail(`${label}:${line} unscoped html.dark selector: ${selector}`);
			}
			const hasPositiveDark = splitTopLevelCommas(selector).some((part) => {
				const trimmed = part.trim();
				if (/:not\([^)]*data-theme\s*=\s*["']?dark["']?[^)]*\)/.test(trimmed)) return false;
				return /\[data-theme\s*=\s*["']?dark["']?\]/.test(trimmed);
			});
			if (hasPositiveDark && !/\[data-theme\s*=\s*["']?oled["']?\]/.test(selector)) {
				assert.fail(`${label}:${line} dark selector missing [data-theme="oled"]: ${selector}`);
			}
		});
	}
}

describe("Batch118 — Odontogram, Knowledge, Loyalty, Network, Notifications & Integrations WCAG 11 themes + oled (6G)", () => {
	it("1. 01-tokens.css passes WCAG 2.1 AA across all 11 themes + oled and proves legacy failure modes", () => {
		const parsed = parseTokensCss(fs.readFileSync(TOKENS_CSS_PATH, "utf8"));
		for (const theme of ALL_11_THEMES_PLUS_OLED) {
			const failures = collectWcagFailures(parsed, theme);
			assert.deepEqual(failures, [], `Theme ${theme} WCAG failures:\n${failures.join("\n")}`);
		}

		for (const darkTheme of DARK_THEMES) {
			const paper = parseColor(resolveToken(parsed, "--paper", darkTheme)!.value);
			const primary = parseColor(resolveToken(parsed, "--primary", darkTheme)!.value);
			assert.ok(contrastRatio(primary, paper) < 4.5, `[${darkTheme}] raw --primary on --paper must fail AA`);
		}

		for (const lightTheme of LIGHT_TINT_FAIL_THEMES) {
			const paper = parseColor(resolveToken(parsed, "--paper", lightTheme)!.value);
			const paperSoft = parseColor(resolveToken(parsed, "--paper-soft", lightTheme)!.value);
			const primary = parseColor(resolveToken(parsed, "--primary", lightTheme)!.value);
			const primaryText = parseColor(resolveToken(parsed, "--primary-text", lightTheme)!.value);
			const bg20Paper = alphaOverRgb([primary[0], primary[1], primary[2], 0.2], paper);
			const bg15Soft = alphaOverRgb([primary[0], primary[1], primary[2], 0.15], paperSoft);
			assert.ok(
				contrastRatio(primaryText, bg20Paper) < 4.5,
				`[${lightTheme}] translucent bg-[var(--primary)]/20 over --paper + --primary-text must fail AA`,
			);
			assert.ok(
				contrastRatio(primaryText, bg15Soft) < 4.5,
				`[${lightTheme}] translucent bg-[var(--primary)]/15 over --paper-soft + --primary-text must fail AA`,
			);
		}

		assert.ok(
			contrastRatio(parseColor("#ffffff"), parseColor("#2dd4bf")) < 2.5,
			"White text on #2dd4bf must fail WCAG AA catastrophically",
		);
		for (const neonTheme of ["ocean", "emerald", "cyber_xray"] as const) {
			const tealFill = parseColor(resolveToken(parsed, "--teal", neonTheme)!.value);
			assert.ok(
				contrastRatio(parseColor("#ffffff"), tealFill) < 3.0,
				`[${neonTheme}] white on var(--teal) must fail AA (proves why CTA buttons use var(--primary))`,
			);
		}
	});

	it("2. PostCSS AST verifies all 18 CSS files in odontogram/ and loyalty/ (zero bare fg, zero white-on-teal, oled parity)", () => {
		assert.ok(PARSED_CSS_SHEETS.length >= 18, `Expected >=18 CSS files, got ${PARSED_CSS_SHEETS.length}`);

		for (const { rel, root } of PARSED_CSS_SHEETS) {
			const isPaletteDef =
				rel.endsWith("odontogramThemeTokens.css") || rel.endsWith("odontogramThemePalette.css");
			auditCssAst(root, rel, { skipThemePaletteTokens: isPaletteDef });
		}

		// Positive contract: batch41 preserved border-color: var(--teal) in odontogramRestorations.css
		let foundFilledBorderTeal = false;
		let foundFilledBgTealSoft = false;
		RESTORATIONS_AST.walkRules(".tooth-menu-btn.filled", (rule) => {
			rule.walkDecls((decl) => {
				if (decl.prop === "border-color" && decl.value.trim() === "var(--teal)") foundFilledBorderTeal = true;
				if (decl.prop === "background-color" && decl.value.trim() === "var(--teal-soft)") foundFilledBgTealSoft = true;
			});
		});
		assert.equal(foundFilledBorderTeal, true, "odontogramRestorations.css must keep border-color: var(--teal)");
		assert.equal(foundFilledBgTealSoft, true, "odontogramRestorations.css must bind .filled bg to var(--teal-soft)");

		// Positive contract: CTA rules bind to var(--primary) / var(--primary-fg)
		for (const { rel, root } of TOOLBAR_CTA_ASTS) {
			let foundBgPrimary = false;
			let foundFgPrimary = false;
			root.walkRules(".odontogram-toolbar__btn--primary-cta", (rule) => {
				rule.walkDecls((decl) => {
					if (decl.prop === "background" && hasVarReference(decl.value, "--primary")) foundBgPrimary = true;
					if (decl.prop === "color" && hasVarReference(decl.value, "--primary-fg")) foundFgPrimary = true;
				});
			});
			assert.equal(foundBgPrimary, true, `${rel} CTA must use background: var(--primary)`);
			assert.equal(foundFgPrimary, true, `${rel} CTA must use color: var(--primary-fg)`);
		}
	});

	it("3. Knowledge, Loyalty, and Network SSR render clean tokens & preserve QR black-on-white contrast", () => {
		const kbHtml = renderToStaticMarkup(
			<KnowledgeBaseHubModal isOpen={true} onClose={noop} initialTab="schedule" />,
		);
		assertCleanRenderedMarkup("KnowledgeBaseHubModal", kbHtml);
		assert.equal(/043\/у|804н|257\/у|\bUUID\b|1 клик/.test(kbHtml), false, "KnowledgeBaseHubModal must have zero dev-jargon");

		const loyaltyHtml = renderToStaticMarkup(
			<LoyaltyStudioModal
				isOpen={true}
				onClose={noop}
				patientId="pat-118"
				patientName="Тестов Павел"
				initialPointsBalance={1500}
				currentInvoiceAmountKop={450000}
			/>,
		);
		assertCleanRenderedMarkup("LoyaltyStudioModal", loyaltyHtml);

		const qr = generateLanPairingQr({
			lanIp: "192.168.1.10",
			port: 4443,
			pairingToken: "tok-118",
			role: "doctor",
		});
		assert.ok(qr.qrSvg.includes("#0f172a"), "QR SVG must retain dark foreground #0f172a for camera scan");
		assert.ok(qr.qrSvg.includes("#ffffff"), "QR SVG must retain white background #ffffff for camera scan");
		assert.ok(contrastRatio(parseColor("#0f172a"), parseColor("#ffffff")) >= 15, "QR contrast must exceed 15:1");

		const networkHtml = renderToStaticMarkup(
			<div>
				<LanQrConnectionModal isOpen={true} onClose={noop} initialRole="doctor" />
				<LanClientJoinWizard initialOrigin="https://dente.local:4443" />
				<LanQrCodeSvg qrSvg={qr.qrSvg} role="doctor" pairingPin="123456" autoJoinPin="654321" requiresAuth={false} loading={false} />
				<LanQrCodeSvg qrSvg="" role="doctor" requiresAuth={false} loading={true} />
				<LanConnectionActions
					connectionUrl={qr.connectionUrl}
					selectedIp="192.168.1.10"
					requiresAuth={false}
					copied={false}
					onCopyUrl={noop}
					primaryIp="192.168.1.10"
					caDownloadUrl="/api/lan/ca.crt"
					mobileConfigDownloadUrl="/api/lan/dente.mobileconfig"
					physicalInterfaces={[
						{ name: "Wi-Fi", address: "192.168.1.10", netmask: "255.255.255.0", mac: "00:11", isWifi: true, isEthernet: false, isVirtual: false, score: 90, reason: "Wi-Fi" },
						{ name: "ETH", address: "10.0.0.5", netmask: "255.255.255.0", mac: "00:22", isWifi: false, isEthernet: true, isVirtual: false, score: 80, reason: "Ethernet" },
					]}
					onSelectAdapter={noop}
					onOpenDiagnostics={noop}
				/>
				<LanTelemetryStatus pingMs={5} connectedPeersCount={2} formattedTime="10:00" isRefreshing={true} onRefresh={noop} />
				<LanTroubleshootingGuide
					pingMs={5}
					showDetails={true}
					onToggleDetails={noop}
					interfaces={[
						{ name: "Wi-Fi", address: "192.168.1.10", netmask: "255.255.255.0", mac: "00:11", isWifi: true, isEthernet: false, isVirtual: false, score: 90, reason: "Wi-Fi" },
					]}
				/>
			</div>,
		);
		assertCleanRenderedMarkup("Network", networkHtml);
		assert.ok(networkHtml.includes("data-preserve-white"), "QR container must carry data-preserve-white");
		assert.ok(networkHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"), "Troubleshooting step badge must use AA teal-soft/primary-text");
	});

	it("4. Notifications & Integrations SSR render clean tokens, zero fake unread badges, and >=44px mobile targets", () => {
		const bellHtml = renderToStaticMarkup(<NotificationBell />);
		assertCleanRenderedMarkup("NotificationBell", bellHtml);
		assert.equal(bellHtml.includes('data-testid="notification-bell-badge"'), false, "Empty NotificationBell must NOT show a fake unread badge");
		assert.ok(bellHtml.includes("max-md:min-w-[44px]"), "NotificationBell must expose >=44px mobile width");
		assert.ok(bellHtml.includes("max-md:min-h-[44px]"), "NotificationBell must expose >=44px mobile height");

		// Unread NotificationBell state via AppLogicProvider renders real badge and AA primary-text bell icon
		// (Zustand v5 reads getInitialState() during SSR renderToStaticMarkup, so AppLogicProvider drives unread SSR.)
		const unreadCtx = createTestAppContext({
			dashboard: createTestDashboard({
				appointments: [createTestAppointment({ id: "a-cancelled-118", status: "cancelled" })],
				patients: [],
			}),
		});
		const unreadBellHtml = renderToStaticMarkup(
			<AppLogicProvider value={unreadCtx}>
				<NotificationBell />
			</AppLogicProvider>,
		);
		assertCleanRenderedMarkup("NotificationBell(unread)", unreadBellHtml);
		assert.ok(unreadBellHtml.includes('data-testid="notification-bell-badge"'), "Unread NotificationBell must show real count badge");
		assert.ok(unreadBellHtml.includes("text-[var(--primary-text)]"), "Unread NotificationBell icon must use AA primary-text");

		const emptyNotifHtml = renderToStaticMarkup(
			<PatientNotificationCenter patientReplyAlerts={[]} extraNotifications={[]} onClose={noop} />,
		);
		assertCleanRenderedMarkup("PatientNotificationCenter(empty)", emptyNotifHtml);
		assert.ok(emptyNotifHtml.includes("Нет новых уведомлений"), "Empty notification center must show honest empty state");

		const populatedNotifHtml = renderToStaticMarkup(
			<PatientNotificationCenter
				patientReplyAlerts={[]}
				extraNotifications={[
					{
						id: "n-1",
						category: "appointment",
						title: "Подтверждён визит",
						description: "Осмотр завтра в 10:00",
						timestamp: "2026-12-30T07:00:00Z",
						isRead: false,
						priority: "normal",
						actionType: "schedule",
					},
					{
						id: "n-2",
						category: "call",
						title: "Пропущенный вызов",
						description: "Перезвонить пациенту",
						timestamp: "2026-12-30T07:05:00Z",
						isRead: false,
						patientId: "p-1",
						phone: "+79990000001",
						priority: "urgent",
						actionType: "call",
					},
				]}
				onClose={noop}
			/>,
		);
		assertCleanRenderedMarkup("PatientNotificationCenter(populated)", populatedNotifHtml);

		const integrationsHtml = renderToStaticMarkup(
			<div>
				<YandexCalendarSyncsWidget
					initialState={{ kind: "not_configured", icsFeedAvailable: true, icsFeedUrl: "/api/ical/test.ics" }}
				/>
				<YandexCalendarSyncsWidget
					initialState={{
						kind: "ok",
						items: [
							{
								id: "yc-1",
								organizationId: "org-1",
								doctorName: "Тестовый врач",
								yandexCalendarId: "cal-1",
								syncStatus: "reauth_required",
								lastSyncedAt: "2026-12-30T07:00:00Z",
								needsReauth: true,
							},
						],
					}}
				/>
				<EgiszBlankPermissionsWidget />
				<EgiszRolePermissionsTable
					items={[
						{
							id: "ep-1",
							formCode: "043/у",
							fieldName: "Дневник",
							isExportAllowed: true,
							patientOptOutRespect: true,
						},
					]}
					updatingId={null}
					onTogglePermission={noop}
				/>
				<EgiszSyncStatusBadge statusKind="ready" />
				<EgiszAuditLogDrawer isOpen={true} onClose={noop} />
			</div>,
		);
		assertCleanRenderedMarkup("Integrations", integrationsHtml);
		assertCleanRenderedMarkup("egiszWidgetTypes.TONE_STYLES", JSON.stringify(TONE_STYLES));
	});

	it("5. Odontogram UI chrome renders clean tokens, WheelerToothArch keeps unique SVG #id prefixes, and anatomical shaders stay intact", () => {
		const cariogramInput = { cariesRiskLevel: "low" as const };
		const cariogramResult = calculateCariogramRisk(cariogramInput);
		const timeline = calculateEruptionTimelineByAge(6.5);

		const chromeHtml = renderToStaticMarkup(
			<div>
				<ClinicalDiaryAndVoiceButtons
					onSyncAllToDiary={noop}
					onOpenVoiceDictation={noop}
					toggleVoiceEngine={noop}
					isVoiceListening={false}
					onCloseMenu={noop}
				/>
				<ClinicalExamButtons
					onTogglePerio={noop}
					isPerioOpen={true}
					selectedTeeth={[16]}
					isPediatricEffective={false}
					setContextDrawerTooth={noop}
					onCloseMenu={noop}
				/>
				<DisplayModesSelection
					isFastExtractMode={true}
					setIsFastExtractMode={noop}
					isMultiSelectMode={true}
					onToggleMultiSelect={noop}
				/>
				<DisplayModesToggles
					showWisdomTeeth={true}
					setShowWisdomTeeth={noop}
					activeMode="anatomical_svg"
					showPulpAndCanals={true}
					setShowPulpAndCanals={noop}
					renderMode="raster3d"
					showGingivalMargin={true}
				/>
				<JawOcclusionHeader onApplyNorm={noop} />
				<JawOcclusionPresetCard
					preset={{
						id: "ortho",
						titleRu: "Ортогнатический прикус",
						descriptionRu: "Физиологическая норма",
						target: "C",
						isNorm: true,
					}}
					isSelected={false}
					onSelect={noop}
				/>
				<LiveInvoiceCategoryBreakdown categoryBreakdown={{ Терапия: { count: 1, subtotal: 4500 } }} />
				<LiveInvoiceHeader itemsCount={1} onClose={noop} />
				<LiveInvoiceItemRow
					item={{ toothNumber: 16, code: "C01", category: "Терапия", title: "Кариес", price: 4500, quantity: 1, state: "Caries" }}
					onUpdateQty={noop}
					onExcludeItem={noop}
				/>
				<LiveInvoiceItemsList
					baseItems={[]}
					visibleBaseItems={[]}
					visibleItemsLimit={30}
					onSetVisibleItemsLimit={noop}
					onUpdateQty={noop}
					onExcludeItem={noop}
				/>
				<LiveInvoiceSummaryFooter
					grossTotalPrice={4500}
					totalDiscountKopecks={0}
					netTotalPrice={4500}
					discountPercent={0}
					onCreateInvoice={noop}
					onOpenFiscalModal={noop}
					onExportToPlan={noop}
					onPrint={noop}
				/>
				<MobileQuadrantGrid quadrants={buildMobileQuadrants(false)} currentQuadrant="Q1" onSelectQuadrant={noop} />
				<OdontogramBatchBar selectedTeeth={[16, 26]} onSelectTeethGroup={noop} onClearSelection={noop} onInvertSelection={noop} onQuickStateChange={noop} />
				<OdontogramQuickBar
					activeMode="anatomical_svg"
					handleModeSwitch={noop}
					handleQuickTriggerState={noop}
					activeStampTool={null}
					setActiveStampTool={noop}
					isMoreMenuOpen={false}
					setIsMoreMenuOpen={noop}
					isFastExtractMode={false}
					setIsFastExtractMode={noop}
					showWisdomTeeth={true}
					setShowWisdomTeeth={noop}
					showPulpAndCanals={false}
					setShowPulpAndCanals={noop}
					isPediatricEffective={false}
					isLiveInvoiceOpen={false}
					setIsLiveInvoiceOpen={noop}
					setActiveJawModalTarget={noop}
					onQuickStateChange={noop}
					handleMarkIntactDentition={noop}
					handleMarkWisdomTeethMissing={noop}
					handleMarkFrontalHygiene={noop}
					handleBatchSelectGroup={noop}
					ADULT_Q1={[18, 17, 16, 15, 14, 13, 12, 11]}
					ADULT_Q2={[21, 22, 23, 24, 25, 26, 27, 28]}
					ADULT_Q3={[31, 32, 33, 34, 35, 36, 37, 38]}
					ADULT_Q4={[48, 47, 46, 45, 44, 43, 42, 41]}
					ADULT_FRONT={[13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33]}
					PEDIATRIC_Q5={[55, 54, 53, 52, 51]}
					PEDIATRIC_Q6={[61, 62, 63, 64, 65]}
					PEDIATRIC_Q7={[71, 72, 73, 74, 75]}
					PEDIATRIC_Q8={[85, 84, 83, 82, 81]}
					PEDIATRIC_FRONT={[53, 52, 51, 61, 62, 63, 83, 82, 81, 71, 72, 73]}
				/>
				<OdontogramQuickTextInput onApplyBatch={noop} />
				<OdontogramStampPalette activeStampTool="Caries" setActiveStampTool={noop} handleQuickTriggerState={noop} />
				<OdontogramToolbarMoreMenu
					isMoreMenuOpen={true}
					setIsMoreMenuOpen={noop}
					activeStampTool={null}
					setActiveStampTool={noop}
					isFastExtractMode={false}
					setIsFastExtractMode={noop}
					isMultiSelectMode={false}
					onToggleMultiSelect={noop}
					isPerioOpen={false}
					onTogglePerio={noop}
					isOrthoCephOpen={false}
					setIsOrthoCephOpen={noop}
					isSmartOpgOpen={false}
					setIsSmartOpgOpen={noop}
					handleMarkIntactDentition={noop}
					handleMarkWisdomTeethMissing={noop}
					setIsPlanWizardOpen={noop}
					toggleVoiceEngine={noop}
					isVoiceListening={false}
					setContextDrawerTooth={noop}
					onOpenPediatricModal={noop}
					onLoadRadiologyAiReport={noop}
					onSyncAllToDiary={noop}
					showWisdomTeeth={true}
					setShowWisdomTeeth={noop}
					activeMode="anatomical_svg"
					showPulpAndCanals={false}
					setShowPulpAndCanals={noop}
					isPediatricEffective={false}
				/>
				<OdontogramToolbarQuickActions
					isPediatricEffective={false}
					activeStampTool={null}
					selectedTeeth={[]}
					handleMarkIntactDentition={noop}
					handleMarkWisdomTeethMissing={noop}
					handleMarkFrontalHygiene={noop}
					handleBatchSelectGroup={noop}
					setActiveJawModalTarget={noop}
					ADULT_Q1={[18, 17, 16, 15, 14, 13, 12, 11]}
					ADULT_Q2={[21, 22, 23, 24, 25, 26, 27, 28]}
					ADULT_Q3={[31, 32, 33, 34, 35, 36, 37, 38]}
					ADULT_Q4={[48, 47, 46, 45, 44, 43, 42, 41]}
					ADULT_FRONT={[13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33]}
					PEDIATRIC_Q5={[55, 54, 53, 52, 51]}
					PEDIATRIC_Q6={[61, 62, 63, 64, 65]}
					PEDIATRIC_Q7={[71, 72, 73, 74, 75]}
					PEDIATRIC_Q8={[85, 84, 83, 82, 81]}
					PEDIATRIC_FRONT={[53, 52, 51, 61, 62, 63, 83, 82, 81, 71, 72, 73]}
				/>
				<PediatricCariogramTab cariogramInput={cariogramInput} onCariogramInputChange={noop} cariogramResult={cariogramResult} onInsertCariogramToMedicalCard={noop} />
				<PediatricResorptionTab selectedPrimaryTooth={55} onSelectPrimaryTooth={noop} selectedResorptionStage={0} onSelectResorptionStage={noop} onUpdateToothResorption={noop} patientAgeYears={6.5} />
				<PediatricArchVisualizer selectedAge={6.5} hasFirstPermanentMolars={true} upperRow={[55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 16, 26]} lowerRow={[85, 84, 83, 82, 81, 71, 72, 73, 74, 75, 46, 36]} timelineAnalysis={timeline} onApplyAgeArch={noop} />
				<PediatricQuickProtocols onApplyPrimaryNorm={noop} onApplyFirstMolarNorm={noop} onApplyEarlyMixedNorm={noop} onApplyPermanentNorm={noop} onApplyProcedurePreset={noop} onInsertCariogramToClinicalNote={noop} />
				<PediatricResorptionTimeline selectedAge={6.5} onSelectAge={noop} timelineAnalysis={timeline} hasFirstPermanentMolars={true} upperRow={[55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 16, 26]} lowerRow={[85, 84, 83, 82, 81, 71, 72, 73, 74, 75, 46, 36]} onApplyAgeArch={noop} />
				<SmartOpgDraftModal isOpen={true} onClose={noop} teethData={[]} />
				<ToothStateAuditPanel patientId="pat-118" toothNumber={16} />
				<Tooth46CariesBar layers={{ roots: true, enamel: true, pulp: true, canals: true, caries: true, cariesType: "class1", cariesDepth: "media" }} toothNumber={46} />
				<Tooth46StandHeader zoom={2} isDark={false} onZoomChange={noop} onToggleTheme={noop} />
			</div>,
		);
		assertCleanRenderedMarkup("OdontogramChrome", chromeHtml);

		// ToothChart outer chrome is clean while its nested WheelerToothArch preserves anatomical PFM shader stops
		const chartHtml = renderToStaticMarkup(<ToothChart teethData={[]} />);
		assert.equal(/text-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]/.test(chartHtml), false, "ToothChart must not render raw accent fg");
		assert.equal(/(?:hover:)?bg-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]\/[\d.]+/.test(chartHtml), false, "ToothChart must not render translucent accent tint");
		assert.equal(/(?:dark:|hover:|focus:)?(?:bg|text|border)-teal-[34567]00\b/.test(chartHtml), false, "ToothChart must not render teal-300..700");
		assert.equal(/dark:bg-slate-[89]\d\d\b/.test(chartHtml), false, "ToothChart must not render dark:bg-slate-800/900");
		assert.equal(/#0d9488|#2dd4bf/i.test(chartHtml), false, "ToothChart must not render raw #0d9488/#2dd4bf");
		assert.ok(chartHtml.includes("#1e293b"), "ToothChart SVG <defs> must keep anatomical PFM coping shader stop #1e293b");

		// Tooth46InspectionStand outer chrome is clean while its anatomical SVG tooth 46 preserves metal/coping shader stops
		const standHtml = renderToStaticMarkup(<Tooth46InspectionStand />);
		assert.ok(standHtml.includes('data-testid="tooth-46-gate0-stand"'));
		assert.equal(/text-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]/.test(standHtml), false);
		assert.equal(/bg-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]\/[\d.]+/.test(standHtml), false);
		assert.equal(/(?:dark:|hover:|focus:)?(?:bg|text|border)-teal-[34567]00\b/.test(standHtml), false);
		assert.equal(/dark:bg-slate-[89]\d\d\b/.test(standHtml), false);
		assert.equal(/#0d9488|#2dd4bf/i.test(standHtml), false);

		// PediatricFranklSection own chrome is clean (out-of-scope child FranklStrategiesCard in components/pediatric/ tracked for follow-up)
		const franklHtml = renderToStaticMarkup(
			<PediatricFranklSection rating={4} onChangeRating={noop} onOpenParentMemo={noop} />,
		);
		const franklOwnSlice = franklHtml.slice(franklHtml.indexOf("Рекомендации родителям"));
		assert.ok(franklOwnSlice.includes("Открыть генератор памятки"));
		assertCleanRenderedMarkup("PediatricFranklSection(own)", franklOwnSlice);

		// Render two sibling WheelerToothArch instances to verify unique SVG #id prefixes (8ar/8as)
		const dualArchHtml = renderToStaticMarkup(
			<div>
				<WheelerToothArch mode="history" teethData={[{ toothNumber: 16, state: "Caries" }]} selectedTeeth={[16]} renderMode="vector25d" />
				<WheelerToothArch mode="interactive" teethData={[{ toothNumber: 46, state: "Filled" }]} selectedTeeth={[46]} renderMode="vector25d" />
			</div>,
		);
		assert.equal(/text-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]/.test(dualArchHtml), false, "WheelerToothArch must not emit raw text-[var(--primary)]");
		assert.equal(/bg-\[var\(--(?:primary|teal)(?:,[^)]*)?\)\]\/[\d.]+/.test(dualArchHtml), false, "WheelerToothArch must not emit translucent primary tint");
		const archDefsIds = [...dualArchHtml.matchAll(/id="(w-[^"]+-dente-enamel-porcelain)"/g)].map((m) => m[1]);
		assert.equal(archDefsIds.length, 2, "Expected 2 enamel gradient defs for 2 sibling arches");
		assert.notEqual(archDefsIds[0], archDefsIds[1], "Sibling WheelerToothArch SVG #id prefixes MUST stay unique");

		// Confirm anatomical tooth material strokes were NOT corrupted
		assert.equal(getFilledToothColors("amalgam", "arch-b118").stroke, "#334155", "Amalgam SVG outline must stay #334155");
		assert.equal(getFilledToothColors("composite", "arch-b118").stroke, "#0d9488", "Composite SVG outline must stay #0d9488");
	});

	it("6. Data registries (STAMP_ITEMS, CLINICAL_TOOTH_STATES, CLINICAL_STATUSES_SSOT) expose semantic WCAG-safe tokens", () => {
		const crownStamp = STAMP_ITEMS.find((s) => s.state === "Crown");
		const implantStamp = STAMP_ITEMS.find((s) => s.state === "Implant");
		assert.ok(crownStamp && implantStamp);
		assert.equal(crownStamp.activeClass, "bg-[var(--primary)] text-[var(--primary-fg)]");
		assert.equal(crownStamp.badgeClass.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"), true);
		assert.equal(implantStamp.activeClass.includes("#1e293b"), false);
		assert.equal(implantStamp.badgeClass.includes("#1e293b"), false);

		assert.equal(CLINICAL_TOOTH_STATES.Filled.colorClass, "text-[var(--primary-text)]");
		assert.equal(CLINICAL_TOOTH_STATES.Filled.badgeBg, "bg-[var(--teal-soft)]");
		assert.equal(CLINICAL_TOOTH_STATES.Missing.badgeBg, "bg-[var(--paper-soft)]");

		const implantStatus = CLINICAL_STATUSES_SSOT.find((s) => s.key === "Implant");
		assert.ok(implantStatus);
		assert.equal(implantStatus.colorHex, "#0f766e");
		assert.equal(implantStatus.borderToken, "var(--primary)");
		assert.equal(implantStatus.textToken, "var(--primary-text)");
		assert.ok(contrastRatio(parseColor(implantStatus.colorHex), parseColor("#ffffff")) >= 4.5);
	});
});
