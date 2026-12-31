import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Omnibar } from "../Omnibar";
import { HeaderUserMenu } from "../headerModules/HeaderUserMenu";
import { ClinicControlCenterPopover } from "../headerModules/headerStatus/ClinicControlCenterPopover";
import { ClinicControlPillView } from "../headerModules/headerStatus/ClinicControlPillView";
import { StatusBlockCashboxShift } from "../headerModules/headerStatus/StatusBlockCashboxShift";
import { StatusBlockQuickActions } from "../headerModules/headerStatus/StatusBlockQuickActions";
import { StatusBlockTelephony } from "../headerModules/headerStatus/StatusBlockTelephony";
import { resolveAgentTelephonyState } from "../headerModules/headerStatus/useClinicSystemStatus";
import type { ClinicSystemStatus } from "../headerModules/headerStatus/headerStatusTypes";
import { LeadsMobileCardsSection } from "../leads/mobile/LeadsMobileCardsSection";
import { LeadAudioPlayerWidget } from "../leads/LeadAudioPlayerWidget";
import { LeadCardStageSelect } from "../leads/card/LeadCardStageSelect";
import { StaffChatSidebar } from "../communications/staffMessenger/StaffChatSidebar";
import { StaffChatPresetsBar } from "../communications/staffMessenger/StaffChatPresetsBar";
import { ChairsideIntercomBar } from "../communications/ChairsideIntercomBar";
import { ToothDrawerAnesthesiaAccordion } from "../diagnostics/toothDrawer/ToothDrawerAnesthesiaAccordion";
import { ToothDrawerHeader } from "../diagnostics/toothDrawer/ToothDrawerHeader";
import { ToothDrawerSurfacesAccordion } from "../diagnostics/toothDrawer/ToothDrawerSurfacesAccordion";
import { CbctStudyActiveCard } from "../imaging/viewport/CbctStudyActiveCard";
import { ClinicalEmptyDropzone } from "../imaging/clinicalImageViewer/ClinicalEmptyDropzone";
import { ImagingMeasurements } from "../imaging/ImagingMeasurements";
import { RvgSensorVectorVisualizer } from "../imaging/viewport/RvgSensorVectorVisualizer";
import { ImagingHeaderMoreMenu } from "../imaging/header/ImagingHeaderMoreMenu";
import { ImagingHeaderPatientBadge } from "../imaging/header/ImagingHeaderPatientBadge";
import { ImagingSafetyDiagnostics } from "../imaging/measurements/ImagingSafetyDiagnostics";
import { LeadMobileSheetStagesAndNotes } from "../leads/mobile/LeadMobileSheetStagesAndNotes";
import { FunnelModalHeaderBar } from "../leads/leadsFunnelAnalyticsModules/FunnelModalHeaderBar";
import { FunnelChannelsTableRow } from "../leads/FunnelChannelsTableRow";
import { useAppStore } from "../../store/appStore";
import type { Lead } from "../../store/leadsStore";

const WEB_SRC_ROOT = path.resolve(import.meta.dirname, "../..");
const TOKENS_CSS_PATH = path.join(WEB_SRC_ROOT, "styles/layers/01-tokens.css");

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

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

function parseColor(raw: string): Rgba | null {
	const value = raw.trim().toLowerCase();
	const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
	if (hexMatch?.[1]) {
		const h = hexMatch[1];
		if (h.length === 3) {
			return [
				Number.parseInt(`${h[0]}${h[0]}`, 16),
				Number.parseInt(`${h[1]}${h[1]}`, 16),
				Number.parseInt(`${h[2]}${h[2]}`, 16),
				1,
			];
		}
		return [
			Number.parseInt(h.slice(0, 2), 16),
			Number.parseInt(h.slice(2, 4), 16),
			Number.parseInt(h.slice(4, 6), 16),
			1,
		];
	}
	const rgbaMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(value);
	if (rgbaMatch?.[1] && rgbaMatch[2] && rgbaMatch[3]) {
		return [
			Number.parseFloat(rgbaMatch[1]),
			Number.parseFloat(rgbaMatch[2]),
			Number.parseFloat(rgbaMatch[3]),
			rgbaMatch[4] !== undefined ? Number.parseFloat(rgbaMatch[4]) : 1,
		];
	}
	return null;
}

function compositeOver(fg: Rgba, bg: Rgb): Rgb {
	const a = Math.max(0, Math.min(1, fg[3]));
	return [
		Math.round(fg[0] * a + bg[0] * (1 - a)),
		Math.round(fg[1] * a + bg[1] * (1 - a)),
		Math.round(fg[2] * a + bg[2] * (1 - a)),
	];
}

function relativeLuminance([r, g, b]: Rgb): number {
	const channel = (c: number) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(c1: Rgb, c2: Rgb): number {
	const l1 = relativeLuminance(c1);
	const l2 = relativeLuminance(c2);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return (lighter + 0.05) / (darker + 0.05);
}

function parseTokensByTheme(cssPath: string): {
	rootDefaults: Record<string, string>;
	themes: Record<string, Record<string, string>>;
} {
	const root = postcss.parse(fs.readFileSync(cssPath, "utf8"), { from: cssPath });
	const rootDefaults: Record<string, string> = {};
	const themes: Record<string, Record<string, string>> = {};

	root.walkRules((rule) => {
		const selectors = rule.selectors.map((s) => s.trim());
		const isPlainRoot = selectors.includes(":root");
		const matchedThemes: string[] = [];
		for (const sel of selectors) {
			const m = /:root\[data-theme="([^"]+)"\]/.exec(sel);
			if (m?.[1]) matchedThemes.push(m[1]);
		}
		if (!isPlainRoot && matchedThemes.length === 0) return;

		rule.walkDecls((decl) => {
			if (!decl.prop.startsWith("--")) return;
			if (isPlainRoot) rootDefaults[decl.prop] = decl.value.trim();
			for (const theme of matchedThemes) {
				if (!themes[theme]) themes[theme] = {};
				themes[theme][decl.prop] = decl.value.trim();
			}
		});
	});

	return { rootDefaults, themes };
}

function resolveCssVar(
	token: string,
	themeVars: Record<string, string>,
	rootDefaults: Record<string, string>,
	depth = 0,
): string {
	if (depth > 8) return "";
	const raw = themeVars[token] ?? rootDefaults[token] ?? "";
	const varMatch = /^var\((--[a-z0-9-]+)(?:,\s*(.+))?\)$/i.exec(raw.trim());
	if (varMatch?.[1]) {
		const next = resolveCssVar(varMatch[1], themeVars, rootDefaults, depth + 1);
		return next || (varMatch[2]?.trim() ?? "");
	}
	return raw.trim();
}

function buildStatus(overrides: Partial<ClinicSystemStatus> = {}): ClinicSystemStatus {
	return {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Клиника онлайн",
		syncLatencyMs: 18,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-30T08:00:00Z"),
		formattedLastSync: "11:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 3,
		isShiftOpen: true,
		shiftNumber: 2,
		shiftDurationSeconds: 3600,
		formattedShiftTime: "01:00",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Онлайн",
		isTelephonyConnected: true,
		isFiscalVerified: false,
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
		...overrides,
	};
}

function buildLead(overrides: Partial<Lead> = {}): Lead {
	return {
		id: "lead-test-1",
		name: "Тестовый пациент",
		phone: "+7 999 000-00-01",
		source: "Сайт",
		status: "new",
		notes: "Консультация",
		createdAt: "2026-12-30T08:00:00Z",
		updatedAt: "2026-12-30T08:00:00Z",
		...overrides,
	};
}

function collectCssFiles(dir: string, out: string[] = []): string[] {
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir)) {
		const full = path.join(dir, entry);
		const st = fs.statSync(full);
		if (st.isDirectory()) collectCssFiles(full, out);
		else if (full.endsWith(".css")) out.push(full);
	}
	return out;
}

describe("Batch92 — Shell/Omnibar/Header/Leads/Comms/Diagnostics/Imaging WCAG AA & Honesty (6G)", () => {
	it("1. PostCSS AST verifies all 11 clinical themes pass WCAG AA >= 4.5:1 for --primary-text/--teal-text on solid & tint surfaces", () => {
		const { rootDefaults, themes } = parseTokensByTheme(TOKENS_CSS_PATH);

		for (const theme of ALL_11_THEMES) {
			const vars = themes[theme];
			assert.ok(vars, `Theme "${theme}" must exist in 01-tokens.css`);

			const paperRgba = parseColor(resolveCssVar("--paper", vars, rootDefaults));
			assert.ok(paperRgba, `[${theme}] --paper must resolve to a concrete color`);
			const paperRgb: Rgb = [paperRgba[0], paperRgba[1], paperRgba[2]];

			const primaryTextRgba = parseColor(resolveCssVar("--primary-text", vars, rootDefaults));
			const tealTextRgba = parseColor(resolveCssVar("--teal-text", vars, rootDefaults));
			const primaryRgba = parseColor(resolveCssVar("--primary", vars, rootDefaults));
			const primaryFgRgba = parseColor(resolveCssVar("--primary-fg", vars, rootDefaults));
			assert.ok(primaryTextRgba && tealTextRgba && primaryRgba && primaryFgRgba, `[${theme}] accent tokens must resolve`);

			const primaryTextRgb: Rgb = [primaryTextRgba[0], primaryTextRgba[1], primaryTextRgba[2]];
			const tealTextRgb: Rgb = [tealTextRgba[0], tealTextRgba[1], tealTextRgba[2]];
			const primaryRgb: Rgb = [primaryRgba[0], primaryRgba[1], primaryRgba[2]];
			const primaryFgRgb: Rgb = [primaryFgRgba[0], primaryFgRgba[1], primaryFgRgba[2]];

			const btnRatio = contrastRatio(primaryFgRgb, primaryRgb);
			assert.ok(btnRatio >= 4.5, `[${theme}] --primary-fg on --primary must be >= 4.5:1 (got ${btnRatio.toFixed(2)}:1)`);

			for (const bgToken of ["--paper", "--paper-soft", "--paper-strong", "--teal-surface", "--teal-soft"] as const) {
				const rawBg = resolveCssVar(bgToken, vars, rootDefaults);
				const bgRgba = parseColor(rawBg);
				assert.ok(bgRgba, `[${theme}] ${bgToken} (${rawBg}) must parse`);
				const bgRgb = compositeOver(bgRgba, paperRgb);

				const pRatio = contrastRatio(primaryTextRgb, bgRgb);
				const tRatio = contrastRatio(tealTextRgb, bgRgb);
				assert.ok(pRatio >= 4.5, `[${theme}] --primary-text on ${bgToken} must be >= 4.5:1 (got ${pRatio.toFixed(2)}:1)`);
				assert.ok(tRatio >= 4.5, `[${theme}] --teal-text on ${bgToken} must be >= 4.5:1 (got ${tRatio.toFixed(2)}:1)`);
			}
		}

		// Prove why raw var(--primary) foreground fails on dark themes
		const darkVars = themes.dark;
		assert.ok(darkVars, "dark theme must exist");
		const darkPaper = parseColor(resolveCssVar("--paper", darkVars, rootDefaults));
		const darkPrimary = parseColor(resolveCssVar("--primary", darkVars, rootDefaults));
		assert.ok(darkPaper && darkPrimary);
		const rawDarkRatio = contrastRatio(
			[darkPrimary[0], darkPrimary[1], darkPrimary[2]],
			[darkPaper[0], darkPaper[1], darkPaper[2]],
		);
		assert.ok(rawDarkRatio < 4.5, `Expected raw --primary on dark --paper to fail AA (<4.5), got ${rawDarkRatio.toFixed(2)}:1`);
	});

	it("2. Omnibar renders readable --teal-text/--primary-text icons, no invisible selected icon, ё-spelling, and no 'омнибар' jargon", () => {
		const prevOpen = useAppStore.getState().isOmnibarOpen;
		try {
			useAppStore.setState({ isOmnibarOpen: true });
			const html = renderToStaticMarkup(<Omnibar initialQuery="ассистент" openOverride={true} />);
			assert.equal(html.includes("text-[var(--teal)]"), false, "Omnibar must not use raw text-[var(--teal)]");
			assert.equal(html.includes("text-[var(--primary)]"), false, "Omnibar must not use raw text-[var(--primary)]");
			assert.equal(html.includes("омнибар"), false, "Omnibar aria-label must not leak dev-word 'омнибар'");
			assert.ok(html.includes('aria-label="Закрыть поиск"'), "Omnibar close button must use plain Russian label");
			assert.ok(html.includes("text-[var(--primary-text)]"), "Omnibar selected hint must use --primary-text");
			assert.ok(html.includes("bg-[var(--primary)] text-[var(--primary-fg)]"), "Omnibar selected icon wrapper uses --primary-fg on --primary");
			assert.equal(html.includes("bg-[var(--primary)] text-white"), false, "Omnibar selected icon wrapper must not hardcode text-white");
			const selectedIconChunk = html.split("bg-[var(--primary)] text-[var(--primary-fg)]")[1]?.split("</svg>")[0] ?? "";
			assert.equal(selectedIconChunk.includes("text-[var(--teal-text)]"), false, "Selected icon SVG must inherit text-current instead of teal override");
			assert.ok(selectedIconChunk.includes("text-current"), "Selected icon SVG must explicitly inherit text-current");
		} finally {
			useAppStore.setState({ isOmnibarOpen: prevOpen });
		}
	});

	it("3. Header Control Center enforces Day-1/503 status honesty and zero low-contrast accent text", () => {
		assert.equal(resolveAgentTelephonyState("online", false), "offline", "Disconnected PBX must never report online");
		assert.equal(resolveAgentTelephonyState("dnd", false), "offline", "Disconnected PBX must never report dnd");
		assert.equal(resolveAgentTelephonyState("online", true), "online", "Connected PBX reports online");
		assert.equal(resolveAgentTelephonyState("unknown", true), "offline", "Unknown state falls back to offline");

		const offlineHtml = renderToStaticMarkup(
			<StatusBlockCashboxShift
				status={buildStatus({ isOnline: false, isShiftOpen: true, isFiscalVerified: true })}
				onClose={() => {}}
			/>,
		);
		assert.ok(offlineHtml.includes("Нет связи с сервером"), "Offline cashbox block must report unreachable server");
		assert.equal(offlineHtml.includes("Онлайн-касса"), false, "Offline cashbox block must never claim Онлайн-касса");

		const closedHtml = renderToStaticMarkup(
			<StatusBlockCashboxShift
				status={buildStatus({ isOnline: true, isShiftOpen: false, isFiscalVerified: false })}
				onClose={() => {}}
			/>,
		);
		assert.equal(closedHtml.includes("Онлайн-касса"), false, "Closed shift must never claim Онлайн-касса");

		const unverifiedHtml = renderToStaticMarkup(
			<StatusBlockCashboxShift
				status={buildStatus({ isOnline: true, isShiftOpen: true, isFiscalVerified: false })}
				onClose={() => {}}
			/>,
		);
		assert.ok(unverifiedHtml.includes("Не проверено"), "Open shift without live KKT check must report Не проверено");
		assert.equal(unverifiedHtml.includes("Онлайн-касса"), false, "Unverified KKT must never claim Онлайн-касса");

		const verifiedHtml = renderToStaticMarkup(
			<StatusBlockCashboxShift
				status={buildStatus({ isOnline: true, isShiftOpen: true, isFiscalVerified: true })}
				onClose={() => {}}
			/>,
		);
		assert.ok(verifiedHtml.includes("Онлайн-касса"), "Verified live KKT reports Онлайн-касса");

		const telDisconnectedHtml = renderToStaticMarkup(
			<StatusBlockTelephony
				status={buildStatus({ isTelephonyConnected: false, agentState: "offline", agentStateLabel: "Офлайн" })}
				onClose={() => {}}
			/>,
		);
		assert.ok(telDisconnectedHtml.includes("Офлайн"), "Disconnected telephony block must honestly show Офлайн");

		const shellHtml = renderToStaticMarkup(
			<div>
				<ClinicControlPillView isOpen={false} status={buildStatus()} onToggleOpen={() => {}} />
				<ClinicControlCenterPopover isOpen={true} status={buildStatus({ isFiscalVerified: false, isTelephonyConnected: false, agentState: "offline" })} onClose={() => {}} />
				<StatusBlockQuickActions onClose={() => {}} />
				<HeaderUserMenu user={{ name: "Тест", role: "Врач", specialty: "Терапевт" }} />
			</div>,
		);
		assert.equal(shellHtml.includes("text-[var(--teal)]"), false);
		assert.equal(shellHtml.includes("text-[var(--primary)]"), false);
		assert.equal(shellHtml.includes("!bg-[var(--primary)]/15"), false);
		assert.equal(shellHtml.includes("Онлайн-касса"), false);
	});

	it("4. Leads components render actionable empty state, readable audio transcript badge, and ё-stage label", () => {
		const emptyHtml = renderToStaticMarkup(
			<LeadsMobileCardsSection
				leads={[]}
				onSelect={() => {}}
				onSchedule={() => {}}
				onNewLead={() => {}}
				searchQuery=""
				activeTab="all"
			/>,
		);
		assert.ok(emptyHtml.includes('data-testid="leads-mobile-empty-create-btn"'), "Empty leads mobile view must offer primary create CTA");
		assert.ok(emptyHtml.includes("text-[var(--teal-text)]"));
		assert.equal(emptyHtml.includes("text-[var(--teal)]"), false);

		const searchEmptyHtml = renderToStaticMarkup(
			<LeadsMobileCardsSection
				leads={[]}
				onSelect={() => {}}
				onSchedule={() => {}}
				onNewLead={() => {}}
				searchQuery="Иванов"
				activeTab="all"
			/>,
		);
		assert.ok(searchEmptyHtml.includes("Иванов"));

		const audioHtml = renderToStaticMarkup(
			<LeadAudioPlayerWidget
				audioUrl="https://example.invalid/call.mp3"
				transcriptionSnippet="Записаться на осмотр"
				compact={false}
			/>,
		);
		assert.ok(audioHtml.includes("bg-[var(--teal-surface)] text-[var(--teal-text)]"));
		assert.equal(audioHtml.includes("text-[var(--teal)]"), false);

		const stageHtml = renderToStaticMarkup(
			<LeadCardStageSelect lead={buildLead({ status: "new" })} borderColor="var(--line)" onStatusChange={() => {}} />,
		);
		assert.ok(stageHtml.includes("!text-[var(--primary-text)]"));
		assert.equal(stageHtml.includes("!text-[var(--primary)]"), false);
	});

	it("5. Communications intercom & staff messenger drop fake LAN broker online status and use AA tokens", () => {
		const sidebarHtml = renderToStaticMarkup(
			<StaffChatSidebar
				channels={[{ id: "c1", name: "Общий", slug: "general", type: "channel", isDefault: true, unreadCount: 0 }]}
				activeChannelId="c1"
				members={[]}
				mobileView="channels"
				onSelectChannel={() => {}}
				onOpenDirectChat={() => {}}
				onPlayChimeTest={() => {}}
			/>,
		);
		assert.equal(sidebarHtml.includes("LAN брокер онлайн"), false, "Must never show fake 'LAN брокер онлайн' without live WS status");
		assert.equal(sidebarHtml.includes("text-teal-600"), false);
		assert.ok(sidebarHtml.includes("text-[var(--teal-text)]"));

		const presetsHtml = renderToStaticMarkup(<StaffChatPresetsBar onIntercomPing={() => {}} />);
		const barHtml = renderToStaticMarkup(<ChairsideIntercomBar cabinetNumber="1" />);
		assert.equal(presetsHtml.includes("text-[var(--teal)]"), false);
		assert.equal(presetsHtml.includes("text-[var(--primary)]"), false);
		assert.equal(barHtml.includes("text-[var(--primary)]"), false);
		assert.ok(presetsHtml.includes("подошёл"), "Must use ё in 'подошёл'");
	});

	it("6. Diagnostics & Imaging preserve 8y safety (zero overdose gauges), darkroom readability, and --teal-soft/--primary-text", () => {
		const anesHtml = renderToStaticMarkup(
			<ToothDrawerAnesthesiaAccordion
				toothNumber={36}
				patient={undefined}
				activeSection="anesthesia"
				toggleSection={() => {}}
			/>,
		);
		assert.equal(anesHtml.includes("text-[var(--primary)]"), false);
		assert.equal(anesHtml.includes("text-[var(--teal)]"), false);
		assert.equal(/токсич|передозиров|макс\.\s*доз/i.test(anesHtml), false, "Mandate 8y: no anesthesia toxicity calculator in UI");

		const toothHeaderHtml = renderToStaticMarkup(
			<ToothDrawerHeader
				toothNumber={36}
				currentState="Healthy"
				anatomicalName="Нижний первый моляр"
				folkAndAnatomical="Шестёрка"
				suggestedRecall={{ label: "6 мес", months: 6, reason: "Осмотр" }}
				onTriggerRecall={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.equal(toothHeaderHtml.includes("text-teal-700"), false);

		const cbctHtml = renderToStaticMarkup(
			<CbctStudyActiveCard
				localImageIds={[]}
				setLocalImageIds={() => {}}
				isDicomwebLoading={true}
				dicomwebLoadProgress={null}
				onOpenCbctStudio={() => {}}
				onLoadFromDicomweb={() => {}}
			/>,
		);
		assert.ok(cbctHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)]"));
		assert.equal(cbctHtml.includes("bg-[var(--primary)]/15"), false);
		assert.equal(cbctHtml.includes("text-[var(--primary)]"), false);
		assert.equal(cbctHtml.includes("text-[var(--teal)]"), false);
		assert.equal(cbctHtml.includes("Загрузка..."), false);
		assert.equal(cbctHtml.includes("PACS архиву..."), false);

		const dropzoneHtml = renderToStaticMarkup(
			<ClinicalEmptyDropzone imageLoadError={false} containerRef={{ current: null }} />,
		);
		const { rootDefaults: dzRootDefaults, themes: dzThemes } = parseTokensByTheme(TOKENS_CSS_PATH);
		const dzHeading = parseColor(resolveCssVar("--palette-graphite-100", dzThemes.light ?? {}, dzRootDefaults));
		const dzCanvas = parseColor(resolveCssVar("--palette-graphite-950", dzThemes.light ?? {}, dzRootDefaults));
		const dzLightInk = parseColor(resolveCssVar("--ink", dzThemes.light ?? {}, dzRootDefaults));
		assert.ok(dzHeading && dzCanvas && dzLightInk, "Darkroom dropzone palette tokens must resolve");
		assert.ok(
			contrastRatio([dzHeading[0], dzHeading[1], dzHeading[2]], [dzCanvas[0], dzCanvas[1], dzCanvas[2]]) >= 7.0,
			"Darkroom dropzone heading must keep AAA brightness (>= 7:1) on --palette-graphite-950",
		);
		assert.ok(
			contrastRatio([dzLightInk[0], dzLightInk[1], dzLightInk[2]], [dzCanvas[0], dzCanvas[1], dzCanvas[2]]) < 4.5,
			"Light --ink must fail contrast on Darkroom canvas",
		);
		assert.ok(dropzoneHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(dropzoneHtml.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(dropzoneHtml.includes("text-[var(--palette-teal-300)]"));
		assert.ok(dropzoneHtml.includes("text-[var(--palette-graphite-100)]"), "Darkroom dropzone heading must stay bright in Light theme");
		assert.equal(dropzoneHtml.includes("text-[var(--ink)]"), false, "Must not paint dark --ink text onto darkroom canvas");

		const measHtml = renderToStaticMarkup(
			<ImagingMeasurements
				measurements={[{ id: "m1", start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, lengthMm: 5.2 }]}
				onMeasurementsChange={() => {}}
				pixelSpacingMm={0.1}
				isRulerActive={false}
				onToggleRuler={() => {}}
			/>,
		);
		assert.ok(measHtml.includes("text-[var(--teal-text)]"));
		assert.equal(measHtml.includes("text-teal-700"), false);

		const rvgHtml = renderToStaticMarkup(<RvgSensorVectorVisualizer study={null} hasFile={false} />);
		assert.ok(rvgHtml.includes("text-[var(--palette-teal-300)]"));
		assert.ok(rvgHtml.includes("ещё не прикреплён"));
	});

	it("7. ImagingHeaderMoreMenu (multiline), ToothDrawerSurfacesAccordion, Funnel & Lead subviews render AA tokens cleanly", () => {
		const menuHtml = renderToStaticMarkup(
			<ImagingHeaderMoreMenu
				isOpen={true}
				onClose={() => {}}
				onOpenRvgCapture={() => {}}
				onOpenCtSelector={() => {}}
				onOpenPopoutStudio={() => {}}
				onOpenPanoramic={() => {}}
				onOpenRadiologyModule={() => {}}
				onOpenComparison={() => {}}
				onOpenExport={() => {}}
				onPickFolder={() => {}}
				onCaptureCamera={() => {}}
			/>,
		);
		assert.equal(menuHtml.includes("text-[var(--primary)]"), false);
		const menuButtons = menuHtml.match(/<button[^>]*role="menuitem"[^>]*>/g) ?? [];
		assert.ok(menuButtons.length >= 7, `Expected >=7 menu buttons, got ${menuButtons.length}`);
		for (const btn of menuButtons) {
			assert.ok(btn.includes("whitespace-normal"), `ImagingHeaderMoreMenu item must set multiline (whitespace-normal): ${btn}`);
		}

		const badgeHtml = renderToStaticMarkup(<ImagingHeaderPatientBadge patientName="Иванов Иван Иванович" studiesCount={4} />);
		assert.ok(badgeHtml.includes("text-[var(--primary-text)]"));
		assert.equal(badgeHtml.includes("text-[var(--primary)]"), false);

		const safetyHtml = renderToStaticMarkup(<ImagingSafetyDiagnostics nerveDistanceMm={4.5} boneDensityHU={900} />);
		assert.ok(safetyHtml.includes("text-[var(--teal-text)]"));
		assert.equal(safetyHtml.includes("text-teal-700"), false);

		const surfacesHtml = renderToStaticMarkup(
			<ToothDrawerSurfacesAccordion toothNumber={16} activeSection="none" toggleSection={() => {}} />,
		);
		assert.ok(surfacesHtml.includes("text-[var(--primary-text)]"));
		assert.ok(surfacesHtml.includes("text-[var(--teal-text)]"));
		assert.equal(surfacesHtml.includes("text-teal-600"), false);

		const funnelHeaderHtml = renderToStaticMarkup(
			<FunnelModalHeaderBar
				period="month"
				onSelectPeriod={() => {}}
				isBudgetDrawerOpen={false}
				onToggleBudgetDrawer={() => {}}
				onCopySummary={() => {}}
				onExportCsv={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.ok(funnelHeaderHtml.includes("color:var(--primary-text)"));
		assert.equal(funnelHeaderHtml.includes("color:var(--primary);"), false);

		const funnelRowHtml = renderToStaticMarkup(
			<table>
				<tbody>
					<FunnelChannelsTableRow
						ch={{
							channelKey: "site_seo",
							channelLabel: "Сайт",
							color: "var(--teal)",
							spendRub: 1000,
							leadsCount: 2,
							cplRub: 500,
							bookedCount: 1,
							showUpCount: 1,
							paidCount: 1,
							conversionRatePercent: 50,
							revenueRub: 5000,
							cacRub: 1000,
							romiPercent: 400,
							efficiencyRating: "excellent",
						}}
					/>
				</tbody>
			</table>,
		);
		assert.ok(funnelRowHtml.includes("color:var(--teal-text)"));
		assert.equal(funnelRowHtml.includes("color:var(--teal);"), false);

		const mobileStagesHtml = renderToStaticMarkup(
			<LeadMobileSheetStagesAndNotes
				lead={buildLead({ status: "new" })}
				notesText=""
				setNotesText={() => {}}
				isSavingNotes={false}
				onSaveNotes={() => {}}
				onStageClick={() => {}}
			/>,
		);
		assert.ok(mobileStagesHtml.includes("!text-[var(--primary-text)]"));
		assert.equal(mobileStagesHtml.includes("!text-[var(--primary)]"), false);
	});
});
