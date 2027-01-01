import React, { Suspense, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { AppBootSplash } from "./components/common/AppBootSplash";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { ThemeBackground } from "./components/theme";
import { WorkspaceActionsSlot } from "./components/workspaceActions/WorkspaceActions";
import { workspaceActionsLabels } from "./components/workspaceActions/workspaceActionsLabels";
import { DenteButton } from "./components/ui/DenteButton";
import { emitClinicEvent, onClinicEvent } from "./lib/clinicEventBus";
import { attachDenteDeepLinkListener } from "./native/mobile/deepLinkListener";
import { isDemoShowcaseMode } from "./lib/demoMode";
import { useRegisterHotkeys } from "./lib/hotkeys/HotkeyScopeRegistry";
import { readDenteClinicToken, readDenteStaffToken } from "./lib/safeLocalStorage";
import { applyThemeToRoot, resolveTheme } from "./lib/themeClasses";
import { useAppStore } from "./store/appStore";
import { useThemeStore } from "./store/themeStore";
import { ModalOrchestrator } from "./app/ModalOrchestrator";
import {
	ORCHESTRATED_PRIMARY_MODAL_IDS,
	resolveModalSurfaceFromLocation,
	useModalOrchestratorStore,
} from "./store/modalOrchestratorStore";
import { useUiSurfaceStore } from "./store/uiSurfaceStore";
import {
	extractHashRouteToken,
	isStandalonePatientCardActive,
} from "./appModules/appRoutingHelpers";

export { extractHashRouteToken, isStandalonePatientCardActive };

const DentalWorkspace = lazyWithRetry(() =>
	import("./App").then((m) => ({ default: m.App })),
);

const Omnibar = lazyWithRetry(() =>
	import("./components/Omnibar").then((m) => ({ default: m.Omnibar })),
);

const CopilotGlobalHost = lazyWithRetry(() =>
	import("./components/copilot/CopilotGlobalHost").then((m) => ({
		default: m.CopilotGlobalHost,
	})),
);

const DiagnosticDrawer = lazyWithRetry(() =>
	import("./components/diagnostics/DiagnosticDrawer").then((m) => ({
		default: m.DiagnosticDrawer,
	})),
);

const ClinicalGuidanceHost = lazyWithRetry(() =>
	import("./components/guidance/ClinicalGuidanceHost").then((m) => ({
		default: m.ClinicalGuidanceHost,
	})),
);

const A2hsPromptModal = lazyWithRetry(() =>
	import("./pwa/A2hsPromptModal").then((m) => ({
		default: m.A2hsPromptModal,
	})),
);

const VisiographIncomingToast = lazyWithRetry(() =>
	import("./components/radiology/VisiographIncomingToast").then((m) => ({
		default: m.VisiographIncomingToast,
	})),
);

function ThemeController() {
	const themeMode = useThemeStore((s) => s.themeMode);
	const isAccessibilityMode = useThemeStore((s) => s.isAccessibilityMode);
	const a11yFontSize = useThemeStore((s) => s.a11yFontSize);

	useEffect(() => {
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const syncTheme = () => {
			applyThemeToRoot(
				document.documentElement,
				resolveTheme(themeMode, media.matches, {
					isAccessibilityMode,
					a11yFontSize,
				}),
			);
		};
		syncTheme();
		if (themeMode !== "auto") return undefined;
		media.addEventListener("change", syncTheme);
		return () => media.removeEventListener("change", syncTheme);
	}, [themeMode, isAccessibilityMode, a11yFontSize]);

	return null;
}

function OmnibarHost() {
	const isOmnibarOpen = useAppStore((s) => s.isOmnibarOpen);
	const [shouldMount, setShouldMount] = useState(isOmnibarOpen);
	const [pendingQuery, setPendingQuery] = useState<string | undefined>(undefined);

	useEffect(() => {
		if (isOmnibarOpen) {
			setShouldMount(true);
		}
	}, [isOmnibarOpen]);

	useEffect(() => {
		const openFromEvent = (detail: unknown) => {
			if (detail && typeof detail === "object" && "query" in detail && typeof detail.query === "string") {
				setPendingQuery(detail.query);
			}
			setShouldMount(true);
			useAppStore.getState().setOmnibarOpen(true);
		};
		const unsubOmnibar = onClinicEvent("ui:open-omnibar", openFromEvent);
		const unsubCommandHud = onClinicEvent("ui:open-command-hud", openFromEvent);
		const unsubCommandHub = onClinicEvent("ui:open-command-hub", openFromEvent);
		const unsubCommandPalette = onClinicEvent("ui:open-command-palette", openFromEvent);
		return () => {
			unsubOmnibar();
			unsubCommandHud();
			unsubCommandHub();
			unsubCommandPalette();
		};
	}, []);

	return (
		<>
			<WorkspaceActionsSlot slot="search">
				<DenteButton
					variant="secondary"
					size="sm"
					className="dnt-actions__control"
					onClick={() => {
						setShouldMount(true);
						useAppStore.getState().setOmnibarOpen(true);
						emitClinicEvent("ui:open-command-hud");
					}}
					aria-expanded={isOmnibarOpen}
					title={workspaceActionsLabels.search.title}
					data-tour="reception-search"
					leftIcon={<Search className="dnt-actions__control-icon" aria-hidden="true" />}
				>
					<span className="dnt-actions__control-text">
						<span className="dnt-actions__control-label">
							{workspaceActionsLabels.search.label}
						</span>
						<span className="dnt-actions__control-hint">
							{workspaceActionsLabels.search.hint}
						</span>
					</span>
				</DenteButton>
			</WorkspaceActionsSlot>
			{shouldMount ? (
				<Suspense fallback={null}>
					<Omnibar initialQuery={pendingQuery} />
				</Suspense>
			) : null}
		</>
	);
}

function GlobalKeyboardShortcuts() {
	useRegisterHotkeys([
		{
			id: "global-omnibar-open",
			combo: "mod+k",
			scope: "global",
			allowInInputs: true,
			title: "Быстрый поиск и команды",
			description: "Открыть командную строку поиска пациентов, настроек и действий (Ctrl+K).",
			category: "global",
			context: "Везде",
			displayKeys: ["Ctrl", "K"],
			handler: () => {
				useAppStore.getState().setOmnibarOpen(true);
			},
		},
		{
			id: "global-knowledge-base-f1",
			combo: "f1",
			scope: "global",
			allowInInputs: true,
			title: "База знаний с иллюстрациями",
			description: "Открыть инструкцию для текущего раздела программы (F1).",
			category: "global",
			context: "Везде",
			displayKeys: ["F1"],
			handler: () => {
				const currentView = useAppStore.getState().currentView;
				useModalOrchestratorStore.getState().openStudio({
					kind: "knowledge_base",
					initialTab: currentView || "quick_start",
				});
			},
		},
		{
			id: "global-shortcuts-cheatsheet",
			combo: "shift+?",
			scope: "global",
			allowInInputs: false,
			title: "Шпаргалка горячих клавиш",
			description: "Открыть подсказку по всем клавишам в текущем контексте (Shift+?).",
			category: "global",
			context: "Везде",
			displayKeys: ["Shift", "?"],
			handler: () => {
				emitClinicEvent("ui:open-shortcuts");
			},
		},
	]);
	return null;
}

export function AppShell() {
	const [hasSessionAuth, setHasSessionAuth] = useState(() =>
		Boolean(readDenteClinicToken() || readDenteStaffToken() || isDemoShowcaseMode()),
	);
	const activeOrchestratedSurface = useModalOrchestratorStore((s) => s.active);
	const primaryModalId = useUiSurfaceStore((s) => s.primaryModal?.id ?? null);
	const hasInitialRouteSurface =
		typeof window !== "undefined" &&
		resolveModalSurfaceFromLocation(window.location.search, window.location.hash) !== null;
	const hasActiveModalOverlay = Boolean(
		activeOrchestratedSurface ||
			(primaryModalId && ORCHESTRATED_PRIMARY_MODAL_IDS.has(primaryModalId)) ||
			hasInitialRouteSurface,
	);

	useEffect(() => {
		const syncAuth = () => {
			setHasSessionAuth(Boolean(readDenteClinicToken() || readDenteStaffToken() || isDemoShowcaseMode()));
		};
		window.addEventListener("dente:auth-updated", syncAuth);
		window.addEventListener("storage", syncAuth);
		return () => {
			window.removeEventListener("dente:auth-updated", syncAuth);
			window.removeEventListener("storage", syncAuth);
		};
	}, []);

	useEffect(() => {
		const handle = attachDenteDeepLinkListener();
		return () => handle.dispose();
	}, []);

	return (
		<>
			<ThemeController />
			<ThemeBackground />
			<GlobalKeyboardShortcuts />
			<Suspense fallback={hasActiveModalOverlay ? null : <AppBootSplash />}>
				<DentalWorkspace />
			</Suspense>
			{hasSessionAuth ? (
				<Suspense fallback={null}>
					<CopilotGlobalHost />
					<OmnibarHost />
				</Suspense>
			) : null}
			<ModalOrchestrator />
			<Suspense fallback={null}>
				<DiagnosticDrawer />
				<ClinicalGuidanceHost />
				<A2hsPromptModal />
				<VisiographIncomingToast />
			</Suspense>
		</>
	);
}
