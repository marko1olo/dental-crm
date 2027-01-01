/**
 * apps/web/src/router/hashRouteBus.ts
 *
 * Единая каноническая шина подписки и кодек навигации по URL/Hash DENTE CRM (SSOT, Wave W69 / S2-01).
 *
 * Гарантирует:
 * - Ровно 1 ref-counted слушатель `window.addEventListener("hashchange" | "popstate")` на всё приложение
 * - Автоматическое снятие глобальных слушателей при уходе последнего подписчика (0 утечек)
 * - Единый разбор маршрута через `resolveClinicRoute` + `resolvedClinicRouteToAppView`
 * - Сохранение query-параметров (`patientId`, `visitId`, `subTab`, `tab`, `mode`, `demo`) при навигации
 * - Безопасную работу с историей браузера Back/Forward и SSR без `window`
 */

import type { ResolvedClinicRoute } from "@dental/shared";
import { clientLogger } from "../services/logging/clientLogger.js";
import type { AppView } from "../utils/routeUtils.js";
import {
	extractClinicRouteQueryParams,
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
} from "./routeResolver.js";

export interface ClinicHashRouteSnapshot {
	readonly pathname: string;
	readonly search: string;
	readonly hash: string;
	readonly route: ResolvedClinicRoute;
	readonly appView: AppView;
	readonly params: URLSearchParams;
}

export type ClinicHashRouteListener = (snapshot: ClinicHashRouteSnapshot) => void;

export interface SubscribeClinicHashRouteOptions {
	/** Вызвать listener синхронно сразу при подписке с текущим состоянием URL. */
	readonly immediate?: boolean | undefined;
	/** Слушать также `popstate` (по умолчанию `true` — нужно для Back/Forward). */
	readonly listenPopstate?: boolean | undefined;
}

export interface ClinicHashRouteTargetObject {
	readonly view: AppView;
	readonly subTab?: string | undefined;
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly appointmentId?: string | undefined;
	readonly date?: string | undefined;
	readonly tab?: string | undefined;
	readonly mode?: string | undefined;
	readonly demo?: string | undefined;
	readonly focus?: string | undefined;
	readonly domain?: string | undefined;
	readonly scope?: string | undefined;
	readonly params?: Readonly<Record<string, string | undefined>> | undefined;
	readonly preserveParams?: boolean | undefined;
}

export type ClinicHashNavigationTarget = string | ClinicHashRouteTargetObject;

export interface ClinicHashWindowLike {
	readonly location?:
		| {
				hash: string;
				readonly pathname?: string | undefined;
				readonly search?: string | undefined;
		  }
		| null
		| undefined;
	readonly history?:
		| {
				replaceState?: ((data: unknown, unused: string, url?: string | URL | null) => void) | undefined;
		  }
		| null
		| undefined;
}

export interface NavigateClinicHashOptions {
	/** Использовать `history.replaceState` вместо записи новой точки в историю браузера. */
	readonly replace?: boolean | undefined;
	/** Сохранять сквозные параметры (`patientId`, `visitId`, `mode`, `demo`) из текущего hash. */
	readonly preserveParams?: boolean | undefined;
	/** Явный target-window (для изолированных SSR/unit-тестов без глобального `window`). */
	readonly win?: ClinicHashWindowLike | null | undefined;
}

interface BusSubscription {
	readonly listener: ClinicHashRouteListener;
	readonly listenPopstate: boolean;
}

const PRESERVED_CROSS_VIEW_PARAMS = [
	"patientId",
	"visitId",
	"appointmentId",
	"date",
	"mode",
	"demo",
] as const;

const subscribers = new Set<BusSubscription>();
let boundWindow: Window | null = null;
let hasPopstateAttached = false;

function readSafeWindow(): Window | null {
	return typeof window !== "undefined" ? window : null;
}

/**
 * Возвращает канонический снимок текущего URL/Hash (безопасно для SSR и битых хэшей).
 */
export function getClinicHashRouteSnapshot(
	locationOverride?: {
		readonly pathname?: string | undefined;
		readonly search?: string | undefined;
		readonly hash?: string | undefined;
	},
): ClinicHashRouteSnapshot {
	const win = readSafeWindow();
	const pathname = locationOverride?.pathname ?? win?.location?.pathname ?? "/";
	const search = locationOverride?.search ?? win?.location?.search ?? "";
	const hash = locationOverride?.hash ?? win?.location?.hash ?? "";
	const route = resolveClinicRoute(search, hash);
	const appView = resolvedClinicRouteToAppView(route);
	const params = extractClinicRouteQueryParams(search, hash);

	return {
		pathname,
		search,
		hash,
		route,
		appView,
		params,
	};
}

function dispatchSnapshot(source: "hashchange" | "popstate" | "replace"): void {
	if (subscribers.size === 0) return;
	const snapshot = getClinicHashRouteSnapshot();
	const activeSubscriptions = Array.from(subscribers);
	for (const sub of activeSubscriptions) {
		if (source === "popstate" && !sub.listenPopstate) continue;
		try {
			sub.listener(snapshot);
		} catch (err: unknown) {
			clientLogger.warn("[hashRouteBus] Route listener failed", {
				source,
				hash: snapshot.hash,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
}

const handleWindowHashChange = (): void => {
	dispatchSnapshot("hashchange");
};

const handleWindowPopState = (): void => {
	dispatchSnapshot("popstate");
};

function detachWindowListeners(): void {
	if (!boundWindow) return;
	if (typeof boundWindow.removeEventListener === "function") {
		boundWindow.removeEventListener("hashchange", handleWindowHashChange);
		if (hasPopstateAttached) {
			boundWindow.removeEventListener("popstate", handleWindowPopState);
		}
	}
	boundWindow = null;
	hasPopstateAttached = false;
}

function syncWindowListeners(): void {
	const win = readSafeWindow();
	if (!win || subscribers.size === 0) {
		detachWindowListeners();
		return;
	}

	if (boundWindow && boundWindow !== win) {
		detachWindowListeners();
	}

	const needsPopstate = Array.from(subscribers).some((sub) => sub.listenPopstate);

	if (!boundWindow) {
		if (typeof win.addEventListener === "function") {
			win.addEventListener("hashchange", handleWindowHashChange);
			if (needsPopstate) {
				win.addEventListener("popstate", handleWindowPopState);
				hasPopstateAttached = true;
			}
			boundWindow = win;
		}
		return;
	}

	if (needsPopstate && !hasPopstateAttached && typeof boundWindow.addEventListener === "function") {
		boundWindow.addEventListener("popstate", handleWindowPopState);
		hasPopstateAttached = true;
	} else if (!needsPopstate && hasPopstateAttached && typeof boundWindow.removeEventListener === "function") {
		boundWindow.removeEventListener("popstate", handleWindowPopState);
		hasPopstateAttached = false;
	}
}

/**
 * Подписывается на изменения маршрута (hashchange + popstate) через единую ref-counted шину.
 * Возвращает idempotent-функцию отписки.
 */
export function subscribeClinicHashRoute(
	listener: ClinicHashRouteListener,
	options?: SubscribeClinicHashRouteOptions,
): () => void {
	const subscription: BusSubscription = {
		listener,
		listenPopstate: options?.listenPopstate ?? true,
	};
	subscribers.add(subscription);
	syncWindowListeners();

	if (options?.immediate) {
		try {
			listener(getClinicHashRouteSnapshot());
		} catch (err: unknown) {
			clientLogger.warn("[hashRouteBus] Immediate route listener failed", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	let active = true;
	return () => {
		if (!active) return;
		active = false;
		subscribers.delete(subscription);
		syncWindowListeners();
	};
}

/**
 * Собирает канонический hash URL из структурированного описания `AppView` и параметров.
 * Не теряет `patientId`, `visitId`, `subTab`, `tab`, `mode`, `demo`, `focus`, `domain`, `scope`.
 */
export function buildAppViewHashUrl(
	target: ClinicHashRouteTargetObject,
	currentHashOverride?: string,
): string {
	const win = readSafeWindow();
	const currentHash = currentHashOverride ?? win?.location?.hash ?? "";
	const currentParams = extractClinicRouteQueryParams("", currentHash);
	const currentSnapshot = target.preserveParams
		? getClinicHashRouteSnapshot({ search: "", hash: currentHash })
		: null;

	const params = new URLSearchParams();

	if (target.preserveParams) {
		for (const key of PRESERVED_CROSS_VIEW_PARAMS) {
			const existing = currentParams.get(key)?.trim();
			if (existing) {
				params.set(key, existing);
			}
		}
		if (currentSnapshot && currentSnapshot.appView === target.view) {
			const existingSubTab = currentParams.get("subTab")?.trim();
			if (existingSubTab && target.subTab === undefined) {
				params.set("subTab", existingSubTab);
			}
		}
	}

	const trimmedSubTab = target.subTab?.trim();
	const normalizedMarketingSubTab =
		target.view === "marketing" && trimmedSubTab
			? trimmedSubTab === "marketing_view"
				? ""
				: trimmedSubTab.replace(/^marketing:/, "").trim()
			: "";
	const effectiveSubTab =
		target.view === "marketing"
			? normalizedMarketingSubTab && normalizedMarketingSubTab !== "marketing_view"
				? normalizedMarketingSubTab
				: undefined
			: trimmedSubTab || undefined;
	const useSettingsPathSegment = target.view === "settings" && Boolean(effectiveSubTab);
	const hashBase = useSettingsPathSegment
		? `#settings/${encodeURIComponent(effectiveSubTab ?? "")}`
		: `#${target.view}`;

	if (!useSettingsPathSegment && effectiveSubTab) {
		params.set("subTab", effectiveSubTab);
	}
	if (target.patientId?.trim()) {
		params.set("patientId", target.patientId.trim());
	}
	if (target.visitId?.trim()) {
		params.set("visitId", target.visitId.trim());
	}
	if (target.appointmentId?.trim()) {
		params.set("appointmentId", target.appointmentId.trim());
	}
	if (target.date?.trim()) {
		params.set("date", target.date.trim());
	}
	if (target.tab?.trim()) {
		params.set("tab", target.tab.trim());
	}
	if (target.mode?.trim()) {
		params.set("mode", target.mode.trim());
	}
	if (target.demo?.trim()) {
		params.set("demo", target.demo.trim());
	}
	if (target.focus?.trim()) {
		params.set("focus", target.focus.trim());
	}
	if (target.domain?.trim()) {
		params.set("domain", target.domain.trim());
	}
	if (target.scope?.trim()) {
		params.set("scope", target.scope.trim());
	}
	if (target.params) {
		for (const [key, value] of Object.entries(target.params)) {
			const trimmedKey = key.trim();
			const trimmedValue = value?.trim();
			if (trimmedKey && trimmedValue) {
				params.set(trimmedKey, trimmedValue);
			}
		}
	}

	const query = params.toString();
	return query ? `${hashBase}?${query}` : hashBase;
}

function normalizeRawHashTarget(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	return trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
}

/**
 * Единая точка навигации по hash URL.
 * Сохраняет историю Back/Forward (или заменяет запись при `replace: true`).
 */
export function navigateClinicHash(
	target: ClinicHashNavigationTarget,
	options?: NavigateClinicHashOptions,
): string {
	const nextHash =
		typeof target === "string"
			? normalizeRawHashTarget(target)
			: buildAppViewHashUrl({
					...target,
					preserveParams: target.preserveParams ?? options?.preserveParams,
				});

	const win = options && "win" in options ? options.win : readSafeWindow();
	if (!win || !win.location) {
		return nextHash;
	}

	const currentHash = win.location.hash ?? "";
	if (currentHash === nextHash) {
		return nextHash;
	}

	if (options?.replace && typeof win.history?.replaceState === "function") {
		const pathname = win.location.pathname ?? "/";
		const search = win.location.search ?? "";
		win.history.replaceState(null, "", `${pathname}${search}${nextHash}`);
		if (!options || !("win" in options)) {
			dispatchSnapshot("replace");
		}
		return nextHash;
	}

	win.location.hash = nextHash;
	return nextHash;
}

/** Количество активных подписчиков шины (для диагностик и тестов утечек). */
export function getClinicHashRouteSubscriberCount(): number {
	return subscribers.size;
}

/** Принудительный сброс состояния шины в изолированных unit-тестах. */
export function __resetClinicHashRouteBusForTests(): void {
	subscribers.clear();
	detachWindowListeners();
}
