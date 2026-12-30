import React, {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import { isPlainRecord, readApiErrorMessage, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../lib/denteRequestHeaders";
import { generateUuidV7 } from "@dental/shared";
import { clientLogger } from "../services/logging/clientLogger";
import { fetchPublicBookingClinicInfoResponseApi } from "../services/portalApi";
import {
	BRAND_COLOR_PALETTES,
	type DocumentBrandColor,
	useDocumentBrandingStore,
} from "../store/documentBrandingStore";

export type ClinicBrandColorKey = DocumentBrandColor;
export type BrandLayoutDensity = "spacious" | "compact" | "executive_card";
export type BrandFontFamily = "inter_sans" | "serif_academic" | "geometric_tech";
export type BrandHeaderStyle = "full_banner" | "minimal_left" | "centered_crest";

export interface ClinicBrandPalette {
	readonly id: ClinicBrandColorKey;
	readonly label: string;
	readonly primaryHex: string;
	readonly primaryDarkHex: string;
	readonly softBgHex: string;
	readonly accentBorderHex: string;
	readonly textOnPrimaryHex: string;
	readonly contrastWithWhite: number;
}

export interface ClinicBrandingConfig {
	readonly clinicName: string;
	readonly clinicLegalName: string;
	readonly clinicAddress: string;
	readonly clinicPhone: string;
	readonly clinicLicenseNumber: string | null;
	readonly slogan: string;
	readonly logoUrl: string | null;
	readonly stampUrl: string | null;
	readonly brandAccentColor: ClinicBrandColorKey;
	readonly portalAccentHex: string;
	readonly layoutDensity: BrandLayoutDensity;
	readonly fontFamily: BrandFontFamily;
	readonly headerStyle: BrandHeaderStyle;
	readonly showClinicLogo: boolean;
	readonly showClinicRequisites: boolean;
	readonly showClinicContacts: boolean;
	readonly showQrVerification: boolean;
	readonly showStamp: boolean;
	readonly showWatermark: boolean;
	readonly customDisclaimer: string;
	readonly customWatermarkText: string;
	readonly palette: ClinicBrandPalette;
}

export type UpdateClinicBrandingPatch = Partial<Omit<ClinicBrandingConfig, "palette" | "clinicLicenseNumber">>;

function srgbToLinear(channel8Bit: number): number {
	const c = channel8Bit / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function getRelativeLuminance(hex: string): number | null {
	const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
	if (!match?.[1]) return null;
	const raw = match[1];
	const r = srgbToLinear(Number.parseInt(raw.slice(0, 2), 16));
	const g = srgbToLinear(Number.parseInt(raw.slice(2, 4), 16));
	const b = srgbToLinear(Number.parseInt(raw.slice(4, 6), 16));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastRatio(hexA: string, hexB: string): number {
	const lumA = getRelativeLuminance(hexA);
	const lumB = getRelativeLuminance(hexB);
	if (lumA === null || lumB === null) return 0;
	const lighter = Math.max(lumA, lumB);
	const darker = Math.min(lumA, lumB);
	return (lighter + 0.05) / (darker + 0.05);
}

export function isBrandColorKey(value: unknown): value is ClinicBrandColorKey {
	return (
		value === "medical_navy" ||
		value === "deep_teal" ||
		value === "royal_burgundy" ||
		value === "pure_slate" ||
		value === "gold_luxury"
	);
}

export const CLINIC_BRAND_PALETTES: Record<ClinicBrandColorKey, ClinicBrandPalette> = {
	medical_navy: {
		id: "medical_navy",
		label: BRAND_COLOR_PALETTES.medical_navy.label,
		primaryHex: BRAND_COLOR_PALETTES.medical_navy.primary,
		primaryDarkHex: BRAND_COLOR_PALETTES.medical_navy.primaryDark,
		softBgHex: BRAND_COLOR_PALETTES.medical_navy.softBg,
		accentBorderHex: BRAND_COLOR_PALETTES.medical_navy.accentBorder,
		textOnPrimaryHex: BRAND_COLOR_PALETTES.medical_navy.textOnPrimary,
		contrastWithWhite: Number(getContrastRatio(BRAND_COLOR_PALETTES.medical_navy.primary, "#ffffff").toFixed(2)),
	},
	deep_teal: {
		id: "deep_teal",
		label: BRAND_COLOR_PALETTES.deep_teal.label,
		primaryHex: BRAND_COLOR_PALETTES.deep_teal.primary,
		primaryDarkHex: BRAND_COLOR_PALETTES.deep_teal.primaryDark,
		softBgHex: BRAND_COLOR_PALETTES.deep_teal.softBg,
		accentBorderHex: BRAND_COLOR_PALETTES.deep_teal.accentBorder,
		textOnPrimaryHex: BRAND_COLOR_PALETTES.deep_teal.textOnPrimary,
		contrastWithWhite: Number(getContrastRatio(BRAND_COLOR_PALETTES.deep_teal.primary, "#ffffff").toFixed(2)),
	},
	royal_burgundy: {
		id: "royal_burgundy",
		label: BRAND_COLOR_PALETTES.royal_burgundy.label,
		primaryHex: BRAND_COLOR_PALETTES.royal_burgundy.primary,
		primaryDarkHex: BRAND_COLOR_PALETTES.royal_burgundy.primaryDark,
		softBgHex: BRAND_COLOR_PALETTES.royal_burgundy.softBg,
		accentBorderHex: BRAND_COLOR_PALETTES.royal_burgundy.accentBorder,
		textOnPrimaryHex: BRAND_COLOR_PALETTES.royal_burgundy.textOnPrimary,
		contrastWithWhite: Number(getContrastRatio(BRAND_COLOR_PALETTES.royal_burgundy.primary, "#ffffff").toFixed(2)),
	},
	pure_slate: {
		id: "pure_slate",
		label: BRAND_COLOR_PALETTES.pure_slate.label,
		primaryHex: BRAND_COLOR_PALETTES.pure_slate.primary,
		primaryDarkHex: BRAND_COLOR_PALETTES.pure_slate.primaryDark,
		softBgHex: BRAND_COLOR_PALETTES.pure_slate.softBg,
		accentBorderHex: BRAND_COLOR_PALETTES.pure_slate.accentBorder,
		textOnPrimaryHex: BRAND_COLOR_PALETTES.pure_slate.textOnPrimary,
		contrastWithWhite: Number(getContrastRatio(BRAND_COLOR_PALETTES.pure_slate.primary, "#ffffff").toFixed(2)),
	},
	gold_luxury: {
		id: "gold_luxury",
		label: BRAND_COLOR_PALETTES.gold_luxury.label,
		primaryHex: BRAND_COLOR_PALETTES.gold_luxury.primary,
		primaryDarkHex: BRAND_COLOR_PALETTES.gold_luxury.primaryDark,
		softBgHex: BRAND_COLOR_PALETTES.gold_luxury.softBg,
		accentBorderHex: BRAND_COLOR_PALETTES.gold_luxury.accentBorder,
		textOnPrimaryHex: BRAND_COLOR_PALETTES.gold_luxury.textOnPrimary,
		contrastWithWhite: Number(getContrastRatio(BRAND_COLOR_PALETTES.gold_luxury.primary, "#ffffff").toFixed(2)),
	},
};

export function resolveSafeBrandPalette(
	brandAccentColor: ClinicBrandColorKey,
	portalAccentHex?: string | null,
): ClinicBrandPalette {
	const base = CLINIC_BRAND_PALETTES[brandAccentColor] ?? CLINIC_BRAND_PALETTES.deep_teal;
	if (portalAccentHex && /^#[0-9a-fA-F]{6}$/.test(portalAccentHex.trim())) {
		const normalized = portalAccentHex.trim().toLowerCase();
		const ratio = getContrastRatio(normalized, "#ffffff");
		if (ratio >= 4.5) {
			return {
				...base,
				primaryHex: normalized,
				contrastWithWhite: Number(ratio.toFixed(2)),
			};
		}
	}
	return base;
}

function readStr(rec: Record<string, unknown>, key: string): string | null {
	const val = rec[key];
	if (typeof val !== "string") return null;
	const trimmed = val.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function readBool(rec: Record<string, unknown>, key: string, fallback: boolean): boolean {
	const val = rec[key];
	return typeof val === "boolean" ? val : fallback;
}

function narrowLayoutDensity(val: unknown): BrandLayoutDensity {
	return val === "compact" || val === "executive_card" ? val : "spacious";
}

function narrowFontFamily(val: unknown): BrandFontFamily {
	return val === "serif_academic" || val === "geometric_tech" ? val : "inter_sans";
}

function narrowHeaderStyle(val: unknown): BrandHeaderStyle {
	return val === "minimal_left" || val === "centered_crest" ? val : "full_banner";
}

export const DEFAULT_CLINIC_BRANDING: ClinicBrandingConfig = {
	clinicName: "Стоматологическая клиника",
	clinicLegalName: "Стоматологическая клиника",
	clinicAddress: "",
	clinicPhone: "",
	clinicLicenseNumber: null,
	slogan: "",
	logoUrl: null,
	stampUrl: null,
	brandAccentColor: "deep_teal",
	portalAccentHex: CLINIC_BRAND_PALETTES.deep_teal.primaryHex,
	layoutDensity: "spacious",
	fontFamily: "inter_sans",
	headerStyle: "full_banner",
	showClinicLogo: true,
	showClinicRequisites: true,
	showClinicContacts: true,
	showQrVerification: true,
	showStamp: true,
	showWatermark: false,
	customDisclaimer:
		"Предварительный план лечения составлен индивидуально. Точный объём процедур подтверждается врачом перед началом этапа.",
	customWatermarkText: "ПРЕДВАРИТЕЛЬНЫЙ ПЛАН",
	palette: CLINIC_BRAND_PALETTES.deep_teal,
};

export function normalizeClinicBrandingConfig(
	raw: unknown,
	fallbackClinicName?: string | null,
): ClinicBrandingConfig {
	const rec = isPlainRecord(raw) ? raw : {};
	const colorKey: ClinicBrandColorKey = isBrandColorKey(rec.brandAccentColor)
		? rec.brandAccentColor
		: "deep_teal";

	const rawPalette = isPlainRecord(rec.palette) ? rec.palette : null;
	const accentHex =
		readStr(rec, "portalAccentHex") ??
		(rawPalette ? readStr(rawPalette, "primaryHex") : null);
	const palette = resolveSafeBrandPalette(colorKey, accentHex);

	const hasExplicitEmptyClinicName =
		typeof rec.clinicName === "string" && rec.clinicName.trim().length === 0;
	const clinicName =
		readStr(rec, "clinicName") ??
		(typeof fallbackClinicName === "string" && fallbackClinicName.trim()
			? fallbackClinicName.trim()
			: hasExplicitEmptyClinicName
				? ""
				: DEFAULT_CLINIC_BRANDING.clinicName);

	return {
		clinicName,
		clinicLegalName: readStr(rec, "clinicLegalName") ?? clinicName,
		clinicAddress: readStr(rec, "clinicAddress") ?? "",
		clinicPhone: readStr(rec, "clinicPhone") ?? "",
		clinicLicenseNumber: readStr(rec, "clinicLicenseNumber"),
		slogan: readStr(rec, "slogan") ?? DEFAULT_CLINIC_BRANDING.slogan,
		logoUrl: readStr(rec, "logoUrl"),
		stampUrl: readStr(rec, "stampUrl"),
		brandAccentColor: colorKey,
		portalAccentHex: palette.primaryHex,
		layoutDensity: narrowLayoutDensity(rec.layoutDensity),
		fontFamily: narrowFontFamily(rec.fontFamily),
		headerStyle: narrowHeaderStyle(rec.headerStyle),
		showClinicLogo: readBool(rec, "showClinicLogo", true),
		showClinicRequisites: readBool(rec, "showClinicRequisites", true),
		showClinicContacts: readBool(rec, "showClinicContacts", true),
		showQrVerification: readBool(rec, "showQrVerification", true),
		showStamp: readBool(rec, "showStamp", true),
		showWatermark: readBool(rec, "showWatermark", false),
		customDisclaimer: readStr(rec, "customDisclaimer") ?? DEFAULT_CLINIC_BRANDING.customDisclaimer,
		customWatermarkText:
			readStr(rec, "customWatermarkText") ?? DEFAULT_CLINIC_BRANDING.customWatermarkText,
		palette,
	};
}

export interface ClinicBrandingContextValue {
	readonly branding: ClinicBrandingConfig;
	readonly palette: ClinicBrandPalette;
	readonly isLoading: boolean;
	readonly error: string | null;
	readonly refreshBranding: () => Promise<void>;
	readonly updateBranding: (patch: UpdateClinicBrandingPatch) => Promise<ClinicBrandingConfig>;
}

const ClinicBrandingContext = createContext<ClinicBrandingContextValue | null>(null);

export interface ClinicBrandingProviderProps {
	readonly children: React.ReactNode;
	readonly initialBranding?: Partial<ClinicBrandingConfig> | Record<string, unknown> | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly mode?: "staff" | "public" | "standalone" | undefined;
	readonly scopeToContainer?: boolean | undefined;
	readonly className?: string | undefined;
}

const DARK_MODE_INK_ACCENTS: Record<ClinicBrandColorKey, string> = {
	medical_navy: "#93c5fd",
	deep_teal: "#5eead4",
	royal_burgundy: "#fda4af",
	pure_slate: "#cbd5e1",
	gold_luxury: "#fcd34d",
};

function readDocumentDarkState(): boolean {
	if (typeof document === "undefined") return false;
	const root = document.documentElement;
	return root.classList.contains("dark") || root.getAttribute("data-theme") === "dark";
}

function buildBrandCssVariables(palette: ClinicBrandPalette, isDark: boolean): React.CSSProperties {
	const inkAccent = isDark ? DARK_MODE_INK_ACCENTS[palette.id] ?? "#5eead4" : palette.primaryHex;
	const vars: Record<string, string> = {
		"--brand-primary": palette.primaryHex,
		"--brand-ink-accent": inkAccent,
		"--brand-primary-dark": palette.primaryDarkHex,
		"--brand-soft-bg": isDark ? "rgba(255, 255, 255, 0.08)" : palette.softBgHex,
		"--brand-accent-border": isDark ? "rgba(255, 255, 255, 0.18)" : palette.accentBorderHex,
		"--brand-on-primary": palette.textOnPrimaryHex,
		"--primary": palette.primaryHex,
		"--primary-strong": palette.primaryDarkHex,
		"--primary-soft": isDark ? "rgba(255, 255, 255, 0.08)" : palette.softBgHex,
	};
	return vars as React.CSSProperties;
}

function hasSessionAuthHeaders(): boolean {
	if (typeof window === "undefined") return false;
	try {
		const headers = denteClinicalReadHeaders();
		return Boolean(headers.Authorization);
	} catch (err: unknown) {
		clientLogger.debug("[ClinicBrandingProvider] Auth header inspection failed", err, {
			module: "Branding",
		});
		return false;
	}
}

export function ClinicBrandingProvider({
	children,
	initialBranding,
	organizationId,
	mode = "public",
	scopeToContainer = true,
	className,
}: ClinicBrandingProviderProps) {
	const docClinicName = useDocumentBrandingStore((s) => s.clinicName);
	const docClinicLegalName = useDocumentBrandingStore((s) => s.clinicLegalName);
	const docClinicAddress = useDocumentBrandingStore((s) => s.clinicAddress);
	const docClinicPhone = useDocumentBrandingStore((s) => s.clinicPhone);
	const docLogoUrl = useDocumentBrandingStore((s) => s.logoUrl);
	const docSlogan = useDocumentBrandingStore((s) => s.slogan);
	const docAccentColor = useDocumentBrandingStore((s) => s.brandAccentColor);
	const docLayoutDensity = useDocumentBrandingStore((s) => s.layoutDensity);
	const docFontFamily = useDocumentBrandingStore((s) => s.fontFamily);
	const docHeaderStyle = useDocumentBrandingStore((s) => s.headerStyle);
	const docShowLogo = useDocumentBrandingStore((s) => s.showClinicLogo);
	const docShowReq = useDocumentBrandingStore((s) => s.showClinicRequisites);
	const docShowQr = useDocumentBrandingStore((s) => s.showQrVerification);
	const docShowStamp = useDocumentBrandingStore((s) => s.showDoctorStampFrame);
	const docDisclaimer = useDocumentBrandingStore((s) => s.customDisclaimer);
	const docWatermark = useDocumentBrandingStore((s) => s.customWatermarkText);
	const updateDocBranding = useDocumentBrandingStore((s) => s.updateBranding);

	const initialConfig = useMemo<ClinicBrandingConfig>(() => {
		if (initialBranding) {
			return normalizeClinicBrandingConfig(initialBranding);
		}
		return normalizeClinicBrandingConfig({
			clinicName: docClinicName,
			clinicLegalName: docClinicLegalName,
			clinicAddress: docClinicAddress,
			clinicPhone: docClinicPhone,
			logoUrl: docLogoUrl,
			slogan: docSlogan,
			brandAccentColor: docAccentColor,
			layoutDensity:
				docLayoutDensity === "formal"
					? "executive_card"
					: docLayoutDensity === "compact"
						? "compact"
						: "spacious",
			fontFamily: docFontFamily === "serif" ? "serif_academic" : "inter_sans",
			headerStyle:
				docHeaderStyle === "minimal_clean"
					? "minimal_left"
					: docHeaderStyle === "classic_centered"
						? "centered_crest"
						: "full_banner",
			showClinicLogo: docShowLogo,
			showClinicRequisites: docShowReq,
			showQrVerification: docShowQr,
			showStamp: docShowStamp,
			customDisclaimer: docDisclaimer,
			customWatermarkText: docWatermark,
		});
	}, [
		docAccentColor,
		docClinicAddress,
		docClinicLegalName,
		docClinicName,
		docClinicPhone,
		docDisclaimer,
		docFontFamily,
		docHeaderStyle,
		docLayoutDensity,
		docLogoUrl,
		docShowLogo,
		docShowQr,
		docShowReq,
		docShowStamp,
		docSlogan,
		docWatermark,
		initialBranding,
	]);

	const [branding, setBranding] = useState<ClinicBrandingConfig>(initialConfig);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [error, setError] = useState<string | null>(null);
	const [isDark, setIsDark] = useState<boolean>(() => readDocumentDarkState());

	useEffect(() => {
		if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
		const root = document.documentElement;
		const syncTheme = () => setIsDark(readDocumentDarkState());
		syncTheme();
		const observer = new MutationObserver(syncTheme);
		observer.observe(root, { attributes: true, attributeFilter: ["class", "data-theme"] });
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		if (initialBranding) {
			setBranding(normalizeClinicBrandingConfig(initialBranding));
		}
	}, [initialBranding]);

	const syncToDocumentStore = useCallback(
		(next: ClinicBrandingConfig) => {
			updateDocBranding({
				clinicName: next.clinicName,
				clinicLegalName: next.clinicLegalName,
				clinicAddress: next.clinicAddress,
				clinicPhone: next.clinicPhone,
				logoUrl: next.logoUrl,
				slogan: next.slogan,
				brandAccentColor: next.brandAccentColor,
				layoutDensity:
					next.layoutDensity === "executive_card"
						? "formal"
						: next.layoutDensity === "compact"
							? "compact"
							: "comfortable",
				fontFamily: next.fontFamily === "serif_academic" ? "serif" : "sans",
				headerStyle:
					next.headerStyle === "minimal_left"
						? "minimal_clean"
						: next.headerStyle === "centered_crest"
							? "classic_centered"
							: "modern_split",
				showClinicLogo: next.showClinicLogo,
				showClinicRequisites: next.showClinicRequisites,
				showQrVerification: next.showQrVerification,
				showDoctorStampFrame: next.showStamp,
				customDisclaimer: next.customDisclaimer,
				customWatermarkText: next.customWatermarkText,
			});
		},
		[updateDocBranding],
	);

	const refreshBranding = useCallback(async () => {
		if (typeof window === "undefined") return;
		if (mode === "standalone") return;

		const shouldFetchStaff = mode === "staff" && hasSessionAuthHeaders();
		const orgIdClean = organizationId?.trim() || "";
		if (!shouldFetchStaff && !orgIdClean && mode !== "public") return;

		setIsLoading(true);
		setError(null);
		const controller = new AbortController();
		try {
			const res = shouldFetchStaff
				? await fetch("/api/settings/branding", {
						method: "GET",
						headers: denteClinicalReadHeaders(),
						signal: controller.signal,
					})
				: orgIdClean
					? await fetchPublicBookingClinicInfoResponseApi(orgIdClean, {
							signal: controller.signal,
						})
					: await fetch("/api/public/booking/default-clinic?allowDefault=1", {
							method: "GET",
							headers: { Accept: "application/json" },
							signal: controller.signal,
						});
			if (!res.ok) {
				setError(`Не удалось загрузить оформление клиники (${res.status})`);
				return;
			}
			const rawJson: unknown = await res.json();
			const payload = unwrapApiEnvelope(rawJson);
			if (!isPlainRecord(payload)) return;

			const brandingNode = isPlainRecord(payload.branding) ? payload.branding : payload;
			const fallbackName = readStr(payload, "name") ?? readStr(payload, "clinicName");
			const normalized = normalizeClinicBrandingConfig(brandingNode, fallbackName);
			setBranding(normalized);
			if (shouldFetchStaff) {
				syncToDocumentStore(normalized);
			}
		} catch (err: unknown) {
			clientLogger.warn("[ClinicBrandingProvider] Failed to load clinic branding", err, {
				module: "Branding",
			});
			setError("Не удалось загрузить фирменное оформление клиники");
		} finally {
			setIsLoading(false);
		}
	}, [mode, organizationId, syncToDocumentStore]);

	useEffect(() => {
		if (initialBranding) return;
		void refreshBranding();
	}, [initialBranding, refreshBranding]);

	const updateBranding = useCallback(
		async (patch: UpdateClinicBrandingPatch): Promise<ClinicBrandingConfig> => {
			const res = await fetch("/api/settings/branding", {
				method: "PATCH",
				headers: {
					...denteClinicalMutationHeaders(),
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify(patch),
			});
			if (!res.ok) {
				const errText = await readApiErrorMessage(res, "Не удалось сохранить фирменный стиль");
				throw new Error(errText);
			}
			const rawJson: unknown = await res.json();
			const payload = unwrapApiEnvelope(rawJson);
			if (!isPlainRecord(payload) || !isPlainRecord(payload.branding)) {
				throw new Error("Сервер вернул некорректный ответ при сохранении оформления.");
			}
			const normalized = normalizeClinicBrandingConfig(payload.branding);
			setBranding(normalized);
			syncToDocumentStore(normalized);
			return normalized;
		},
		[syncToDocumentStore],
	);

	const contextValue = useMemo<ClinicBrandingContextValue>(
		() => ({
			branding,
			palette: branding.palette,
			isLoading,
			error,
			refreshBranding,
			updateBranding,
		}),
		[branding, error, isLoading, refreshBranding, updateBranding],
	);

	const scopedStyle = useMemo(
		() => (scopeToContainer ? buildBrandCssVariables(branding.palette, isDark) : undefined),
		[branding.palette, isDark, scopeToContainer],
	);

	const fontClass =
		branding.fontFamily === "serif_academic"
			? "font-serif"
			: "font-sans";

	return (
		<ClinicBrandingContext.Provider value={contextValue}>
			{scopeToContainer ? (
				<div
					data-testid="clinic-branding-surface"
					data-brand-palette={branding.brandAccentColor}
					className={[fontClass, className].filter(Boolean).join(" ")}
					style={scopedStyle}
				>
					{children}
				</div>
			) : (
				children
			)}
		</ClinicBrandingContext.Provider>
	);
}

export function useOptionalClinicBranding(): ClinicBrandingContextValue | null {
	return useContext(ClinicBrandingContext);
}

export function useClinicBranding(): ClinicBrandingContextValue {
	const ctx = useContext(ClinicBrandingContext);
	if (ctx) return ctx;

	return {
		branding: DEFAULT_CLINIC_BRANDING,
		palette: DEFAULT_CLINIC_BRANDING.palette,
		isLoading: false,
		error: null,
		refreshBranding: async () => {},
		updateBranding: async () => DEFAULT_CLINIC_BRANDING,
	};
}
