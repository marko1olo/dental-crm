import React, {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useSyncExternalStore,
} from "react";
import type { FormatToothDisplayOptions } from "@dental/shared/dental";
import type { IcuParams, ToothNotation } from "@dental/shared/intl";
import { onClinicEvent } from "../lib/clinicEventBus";
import { clientLogger } from "../services/logging/clientLogger";
import { selectActiveBranchId, useClinicShellStore } from "../store/useClinicShellStore";
import "./rtlLogical.css";
import {
	type ClinicI18nState,
	type ClinicI18nStore,
	defaultClinicI18nStore,
	formatToothForUi,
	parseToothInputToFdi,
} from "./i18nStore";
import {
	clearCachedClinicLocaleSnapshot,
	hasRealLocaleAuthToken,
	hydrateClinicLocaleFromServer,
	readCachedClinicLocalePatch,
	resolveCurrentLocaleAuthScope,
} from "./localePersistence";
import type { I18nKey, I18nNamespace, SupportedUiLocale } from "./types";

export interface ClinicLocaleContextValue extends ClinicI18nState {
	readonly store: ClinicI18nStore;
	readonly setStaffUiLocale: ClinicI18nStore["setStaffUiLocale"];
	readonly setPatientPreferredLocale: ClinicI18nStore["setPatientPreferredLocale"];
	readonly setClinicDefaultLocale: ClinicI18nStore["setClinicDefaultLocale"];
	readonly setToothNotation: ClinicI18nStore["setToothNotation"];
	readonly setCurrencyCode: ClinicI18nStore["setCurrencyCode"];
	readonly setPatientCurrencyCode: ClinicI18nStore["setPatientCurrencyCode"];
	readonly setClinicTimeZone: ClinicI18nStore["setClinicTimeZone"];
	readonly setTimeFormatStyle: ClinicI18nStore["setTimeFormatStyle"];
	readonly setDateFormatStyle: ClinicI18nStore["setDateFormatStyle"];
	readonly setNameOrderStyle: ClinicI18nStore["setNameOrderStyle"];
	readonly applyCountryCompliancePreset: ClinicI18nStore["applyCountryCompliancePreset"];
	readonly isLocaleLoaded: ClinicI18nStore["isLocaleLoaded"];
	readonly t: ClinicI18nStore["t"];
	readonly tPatient: ClinicI18nStore["tPatient"];
	readonly formatMoney: ClinicI18nStore["formatMoney"];
	readonly formatDate: ClinicI18nStore["formatDate"];
	readonly formatTime: ClinicI18nStore["formatTime"];
	readonly formatDateTime: ClinicI18nStore["formatDateTime"];
	readonly formatPersonName: ClinicI18nStore["formatPersonName"];
	readonly formatPhone: ClinicI18nStore["formatPhone"];
	readonly formatTooth: ClinicI18nStore["formatTooth"];
	readonly parseTooth: ClinicI18nStore["parseTooth"];
	readonly getWeekStartDay: ClinicI18nStore["getWeekStartDay"];
}

const ClinicLocaleContext = createContext<ClinicLocaleContextValue | null>(null);

export interface ClinicLocaleProviderProps {
	readonly children: React.ReactNode;
	readonly store?: ClinicI18nStore | undefined;
	readonly syncDocumentDir?: boolean | undefined;
	readonly hydrateFromServer?: boolean | undefined;
}

/**
 * Dual-contour localization provider (staffUiLocale vs patientPreferredLocale),
 * lazy chunk preloader, PG18 SettingsV2 hydrator (boot + branch/staff switch),
 * RTL <html dir> manager, and tooth notation context.
 */
export const ClinicLocaleProvider: React.FC<ClinicLocaleProviderProps> = ({
	children,
	store,
	syncDocumentDir = true,
	hydrateFromServer = false,
}) => {
	const activeStore = store ?? defaultClinicI18nStore;
	const activeBranchId = useClinicShellStore(selectActiveBranchId);
	const snapshot = useSyncExternalStore(
		activeStore.subscribe,
		activeStore.getSnapshot,
		activeStore.getSnapshot,
	);

	useEffect(() => {
		if (!hydrateFromServer) return;

		let controller: AbortController | null = null;
		const runHydration = (branchOverride?: string | null) => {
			controller?.abort();
			if (!hasRealLocaleAuthToken()) {
				clearCachedClinicLocaleSnapshot();
				activeStore.resetToDefaults();
				return;
			}
			const scope = resolveCurrentLocaleAuthScope({
				branchId: branchOverride !== undefined ? branchOverride : activeBranchId,
			});
			const cachedPatch = readCachedClinicLocalePatch(scope);
			if (cachedPatch) {
				void activeStore.hydrateLocalizationState(cachedPatch).catch((err: unknown) => {
					clientLogger.warn(
						"[i18n/ClinicLocaleProvider] Failed to apply cached locale snapshot",
						err,
						{ module: "i18n" },
					);
				});
			}

			controller = new AbortController();
			const activeController = controller;
			void hydrateClinicLocaleFromServer({
				store: activeStore,
				organizationId: scope.organizationId,
				branchId: scope.branchId,
				userId: scope.userId,
				signal: activeController.signal,
			}).catch((err: unknown) => {
				if (
					activeController.signal.aborted ||
					(err instanceof DOMException && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn(
					"[i18n/ClinicLocaleProvider] Failed to hydrate clinic locale from PG18 SettingsV2",
					err,
					{ module: "i18n" },
				);
			});
		};

		runHydration();

		const offBranch = onClinicEvent("branch:changed", (payload) => {
			const nextBranch =
				typeof payload === "object" &&
				payload !== null &&
				"branchId" in payload &&
				typeof payload.branchId === "string"
					? payload.branchId
					: null;
			clearCachedClinicLocaleSnapshot();
			runHydration(nextBranch === "all" ? null : nextBranch);
		});
		const offStaff = onClinicEvent("staff:switched", () => {
			clearCachedClinicLocaleSnapshot();
			runHydration();
		});
		const offAuth = onClinicEvent("auth:changed", () => {
			clearCachedClinicLocaleSnapshot();
			runHydration();
		});

		return () => {
			controller?.abort();
			offBranch();
			offStaff();
			offAuth();
		};
	}, [hydrateFromServer, activeStore, activeBranchId]);

	useEffect(() => {
		if (!syncDocumentDir || typeof document === "undefined") return;
		const root = document.documentElement;
		root.setAttribute("dir", snapshot.direction);
		root.setAttribute("lang", snapshot.staffUiLocale);
		root.setAttribute("data-locale", snapshot.staffUiLocale);
		root.setAttribute("data-tooth-notation", snapshot.toothNotation);
	}, [
		syncDocumentDir,
		snapshot.direction,
		snapshot.staffUiLocale,
		snapshot.toothNotation,
	]);

	useEffect(() => {
		if (!activeStore.isLocaleLoaded(snapshot.staffUiLocale)) {
			void activeStore.preloadLocale(snapshot.staffUiLocale).catch((err: unknown) => {
				clientLogger.warn(
					`[i18n/ClinicLocaleProvider] Failed to preload staff locale "${snapshot.staffUiLocale}"`,
					err instanceof Error ? err.message : String(err),
					{ module: "i18n" },
				);
			});
		}
		if (!activeStore.isLocaleLoaded(snapshot.patientPreferredLocale)) {
			void activeStore.preloadLocale(snapshot.patientPreferredLocale).catch((err: unknown) => {
				clientLogger.warn(
					`[i18n/ClinicLocaleProvider] Failed to preload patient locale "${snapshot.patientPreferredLocale}"`,
					err instanceof Error ? err.message : String(err),
					{ module: "i18n" },
				);
			});
		}
		if (!activeStore.isLocaleLoaded("ru-RU")) {
			void activeStore.preloadLocale("ru-RU").catch((err: unknown) => {
				clientLogger.warn(
					"[i18n/ClinicLocaleProvider] Failed to preload fallback ru-RU locale",
					err instanceof Error ? err.message : String(err),
					{ module: "i18n" },
				);
			});
		}
	}, [activeStore, snapshot.staffUiLocale, snapshot.patientPreferredLocale]);

	const boundT = useCallback<ClinicI18nStore["t"]>(
		(key, params, overrideLocale) => activeStore.t(key, params, overrideLocale),
		[activeStore, snapshot.staffUiLocale, snapshot.version],
	);

	const boundTPatient = useCallback<ClinicI18nStore["tPatient"]>(
		(key, params) => activeStore.tPatient(key, params),
		[activeStore, snapshot.patientPreferredLocale, snapshot.version],
	);

	const value = useMemo<ClinicLocaleContextValue>(
		() => ({
			...snapshot,
			store: activeStore,
			setStaffUiLocale: activeStore.setStaffUiLocale,
			setPatientPreferredLocale: activeStore.setPatientPreferredLocale,
			setClinicDefaultLocale: activeStore.setClinicDefaultLocale,
			setToothNotation: activeStore.setToothNotation,
			setCurrencyCode: activeStore.setCurrencyCode,
			setPatientCurrencyCode: activeStore.setPatientCurrencyCode,
			setClinicTimeZone: activeStore.setClinicTimeZone,
			setTimeFormatStyle: activeStore.setTimeFormatStyle,
			setDateFormatStyle: activeStore.setDateFormatStyle,
			setNameOrderStyle: activeStore.setNameOrderStyle,
			applyCountryCompliancePreset: activeStore.applyCountryCompliancePreset,
			isLocaleLoaded: activeStore.isLocaleLoaded,
			t: boundT,
			tPatient: boundTPatient,
			formatMoney: activeStore.formatMoney,
			formatDate: activeStore.formatDate,
			formatTime: activeStore.formatTime,
			formatDateTime: activeStore.formatDateTime,
			formatPersonName: activeStore.formatPersonName,
			formatPhone: activeStore.formatPhone,
			formatTooth: activeStore.formatTooth,
			parseTooth: activeStore.parseTooth,
			getWeekStartDay: activeStore.getWeekStartDay,
		}),
		[snapshot, activeStore, boundT, boundTPatient],
	);

	return (
		<ClinicLocaleContext.Provider value={value}>
			{children}
		</ClinicLocaleContext.Provider>
	);
};

export function useClinicLocale(): ClinicLocaleContextValue {
	const ctx = useContext(ClinicLocaleContext);
	const fallbackSnapshot = useSyncExternalStore(
		defaultClinicI18nStore.subscribe,
		defaultClinicI18nStore.getSnapshot,
		defaultClinicI18nStore.getSnapshot,
	);
	const fallbackT = useCallback<ClinicI18nStore["t"]>(
		(key, params, overrideLocale) => defaultClinicI18nStore.t(key, params, overrideLocale),
		[fallbackSnapshot.staffUiLocale, fallbackSnapshot.version],
	);
	const fallbackTPatient = useCallback<ClinicI18nStore["tPatient"]>(
		(key, params) => defaultClinicI18nStore.tPatient(key, params),
		[fallbackSnapshot.patientPreferredLocale, fallbackSnapshot.version],
	);
	return useMemo(() => {
		if (ctx) return ctx;
		return {
			...fallbackSnapshot,
			store: defaultClinicI18nStore,
			setStaffUiLocale: defaultClinicI18nStore.setStaffUiLocale,
			setPatientPreferredLocale: defaultClinicI18nStore.setPatientPreferredLocale,
			setClinicDefaultLocale: defaultClinicI18nStore.setClinicDefaultLocale,
			setToothNotation: defaultClinicI18nStore.setToothNotation,
			setCurrencyCode: defaultClinicI18nStore.setCurrencyCode,
			setPatientCurrencyCode: defaultClinicI18nStore.setPatientCurrencyCode,
			setClinicTimeZone: defaultClinicI18nStore.setClinicTimeZone,
			setTimeFormatStyle: defaultClinicI18nStore.setTimeFormatStyle,
			setDateFormatStyle: defaultClinicI18nStore.setDateFormatStyle,
			setNameOrderStyle: defaultClinicI18nStore.setNameOrderStyle,
			applyCountryCompliancePreset: defaultClinicI18nStore.applyCountryCompliancePreset,
			isLocaleLoaded: defaultClinicI18nStore.isLocaleLoaded,
			t: fallbackT,
			tPatient: fallbackTPatient,
			formatMoney: defaultClinicI18nStore.formatMoney,
			formatDate: defaultClinicI18nStore.formatDate,
			formatTime: defaultClinicI18nStore.formatTime,
			formatDateTime: defaultClinicI18nStore.formatDateTime,
			formatPersonName: defaultClinicI18nStore.formatPersonName,
			formatPhone: defaultClinicI18nStore.formatPhone,
			formatTooth: defaultClinicI18nStore.formatTooth,
			parseTooth: defaultClinicI18nStore.parseTooth,
			getWeekStartDay: defaultClinicI18nStore.getWeekStartDay,
		};
	}, [ctx, fallbackSnapshot, fallbackT, fallbackTPatient]);
}

export function useTranslation(_namespace?: I18nNamespace): {
	readonly t: (
		key: I18nKey,
		params?: IcuParams,
		overrideLocale?: SupportedUiLocale,
	) => string;
	readonly tPatient: (key: I18nKey, params?: IcuParams) => string;
	readonly locale: SupportedUiLocale;
	readonly patientLocale: SupportedUiLocale;
	readonly direction: "ltr" | "rtl";
	readonly isRtl: boolean;
} {
	const ctx = useClinicLocale();
	return useMemo(
		() => ({
			t: ctx.t,
			tPatient: ctx.tPatient,
			locale: ctx.staffUiLocale,
			patientLocale: ctx.patientPreferredLocale,
			direction: ctx.direction,
			isRtl: ctx.isRtl,
		}),
		[
			ctx.t,
			ctx.tPatient,
			ctx.staffUiLocale,
			ctx.patientPreferredLocale,
			ctx.direction,
			ctx.isRtl,
		],
	);
}

export function useToothNotation(): {
	readonly notation: ToothNotation;
	readonly setNotation: (notation: ToothNotation) => void;
	readonly formatTooth: (
		fdi: number | string,
		options?: FormatToothDisplayOptions,
	) => string;
	readonly parseTooth: (input: string | number) => number | null;
} {
	const ctx = useClinicLocale();
	return useMemo(
		() => ({
			notation: ctx.toothNotation,
			setNotation: ctx.setToothNotation,
			formatTooth: (fdi, options) => formatToothForUi(fdi, ctx.toothNotation, options),
			parseTooth: (input) => parseToothInputToFdi(input, ctx.toothNotation),
		}),
		[ctx.toothNotation, ctx.setToothNotation],
	);
}

export interface ClinicalLtrBoundaryProps extends React.HTMLAttributes<HTMLDivElement> {
	readonly children: React.ReactNode;
}

/**
 * Protects anatomical dental surfaces (Wheeler 2.5D odontogram, radiographs, CBCT)
 * from horizontal mirroring when the surrounding UI shell is in RTL (`ar`/`he`).
 */
export const ClinicalLtrBoundary: React.FC<ClinicalLtrBoundaryProps> = ({
	children,
	className = "",
	...rest
}) => (
	<div
		dir="ltr"
		data-clinical-ltr="true"
		className={["dente-clinical-ltr min-w-0", className].filter(Boolean).join(" ")}
		{...rest}
	>
		{children}
	</div>
);
