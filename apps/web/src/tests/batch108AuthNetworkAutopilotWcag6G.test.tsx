/**
 * batch108AuthNetworkAutopilotWcag6G.test.tsx
 *
 * PostCSS AST, 11-theme (+ oled) × 5-backdrop WCAG 2.1 AA, live SSR & clinical hygiene
 * verification for Batch 108:
 * - apps/web/src/components/auth/**
 * - apps/web/src/features/network-hq/**
 * - apps/web/src/features/revenue-autopilot/**
 * - apps/web/src/features/medlegal/patient/ReclamationVkkProtocolForm.tsx
 * - apps/web/src/features/settings-onboarding/sections/integrations/{TelegramStudioModal,VkChannelPanel}.tsx
 *
 * Zero source-grep assertions on production TSX/TS — strictly PostCSS AST + rendered DOM + math.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { formatClinicDate } from "@dental/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthHub } from "../components/auth/AuthHub";
import { ChairsideQuickSwitchModal } from "../components/auth/ChairsideQuickSwitchModal";
import { ForgotPasswordHelpPanel } from "../components/auth/ForgotPasswordHelpPanel";
import { MustChangePasswordModal } from "../components/auth/MustChangePasswordModal";
import { ReauthOverlayDialog } from "../components/auth/ReauthOverlay";
import { StaffPinPadCard } from "../components/auth/staffPinPad/StaffPinPadCards";
import { StaffPinPadSelector } from "../components/auth/staffPinPad/StaffPinPadSelector";
import { toStaffUser } from "../components/auth/staffPinPad/staffPinPadTypes";
import { DEMO_CHIEF_DOCTOR } from "../components/auth/staffUnlockState";
import { CrossOrgEmrConsentsCard } from "../features/network-hq/CrossOrgEmrConsentsCard";
import { InterBranchClearingPanel } from "../features/network-hq/InterBranchClearingPanel";
import { NetworkAvailableSlotsPanel } from "../features/network-hq/NetworkAvailableSlotsPanel";
import { NetworkHqDashboardTab } from "../features/network-hq/NetworkHqDashboardTab";
import { NetworkPricelistOverridesPanel } from "../features/network-hq/NetworkPricelistOverridesPanel";
import { NetworkStockTransfersTab } from "../features/network-hq/NetworkStockTransfersTab";
import { ReclamationVkkProtocolForm } from "../features/medlegal/patient/ReclamationVkkProtocolForm";
import { AutopilotEnginesGrid } from "../features/revenue-autopilot/AutopilotEnginesGrid";
import { RevenueAutopilotHeader } from "../features/revenue-autopilot/RevenueAutopilotHeader";
import { RevenueKpiStrip } from "../features/revenue-autopilot/RevenueKpiStrip";
import { TelegramStudioModal } from "../features/settings-onboarding/sections/integrations/TelegramStudioModal";
import { VkChannelPanel } from "../features/settings-onboarding/sections/integrations/VkChannelPanel";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
} from "../lib/query/clinicQueryKeys";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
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
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set(["color", "fill", "stroke", "caret-color", "text-decoration-color"]);
const BARE_ACCENT_VAR_RE = /^var\(\s*--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)$/;
const FORBIDDEN_CSS_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|0f172a)\b/gi;
const LOW_CONTRAST_COLOR_MIX_RE = /color-mix\(\s*in\s+srgb\s*,\s*var\(\s*--(?:primary|teal)(?:\s*,[^)]+)?\)\s*(?:5|8|10|12|15|20)%\s*,/gi;
const CYCLIC_VAR_RE = /^var\(\s*(--[\w-]+)(?:\s*,[^)]+)?\)$/;

const TW_BARE_ACCENT_RE = /(?:^|[\s"':])(?:hover:|dark:|focus:)?text-\[var\(--(?:primary|teal)(?:,[^)]+)?\)\]/;
const TW_LOW_TINT_RE = /bg-\[var\(--(?:primary|teal)\)\]\/(?:5|8|10|12|15|20)\b/;
const TW_BAD_RAW_RE = /\b(?:text-teal-[3-7]00|text-emerald-[3-7]00|bg-emerald-500\/|border-emerald-500\/|bg-teal-[1-7]00)\b/;
const HTML_BAD_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155)\b/i;
const VISIBLE_BANNED_COPY_RE = /(?:1\s*клик|\bUUID\b|\bAPI\b|043\/у|804н|257\/у|\bЦСО\b)/i;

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

type CssViolationKind =
	| "important"
	| "forbidden_hex"
	| "low_contrast_color_mix"
	| "bare_accent_fg"
	| "cyclic_custom_property";

interface CssAstViolation {
	readonly kind: CssViolationKind;
	readonly label: string;
	readonly line: number;
	readonly prop: string;
	readonly value: string;
}

function collectCssAstViolations(root: Root, label: string): CssAstViolation[] {
	const violations: CssAstViolation[] = [];
	root.walkDecls((decl) => {
		const prop = decl.prop.trim().toLowerCase();
		const value = decl.value.trim();
		const line = decl.source?.start?.line ?? 0;

		if (decl.important) {
			violations.push({ kind: "important", label, line, prop, value });
		}
		if (FORBIDDEN_CSS_HEX_RE.test(value)) {
			violations.push({ kind: "forbidden_hex", label, line, prop, value });
		}
		FORBIDDEN_CSS_HEX_RE.lastIndex = 0;
		if (LOW_CONTRAST_COLOR_MIX_RE.test(value) && (prop === "background" || prop === "background-color")) {
			violations.push({ kind: "low_contrast_color_mix", label, line, prop, value });
		}
		LOW_CONTRAST_COLOR_MIX_RE.lastIndex = 0;
		if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
			violations.push({ kind: "bare_accent_fg", label, line, prop, value });
		}
		if (prop.startsWith("--")) {
			const m = CYCLIC_VAR_RE.exec(value);
			if (m?.[1] === prop) {
				violations.push({ kind: "cyclic_custom_property", label, line, prop, value });
			}
		}
	});
	return violations;
}

function stripTagsToVisibleText(html: string): string {
	return html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function seedMultiBranchNetworkClient(): {
	readonly queryClient: QueryClient;
	readonly orgId: string;
	readonly branchAId: string;
	readonly branchBId: string;
} {
	const orgId = resolveActiveClinicQueryOrgId();
	const branchAId = "branch-11111111-1111-4111-8111-111111111111";
	const branchBId = "branch-22222222-2222-4222-8222-222222222222";
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Infinity } },
	});
	queryClient.setQueryData(clinicQueryKeys.network.branches(orgId), [
		{
			id: branchAId,
			name: "Филиал Север",
			address: "ул. Примерная, 1",
			chairCount: 4,
			legalInn: "7701000001",
			timezone: "Asia/Vladivostok",
		},
		{
			id: branchBId,
			name: "Филиал Юг",
			address: "ул. Примерная, 2",
			chairCount: 3,
			legalInn: "7701000001",
			timezone: "Europe/Moscow",
		},
	]);
	queryClient.setQueryData(
		clinicQueryKeys.network.emrConsents(orgId, "pat-108"),
		{
			items: [
				{
					id: "consent-108",
					patientId: "pat-108",
					sourceOrganizationId: orgId,
					targetOrganizationId: "org-partner-108",
					scope: "full_emr",
					status: "active",
					grantedAt: "2026-12-01T22:30:00.000Z",
					revokedAt: null,
				},
			],
		},
	);
	return { queryClient, orgId, branchAId, branchBId };
}

describe("Batch 108: auth/, network-hq/, revenue-autopilot/, medlegal VKK, Tg/Vk WCAG 11-theme AA", () => {
	const initialMode = useSettingsStore.getState().clinicMode;
	const initialRole = useAppStore.getState().selectedWorkspaceRole;
	const initialActiveClinicId = useAppStore.getState().activeClinicId;

	afterEach(() => {
		useSettingsStore.getState().setClinicMode(initialMode);
		useAppStore.getState().setSelectedWorkspaceRole(initialRole);
		useAppStore.getState().setActiveClinicId(initialActiveClinicId);
	});

	it("1. PostCSS AST scan of revenueAutopilot.css is clean (0 !important, 0 bare accent fg, 0 raw hex, 0 cyclic vars)", () => {
		const cssRel = "features/revenue-autopilot/revenueAutopilot.css";
		const root = postcss.parse(readFileSync(path.join(WEB_SRC, cssRel), "utf8"), { from: cssRel });
		assert.deepEqual(collectCssAstViolations(root, cssRel), []);
	});

	it("1b. PostCSS AST scanner catches all 5 forbidden declaration classes", () => {
		const mutatedRoot = postcss.parse(
			".x { color: var(--primary) !important; background: #0d9488; background-color: color-mix(in srgb, var(--primary) 10%, transparent); --a: var(--a); }",
		);
		const caughtKinds = new Set(collectCssAstViolations(mutatedRoot, "mutated.css").map((v) => v.kind));
		assert.deepEqual(
			caughtKinds,
			new Set<CssViolationKind>([
				"important",
				"bare_accent_fg",
				"forbidden_hex",
				"low_contrast_color_mix",
				"cyclic_custom_property",
			]),
		);
	});

	it("2. Migrated semantic tokens pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes (+ oled) × 5 backdrops", () => {
		const failures: string[] = [];

		assert.equal(DEMO_CHIEF_DOCTOR.color, "var(--primary)");
		assert.equal(String(DEMO_CHIEF_DOCTOR.color).includes("#0d9488"), false);
		assert.equal(String(DEMO_CHIEF_DOCTOR.color).includes("--teal"), false);

		for (const theme of ALL_11_THEMES) {
			// Accent text tokens on solid backdrops & semantic teal tints
			for (const fgTok of ["--primary-text", "--teal-text"] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				for (const backdropTok of SOLID_BACKDROPS) {
					const bg = resolveThemeColor(backdropTok, theme);
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`${theme}: ${fgTok} on ${backdropTok} = ${ratio.toFixed(2)}:1`);
					}
				}
				for (const tintTok of ["--teal-soft", "--teal-surface"] as const) {
					const rawTint = resolveThemeColor(tintTok, theme);
					if (rawTint[3] < 1) {
						for (const backdropTok of SOLID_BACKDROPS) {
							const bg = alphaOver(rawTint, resolveThemeColor(backdropTok, theme));
							const ratio = contrastRatio(fg, bg);
							if (ratio < 4.5) {
								failures.push(`${theme}: ${fgTok} on ${tintTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
							}
						}
					} else {
						const ratio = contrastRatio(fg, rawTint);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${tintTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}

			// Primary solid fills (CTAs, ChairsideQuickSwitch circles, StaffPinPadCard avatar fallback)
			const primaryFg = resolveThemeColor("--primary-fg", theme);
			for (const fillTok of ["--primary", "--primary-hover"] as const) {
				const bg = resolveThemeColor(fillTok, theme);
				const ratio = contrastRatio(primaryFg, bg);
				if (ratio < 4.5) {
					failures.push(`${theme}: --primary-fg on ${fillTok} = ${ratio.toFixed(2)}:1`);
				}
			}

			// Status banners (ForgotPasswordHelpPanel success, error, warning)
			for (const [fgTok, bgTok] of [
				["--ok-fg", "--ok-bg"],
				["--bad-fg", "--bad-bg"],
				["--warn-fg", "--warn-bg"],
			] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				const rawBg = resolveThemeColor(bgTok, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${bgTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);
	});

	it("3. Live SSR markup across AuthHub, StaffPinPadSelector, NetworkHqDashboardTab, RevenueKpiStrip, VkChannelPanel & peers passes token + copy hygiene", () => {
		const noop = () => {};
		const asyncNoop = async () => {};
		const { queryClient, branchAId } = seedMultiBranchNetworkClient();

		// Put app into multi-branch owner state so NetworkHqDashboardTab / NetworkStockTransfersTab / NetworkAvailableSlotsPanel render live DOM
		useSettingsStore.getState().setClinicMode("network_clinic");
		useAppStore.getState().setSelectedWorkspaceRole("owner");
		useAppStore.getState().setActiveClinicId(branchAId);

		const wrapQuery = (el: React.ReactElement) => (
			<QueryClientProvider client={queryClient}>{el}</QueryClientProvider>
		);

		const renders: Array<readonly [string, string]> = [
			["AuthHub", renderToStaticMarkup(<AuthHub onSuccess={noop} />)],
			[
				"StaffPinPadSelector:ready",
				renderToStaticMarkup(
					<StaffPinPadSelector
						listPhase="ready"
						activeStaff={[toStaffUser(DEMO_CHIEF_DOCTOR)]}
						selectedUser={toStaffUser(DEMO_CHIEF_DOCTOR)}
						staffListStatus={200}
						onSelectUser={noop}
						onRetryStaffList={noop}
						onClinicLogout={noop}
					/>,
				),
			],
			[
				"StaffPinPadSelector:failed",
				renderToStaticMarkup(
					<StaffPinPadSelector
						listPhase="failed"
						activeStaff={[]}
						selectedUser={null}
						staffListStatus={503}
						onSelectUser={noop}
						onRetryStaffList={noop}
						onClinicLogout={noop}
					/>,
				),
			],
			[
				"StaffPinPadCard:demo",
				renderToStaticMarkup(
					<StaffPinPadCard
						staff={toStaffUser(DEMO_CHIEF_DOCTOR)}
						isSelected
						onSelect={noop}
					/>,
				),
			],
			[
				"ChairsideQuickSwitchModal",
				renderToStaticMarkup(
					<ChairsideQuickSwitchModal isOpen onClose={noop} />,
				),
			],
			[
				"ForgotPasswordHelpPanel",
				renderToStaticMarkup(
					<ForgotPasswordHelpPanel mode="user" initialTab="request" onBack={noop} />,
				),
			],
			[
				"MustChangePasswordModal",
				renderToStaticMarkup(
					<MustChangePasswordModal isOpen onCompleted={noop} />,
				),
			],
			[
				"ReauthOverlayDialog",
				renderToStaticMarkup(
					<ReauthOverlayDialog
						isOpen
						activeUser={null}
						method="pin"
						onMethodChange={noop}
						pinCode=""
						onPinCodeChange={noop}
						email=""
						onEmailChange={noop}
						password=""
						onPasswordChange={noop}
						showPassword={false}
						onToggleShowPassword={noop}
						loading={false}
						error={null}
						onSubmit={noop}
						onCancel={noop}
					/>,
				),
			],
			[
				"NetworkHqDashboardTab",
				renderToStaticMarkup(wrapQuery(<NetworkHqDashboardTab />)),
			],
			[
				"CrossOrgEmrConsentsCard",
				renderToStaticMarkup(
					wrapQuery(
						<CrossOrgEmrConsentsCard
							patientId="pat-108"
							showFranchiseLinks
							forceVisible
						/>,
					),
				),
			],
			[
				"InterBranchClearingPanel",
				renderToStaticMarkup(wrapQuery(<InterBranchClearingPanel forceVisible />)),
			],
			[
				"NetworkAvailableSlotsPanel",
				renderToStaticMarkup(
					wrapQuery(
						<NetworkAvailableSlotsPanel
							durationMinutes={30}
							onSelectNetworkSlot={noop}
						/>,
					),
				),
			],
			[
				"NetworkPricelistOverridesPanel",
				renderToStaticMarkup(
					wrapQuery(
						<NetworkPricelistOverridesPanel
							clinicId={branchAId}
							branchName="Филиал Север"
						/>,
					),
				),
			],
			[
				"NetworkStockTransfersTab",
				renderToStaticMarkup(
					wrapQuery(<NetworkStockTransfersTab inventoryItems={[]} />),
				),
			],
			[
				"RevenueAutopilotHeader:paused",
				renderToStaticMarkup(
					<RevenueAutopilotHeader
						period="30d"
						onPeriodChange={noop}
						masterEnabled={false}
						quietHoursStart="21:00"
						quietHoursEnd="09:00"
						isTogglingMaster={false}
						isRefreshing={false}
						onToggleMaster={noop}
						onRefresh={noop}
					/>,
				),
			],
			[
				"RevenueKpiStrip:day1",
				renderToStaticMarkup(
					<RevenueKpiStrip
						earnedNetKopecks={0}
						paidReceiptsCount={0}
						potentialInWorkKopecks={0}
						filledGapsCount={0}
						filledGapsKopecks={0}
						averageNpsRating={null}
						negativeInterceptedCount={0}
						onOpenReceiptsModal={noop}
					/>,
				),
			],
			[
				"AutopilotEnginesGrid",
				renderToStaticMarkup(
					<AutopilotEnginesGrid
						isSoloDoctor={false}
						circuits={{
							plan_hunter: true,
							gap_filler: true,
							noshow_cascade: true,
							reputation_shield: true,
							telephony_rescue: true,
							birthday_loyalty: true,
						}}
						overview={{
							sequencesByStatus: [],
							offersByStatus: [],
							npsByOutcome: [],
							outboxByStatus: [],
							recentOffers: [],
						}}
						npsItems={[]}
						calls={[]}
						togglingKey={null}
						onToggleCircuit={noop}
						onOpenSettings={noop}
					/>,
				),
			],
			[
				"ReclamationVkkProtocolForm",
				renderToStaticMarkup(
					<ReclamationVkkProtocolForm
						reclamationId="rec-108"
						domainId="orthopedics_lab"
						onDomainIdChange={noop}
						requestedEmkExtract={false}
						onRequestedEmkExtractChange={noop}
						onClose={noop}
						onMutated={asyncNoop}
					/>,
				),
			],
			[
				"VkChannelPanel",
				renderToStaticMarkup(
					wrapQuery(<VkChannelPanel publicWebhookBaseUrl="https://crm.example" />),
				),
			],
			[
				"TelegramStudioModal",
				renderToStaticMarkup(
					wrapQuery(<TelegramStudioModal isOpen onClose={noop} />),
				),
			],
		];

		const byName = new Map<string, string>();
		for (const [name, html] of renders) {
			byName.set(name, html);
			assert.ok(html.length > 0, `${name} unexpectedly rendered empty HTML`);
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} emitted bare text-[var(--primary|--teal)]`);
			assert.equal(TW_LOW_TINT_RE.test(html), false, `${name} emitted low-contrast bg-[var(--primary|teal)]/alpha`);
			assert.equal(TW_BAD_RAW_RE.test(html), false, `${name} emitted raw Tailwind teal/emerald class`);
			assert.equal(HTML_BAD_HEX_RE.test(html), false, `${name} emitted forbidden hex (#0d9488/#2dd4bf/#1e293b/#334155)`);
			assert.equal(
				VISIBLE_BANNED_COPY_RE.test(stripTagsToVisibleText(html)),
				false,
				`${name} emitted banned UI jargon/code copy`,
			);
		}

		// Verify migrated semantic tokens actually rendered in target components
		for (const key of [
			"AuthHub",
			"ForgotPasswordHelpPanel",
			"MustChangePasswordModal",
			"ReauthOverlayDialog",
			"NetworkHqDashboardTab",
			"CrossOrgEmrConsentsCard",
			"InterBranchClearingPanel",
			"NetworkStockTransfersTab",
			"RevenueAutopilotHeader:paused",
			"RevenueKpiStrip:day1",
			"AutopilotEnginesGrid",
			"VkChannelPanel",
			"TelegramStudioModal",
		]) {
			const html = byName.get(key) ?? "";
			assert.equal(
				html.includes("var(--primary-text)"),
				true,
				`${key} expected var(--primary-text) in rendered HTML`,
			);
		}

		// Verify semantic tint replacements
		assert.equal(byName.get("RevenueAutopilotHeader:paused")?.includes("bg-[var(--teal-surface)]"), true);
		assert.equal(byName.get("TelegramStudioModal")?.includes("bg-[var(--teal-surface)]"), true);
		// Primary CTA preserved when autopilot paused
		assert.equal(byName.get("RevenueAutopilotHeader:paused")?.includes("bg-[var(--primary)]"), true);
		// StaffPinPadCard avatar uses --primary background and --primary-fg foreground
		const avatarCard = byName.get("StaffPinPadCard:demo") ?? "";
		assert.equal(avatarCard.includes("background-color:var(--primary)"), true);
		assert.equal(avatarCard.includes("color:var(--primary-fg)"), true);
		// Day-1 KPI strip stays honest ("—" instead of fake NPS rating)
		assert.equal(byName.get("RevenueKpiStrip:day1")?.includes("—"), true);
		// CrossOrgEmrConsentsCard resolves org/branch timezone (in SSR with default Europe/Moscow profile draft, 22:30Z -> 02.12.2026)
		const consentHtml = renderToStaticMarkup(
			wrapQuery(
				<CrossOrgEmrConsentsCard
					patientId="pat-108"
					showFranchiseLinks
					forceVisible
					clinicTimezone="UTC"
				/>,
			),
		);
		assert.equal(consentHtml.includes("01.12.2026"), true);
		const consentVladHtml = renderToStaticMarkup(
			wrapQuery(
				<CrossOrgEmrConsentsCard
					patientId="pat-108"
					showFranchiseLinks
					forceVisible
					clinicTimezone="Asia/Vladivostok"
				/>,
			),
		);
		assert.equal(consentVladHtml.includes("02.12.2026"), true);
		assert.equal(
			formatClinicDate("2026-12-01T22:30:00.000Z", { timeZone: "Asia/Vladivostok" }),
			"02.12.2026",
		);
	});

	it("4. Negative guards prove >= 8 legacy Batch108 patterns fail WCAG 2.1 AA or hygiene rules", () => {
		// 1-6: bare --primary fg fails AA on all 6 dark themes
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --primary on ${theme} --paper to fail AA`,
			);
		}
		// 7: legacy --on-teal on --primary fails in ocean/emerald/cyber_xray
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			assert.ok(
				contrastRatio(resolveThemeColor("--on-teal", theme), resolveThemeColor("--primary", theme)) < 4.5,
				`Expected legacy --on-teal on --primary to fail AA in ${theme}`,
			);
		}
		// 8: legacy --paper-strong on --teal fails AA in sakura (#fff1f2 on #db2777)
		assert.ok(
			contrastRatio(resolveThemeColor("--paper-strong", "sakura"), resolveThemeColor("--teal", "sakura")) < 4.5,
			"Expected legacy --paper-strong on --teal to fail AA in sakura",
		);
		// 9: legacy bg-[var(--primary)]/15 tint + --primary-text fails on light/calm_teal/sakura
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const bg = alphaOver([p[0], p[1], p[2], 0.15], resolveThemeColor("--paper-soft", theme));
			assert.ok(contrastRatio(resolveThemeColor("--primary-text", theme), bg) < 4.5);
		}
		// 10-11: raw Tailwind emerald-600/400 & #0d9488 fail contrast
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		assert.ok(contrastRatio(parseColor("#059669"), resolveThemeColor("--paper", "light")) < 4.5);
		assert.ok(contrastRatio(parseColor("#34d399"), white) < 4.5);
		// 12: regex hygiene guards catch legacy classes
		assert.equal(TW_BARE_ACCENT_RE.test('class="text-[var(--primary)]"'), true);
		assert.equal(TW_LOW_TINT_RE.test('class="bg-[var(--primary)]/10"'), true);
		assert.equal(TW_BAD_RAW_RE.test('class="text-emerald-600 dark:text-emerald-400"'), true);
		assert.equal(HTML_BAD_HEX_RE.test('style="color:#0d9488"'), true);
	});
});
