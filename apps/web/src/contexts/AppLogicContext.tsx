import React, {
	createContext,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import type { useAppLogic } from "../useAppLogic";
import { logger } from "../utils/logger";

// Define the shape of our global AppLogic context
// We expose the entire hook return value as the context type
export type AppLogicContextType = ReturnType<typeof useAppLogic>;
export type AppLogicContextValue = AppLogicContextType;

interface AppLogicSubscriptionStore {
	getSnapshot: () => AppLogicContextType;
	subscribe: (listener: () => void) => () => void;
	setValueSync: (next: AppLogicContextType) => void;
	notifyIfChanged: (next: AppLogicContextType) => void;
}

function createAppLogicSubscriptionStore(
	initialValue: AppLogicContextType,
): AppLogicSubscriptionStore {
	let currentValue = initialValue;
	let lastNotifiedValue = initialValue;
	const listeners = new Set<() => void>();

	return {
		getSnapshot: () => currentValue,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		setValueSync: (next: AppLogicContextType) => {
			currentValue = next;
		},
		notifyIfChanged: (next: AppLogicContextType) => {
			currentValue = next;
			if (Object.is(lastNotifiedValue, next)) {
				return;
			}
			lastNotifiedValue = next;
			for (const listener of listeners) {
				listener();
			}
		},
	};
}

const useIsomorphicLayoutEffect =
	typeof window !== "undefined" ? useLayoutEffect : useEffect;

declare global {
	var __denteAppLogicContext: React.Context<AppLogicContextType | null> | undefined;
	var __denteAppLogicStoreContext: React.Context<AppLogicSubscriptionStore | null> | undefined;
}

const AppLogicContext: React.Context<AppLogicContextType | null> =
	(import.meta.hot && globalThis.__denteAppLogicContext) || createContext<AppLogicContextType | null>(null);
const AppLogicStoreContext: React.Context<AppLogicSubscriptionStore | null> =
	(import.meta.hot && globalThis.__denteAppLogicStoreContext) ||
	createContext<AppLogicSubscriptionStore | null>(null);
if (import.meta.hot) {
	globalThis.__denteAppLogicContext = AppLogicContext;
	globalThis.__denteAppLogicStoreContext = AppLogicStoreContext;
}

// Registry for tab teardown callbacks to avoid memory leaks across view switches
const tabTeardownCallbacks = new Set<() => void>();

export function registerTabTeardown(callback: () => void): () => void {
	tabTeardownCallbacks.add(callback);
	return () => {
		tabTeardownCallbacks.delete(callback);
	};
}

export function clearTabTeardownCallbacks(): void {
	tabTeardownCallbacks.clear();
}

export interface AppLogicProviderProps {
	children?: React.ReactNode;
	value: AppLogicContextType | Partial<AppLogicContextType>;
}

export function AppLogicProvider({
	children,
	value,
}: AppLogicProviderProps) {
	const currentView =
		"currentView" in value && typeof value.currentView === "string"
			? value.currentView
			: undefined;
	const prevViewRef = useRef<string | undefined>(currentView);

	// Memory leak guard: when switching tabs/views in the workspace, invoke and drain registered teardown callbacks
	useEffect(() => {
		if (prevViewRef.current !== undefined && prevViewRef.current !== currentView) {
			const callbacksToExecute = Array.from(tabTeardownCallbacks);
			tabTeardownCallbacks.clear();
			for (const callback of callbacksToExecute) {
				try {
					callback();
				} catch (err: unknown) {
					logger.warn("[AppLogicProvider] Tab teardown callback failed", err);
				}
			}
		}
		prevViewRef.current = currentView;
	}, [currentView]);

	// Clean up global teardown callback registry on provider unmount
	useEffect(() => {
		return () => {
			tabTeardownCallbacks.clear();
		};
	}, []);

	const typedValue = value as AppLogicContextType;
	const storeRef = useRef<AppLogicSubscriptionStore | null>(null);
	if (storeRef.current === null) {
		storeRef.current = createAppLogicSubscriptionStore(typedValue);
	} else {
		storeRef.current.setValueSync(typedValue);
	}

	// Notify selector subscribers synchronously after commit without triggering
	// React warnings about updating children during parent render.
	useIsomorphicLayoutEffect(() => {
		storeRef.current?.notifyIfChanged(typedValue);
	}, [typedValue]);

	return (
		<AppLogicStoreContext.Provider value={storeRef.current}>
			<AppLogicContext.Provider value={typedValue}>
				{children}
			</AppLogicContext.Provider>
		</AppLogicStoreContext.Provider>
	);
}

/**
 * ОТСУТСТВИЕ ПРОВАЙДЕРА — ЯВНЫЙ ОТКАЗ, А НЕ ВЫДУМАННОЕ ЗНАЧЕНИЕ.
 *
 * БЫЛО: `return {} as AppLogicContextType`. Приведение обещало компилятору
 * полный объект контекста, а во время работы отдавало пустой: каждое поле —
 * `undefined`, каждая разобранная функция — `undefined`, и ни исключения, ни
 * предупреждения в консоли. Компонент, отрисованный выше провайдера, показывал
 * пустое место, и выглядело это как «данных пока нет», а не как поломка сборки
 * дерева. Поймать такое типами нельзя ПО ПОСТРОЕНИЮ приведения: `as` ровно для
 * того и стоял, чтобы компилятор перестал спрашивать.
 *
 * Цена уже платилась: провайдер стоял только вокруг ветки настроек, 59
 * потребителей рисовались выше него — карточка пациента, вкладки приёма,
 * одонтограмма, панели кассы — и всё это молча пустовало (разбор в App.tsx
 * у самого <AppLogicProvider>). Дерево починили, а подмену «неизвестно» на
 * значение оставили: следующая такая ошибка снова прошла бы незамеченной.
 *
 * ПОЧЕМУ ИСКЛЮЧЕНИЕ, А НЕ `null` И НЕ ЗНАЧЕНИЕ ПО УМОЛЧАНИЮ. Провайдера нет —
 * это дефект сборки дерева компонентов, а не состояние данных клиники. У него
 * нет разумного поведения «по умолчанию»: у пациента нет пустой истории, у кассы
 * нет нулевой смены — просто некому было передать данные. Видеть такое должен
 * разработчик на своём прогоне, а не регистратор на пустом экране. Ближайшая
 * граница ошибок (WorkspaceRouteErrorBoundary) покажет отказ в своём разделе и
 * не уронит остальное рабочее место.
 *
 * ЗАМЕРЕНО ПЕРЕД ПРАВКОЙ: потребителей вне провайдера в дереве НЕТ. Обе ветки
 * main.tsx проверены — публичный контур (GuestLabPortal, PublicBookingWidget,
 * GlobalToast) не дотягивается ни до одного потребителя, и всё, что App.tsx
 * рисует ДО провайдера (AuthHub, StaffPinPad, AppBootState) — тоже. Поэтому
 * бросок ничего живого не ломает.
 *
 * ТЕСТАМ ПОЛОЖЕН ПРОВАЙДЕР-ОБЁРТКА, А НЕ ПОБЛАЖКА ЗДЕСЬ. Тест, поднимающий
 * экран без провайдера, обязан сказать это вслух:
 * `<AppLogicProvider value={…}>` вокруг рендера. Охраняется
 * contexts/appLogicContextRefusesToInvent.test.tsx.
 */
export function useAppLogicContext(): AppLogicContextType {
	const context = useContext(AppLogicContext);
	if (!context) {
		throw new Error(
			"ОШИБКА: useAppLogicContext вызван вне AppLogicProvider. Убедитесь, что компонент обернут в AppLogicProvider, иначе данные будут недоступны.",
		);
	}
	return context;
}

export function useOptionalAppLogicContext(): AppLogicContextType | null {
	return useContext(AppLogicContext);
}

export function shallowEqualAppLogicSlice<T extends Record<string, unknown>>(
	prev: T,
	next: T,
): boolean {
	if (Object.is(prev, next)) return true;
	const prevKeys = Object.keys(prev);
	const nextKeys = Object.keys(next);
	if (prevKeys.length !== nextKeys.length) return false;
	for (let i = 0; i < prevKeys.length; i += 1) {
		const key = prevKeys[i];
		if (key === undefined) continue;
		if (!Object.prototype.hasOwnProperty.call(next, key)) return false;
		if (!Object.is(prev[key], next[key])) return false;
	}
	return true;
}

const NOOP_SUBSCRIBE = () => () => {};

type SelectionCache<T> = { readonly hasValue: false } | { readonly hasValue: true; readonly value: T };

/**
 * Хук для безопасной подписки на изолированную часть глобальной логики.
 * Подписывается на стабильный store через useSyncExternalStore — потребитель
 * НЕ перерендеривается при изменении посторонних полей AppLogicContext.
 */
export function useAppLogicSelector<T>(
	selector: (context: AppLogicContextType) => T,
	isEqual: (prev: T, next: T) => boolean = Object.is,
): T {
	const store = useContext(AppLogicStoreContext);
	const selectorRef = useRef(selector);
	selectorRef.current = selector;
	const isEqualRef = useRef(isEqual);
	isEqualRef.current = isEqual;
	const cacheRef = useRef<SelectionCache<T>>({ hasValue: false });

	const getSelection = (): T => {
		if (!store) {
			throw new Error(
				"ОШИБКА: useAppLogicSelector (useAppLogicContext) вызван вне AppLogicProvider. Убедитесь, что компонент обернут в AppLogicProvider, иначе данные будут недоступны.",
			);
		}
		const nextVal = selectorRef.current(store.getSnapshot());
		if (cacheRef.current.hasValue && isEqualRef.current(cacheRef.current.value, nextVal)) {
			return cacheRef.current.value;
		}
		cacheRef.current = { hasValue: true, value: nextVal };
		return nextVal;
	};

	return useSyncExternalStore(
		store ? store.subscribe : NOOP_SUBSCRIBE,
		getSelection,
		getSelection,
	);
}

/**
 * Безопасная опциональная подписка на изолированный срез AppLogicContext.
 * Вне AppLogicProvider передаёт в selector значение null без исключения.
 */
export function useOptionalAppLogicSelector<T>(
	selector: (context: AppLogicContextType | null) => T,
	isEqual: (prev: T, next: T) => boolean = Object.is,
): T {
	const store = useContext(AppLogicStoreContext);
	const selectorRef = useRef(selector);
	selectorRef.current = selector;
	const isEqualRef = useRef(isEqual);
	isEqualRef.current = isEqual;
	const cacheRef = useRef<SelectionCache<T>>({ hasValue: false });

	const getSelection = (): T => {
		const snapshot = store ? store.getSnapshot() : null;
		const nextVal = selectorRef.current(snapshot);
		if (cacheRef.current.hasValue && isEqualRef.current(cacheRef.current.value, nextVal)) {
			return cacheRef.current.value;
		}
		cacheRef.current = { hasValue: true, value: nextVal };
		return nextVal;
	};

	return useSyncExternalStore(
		store ? store.subscribe : NOOP_SUBSCRIBE,
		getSelection,
		getSelection,
	);
}

/**
 * Хук регистрации очистки ресурсов (ObjectURL, WebGL, таймеры) при уходе с вкладки/экрана.
 */
export function useTabTeardown(onTeardown: () => void): void {
	const callbackRef = useRef(onTeardown);
	callbackRef.current = onTeardown;

	useEffect(() => {
		return registerTabTeardown(() => {
			callbackRef.current();
		});
	}, []);
}
