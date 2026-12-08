import React, { useEffect, useMemo, useRef, useState } from "react";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { safeLocalStorageGetItem } from "../../lib/safeLocalStorage";
import { logger } from "../../utils/logger";
import {
	ATMOSPHERE_SETTINGS_EVENT,
	ATMOSPHERE_SETTINGS_STORAGE_KEY,
	type AuthArtSettingsState,
	DEFAULT_ATMOSPHERE_SETTINGS,
	isAtmosphereLowSpecActive,
	isSaveDataOrSlowConnection,
	loadRichAtmosphereManifest,
	loadStarterAtmosphereManifest,
	mergeAtmosphereManifests,
	parseAtmosphereSettingsPatch,
	readAtmosphereSettings,
	warmAtmosphereAssetCache,
} from "./atmospherePreferences";
import {
	type AuthArtItem,
	getCurrentTimeSlot,
	resolveArtAssetUrl,
	selectAuthArt,
} from "./authArtSelector";

export type { AuthArtSettingsState };

export type AtmosphereSurfaceVariant =
	| "auth_split"
	| "boot_splash"
	| "privacy_shield"
	| "showcase_hero"
	| "lounge_tv"
	| "portal_header";

const LIGHT_THEME_IDS = new Set(["light", "warm_sand", "sakura", "calm_teal", "contrast"]);
const DARK_THEME_IDS = new Set(["dark", "night", "ocean", "emerald", "cyber_xray"]);

const SESSION_SEED = Math.floor(Math.random() * 100_000);

const SURFACE_SCRIM_BIAS: Readonly<Record<AtmosphereSurfaceVariant, number>> = {
	auth_split: 0,
	boot_splash: 0.04,
	privacy_shield: 0.08,
	showcase_hero: 0.14,
	lounge_tv: 0.1,
	portal_header: 0.06,
};

export function calculateAdaptiveScrimAlpha(
	dominantColor?: string | null,
	baseAlpha = 0.25,
	themeMode?: string,
): number {
	if (!dominantColor) return Math.max(baseAlpha, 0.35);
	const clean = dominantColor.replace("#", "").trim();
	const r = Number.parseInt(clean.slice(0, 2), 16);
	const g = Number.parseInt(clean.slice(2, 4), 16);
	const b = Number.parseInt(clean.slice(4, 6), 16);
	if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
		return Math.max(baseAlpha, 0.35);
	}
	const lum = 0.2126 * (r / 255) + 0.7152 * (g / 255) + 0.0722 * (b / 255);
	if (themeMode === "light") {
		if (lum < 0.25) {
			return Math.min(Math.max(baseAlpha, 0.3), 0.45);
		}
		return Math.min(Math.max(baseAlpha, 0.15), 0.28);
	}
	if (lum > 0.35) {
		return Math.max(baseAlpha, 0.55);
	}
	return Math.max(baseAlpha, 0.35);
}

export function isThemeLight(theme?: string | null): boolean {
	if (!theme) return false;
	return LIGHT_THEME_IDS.has(theme);
}

function resolveInitialThemeState(): { themeId: string; isLight: boolean } {
	if (typeof document !== "undefined" && document.documentElement) {
		const dataTheme = document.documentElement.getAttribute?.("data-theme");
		if (dataTheme && (LIGHT_THEME_IDS.has(dataTheme) || DARK_THEME_IDS.has(dataTheme))) {
			return { themeId: dataTheme, isLight: LIGHT_THEME_IDS.has(dataTheme) };
		}
		if (document.documentElement.classList?.contains?.("light")) {
			return { themeId: "light", isLight: true };
		}
		if (document.documentElement.classList?.contains?.("dark")) {
			return { themeId: "dark", isLight: false };
		}
	}
	const stored = safeLocalStorageGetItem("dente_theme_mode") || safeLocalStorageGetItem("dente_theme");
	if (stored && (LIGHT_THEME_IDS.has(stored) || DARK_THEME_IDS.has(stored))) {
		return { themeId: stored, isLight: LIGHT_THEME_IDS.has(stored) };
	}
	if (typeof window !== "undefined" && window.matchMedia) {
		const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
		return { themeId: prefersDark ? "dark" : "light", isLight: !prefersDark };
	}
	return { themeId: "dark", isLight: false };
}

export interface AuthArtBackgroundProps {
	settings?: Partial<AuthArtSettingsState> | undefined;
	overlayAlpha?: number | undefined;
	surfaceVariant?: AtmosphereSurfaceVariant | undefined;
	rotateIntervalMs?: number | undefined;
	className?: string | undefined;
}

export function AuthArtBackground({
	settings: propSettings,
	overlayAlpha = 0.25,
	surfaceVariant = "auth_split",
	rotateIntervalMs = 0,
	className,
}: AuthArtBackgroundProps = {}) {
	const [manifest, setManifest] = useState<AuthArtItem[]>([]);
	const [starterFallbackList, setStarterFallbackList] = useState<AuthArtItem[]>([]);
	const [selectedArt, setSelectedArt] = useState<AuthArtItem | null>(null);
	const [previousArt, setPreviousArt] = useState<AuthArtItem | null>(null);
	const [artSettings, setArtSettings] = useState<AuthArtSettingsState>(() => readAtmosphereSettings());
	const [loaded, setLoaded] = useState(false);
	const [imgError, setImgError] = useState(false);
	const [rotationStep, setRotationStep] = useState(0);
	const [themeState, setThemeState] = useState(resolveInitialThemeState);
	const [isLowSpec] = useState(isAtmosphereLowSpecActive);
	const previousArtRef = useRef<AuthArtItem | null>(null);

	const isLight = themeState.isLight;

	useEffect(() => {
		if (typeof document === "undefined" || !document.documentElement) return;
		const checkTheme = () => setThemeState(resolveInitialThemeState());
		checkTheme();

		let observer: MutationObserver | null = null;
		if (typeof MutationObserver !== "undefined") {
			observer = new MutationObserver(checkTheme);
			observer.observe(document.documentElement, {
				attributes: true,
				attributeFilter: ["data-theme", "class"],
			});
		}
		if (typeof window !== "undefined") {
			window.addEventListener("storage", checkTheme);
		}
		return () => {
			if (observer) observer.disconnect();
			if (typeof window !== "undefined") {
				window.removeEventListener("storage", checkTheme);
			}
		};
	}, []);

	useEffect(() => {
		let isMounted = true;

		const handleStorage = (e: StorageEvent) => {
			if (e.key === ATMOSPHERE_SETTINGS_STORAGE_KEY && e.newValue) {
				try {
					const parsedPatch = parseAtmosphereSettingsPatch(e.newValue);
					if (isMounted && parsedPatch) {
						setArtSettings((prev) => ({ ...DEFAULT_ATMOSPHERE_SETTINGS, ...prev, ...parsedPatch }));
					}
				} catch (storageErr: unknown) {
					logger.warn("Failed to parse synced atmosphere settings from storage", storageErr);
				}
			}
		};

		const handleCustomChange = (e: Event) => {
			let detail: Partial<AuthArtSettingsState> | undefined;
			if (e instanceof CustomEvent && isPlainRecord(e.detail)) {
				detail = parseAtmosphereSettingsPatch(JSON.stringify(e.detail)) ?? undefined;
			}
			if (isMounted) {
				setArtSettings(detail ? { ...DEFAULT_ATMOSPHERE_SETTINGS, ...detail } : readAtmosphereSettings());
			}
		};

		if (typeof window !== "undefined") {
			window.addEventListener("storage", handleStorage);
			window.addEventListener(ATMOSPHERE_SETTINGS_EVENT, handleCustomChange);
		}

		// Two-tier load: instant starter pack first, then rich 349+ gallery if connection/spec allow
		loadStarterAtmosphereManifest()
			.then((starterItems) => {
				if (!isMounted) return;
				setStarterFallbackList(starterItems);
				setManifest((prev) => (prev.length > 0 ? mergeAtmosphereManifests(starterItems, prev) : starterItems));
				if (!isSaveDataOrSlowConnection() && !isAtmosphereLowSpecActive()) {
					return loadRichAtmosphereManifest().then((richItems) => {
						if (isMounted && richItems.length > 0) {
							setManifest(mergeAtmosphereManifests(starterItems, richItems));
						}
					});
				}
				return undefined;
			})
			.catch((err: unknown) => {
				logger.warn("Failed to load auth art manifest", err);
			});

		return () => {
			isMounted = false;
			if (typeof window !== "undefined") {
				window.removeEventListener("storage", handleStorage);
				window.removeEventListener(ATMOSPHERE_SETTINGS_EVENT, handleCustomChange);
			}
		};
	}, []);

	const effectiveSettings = useMemo<AuthArtSettingsState>(
		() => ({
			...artSettings,
			...(propSettings ?? {}),
		}),
		[artSettings, propSettings],
	);

	// Controlled gentle rotation only for ambient waiting surfaces when tab is visible
	useEffect(() => {
		if (!effectiveSettings.enabled || isLowSpec || rotateIntervalMs < 10_000) {
			return undefined;
		}
		if (typeof window === "undefined" || typeof document === "undefined") {
			return undefined;
		}
		const isReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
		if (isReducedMotion) return undefined;

		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") {
				setRotationStep((step) => step + 1);
			}
		}, rotateIntervalMs);

		return () => window.clearInterval(timer);
	}, [effectiveSettings.enabled, isLowSpec, rotateIntervalMs]);

	useEffect(() => {
		if (!effectiveSettings.enabled || manifest.length === 0) {
			previousArtRef.current = null;
			setPreviousArt(null);
			setSelectedArt(null);
			return;
		}

		const isReducedMotion =
			typeof window !== "undefined" &&
			(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
		const isSaveData = isSaveDataOrSlowConnection();
		const currentSlot = effectiveSettings.dynamicByTimeOfDay
			? getCurrentTimeSlot(isLight ? "light" : "dark")
			: "day";

		const picked = selectAuthArt(manifest, {
			pack: effectiveSettings.pack,
			slot: currentSlot,
			saveData: isSaveData,
			reducedMotion: isReducedMotion,
			theme: themeState.themeId,
			seed: SESSION_SEED + rotationStep,
			excludeAvif: rotationStep > 0 ? previousArtRef.current?.avif : undefined,
		});

		if (picked && previousArtRef.current && picked.avif !== previousArtRef.current.avif) {
			setPreviousArt(previousArtRef.current);
		}
		previousArtRef.current = picked;
		setSelectedArt(picked);
	}, [
		effectiveSettings.enabled,
		effectiveSettings.pack,
		effectiveSettings.dynamicByTimeOfDay,
		isLight,
		manifest,
		rotationStep,
		themeState.themeId,
	]);

	useEffect(() => {
		setLoaded(false);
		setImgError(false);
	}, [selectedArt?.avif, selectedArt?.sourceBase]);

	const intensityDelta =
		effectiveSettings.intensity === "subtle"
			? 0.14
			: effectiveSettings.intensity === "vivid"
				? -0.1
				: 0;
	const variantBaseAlpha = Math.max(0.12, overlayAlpha + (SURFACE_SCRIM_BIAS[surfaceVariant] ?? 0) + intensityDelta);

	const effectiveScrimAlpha = useMemo(() => {
		return calculateAdaptiveScrimAlpha(
			selectedArt?.dominantColor,
			variantBaseAlpha,
			isLight ? "light" : "dark",
		);
	}, [selectedArt?.dominantColor, variantBaseAlpha, isLight]);

	if (!effectiveSettings.enabled) {
		return null;
	}

	const isReducedMotion =
		typeof window !== "undefined" &&
		(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
	const canDrift =
		effectiveSettings.driftEnabled &&
		!isLowSpec &&
		!isReducedMotion &&
		surfaceVariant !== "showcase_hero";

	const focalX = selectedArt?.focalPoint?.x ?? 50;
	const focalY = selectedArt?.focalPoint?.y ?? 50;
	const activeObjectPosition = `${focalX}% ${focalY}%`;
	const activeAvifUrl = selectedArt ? resolveArtAssetUrl(selectedArt, true) : "";
	const activeFallbackUrl = selectedArt ? resolveArtAssetUrl(selectedArt, false) : "";

	const handleImageError = () => {
		if (selectedArt?.sourceBase === "/api/public/atmosphere" && starterFallbackList.length > 0) {
			const fallback = selectAuthArt(starterFallbackList, {
				pack: effectiveSettings.pack,
				theme: themeState.themeId,
				seed: SESSION_SEED,
			});
			if (fallback) {
				setSelectedArt(fallback);
				return;
			}
		}
		setImgError(true);
	};

	return (
		<div
			aria-hidden="true"
			data-surface-variant={surfaceVariant}
			className={`auth-art-background ${className || ""}`}
			style={{
				position: "absolute",
				inset: 0,
				zIndex: 0,
				overflow: "hidden",
				background: isLight
					? "radial-gradient(circle at 50% 35%, var(--teal-soft, #f0fdfa) 0%, var(--surface-muted, #e6fffa) 50%, var(--paper, #ccfbf1) 100%)"
					: "radial-gradient(circle at 50% 35%, var(--paper-soft, #101c24) 0%, var(--paper, #0a1117) 55%, var(--surface, #05080b) 100%)",
				transition: "background 0.3s ease-in-out",
				pointerEvents: "none",
			}}
		>
			{/* Instant zero-CLS LQIP blur-up placeholder */}
			{selectedArt?.lqip ? (
				<img
					src={selectedArt.lqip}
					alt=""
					aria-hidden="true"
					style={{
						position: "absolute",
						inset: 0,
						width: "100%",
						height: "100%",
						objectFit: "cover",
						objectPosition: activeObjectPosition,
						filter: isLowSpec ? "none" : "blur(18px)",
						transform: isLowSpec ? "none" : "scale(1.08)",
						opacity: loaded && !imgError ? 0 : 1,
						transition: "opacity 0.6s ease-out",
						display: "block",
					}}
				/>
			) : null}

			{/* Previous frame kept underneath during ambient crossfade */}
			{previousArt && previousArt.avif !== selectedArt?.avif && !loaded ? (
				<img
					src={resolveArtAssetUrl(previousArt, true)}
					alt=""
					aria-hidden="true"
					style={{
						position: "absolute",
						inset: 0,
						width: "100%",
						height: "100%",
						objectFit: "cover",
						objectPosition: `${previousArt.focalPoint?.x ?? 50}% ${previousArt.focalPoint?.y ?? 50}%`,
						display: "block",
					}}
				/>
			) : null}

			{/* Active high-resolution AVIF scene with smart focal-point framing & gentle GPU drift */}
			{selectedArt && !imgError && (
				<picture
					className={canDrift ? "dente-atmosphere-drift" : undefined}
					style={{
						position: "absolute",
						inset: 0,
						display: "block",
					}}
				>
					{selectedArt.avif && <source srcSet={activeAvifUrl} type="image/avif" />}
					{selectedArt.webp && (
						<source srcSet={resolveArtAssetUrl(selectedArt, false)} type="image/webp" />
					)}
					<img
						ref={(img) => {
							if (img?.complete && img.naturalWidth > 0 && !loaded) {
								setLoaded(true);
							}
						}}
						src={activeFallbackUrl}
						alt=""
						loading="eager"
						decoding="async"
						onLoad={() => {
							setLoaded(true);
							if (activeAvifUrl) {
								void warmAtmosphereAssetCache(activeAvifUrl);
							}
						}}
						onError={handleImageError}
						style={{
							width: "100%",
							height: "100%",
							objectFit: "cover",
							objectPosition: activeObjectPosition,
							opacity: loaded && !imgError ? 1 : 0,
							transition: "opacity 0.85s cubic-bezier(0.16, 1, 0.3, 1)",
							display: "block",
						}}
					/>
				</picture>
			)}

			{/* Adaptive scrim layer ensuring WCAG >= 4.5:1 across all 10 DENTE themes */}
			<div
				className="auth-art-scrim"
				style={{
					position: "absolute",
					inset: 0,
					background: isLight
						? `linear-gradient(180deg, rgba(248, 250, 252, ${Math.min(0.68, effectiveScrimAlpha * 0.55)}) 0%, rgba(240, 253, 250, ${Math.min(0.82, effectiveScrimAlpha * 0.85)}) 100%)`
						: `linear-gradient(180deg, rgba(9, 14, 19, ${Math.min(0.86, effectiveScrimAlpha * 0.75)}) 0%, rgba(5, 9, 13, ${Math.min(0.94, effectiveScrimAlpha * 0.95)}) 100%)`,
				}}
			/>
		</div>
	);
}
