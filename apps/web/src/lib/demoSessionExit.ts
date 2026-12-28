/**
 * apps/web/src/lib/demoSessionExit.ts
 *
 * Единый реактивный SSOT выхода из демо-режима и перехода к регистрации (без reload / location.href).
 * Вынесено в leaf-модуль, чтобы TopBarNotices и DemoModeBanner не образовывали циклический импорт.
 */

import { disableDemoShowcaseMode } from "./demoMode";
import { clearOfflineClinicCaches } from "../services/offline/offlineStorage";
import { purgePatientClinicalCacheFromIdb } from "../services/offline/storage/idbClinicalCache";
import { clientLogger } from "../services/logging/clientLogger";
import { clearCachedAuthTokens, syncAuthTokensFromStorage } from "./apiAuthFetch";
import { setApiCacheScope } from "./apiCache/index";
import { resetRoleScopedClientState } from "./chairsideSessionBarrier";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_PRIVACY_SHIELD_LOCKED_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
} from "./safeLocalStorage";
import { navigateClinicHash } from "../router/hashRouteBus";

export interface ClearDemoSessionDeps {
	readonly disableDemo?: (() => void) | undefined;
	readonly clearOfflineCaches?: (() => void) | undefined;
	readonly purgeIdbPhi?: (() => Promise<number>) | undefined;
	readonly removeStorageKey?: ((key: string) => void) | undefined;
	readonly resetClientState?: (() => Promise<void>) | undefined;
	readonly syncTokens?: (() => void) | undefined;
	readonly stripDemoUrlParams?: ((targetHash: string) => void) | undefined;
	readonly navigateHash?: ((hash: string) => void) | undefined;
	readonly dispatchAuthUpdated?: (() => void) | undefined;
	readonly logWarn?: ((message: string, err: unknown) => void) | undefined;
	readonly preserveRestoredLiveTokens?: boolean | undefined;
}

function defaultStripDemoUrlParams(): void {
	if (typeof window === "undefined" || !window.history || typeof window.history.replaceState !== "function") {
		return;
	}
	const pathname = window.location?.pathname || "/";
	const searchParams = new URLSearchParams(window.location?.search || "");
	if (!searchParams.has("demo") && !searchParams.has("showcase")) {
		return;
	}
	searchParams.delete("demo");
	searchParams.delete("showcase");
	const nextSearch = searchParams.toString();
	const currentHash = window.location?.hash || "";
	const nextUrl = `${pathname}${nextSearch ? `?${nextSearch}` : ""}${currentHash}`;
	window.history.replaceState(null, "", nextUrl);
}

async function defaultResetDemoClientState(): Promise<void> {
	clearCachedAuthTokens();
	setApiCacheScope(null);
	await resetRoleScopedClientState({
		nextRole: "assistant",
		resetSelectedPatient: true,
		navigate: () => {},
	});
}

let activeClearDemoPromise: Promise<void> | null = null;

async function runClearDemoSession(
	redirectUrl?: string,
	deps?: ClearDemoSessionDeps,
): Promise<void> {
	const preserveLiveTokens = Boolean(deps?.preserveRestoredLiveTokens);
	(deps?.disableDemo ?? disableDemoShowcaseMode)();
	(deps?.clearOfflineCaches ?? clearOfflineClinicCaches)();
	const removeKey = deps?.removeStorageKey ?? safeLocalStorageRemoveItem;
	if (!preserveLiveTokens) {
		removeKey(DENTE_CLINIC_TOKEN_KEY);
		removeKey(DENTE_STAFF_TOKEN_KEY);
	}
	removeKey(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
	removeKey("dente_session_locked");
	removeKey("dente_demo_active_role");
	try {
		await (deps?.purgeIdbPhi ?? purgePatientClinicalCacheFromIdb)();
	} catch (err: unknown) {
		const logWarn =
			deps?.logWarn ??
			((message: string, error: unknown) => {
				clientLogger.warn(message, error);
			});
		logWarn("[TopBarNotices] Failed to purge IDB clinical cache on demo exit:", err);
	}
	if (preserveLiveTokens) {
		(deps?.syncTokens ?? syncAuthTokensFromStorage)();
	} else {
		await (deps?.resetClientState ?? defaultResetDemoClientState)();
	}
	const targetHash = redirectUrl ?? (preserveLiveTokens ? "" : "#/auth/login");
	(deps?.stripDemoUrlParams ?? defaultStripDemoUrlParams)(targetHash);
	if (targetHash) {
		(deps?.navigateHash ?? ((hash: string) => {
			navigateClinicHash(hash, { replace: true });
		}))(targetHash);
	}
	(deps?.dispatchAuthUpdated ?? (() => {
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
	}))();
}

export async function executeClearDemoSession(
	redirectUrl?: string,
	deps?: ClearDemoSessionDeps,
): Promise<void> {
	if (activeClearDemoPromise) {
		return activeClearDemoPromise;
	}
	const run = runClearDemoSession(redirectUrl, deps);
	activeClearDemoPromise = run;
	try {
		await run;
	} finally {
		if (activeClearDemoPromise === run) {
			activeClearDemoPromise = null;
		}
	}
}
