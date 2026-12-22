import React, { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BootErrorBoundary } from "./bootErrorBoundary";
import { GlobalToast } from "./components/GlobalToast";
import { installApiAuthFetch } from "./lib/apiAuthFetch";
import { shouldRegisterPwaServiceWorker } from "./lib/omniPlatform/pwaServiceWorkerManager";
import { ensureBrowserOnlineManifestSyncWatcher } from "./services/ai/modelManifestClient";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { publicPortalRouteFromHash } from "./lib/publicPortalRoute";
import { DenteQueryClientProvider } from "./lib/queryClient";
import { applyThemeToRoot, resolveTheme } from "./lib/themeClasses";
import { initHardwareCapabilities } from "./lib/hardwareCapabilities";
import { isPatientPresentationRoute } from "./components/photography/presentationSyncProtocol";
import { AuxDisplayPopoutRouter, PublicSurfaceRouter, type AuxDisplayMode } from "./router/TopLevelSurfaceRouters";
import { useThemeStore } from "./store/themeStore";
import { parseCbctStudioRoute, parseCephStudioRoute } from "./utils/runtimeRouterModules/auxStudioRouteParsers";
import { logger } from "./utils/logger";

const AppShell = lazyWithRetry(() => import("./AppShell").then((m) => ({ default: m.AppShell })));

initHardwareCapabilities();

if (typeof window !== "undefined") {
	const themeState = useThemeStore.getState();
	const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
	applyThemeToRoot(
		document.documentElement,
		resolveTheme(themeState.themeMode, prefersDark, {
			isAccessibilityMode: themeState.isAccessibilityMode,
			a11yFontSize: themeState.a11yFontSize,
		}),
	);
}

installApiAuthFetch();
ensureBrowserOnlineManifestSyncWatcher();

const hash = typeof window !== "undefined" ? window.location.hash : "";
const search = typeof window !== "undefined" ? window.location.search : "";
const pathname = typeof window !== "undefined" ? window.location.pathname : "/";

const publicPortalRoute = publicPortalRouteFromHash(hash);

function resolveAuxDisplay(): AuxDisplayMode | null {
	if (typeof window === "undefined") return null;
	const cbct = parseCbctStudioRoute();
	if (cbct.isCbctStudio) return { kind: "cbct", route: cbct };
	const ceph = parseCephStudioRoute();
	if (ceph.isCephStudio) return { kind: "ceph", route: ceph };
	if (isPatientPresentationRoute()) return { kind: "presentation" };
	const lHash = hash.toLowerCase();
	const lSearch = search.toLowerCase();
	if (
		pathname === "/reception-board" ||
		lHash.includes("reception-board") ||
		lHash.includes("waiting-lounge") ||
		lSearch.includes("reception-board")
	) {
		return { kind: "lounge" };
	}
	return null;
}

const auxDisplay = publicPortalRoute ? null : resolveAuxDisplay();
if (!publicPortalRoute) {
	void import("./styles/index.css");
	if (!auxDisplay) {
		// Preload AppShell + App in parallel to avoid a 2-step serial Vite lazy waterfall on cold boot.
		void import("./AppShell");
		void import("./App");
	}
}
const rootEl = document.getElementById("root");

if (rootEl) {
	createRoot(rootEl).render(
		<DenteQueryClientProvider>
			{publicPortalRoute ? (
				<BootErrorBoundary audience="public">
					<PublicSurfaceRouter route={publicPortalRoute} />
					<GlobalToast />
				</BootErrorBoundary>
			) : auxDisplay ? (
				<BootErrorBoundary audience="clinic">
					<AuxDisplayPopoutRouter aux={auxDisplay} />
					<GlobalToast />
				</BootErrorBoundary>
			) : (
				<BootErrorBoundary audience="clinic">
					<Suspense
						fallback={
							<div
								data-testid="app-boot-splash"
								className="boot-state"
								style={{
									minHeight: "100dvh",
									width: "100%",
									display: "flex",
									flexDirection: "column",
									alignItems: "center",
									justifyContent: "center",
									gap: "12px",
									padding: "24px",
									textAlign: "center",
									boxSizing: "border-box",
									background: "var(--bg, var(--paper, #f7faf9))",
									color: "var(--ink, #111827)",
									fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
								}}
							>
								<div
									style={{
										width: "56px",
										height: "56px",
										borderRadius: "14px",
										background: "var(--primary, #0d9488)",
										color: "#ffffff",
										display: "flex",
										alignItems: "center",
										justifyContent: "center",
										fontSize: "20px",
										fontWeight: 800,
									}}
									aria-hidden="true"
								>
									D
								</div>
								<div style={{ fontSize: "24px", fontWeight: 800, letterSpacing: "-0.02em" }}>
									DENTE
								</div>
								<div style={{ fontSize: "14px", fontWeight: 500, color: "var(--ink-muted, #52635e)" }}>
									Подготовка рабочего места
								</div>
							</div>
						}
					>
						<AppShell />
					</Suspense>
					<GlobalToast />
				</BootErrorBoundary>
			)}
		</DenteQueryClientProvider>,
	);
}

if (
	typeof window !== "undefined" &&
	!publicPortalRoute &&
	!auxDisplay &&
	import.meta.env.PROD &&
	shouldRegisterPwaServiceWorker()
) {
	window.addEventListener("load", () => {
		navigator.serviceWorker.register("/sw.js").catch((err) => {
			logger.warn("[SW] Registration failed", { error: String(err) });
		});
	});
}
