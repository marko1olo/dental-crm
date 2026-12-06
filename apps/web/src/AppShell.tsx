import React, { Suspense, useEffect, useState } from "react";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { Omnibar } from "./components/Omnibar";
import { CopilotGlobalHost } from "./components/copilot/CopilotGlobalHost";
import { ThemeBackground } from "./components/theme";
import { emitClinicEvent } from "./lib/clinicEventBus";
import { useRegisterHotkeys } from "./lib/hotkeys/HotkeyScopeRegistry";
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
	isStandaloneActive,
	isStandalonePatientCardActive,
} from "./appModules/appRoutingHelpers";

export { extractHashRouteToken, isStandaloneActive, isStandalonePatientCardActive };

const DentalWorkspace = lazyWithRetry(() =>
	import("./App").then((m) => ({ default: m.App })),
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
	const [isBootstrapped, setIsBootstrapped] = useState(false);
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
		setIsBootstrapped(true);
	}, []);

	if (!isBootstrapped) {
		return null;
	}

	return (
		<>
			<ThemeController />
			<ThemeBackground />
			<GlobalKeyboardShortcuts />
			<Suspense
				fallback={
					hasActiveModalOverlay ? null : (
						<div className="min-h-screen bg-[var(--paper)] text-[var(--ink-muted)] flex items-center justify-center text-sm font-medium">
							Загрузка рабочего места…
						</div>
					)
				}
			>
				<DentalWorkspace />
			</Suspense>
			<ModalOrchestrator />
			<CopilotGlobalHost />
			<Omnibar />
			<Suspense fallback={null}>
				<DiagnosticDrawer />
				<ClinicalGuidanceHost />
				<A2hsPromptModal />
				<VisiographIncomingToast />
			</Suspense>
		</>
	);
}
