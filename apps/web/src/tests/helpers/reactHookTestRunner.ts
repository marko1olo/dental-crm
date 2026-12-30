/**
 * apps/web/src/tests/helpers/reactHookTestRunner.ts
 *
 * Zero-DOM, zero-createRoot React 19 hook & component harness for Node tests (Mandate 8wx).
 * Runs real `useState`, `useReducer`, `useRef`, `useMemo`, `useCallback`, `useEffect`,
 * `useLayoutEffect`, `useContext`, `useId`, and `useSyncExternalStore` without any
 * recursive mock DOM, Fiber tree, or `react-dom/client`.
 */

import React, { type ReactElement, type ReactNode } from "react";

interface HookSlot {
	state?: unknown;
	memo?: { value: unknown; deps: readonly unknown[] | undefined };
	ref?: { current: unknown };
	id?: string;
	effect?: {
		create: () => void | (() => void);
		deps: readonly unknown[] | undefined;
		cleanup?: void | (() => void);
		dirty: boolean;
	};
}

interface PendingEffect {
	readonly slot: HookSlot;
}

interface ReactInternalsLike {
	H: unknown;
}

export interface HookRunnerHandle<P, R> {
	render(props: P, snapshotCtx?: ReadonlyMap<object, unknown>): R;
	rerender(props?: P): R;
	flushEffects(): void;
	flushAll(): Promise<void>;
	unmount(): void;
	getResult(): R;
	readonly actCount: number;
	readonly isDirty: boolean;
}

export interface ComponentRunnerHandle<P> {
	render(props: P): ReactNode;
	rerender(props?: P): ReactNode;
	flushAll(): Promise<void>;
	unmount(): void;
	getTree(): ReactNode;
	getText(): string;
	findByTestId(testId: string): ReactElement<Record<string, unknown>> | null;
	findById(id: string): ReactElement<Record<string, unknown>> | null;
	findAll(predicate: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[];
	findButtonByText(text: string): ReactElement<Record<string, unknown>> | null;
	click(el: ReactElement<Record<string, unknown>>): Promise<void>;
	change(el: ReactElement<Record<string, unknown>>, value: string): Promise<void>;
}

function getReactInternals(): ReactInternalsLike {
	return Reflect.get(
		React,
		"__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
	) as ReactInternalsLike;
}

function depsChanged(
	prev: readonly unknown[] | undefined,
	next: readonly unknown[] | undefined,
): boolean {
	if (prev === undefined || next === undefined) return true;
	if (prev.length !== next.length) return true;
	for (let i = 0; i < prev.length; i += 1) {
		if (!Object.is(prev[i], next[i])) return true;
	}
	return false;
}

function extractContextDefault<T>(ctx: React.Context<T>): T {
	return Reflect.get(ctx, "_currentValue") as T;
}

export function createHookRunner<P, R>(
	renderFn: (props: P) => R,
	contextMap?: ReadonlyMap<object, unknown>,
): HookRunnerHandle<P, R> {
	const slots: HookSlot[] = [];
	let currentIndex = 0;
	let idCounter = 0;
	let lastResult!: R;
	let lastProps!: P;
	let rerenderQueued = false;
	let isMounted = true;
	let actCount = 0;
	let lastCtxMap: ReadonlyMap<object, unknown> | undefined = contextMap;
	const pendingEffects: PendingEffect[] = [];

	const nextSlot = (): HookSlot => {
		const idx = currentIndex;
		currentIndex += 1;
		let slot = slots[idx];
		if (!slot) {
			slot = {};
			slots[idx] = slot;
		}
		return slot;
	};

	const scheduleEffect = (
		create: () => void | (() => void),
		deps: readonly unknown[] | undefined,
	) => {
		const slot = nextSlot();
		if (!slot.effect) {
			slot.effect = { create, deps, dirty: true };
			pendingEffects.push({ slot });
		} else if (depsChanged(slot.effect.deps, deps)) {
			slot.effect.create = create;
			slot.effect.deps = deps;
			slot.effect.dirty = true;
			pendingEffects.push({ slot });
		}
	};

	const flushPendingEffects = (): void => {
		while (pendingEffects.length > 0) {
			const next = pendingEffects.shift();
			const eff = next?.slot.effect;
			if (!eff || !eff.dirty) continue;
			eff.dirty = false;
			if (typeof eff.cleanup === "function") {
				eff.cleanup();
				eff.cleanup = undefined;
			}
			if (isMounted) {
				eff.cleanup = eff.create();
			}
		}
	};

	const dispatcher = {
		useState: (initial: unknown) => {
			const slot = nextSlot();
			if (!("state" in slot)) {
				slot.state = typeof initial === "function" ? (initial as () => unknown)() : initial;
			}
			const setState = (next: unknown) => {
				const resolved =
					typeof next === "function"
						? (next as (prev: unknown) => unknown)(slot.state)
						: next;
				if (!Object.is(slot.state, resolved)) {
					slot.state = resolved;
					rerenderQueued = true;
				}
			};
			return [slot.state, setState];
		},
		useReducer: (reducer: (s: unknown, a: unknown) => unknown, initialArg: unknown, init?: (a: unknown) => unknown) => {
			const slot = nextSlot();
			if (!("state" in slot)) {
				slot.state = typeof init === "function" ? init(initialArg) : initialArg;
			}
			const dispatch = (action: unknown) => {
				const resolved = reducer(slot.state, action);
				if (!Object.is(slot.state, resolved)) {
					slot.state = resolved;
					rerenderQueued = true;
				}
			};
			return [slot.state, dispatch];
		},
		useRef: (initial: unknown) => {
			const slot = nextSlot();
			if (!slot.ref) {
				slot.ref = { current: initial };
			}
			return slot.ref;
		},
		useMemo: (factory: () => unknown, deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.memo || depsChanged(slot.memo.deps, deps)) {
				slot.memo = { value: factory(), deps };
			}
			return slot.memo.value;
		},
		useCallback: (fn: unknown, deps: readonly unknown[] | undefined) => {
			const slot = nextSlot();
			if (!slot.memo || depsChanged(slot.memo.deps, deps)) {
				slot.memo = { value: fn, deps };
			}
			return slot.memo.value;
		},
		useEffect: scheduleEffect,
		useLayoutEffect: scheduleEffect,
		useInsertionEffect: scheduleEffect,
		useContext: <T,>(ctx: React.Context<T>): T => {
			if (lastCtxMap && lastCtxMap.has(ctx)) {
				return lastCtxMap.get(ctx) as T;
			}
			return extractContextDefault(ctx);
		},
		useId: () => {
			const slot = nextSlot();
			if (slot.id === undefined) {
				idCounter += 1;
				slot.id = `:r${idCounter}:`;
			}
			return slot.id;
		},
		useSyncExternalStore: <T,>(
			_subscribe: (onStoreChange: () => void) => () => void,
			getSnapshot: () => T,
		): T => getSnapshot(),
		useDebugValue: () => {},
		useTransition: () => [false, (cb: () => void) => cb()],
		useDeferredValue: <T,>(v: T) => v,
	};

	const renderOnce = (props: P): R => {
		lastProps = props;
		const internals = getReactInternals();
		const prevH = internals.H;
		internals.H = dispatcher;
		try {
			currentIndex = 0;
			rerenderQueued = false;
			lastResult = renderFn(props);
		} finally {
			internals.H = prevH;
		}
		flushPendingEffects();
		return lastResult;
	};

	const render = (props: P, snapshotCtx?: ReadonlyMap<object, unknown>): R => {
		if (snapshotCtx !== undefined) {
			lastCtxMap = new Map(snapshotCtx);
		} else if (contextMap !== undefined) {
			lastCtxMap = contextMap;
		}
		isMounted = true;
		let result = renderOnce(props);
		let guard = 0;
		while (rerenderQueued && guard < 12) {
			guard += 1;
			result = renderOnce(lastProps);
		}
		actCount += 1;
		return result;
	};

	return {
		render,
		rerender: (props?: P) => render(props === undefined ? lastProps : props),
		flushEffects: () => {
			flushPendingEffects();
			if (rerenderQueued) render(lastProps);
		},
		flushAll: async () => {
			for (let i = 0; i < 4; i += 1) {
				await Promise.resolve();
			}
			let guard = 0;
			while ((rerenderQueued || pendingEffects.length > 0) && guard < 12) {
				guard += 1;
				flushPendingEffects();
				if (rerenderQueued) render(lastProps);
				await Promise.resolve();
			}
		},
		unmount: () => {
			isMounted = false;
			for (const slot of slots) {
				if (slot.effect && typeof slot.effect.cleanup === "function") {
					slot.effect.cleanup();
					slot.effect.cleanup = undefined;
				}
			}
		},
		getResult: () => lastResult,
		get actCount() {
			return actCount;
		},
		get isDirty() {
			return rerenderQueued || pendingEffects.length > 0;
		},
	};
}

function resolveCompositeTree(
	node: ReactNode,
	contextMap: Map<object, unknown>,
	componentHooks: Map<string, HookRunnerHandle<Record<string, unknown>, ReactNode>>,
	keyPath: string,
	depth = 0,
): ReactNode {
	if (depth > 25 || node === null || node === undefined || typeof node === "boolean") {
		return node;
	}
	if (typeof node === "string" || typeof node === "number") {
		return node;
	}
	if (Array.isArray(node)) {
		return node.map((child, idx) =>
			resolveCompositeTree(child, contextMap, componentHooks, `${keyPath}.${idx}`, depth + 1),
		);
	}
	if (typeof node === "object" && Reflect.get(node, "$$typeof") === Symbol.for("react.portal")) {
		const portalChildren = resolveCompositeTree(
			Reflect.get(node, "children") as ReactNode,
			contextMap,
			componentHooks,
			`${keyPath}:portal`,
			depth + 1,
		);
		return React.createElement(React.Fragment, null, portalChildren);
	}
	if (!React.isValidElement<Record<string, unknown>>(node)) {
		return node;
	}

	const elType = node.type;
	const props = node.props ?? {};
	const elKey = node.key !== null ? String(node.key) : "";
	const nextPath = elKey ? `${keyPath}#${elKey}` : keyPath;

	if (elType === React.Fragment) {
		return resolveCompositeTree(props.children as ReactNode, contextMap, componentHooks, nextPath, depth + 1);
	}

	// React Context Provider (React 19 uses $$typeof === react.context or .Provider)
	if (typeof elType === "object" && elType !== null) {
		const typeofSym = Reflect.get(elType, "$$typeof");
		if (typeofSym === Symbol.for("react.provider")) {
			const rawCtx = Reflect.get(elType, "_context");
			if (typeof rawCtx === "object" && rawCtx !== null) {
				const prevHas = contextMap.has(rawCtx);
				const prevVal = contextMap.get(rawCtx);
				contextMap.set(rawCtx, props.value);
				try {
					return resolveCompositeTree(props.children as ReactNode, contextMap, componentHooks, nextPath, depth + 1);
				} finally {
					if (prevHas) contextMap.set(rawCtx, prevVal);
					else contextMap.delete(rawCtx);
				}
			}
			return resolveCompositeTree(props.children as ReactNode, contextMap, componentHooks, nextPath, depth + 1);
		}
		if (typeofSym === Symbol.for("react.context")) {
			const prevHas = contextMap.has(elType);
			const prevVal = contextMap.get(elType);
			contextMap.set(elType, props.value);
			try {
				return resolveCompositeTree(props.children as ReactNode, contextMap, componentHooks, nextPath, depth + 1);
			} finally {
				if (prevHas) contextMap.set(elType, prevVal);
				else contextMap.delete(elType);
			}
		}
		if (typeofSym === Symbol.for("react.memo")) {
			const inner = Reflect.get(elType, "type") as React.FC<Record<string, unknown>>;
			const memoKey = `${nextPath}:memo`;
			let runner = componentHooks.get(memoKey);
			if (!runner) {
				runner = createHookRunner((p) => inner(p), contextMap);
				componentHooks.set(memoKey, runner);
			}
			return resolveCompositeTree(runner.render(props, contextMap), contextMap, componentHooks, memoKey, depth + 1);
		}
		if (typeofSym === Symbol.for("react.forward_ref")) {
			const render = Reflect.get(elType, "render") as (p: Record<string, unknown>, r: unknown) => ReactNode;
			const fwdKey = `${nextPath}:fwd`;
			let runner = componentHooks.get(fwdKey);
			if (!runner) {
				runner = createHookRunner((p) => render(p, props.ref ?? null), contextMap);
				componentHooks.set(fwdKey, runner);
			}
			return resolveCompositeTree(runner.render(props, contextMap), contextMap, componentHooks, fwdKey, depth + 1);
		}
	}

	if (typeof elType === "function") {
		const comp = elType as (p: Record<string, unknown>) => ReactNode;
		const compName = comp.name || "Anon";
		const compKey = `${nextPath}:${compName}`;
		let runner = componentHooks.get(compKey);
		if (!runner) {
			runner = createHookRunner((p) => comp(p), contextMap);
			componentHooks.set(compKey, runner);
		}
		const rendered = runner.render(props, contextMap);
		return resolveCompositeTree(rendered, contextMap, componentHooks, compKey, depth + 1);
	}

	// Host element (div, button, input, ...)
	const nextChildren =
		props.children !== undefined
			? resolveCompositeTree(props.children as ReactNode, contextMap, componentHooks, `${nextPath}:c`, depth + 1)
			: undefined;
	return nextChildren !== undefined
		? React.cloneElement(node, { ...props, children: nextChildren })
		: node;
}

function collectElements(
	node: ReactNode,
	predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
	out: ReactElement<Record<string, unknown>>[],
): void {
	if (node === null || node === undefined || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
		return;
	}
	if (Array.isArray(node)) {
		for (const child of node) collectElements(child, predicate, out);
		return;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (predicate(node)) out.push(node);
		collectElements(node.props.children as ReactNode, predicate, out);
	} else if (typeof node === "object" && Reflect.get(node, "$$typeof") === Symbol.for("react.portal")) {
		collectElements(Reflect.get(node, "children") as ReactNode, predicate, out);
	}
}

export function extractReactTreeText(node: ReactNode): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(extractReactTreeText).join("");
	if (React.isValidElement<Record<string, unknown>>(node)) {
		return extractReactTreeText(node.props.children as ReactNode);
	}
	if (typeof node === "object" && Reflect.get(node, "$$typeof") === Symbol.for("react.portal")) {
		return extractReactTreeText(Reflect.get(node, "children") as ReactNode);
	}
	return "";
}

export function createComponentRunner<P>(
	renderFn: (props: P) => ReactNode,
): ComponentRunnerHandle<P> {
	const contextMap = new Map<object, unknown>();
	const componentHooks = new Map<string, HookRunnerHandle<Record<string, unknown>, ReactNode>>();
	let lastProps!: P;
	let lastTree: ReactNode = null;

	const runRender = (props: P): ReactNode => {
		lastProps = props;
		let guard = 0;
		while (guard < 6) {
			guard += 1;
			lastTree = resolveCompositeTree(
				renderFn(props),
				contextMap,
				componentHooks,
				"root",
			);
			const anyDirty = [...componentHooks.values()].some((r) => r.isDirty);
			if (!anyDirty) break;
		}
		return lastTree;
	};

	const findAll = (predicate: (el: ReactElement<Record<string, unknown>>) => boolean) => {
		const out: ReactElement<Record<string, unknown>>[] = [];
		collectElements(lastTree, predicate, out);
		return out;
	};

	const flushAll = async () => {
		for (let round = 0; round < 6; round += 1) {
			for (let i = 0; i < 6; i += 1) {
				await Promise.resolve();
			}
			const hadDirty = [...componentHooks.values()].some((r) => r.isDirty);
			if (hadDirty) {
				runRender(lastProps);
			} else if (round >= 1) {
				break;
			}
		}
	};

	return {
		render: runRender,
		rerender: (props?: P) => runRender(props === undefined ? lastProps : props),
		flushAll,
		unmount: () => {
			for (const runner of componentHooks.values()) {
				runner.unmount();
			}
			componentHooks.clear();
		},
		getTree: () => lastTree,
		getText: () => extractReactTreeText(lastTree),
		findByTestId: (testId: string) =>
			findAll((el) => el.props["data-testid"] === testId)[0] ?? null,
		findById: (id: string) =>
			findAll((el) => el.props.id === id)[0] ?? null,
		findAll,
		findButtonByText: (text: string) =>
			findAll((el) => {
				if (el.type !== "button") return false;
				return extractReactTreeText(el.props.children as ReactNode).includes(text);
			})[0] ?? null,
		click: async (el) => {
			const onClick = el.props.onClick;
			if (typeof onClick === "function") {
				await Reflect.apply(onClick, undefined, [{ type: "click", preventDefault: () => {}, stopPropagation: () => {} }]);
			}
			await flushAll();
		},
		change: async (el, value: string) => {
			const onChange = el.props.onChange;
			if (typeof onChange === "function") {
				Reflect.apply(onChange, undefined, [{ target: { value }, currentTarget: { value } }]);
			}
			await flushAll();
		},
	};
}

/**
 * Shallow-validates key-based remount identity without mounting a DOM tree.
 * Returns `{ key, type }` from the direct React element output of a functional component.
 */
export function renderElementIdentity(
	el: ReactNode | Promise<ReactNode>,
): { readonly type: unknown; readonly key: string | null } {
	if (!React.isValidElement(el)) {
		throw new TypeError("Expected a valid React element");
	}
	return { type: el.type, key: el.key };
}
