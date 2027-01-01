import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchPublicBookingConfigApi } from "../../../services/portalApi";
import type { ToothComplaint } from "./TelegramInteractiveToothPicker";
import type { FamilyMember } from "./TelegramMiniAppTopHeader";
import type { TelegramTab } from "./TelegramMiniAppView";
import {
	applyTelegramThemeParams,
	getTelegramWebAppInstance,
	isTelegramRecord,
	normalizeTelegramBotUsername,
	syncTelegramBackButton,
	syncTelegramMainButton,
} from "./telegramBotLink";

const VALID_TELEGRAM_TABS: ReadonlySet<string> = new Set([
	"teeth",
	"odontogram",
	"booking",
	"emr",
	"cabinet",
	"appointments",
	"imaging",
	"tax",
	"finance",
]);

function isTelegramTab(value: string | null): value is TelegramTab {
	return value !== null && VALID_TELEGRAM_TABS.has(value);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function getTelegramWebApp(): Record<string, unknown> | undefined {
	if (typeof window === "undefined") return undefined;
	const tg: unknown = Reflect.get(window, "Telegram");
	if (!isObjectRecord(tg)) return undefined;
	const webApp: unknown = tg.WebApp;
	return isObjectRecord(webApp) ? webApp : undefined;
}

export interface UseTelegramMiniAppStateOptions {
	organizationId?: string | null | undefined;
	initialComplaints?: ToothComplaint[] | undefined;
	initialPatientName?: string | undefined;
	initialFamilyMembers?: readonly FamilyMember[] | undefined;
	initialBonusPoints?: number | undefined;
	telegramBotUsername?: string | null | undefined;
}

export function useTelegramMiniAppState(initialTab?: TelegramTab, options?: UseTelegramMiniAppStateOptions) {
	const searchParams = useMemo(() => {
		if (typeof window === "undefined") return null;
		const hashQuery = window.location.hash.includes("?") ? window.location.hash.split("?")[1] : "";
		const searchStr = window.location.search ? window.location.search.replace(/^\?/, "") : "";
		const combined = [searchStr, hashQuery].filter(Boolean).join("&");
		return new URLSearchParams(combined);
	}, []);

	const rawTabParam = searchParams?.get("tab") ?? null;
	const urlTab: TelegramTab | null = isTelegramTab(rawTabParam) ? rawTabParam : null;
	const isTaxSheetRequested = searchParams?.get("taxSheet") === "1" || searchParams?.get("taxSheet") === "true";
	const [activeTab, setActiveTabState] = useState<TelegramTab>(urlTab ?? initialTab ?? "cabinet");
	const tabHistoryRef = useRef<TelegramTab[]>([]);
	const setActiveTab = useCallback((nextTab: TelegramTab) => {
		setActiveTabState((prev) => {
			if (prev === nextTab) return prev;
			tabHistoryRef.current = [...tabHistoryRef.current.slice(-19), prev];
			return nextTab;
		});
	}, []);
	const goBack = useCallback(() => {
		const history = tabHistoryRef.current;
		if (history.length > 0) {
			const previousTab = history[history.length - 1];
			tabHistoryRef.current = history.slice(0, -1);
			if (previousTab) {
				setActiveTabState(previousTab);
				return;
			}
		}
		setActiveTabState(initialTab ?? "cabinet");
	}, [initialTab]);

	const [toothComplaints, setToothComplaints] = useState<ToothComplaint[]>(() => options?.initialComplaints ?? []);
	const [patientName, setPatientName] = useState<string>(() => options?.initialPatientName ?? "");
	const [clinicName, setClinicName] = useState<string>("Стоматологическая клиника");
	const [telegramBotUsername, setTelegramBotUsername] = useState<string | null>(() =>
		normalizeTelegramBotUsername(options?.telegramBotUsername ?? searchParams?.get("bot")),
	);
	const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>(() => (options?.initialFamilyMembers ? [...options.initialFamilyMembers] : []));
	const [bonusPoints, setBonusPoints] = useState<number>(() => options?.initialBonusPoints ?? 0);
	const [activeFamilyMemberId, setActiveFamilyMemberId] = useState<string>("self");
	const [npsScore, setNpsScore] = useState<number | null>(null);
	const [npsSubmitted, setNpsSubmitted] = useState<boolean>(false);

	useEffect(() => {
		const normalized = normalizeTelegramBotUsername(options?.telegramBotUsername);
		if (normalized) {
			setTelegramBotUsername(normalized);
		}
	}, [options?.telegramBotUsername]);

	useEffect(() => {
		const tg = getTelegramWebAppInstance();
		if (!tg) return;
		if (typeof tg.ready === "function") {
			Reflect.apply(tg.ready, tg, []);
		}
		if (typeof tg.expand === "function") {
			Reflect.apply(tg.expand, tg, []);
		}
		if (isTelegramRecord(tg.initDataUnsafe) && isTelegramRecord(tg.initDataUnsafe.user)) {
			const firstName = tg.initDataUnsafe.user.first_name;
			if (typeof firstName === "string" && firstName.length > 0) {
				setPatientName(firstName);
			}
		}
		const cleanupTheme = applyTelegramThemeParams(tg);
		const onThemeChanged = () => {
			applyTelegramThemeParams(tg);
		};
		if (typeof tg.onEvent === "function") {
			Reflect.apply(tg.onEvent, tg, ["themeChanged", onThemeChanged]);
		}
		return () => {
			if (typeof tg.offEvent === "function") {
				Reflect.apply(tg.offEvent, tg, ["themeChanged", onThemeChanged]);
			}
			cleanupTheme();
		};
	}, []);

	useEffect(() => {
		const orgId = options?.organizationId;
		if (!orgId) return;
		let cancelled = false;
		void fetchPublicBookingConfigApi(orgId)
			.then((raw: unknown) => {
				if (cancelled || !isTelegramRecord(raw)) return;
				const clinic = isTelegramRecord(raw.clinic) ? raw.clinic : raw;
				if (typeof clinic.name === "string" && clinic.name.trim()) {
					setClinicName(clinic.name.trim());
				}
				const botCandidate =
					typeof clinic.telegramBotUsername === "string"
						? clinic.telegramBotUsername
						: typeof clinic.botUsername === "string"
							? clinic.botUsername
							: null;
				const normalizedBot = normalizeTelegramBotUsername(botCandidate);
				if (normalizedBot) {
					setTelegramBotUsername(normalizedBot);
				}
			})
			.catch((err) => {
				clientLogger.debug("[useTelegramMiniAppState] Public clinic config unavailable:", err);
			});
		return () => {
			cancelled = true;
		};
	}, [options?.organizationId]);

	useEffect(() => {
		const tg = getTelegramWebAppInstance();
		const canGoBack = tabHistoryRef.current.length > 0 || (activeTab !== "cabinet" && activeTab !== "odontogram");
		return syncTelegramBackButton(tg, canGoBack, goBack);
	}, [activeTab, goBack]);

	useEffect(() => {
		const tg = getTelegramWebAppInstance();
		const showBookingCta = activeTab === "odontogram" && toothComplaints.length > 0;
		const onMain = () => setActiveTab("booking");
		return syncTelegramMainButton(tg, {
			visible: showBookingCta,
			text: `Перейти к записи (${toothComplaints.length})`,
			onClick: onMain,
		});
	}, [activeTab, toothComplaints.length]);

	const triggerHaptic = useCallback((style: "light" | "medium" | "heavy" = "light") => {
		try {
			const tg = getTelegramWebAppInstance();
			if (tg && isObjectRecord(tg.HapticFeedback) && typeof tg.HapticFeedback.impactOccurred === "function") {
				Reflect.apply(tg.HapticFeedback.impactOccurred, tg.HapticFeedback, [style]);
			}
		} catch (err) {
			clientLogger.warn("[useTelegramMiniAppState] Haptic feedback unavailable:", err);
		}
	}, []);

	return {
		activeTab,
		setActiveTab,
		goBack,
		isTaxSheetRequested,
		toothComplaints,
		setToothComplaints,
		patientName,
		setPatientName,
		clinicName,
		telegramBotUsername,
		familyMembers,
		setFamilyMembers,
		bonusPoints,
		setBonusPoints,
		activeFamilyMemberId,
		setActiveFamilyMemberId,
		npsScore,
		setNpsScore,
		npsSubmitted,
		setNpsSubmitted,
		triggerHaptic,
	};
}
