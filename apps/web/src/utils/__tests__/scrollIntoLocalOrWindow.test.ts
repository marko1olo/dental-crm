import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { scrollIntoLocalOrWindow } from "../scrollIntoLocalOrWindow";

interface MockRect {
	top: number;
	bottom: number;
	left: number;
	right: number;
	width: number;
	height: number;
}

interface MockScrollCall {
	top?: number;
	left?: number;
	behavior?: ScrollBehavior;
}

interface MockElementData {
	parentElement: HTMLElement | null;
	scrollTop: number;
	scrollLeft: number;
	scrollHeight: number;
	clientHeight: number;
	scrollWidth: number;
	clientWidth: number;
	style: { overflow?: string; overflowX?: string; overflowY?: string };
	scrollMarginTop?: string;
	overflowX?: string;
	overflowY?: string;
	scrollToCalls: MockScrollCall[];
	getBoundingClientRect: () => MockRect;
	scrollTo: (opts: ScrollToOptions) => void;
}

type MockElement = HTMLElement & MockElementData;

function makeEl(config: {
	rect: MockRect;
	parent?: MockElement | null;
	scrollTop?: number;
	scrollLeft?: number;
	scrollHeight?: number;
	clientHeight?: number;
	scrollWidth?: number;
	clientWidth?: number;
	overflowX?: string;
	overflowY?: string;
	scrollMarginTop?: string;
}): MockElement {
	const scrollToCalls: MockScrollCall[] = [];
	const data: MockElementData = {
		parentElement: config.parent ?? null,
		scrollTop: config.scrollTop ?? 0,
		scrollLeft: config.scrollLeft ?? 0,
		scrollHeight: config.scrollHeight ?? config.rect.height,
		clientHeight: config.clientHeight ?? config.rect.height,
		scrollWidth: config.scrollWidth ?? config.rect.width,
		clientWidth: config.clientWidth ?? config.rect.width,
		style: {
			...(config.overflowX ? { overflowX: config.overflowX } : {}),
			...(config.overflowY ? { overflowY: config.overflowY } : {}),
		},
		...(config.overflowX ? { overflowX: config.overflowX } : {}),
		...(config.overflowY ? { overflowY: config.overflowY } : {}),
		...(config.scrollMarginTop ? { scrollMarginTop: config.scrollMarginTop } : {}),
		scrollToCalls,
		getBoundingClientRect: () => config.rect,
		scrollTo: (opts: ScrollToOptions) => {
			scrollToCalls.push({
				...(opts.top !== undefined ? { top: opts.top } : {}),
				...(opts.left !== undefined ? { left: opts.left } : {}),
				...(opts.behavior !== undefined ? { behavior: opts.behavior } : {}),
			});
			if (opts.top !== undefined) data.scrollTop = opts.top;
			if (opts.left !== undefined) data.scrollLeft = opts.left;
		},
	};
	return Object.create(null, Object.getOwnPropertyDescriptors(data)) as MockElement;
}

describe("scrollIntoLocalOrWindow", () => {
	let originalWindow: unknown;
	let originalDocument: unknown;
	let windowCalls: MockScrollCall[];
	let mockDocEl: MockElement;
	let mockBody: MockElement;
	let reducedMotion = false;
	let matchMediaCalls = 0;

	beforeEach(() => {
		originalWindow = Reflect.get(globalThis, "window");
		originalDocument = Reflect.get(globalThis, "document");
		windowCalls = [];
		reducedMotion = false;
		matchMediaCalls = 0;

		mockDocEl = makeEl({
			rect: { top: 0, bottom: 844, left: 0, right: 390, width: 390, height: 844 },
			scrollHeight: 2400,
			clientHeight: 844,
			scrollWidth: 1000,
			clientWidth: 390,
			overflowY: "auto",
		});
		mockBody = makeEl({
			rect: { top: 0, bottom: 844, left: 0, right: 390, width: 390, height: 844 },
			parent: mockDocEl,
			scrollHeight: 2400,
			clientHeight: 844,
			overflowY: "auto",
		});

		Reflect.set(globalThis, "document", {
			documentElement: mockDocEl,
			body: mockBody,
		});
		Reflect.set(globalThis, "window", {
			scrollY: 100,
			scrollX: 0,
			innerHeight: 844,
			innerWidth: 390,
			scrollTo: (opts: ScrollToOptions) => {
				windowCalls.push({
					...(opts.top !== undefined ? { top: opts.top } : {}),
					...(opts.left !== undefined ? { left: opts.left } : {}),
					...(opts.behavior !== undefined ? { behavior: opts.behavior } : {}),
				});
			},
			matchMedia: (query: string) => {
				matchMediaCalls++;
				assert.equal(query, "(prefers-reduced-motion: reduce)");
				return { matches: reducedMotion };
			},
			getComputedStyle: (el: MockElement) => ({
				overflowX: el.overflowX ?? el.style.overflowX ?? "visible",
				overflowY: el.overflowY ?? el.style.overflowY ?? "visible",
				scrollMarginTop: el.scrollMarginTop ?? "0px",
			}),
		});
	});

	afterEach(() => {
		if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
		else Reflect.set(globalThis, "window", originalWindow);
		if (originalDocument === undefined) Reflect.deleteProperty(globalThis, "document");
		else Reflect.set(globalThis, "document", originalDocument);
	});

	it("returns false for null/undefined without calling window.scrollTo or matchMedia", () => {
		assert.equal(scrollIntoLocalOrWindow(null), false);
		assert.equal(scrollIntoLocalOrWindow(undefined), false);
		assert.equal(windowCalls.length, 0);
		assert.equal(matchMediaCalls, 0);
	});

	it("scrolls ONLY local container when inside a sheet/modal and NEVER calls window.scrollTo", () => {
		const sheet = makeEl({
			rect: { top: 60, bottom: 560, left: 0, right: 390, width: 390, height: 500 },
			parent: mockBody,
			scrollTop: 0,
			scrollHeight: 1500,
			clientHeight: 500,
			overflowY: "auto",
		});
		const section = makeEl({
			rect: { top: 960, bottom: 1020, left: 0, right: 390, width: 390, height: 60 },
			parent: sheet,
			scrollMarginTop: "12px",
		});

		assert.equal(scrollIntoLocalOrWindow(section, { block: "start", offsetTop: 16 }), true);
		assert.deepEqual(sheet.scrollToCalls, [{ top: 872, behavior: "smooth" }]);
		assert.equal(windowCalls.length, 0);
	});

	it("does NOT fall through to window.scrollTo when target is already visible in a local container", () => {
		const sheet = makeEl({
			rect: { top: 0, bottom: 500, left: 0, right: 390, width: 390, height: 500 },
			parent: mockBody,
			scrollTop: 100,
			scrollHeight: 1500,
			clientHeight: 500,
			overflowY: "auto",
		});
		const visibleItem = makeEl({
			rect: { top: 120, bottom: 180, left: 0, right: 390, width: 390, height: 60 },
			parent: sheet,
		});

		assert.equal(scrollIntoLocalOrWindow(visibleItem, { block: "nearest" }), false);
		assert.equal(sheet.scrollToCalls.length, 0);
		assert.equal(windowCalls.length, 0);
	});

	it("falls back to window.scrollTo with offsetTop and scrollMarginTop on standalone document page", () => {
		const wrapper = makeEl({
			rect: { top: -100, bottom: 2300, left: 0, right: 390, width: 390, height: 2400 },
			parent: mockBody,
			overflowY: "visible",
		});
		const step = makeEl({
			rect: { top: 600, bottom: 800, left: 0, right: 390, width: 390, height: 200 },
			parent: wrapper,
			scrollMarginTop: "24px",
		});

		assert.equal(scrollIntoLocalOrWindow(step, { block: "start", offsetTop: 16 }), true);
		assert.deepEqual(windowCalls, [{ top: 660, behavior: "smooth" }]);
	});

	it("respects prefers-reduced-motion on standalone window scroll", () => {
		reducedMotion = true;
		const wrapper = makeEl({
			rect: { top: -100, bottom: 2300, left: 0, right: 390, width: 390, height: 2400 },
			parent: mockBody,
			overflowY: "visible",
		});
		const field = makeEl({
			rect: { top: 1000, bottom: 1044, left: 0, right: 390, width: 390, height: 44 },
			parent: wrapper,
		});

		assert.equal(scrollIntoLocalOrWindow(field, { block: "center" }), true);
		assert.deepEqual(windowCalls, [{ top: 700, behavior: "auto" }]);
	});

	it("is a no-op when element is already visible in viewport on block='nearest' and rejects NaN rect", () => {
		const wrapper = makeEl({
			rect: { top: 0, bottom: 2400, left: 0, right: 390, width: 390, height: 2400 },
			parent: mockBody,
			overflowY: "visible",
		});
		const visible = makeEl({
			rect: { top: 200, bottom: 260, left: 0, right: 390, width: 390, height: 60 },
			parent: wrapper,
		});
		const nanTarget = makeEl({
			rect: { top: Number.NaN, bottom: 200, left: 0, right: 200, width: 200, height: 200 },
			parent: wrapper,
		});

		assert.equal(scrollIntoLocalOrWindow(visible, { block: "nearest" }), false);
		assert.equal(scrollIntoLocalOrWindow(nanTarget, { block: "start" }), false);
		assert.equal(windowCalls.length, 0);
	});
});
