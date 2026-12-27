import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { scrollElementIntoLocalContainer } from "../localScroll";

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
	scrollTo?: (opts: ScrollToOptions) => void;
}

type MockElement = HTMLElement & MockElementData;

function makeMockElement(config: {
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
	withScrollTo?: boolean;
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
	};

	if (config.withScrollTo !== false) {
		data.scrollTo = (opts: ScrollToOptions) => {
			scrollToCalls.push({
				...(opts.top !== undefined ? { top: opts.top } : {}),
				...(opts.left !== undefined ? { left: opts.left } : {}),
				...(opts.behavior !== undefined ? { behavior: opts.behavior } : {}),
			});
			if (opts.top !== undefined) data.scrollTop = opts.top;
			if (opts.left !== undefined) data.scrollLeft = opts.left;
		};
	}

	return Object.create(null, Object.getOwnPropertyDescriptors(data)) as MockElement;
}

describe("scrollElementIntoLocalContainer", () => {
	let originalWindow: unknown;
	let originalDocument: unknown;
	let windowScrollToCalls: unknown[];
	let mockDocEl: MockElement;
	let mockBody: MockElement;
	let reducedMotion = false;
	let matchMediaCalls = 0;

	beforeEach(() => {
		originalWindow = Reflect.get(globalThis, "window");
		originalDocument = Reflect.get(globalThis, "document");
		windowScrollToCalls = [];
		reducedMotion = false;
		matchMediaCalls = 0;

		mockDocEl = makeMockElement({
			rect: { top: 0, bottom: 844, left: 0, right: 390, width: 390, height: 844 },
			scrollHeight: 3000,
			clientHeight: 844,
			overflowY: "auto",
		});
		mockBody = makeMockElement({
			rect: { top: 0, bottom: 844, left: 0, right: 390, width: 390, height: 844 },
			parent: mockDocEl,
			scrollHeight: 3000,
			clientHeight: 844,
			overflowY: "auto",
		});

		Reflect.set(globalThis, "document", {
			documentElement: mockDocEl,
			body: mockBody,
			scrollingElement: mockDocEl,
		});
		Reflect.set(globalThis, "window", {
			scrollY: 120,
			scrollX: 0,
			scrollTo: (...args: unknown[]) => {
				windowScrollToCalls.push(args);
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
		if (originalWindow === undefined) {
			Reflect.deleteProperty(globalThis, "window");
		} else {
			Reflect.set(globalThis, "window", originalWindow);
		}
		if (originalDocument === undefined) {
			Reflect.deleteProperty(globalThis, "document");
		} else {
			Reflect.set(globalThis, "document", originalDocument);
		}
	});

	it("returns false immediately for null/undefined target without calling matchMedia or window.scrollTo", () => {
		assert.equal(scrollElementIntoLocalContainer(null), false);
		assert.equal(scrollElementIntoLocalContainer(undefined), false);
		assert.equal(matchMediaCalls, 0);
		assert.equal(windowScrollToCalls.length, 0);
	});

	it("never scrolls document.documentElement, document.body, scrollingElement, or window when no local container exists", () => {
		const wrapper = makeMockElement({
			rect: { top: 0, bottom: 900, left: 0, right: 390, width: 390, height: 900 },
			parent: mockBody,
			overflowY: "visible",
		});
		const target = makeMockElement({
			rect: { top: 1000, bottom: 1040, left: 0, right: 390, width: 390, height: 40 },
			parent: wrapper,
		});

		const scrolled = scrollElementIntoLocalContainer(target, {
			block: "start",
			behavior: "smooth",
		});

		assert.equal(scrolled, false);
		assert.equal(mockBody.scrollToCalls.length, 0);
		assert.equal(mockDocEl.scrollToCalls.length, 0);
		assert.equal(mockDocEl.scrollTop, 0);
		assert.equal(windowScrollToCalls.length, 0);
		assert.equal(Reflect.get(Reflect.get(globalThis, "window") as object, "scrollY"), 120);
	});

	it("refuses explicit document.body or document.documentElement as container", () => {
		const target = makeMockElement({
			rect: { top: 500, bottom: 540, left: 0, right: 300, width: 300, height: 40 },
			parent: mockBody,
		});

		assert.equal(
			scrollElementIntoLocalContainer(target, {
				container: mockBody,
				block: "center",
			}),
			false,
		);
		assert.equal(
			scrollElementIntoLocalContainer(target, {
				container: mockDocEl,
				block: "center",
			}),
			false,
		);
		assert.equal(mockBody.scrollToCalls.length, 0);
		assert.equal(mockDocEl.scrollToCalls.length, 0);
	});

	it("scrolls vertical chat container to end for zero-height messagesEndRef without moving window", () => {
		const chatContainer = makeMockElement({
			rect: { top: 100, bottom: 500, left: 0, right: 390, width: 390, height: 400 },
			parent: mockBody,
			scrollTop: 50,
			scrollHeight: 1200,
			clientHeight: 400,
			overflowY: "auto",
		});
		const messagesEnd = makeMockElement({
			rect: { top: 1250, bottom: 1250, left: 0, right: 390, width: 390, height: 0 },
			parent: chatContainer,
		});

		const scrolled = scrollElementIntoLocalContainer(messagesEnd, {
			block: "end",
			behavior: "smooth",
		});

		assert.equal(scrolled, true);
		assert.deepEqual(chatContainer.scrollToCalls, [{ top: 800, behavior: "smooth" }]);
		assert.equal(windowScrollToCalls.length, 0);
		assert.equal(mockBody.scrollToCalls.length, 0);
	});

	it("respects offsetTop and scrollMarginTop on block='start' so headings never hide under sticky bars", () => {
		const panel = makeMockElement({
			rect: { top: 60, bottom: 560, left: 0, right: 390, width: 390, height: 500 },
			parent: mockBody,
			scrollTop: 100,
			scrollHeight: 1600,
			clientHeight: 500,
			overflowY: "auto",
		});
		const heading = makeMockElement({
			rect: { top: 460, bottom: 500, left: 0, right: 390, width: 390, height: 40 },
			parent: panel,
			scrollMarginTop: "24px",
		});

		const scrolled = scrollElementIntoLocalContainer(heading, {
			block: "start",
			offsetTop: 16,
			behavior: "smooth",
		});

		assert.equal(scrolled, true);
		assert.deepEqual(panel.scrollToCalls, [{ top: 460, behavior: "smooth" }]);
	});

	it("centers vertically on block='center' and clamps to [0, maxTop]", () => {
		const panel = makeMockElement({
			rect: { top: 0, bottom: 400, left: 0, right: 390, width: 390, height: 400 },
			parent: mockBody,
			scrollTop: 0,
			scrollHeight: 1000,
			clientHeight: 400,
			overflowY: "auto",
		});
		const field = makeMockElement({
			rect: { top: 550, bottom: 600, left: 0, right: 390, width: 390, height: 50 },
			parent: panel,
		});

		assert.equal(
			scrollElementIntoLocalContainer(field, {
				block: "center",
				behavior: "smooth",
			}),
			true,
		);
		assert.deepEqual(panel.scrollToCalls, [{ top: 375, behavior: "smooth" }]);
	});

	it("scrolls horizontal tab strip ONLY horizontally without scrolling outer vertical container", () => {
		const outerVertical = makeMockElement({
			rect: { top: 0, bottom: 800, left: 0, right: 390, width: 390, height: 800 },
			parent: mockBody,
			scrollTop: 200,
			scrollHeight: 2000,
			clientHeight: 800,
			overflowY: "auto",
		});
		const tabStrip = makeMockElement({
			rect: { top: 50, bottom: 100, left: 10, right: 310, width: 300, height: 50 },
			parent: outerVertical,
			scrollLeft: 0,
			scrollWidth: 900,
			clientWidth: 300,
			overflowX: "auto",
			overflowY: "hidden",
		});
		const activeTab = makeMockElement({
			rect: { top: 52, bottom: 96, left: 410, right: 510, width: 100, height: 44 },
			parent: tabStrip,
		});

		const scrolled = scrollElementIntoLocalContainer(activeTab, {
			inline: "center",
			behavior: "smooth",
		});

		assert.equal(scrolled, true);
		assert.deepEqual(tabStrip.scrollToCalls, [{ left: 300, behavior: "smooth" }]);
		assert.equal(outerVertical.scrollToCalls.length, 0);
		assert.equal(outerVertical.scrollTop, 200);
		assert.equal(windowScrollToCalls.length, 0);
	});

	it("handles block='nearest' as a no-op when element is already visible", () => {
		const list = makeMockElement({
			rect: { top: 100, bottom: 500, left: 0, right: 390, width: 390, height: 400 },
			parent: mockBody,
			scrollTop: 100,
			scrollHeight: 1000,
			clientHeight: 400,
			overflowY: "auto",
		});
		const visibleRow = makeMockElement({
			rect: { top: 180, bottom: 240, left: 0, right: 390, width: 390, height: 60 },
			parent: list,
		});

		assert.equal(
			scrollElementIntoLocalContainer(visibleRow, { block: "nearest" }),
			false,
		);
		assert.equal(list.scrollToCalls.length, 0);
	});

	it("downgrades smooth to auto when prefers-reduced-motion: reduce is active", () => {
		reducedMotion = true;
		const list = makeMockElement({
			rect: { top: 0, bottom: 300, left: 0, right: 390, width: 390, height: 300 },
			parent: mockBody,
			scrollTop: 0,
			scrollHeight: 1000,
			clientHeight: 300,
			overflowY: "auto",
		});
		const farRow = makeMockElement({
			rect: { top: 500, bottom: 560, left: 0, right: 390, width: 390, height: 60 },
			parent: list,
		});

		const scrolled = scrollElementIntoLocalContainer(farRow, {
			block: "nearest",
			behavior: "smooth",
		});

		assert.equal(scrolled, true);
		assert.deepEqual(list.scrollToCalls, [{ top: 260, behavior: "auto" }]);
	});

	it("falls back to direct scrollTop/scrollLeft assignment when scrollTo is unavailable (jsdom)", () => {
		const strip = makeMockElement({
			rect: { top: 0, bottom: 50, left: 0, right: 200, width: 200, height: 50 },
			parent: mockBody,
			scrollLeft: 0,
			scrollWidth: 600,
			clientWidth: 200,
			overflowX: "auto",
			withScrollTo: false,
		});
		const tab = makeMockElement({
			rect: { top: 0, bottom: 44, left: 260, right: 360, width: 100, height: 44 },
			parent: strip,
		});

		assert.equal(
			scrollElementIntoLocalContainer(tab, {
				container: strip,
				inline: "nearest",
			}),
			true,
		);
		assert.equal(strip.scrollLeft, 160);
	});

	it("returns false safely when target rect contains NaN", () => {
		const list = makeMockElement({
			rect: { top: 0, bottom: 300, left: 0, right: 390, width: 390, height: 300 },
			parent: mockBody,
			scrollHeight: 1000,
			clientHeight: 300,
			overflowY: "auto",
		});
		const brokenTarget = makeMockElement({
			rect: { top: Number.NaN, bottom: 100, left: 0, right: 100, width: 100, height: 100 },
			parent: list,
		});

		assert.equal(
			scrollElementIntoLocalContainer(brokenTarget, { block: "start" }),
			false,
		);
		assert.equal(list.scrollToCalls.length, 0);
	});
});
