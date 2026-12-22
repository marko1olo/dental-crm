import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dashboard } from "@dental/shared";
import { navigateClinicHash, subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { settingsTabFromHash, viewFromHash } from "../../../utils/routeUtils";
import type { AppView, SettingsTab } from "../../../utils/routeUtils";
import type { AppLogicNavigationSyncState } from "./appLogicStateTypes";

export interface UseAppNavigationSyncProps {
	dashboard?: Dashboard | null | undefined;
	currentView: AppView;
	setCurrentView: (view: AppView | ((prev: AppView) => AppView)) => void;
	setSettingsTab?: (tab: SettingsTab | string | ((prev: string) => string)) => void;
}

/**
 * Синхронизация глубоких ссылок роутинга (deep-links), хешей URL и истории браузера.
 * Предотвращает рассинхрон между вкладками и кнопками браузера Вперёд/Назад.
 */
export function useAppNavigationSync({
	currentView,
	setCurrentView,
	setSettingsTab,
}: UseAppNavigationSyncProps): AppLogicNavigationSyncState {
	const [currentHash, setCurrentHash] = useState<string>(() => {
		return typeof window !== "undefined" ? window.location.hash : "";
	});

	const syncViewFromHash = useCallback(
		(hash: string) => {
			const resolved = viewFromHash(hash);
			if (resolved) {
				setCurrentView(resolved);
				if (resolved === "settings" && setSettingsTab) {
					setSettingsTab(settingsTabFromHash(hash));
				}
			}
		},
		[setCurrentView, setSettingsTab],
	);

	useEffect(() => {
		return subscribeClinicHashRoute(
			({ hash }) => {
				setCurrentHash(hash);
				if (hash) {
					syncViewFromHash(hash);
				}
			},
			{ immediate: true },
		);
	}, [syncViewFromHash]);

	const navigateWithDeepLink = useCallback(
		(view: AppView, tab?: SettingsTab | string) => {
			setCurrentView(view);
			if (tab && setSettingsTab) {
				setSettingsTab(tab);
			}
			navigateClinicHash({
				view,
				subTab: tab,
				preserveParams: true,
			});
		},
		[setCurrentView, setSettingsTab],
	);

	return useMemo(
		() => ({
			currentHash,
			syncViewFromHash,
			navigateWithDeepLink,
		}),
		[currentHash, syncViewFromHash, navigateWithDeepLink],
	);
}
