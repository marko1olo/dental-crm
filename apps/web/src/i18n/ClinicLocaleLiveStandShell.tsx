import React, { useLayoutEffect, useMemo, useState } from "react";
import { Calendar, CreditCard, FileText, Globe, Settings, Stethoscope, Users } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteMoney,
} from "../components/ui";
import { applyThemeToRoot, resolveTheme } from "../lib/themeClasses";
import {
	ClinicLocaleProvider,
	useClinicLocale,
} from "./ClinicLocaleContext";
import { ClinicLocaleSwitcherPanel } from "./ClinicLocaleSwitcherPanel";
import {
	LocalizedDentalChartPreview,
	type SampleToothCondition,
} from "./LocalizedDentalChartPreview";
import type { ClinicI18nStore } from "./i18nStore";
import type { I18nKey } from "./types";

const SAMPLE_TOOTH_CONDITIONS: Readonly<Record<number, SampleToothCondition>> = {
	16: "caries",
	21: "filling",
	36: "implant",
	46: "crown",
};

interface NavItemDef {
	readonly id: string;
	readonly key: I18nKey;
	readonly icon: React.ReactNode;
}

const STAND_NAV_ITEMS: readonly NavItemDef[] = [
	{ id: "schedule", key: "nav.schedule", icon: <Calendar className="w-4 h-4" /> },
	{ id: "patients", key: "nav.patients", icon: <Users className="w-4 h-4" /> },
	{ id: "clinical", key: "nav.clinical", icon: <Stethoscope className="w-4 h-4" /> },
	{ id: "billing", key: "nav.billing", icon: <CreditCard className="w-4 h-4" /> },
	{ id: "portal", key: "nav.portal", icon: <FileText className="w-4 h-4" /> },
	{ id: "settings", key: "nav.settings", icon: <Settings className="w-4 h-4" /> },
];

export interface ClinicLocaleLiveStandInnerProps {
	readonly isDark?: boolean | undefined;
}

const NOTATION_BADGE_LABEL: Readonly<Record<string, string>> = {
	fdi: "FDI",
	universal: "Universal",
	palmer: "Palmer",
};

const ClinicLocaleLiveStandInner: React.FC<ClinicLocaleLiveStandInnerProps> = () => {
	const {
		staffUiLocale,
		direction,
		currencyCode,
		toothNotation,
		t,
		formatTooth,
	} = useClinicLocale();
	const [activeNav, setActiveNav] = useState("settings");
	const [selectedTeeth, setSelectedTeeth] = useState<number[]>([16, 36]);

	const activeTeethSummary = useMemo(
		() => selectedTeeth.map((fdi) => formatTooth(fdi)).join(", "),
		[selectedTeeth, formatTooth],
	);

	const toothLabelPrefix = useMemo(() => {
		const token = "__TOOTH_LIST__";
		return t("clinical.toothLabel", { toothLabel: token }).split(token);
	}, [t]);

	return (
		<div
			dir={direction}
			data-testid="i18n-live-stand-shell"
			className="min-h-screen w-full bg-[var(--bg)] text-[var(--ink)] flex flex-col md:flex-row min-w-0"
		>
			<aside className="dente-logical-sidebar hidden md:flex md:w-60 shrink-0 flex-col gap-2 py-4 bg-[var(--side-bg)]">
				<div className="px-3 py-2 flex items-center justify-between gap-2">
					<span className="text-base font-bold tracking-tight text-[var(--ink)]">
						{t("common.appName")}
					</span>
					<DenteBadge tone="accent" icon={<Globe className="w-3 h-3" />}>
						{staffUiLocale}
					</DenteBadge>
				</div>
				<nav className="flex flex-col gap-1" aria-label={t("nav.settings")}>
					{STAND_NAV_ITEMS.map((item) => (
						<DenteButton
							key={item.id}
							variant={activeNav === item.id ? "secondary" : "ghost"}
							size="md"
							leftIcon={item.icon}
							fullWidth
							onClick={() => setActiveNav(item.id)}
							className="justify-start"
						>
							{t(item.key)}
						</DenteButton>
					))}
				</nav>
			</aside>

			<div className="flex-1 min-w-0 flex flex-col">
				<header className="h-14 px-4 md:px-6 border-b border-[var(--line)] bg-[var(--header-glass)] flex items-center justify-between gap-3 shrink-0">
					<div className="flex items-center gap-2 min-w-0">
						<h1 className="m-0 text-base md:text-xl font-semibold text-[var(--ink)] truncate">
							{t("nav.clinical")}
						</h1>
						<DenteBadge tone="info">
							{NOTATION_BADGE_LABEL[toothNotation] ?? toothNotation}
						</DenteBadge>
					</div>
					<div className="flex items-center gap-3 shrink-0">
						<DenteMoney
							kopecks={currencyCode === "KWD" ? 245250n : 245000n}
							currencyCode={currencyCode}
							locale={staffUiLocale}
							size="sm"
						/>
						<span className="hidden sm:inline text-xs text-[var(--ink-muted)]">
							{t("common.dictationReady")}
						</span>
					</div>
				</header>

				<main className="flex-1 p-4 md:p-6 flex flex-col gap-4 min-w-0">
					<ClinicLocaleSwitcherPanel />

					<DenteCard
						title={t("clinical.odontogramTitle")}
						subtitle={
							<span>
								{toothLabelPrefix[0] ?? ""}
								<bdo dir="ltr" className="dente-bidi-ltr inline-block">
									{activeTeethSummary || "—"}
								</bdo>
								{toothLabelPrefix[1] ?? ""}
							</span>
						}
						headerActions={
							<DenteBadge tone="success">
								{t("settings.rtlProtectionBadge")}
							</DenteBadge>
						}
					>
						<LocalizedDentalChartPreview
							conditions={SAMPLE_TOOTH_CONDITIONS}
							selectedTeeth={selectedTeeth}
							onToggleTooth={(num) => {
								setSelectedTeeth((prev) =>
									prev.includes(num)
										? prev.filter((item) => item !== num)
										: [...prev, num],
								);
							}}
						/>
					</DenteCard>
				</main>
			</div>
		</div>
	);
};

export interface ClinicLocaleLiveStandShellProps {
	readonly store?: ClinicI18nStore | undefined;
	readonly themeMode?: "light" | "dark" | undefined;
}

/**
 * Full CRM shell live stand used by Playwright browser X-Ray verification
 * inside Vite with real `styles/index.css` and `WheelerToothArch`.
 */
export const ClinicLocaleLiveStandShell: React.FC<ClinicLocaleLiveStandShellProps> = ({
	store,
	themeMode = "light",
}) => {
	useLayoutEffect(() => {
		if (typeof document === "undefined") return;
		applyThemeToRoot(
			document.documentElement,
			resolveTheme(themeMode, themeMode === "dark", {
				isAccessibilityMode: false,
				a11yFontSize: "normal",
			}),
		);
	}, [themeMode]);

	return (
		<ClinicLocaleProvider store={store}>
			<ClinicLocaleLiveStandInner isDark={themeMode === "dark"} />
		</ClinicLocaleProvider>
	);
};
