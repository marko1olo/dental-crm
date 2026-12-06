import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToString, renderToStaticMarkup } from "react-dom/server";
import { ShiftSecondaryAccordion } from "../../../shiftViewModules/ShiftSecondaryAccordion";
import { DoctorShiftCashSection } from "../DoctorShiftCashSection";
import {
	DoctorShiftEarningsCard,
	isDoctorEarningsRoleVisible,
} from "../cashSection/DoctorShiftEarningsCard";
import { buildDoctor30dSparklineStats } from "../cashSection/useDoctorShiftEarnings30d";
import { MobileShiftBottomBar } from "../mobileCockpit/MobileShiftBottomBar";
import { MobileShiftHeroCard } from "../mobileCockpit/MobileShiftHeroCard";

function cleanSsrHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

describe("Mandate 8e & 8n: Doctor Shift Role Separation Invariant", () => {
	it("renders DoctorShiftEarningsCard when userRole is 'doctor'", () => {
		const rawHtml = renderToString(
			<DoctorShiftCashSection
				totalRevenueRub={150000}
				doctorCommissionPct={35}
				estimatedDoctorPayoutRub={52500}
				doctorFullName="Д-р Иванов И.И."
				clinicName="ООО Денте"
				userRole="doctor"
				completedPatientsCount={5}
				totalAppointmentsCount={6}
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		// Must render the clinical earnings card
		assert.ok(html.includes("doctor-shift-earnings-card"), "Must have doctor-shift-earnings-card testid");
		assert.ok(html.includes("Выработка и доход за смену"), "Must have earnings card title");
		assert.ok(html.includes("Врач: Д-р Иванов И.И."), "Must display doctor full name cleanly");
		assert.ok(html.includes("35% гонорар"), "Must display honorarium rate");
		assert.ok(html.includes("52 500"), "Must display estimated doctor payout");
		assert.ok(html.includes("150 000"), "Must display total service revenue");
		assert.ok(html.includes("5"), "Must display completed patients");
		assert.ok(html.includes("из 6"), "Must display total appointments");

		// STRICT PROHIBITION: Doctor MUST NOT see safe encashment or cash drawer counting
		assert.strictEqual(html.includes("Инкассация наличной выручки"), false, "Doctor must NOT see encashment");
		assert.strictEqual(html.includes("Денежный ящик"), false, "Doctor must NOT see cash drawer");
		assert.strictEqual(html.includes("Размен 5 000"), false, "Doctor must NOT see change float");
		assert.strictEqual(html.includes("Провести инкассацию"), false, "Doctor must NOT see encashment action button");
	});

	it("renders cashier operations when userRole is administrator", () => {
		const rawHtml = renderToString(
			<DoctorShiftCashSection
				totalRevenueRub={150000}
				doctorCommissionPct={35}
				estimatedDoctorPayoutRub={52500}
				doctorFullName="Д-р Иванов И.И."
				clinicName="ООО Денте"
				userRole="administrator"
				cashSummary={{
					totalRevenueRub: 150000,
					cashRub: 45000,
					cardRub: 75000,
					sbpRub: 30000,
					depositRub: 0,
				}}
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		// Admin sees cashier controls and cash breakdown
		assert.ok(html.includes("Наличные в кассе"), "Admin must see cash breakdown");
		assert.ok(html.includes("Инкассация"), "Admin must see encashment section");
		assert.ok(html.includes("Денежный ящик"), "Admin must see cash drawer");
	});

	it("Mobile: hides cash-in/out button when userRole is 'doctor'", () => {
		const rawHtml = renderToString(
			<MobileShiftBottomBar
				isShiftOpen={true}
				onToggleShift={() => {}}
				userRole="doctor"
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		// Doctor does not see "Касса" button (btn-mobile-cash-ops)
		assert.strictEqual(html.includes("btn-mobile-cash-ops"), false, "Doctor must not see cash ops button");
		// Doctor sees "Расходники" and primary toggle
		assert.ok(html.includes("btn-mobile-consumables"), "Doctor must see consumables");
		assert.ok(html.includes("btn-mobile-primary-shift-toggle"), "Doctor must see shift toggle button");
	});

	it("Mobile: shows cash-in/out button when userRole is undefined or administrator", () => {
		const rawHtml = renderToString(
			<MobileShiftBottomBar
				isShiftOpen={true}
				onToggleShift={() => {}}
				userRole="administrator"
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		assert.ok(html.includes("btn-mobile-cash-ops"), "Admin must see cash ops button");
		assert.ok(html.includes("btn-mobile-consumables"), "Admin must see consumables");
	});

	it("Mobile Hero: hides cash drawer channels when userRole is 'doctor'", () => {
		const rawHtml = renderToString(
			<MobileShiftHeroCard
				doctorName="Д-р Смирнова Е.В."
				totalRevenueRub={50000}
				cashInDrawerRub={20000}
				cardSumRub={20000}
				sbpSumRub={10000}
				doctorCommissionPct={30}
				estimatedDoctorPayoutRub={15000}
				userRole="doctor"
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		assert.ok(html.includes("Выручка за день"), "Must show daily revenue");
		assert.ok(html.includes("Начислено врачу (30%):"), "Must show doctor payout strip");
		// Channels grid is hidden for doctor
		assert.strictEqual(html.includes("mobile-shift-channels-grid"), false, "Must hide cash drawer channels for doctor");
	});

	it("DoctorShiftEarningsCard renders 30d DenteSparkline with isolated SVG useId(), DenteMoney kopecks, zero inline hex/style bloat, and Solo 8n copy", () => {
		const series30d = [
			{ date: "2026-11-01", grossRevenueKopecks: 3_000_000, netBaseKopecks: 2_800_000, doctorEarnedKopecks: 840_000, appointmentsCount: 3 },
			{ date: "2026-11-02", grossRevenueKopecks: 0, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 0 },
			{ date: "2026-11-03", grossRevenueKopecks: 4_500_000, netBaseKopecks: 4_200_000, doctorEarnedKopecks: 1_260_000, appointmentsCount: 5 },
		];
		const stats = buildDoctor30dSparklineStats(series30d);
		assert.equal(stats.totalEarned30dKopecks, 2_100_000);
		assert.equal(stats.activeDaysCount, 2);
		assert.equal(stats.totalAppointments30d, 8);
		assert.deepEqual(stats.sparklineValues, [840_000, 0, 1_260_000]);

		const emptyStats = buildDoctor30dSparklineStats([
			{ date: "2026-11-01", grossRevenueKopecks: 0, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 0 },
		]);
		assert.equal(emptyStats.hasSeriesData, false);
		assert.equal(emptyStats.sparklineValues.length, 0);

		const rawHtml = renderToStaticMarkup(
			<div className="space-y-2">
				<DoctorShiftEarningsCard
					totalRevenueRub={150000}
					doctorCommissionPct={35}
					estimatedDoctorPayoutRub={52500}
					totalRevenueKopecks={15_000_000}
					estimatedDoctorPayoutKopecks={5_250_000}
					doctorFullName="Д-р Орлов А.В."
					userRole="doctor"
					clinicMode="solo_doctor"
					completedPatientsCount={4}
					totalAppointmentsCount={6}
					timeseries30d={series30d}
					onPrintStatement={() => {}}
				/>
				<DoctorShiftEarningsCard
					totalRevenueRub={90000}
					doctorCommissionPct={30}
					estimatedDoctorPayoutRub={27000}
					userRole="solo_doctor"
					timeseries30d={series30d}
				/>
			</div>,
		);
		const html = cleanSsrHtml(rawHtml);
		assert.ok(html.includes("doctor-30d-earnings-sparkline"), "Must render 30d sparkline container");
		assert.ok(html.includes("Личный доход за 30 дней"), "Must adapt copy for solo_doctor (Mandate 8n)");
		assert.ok(html.includes("21 000 ₽"), "Must render exact 30d earned kopecks via DenteMoney");
		assert.ok(html.includes("2 активных дня · 8 приёмов"), "Must use proper Russian pluralization");

		const proportionalStats = buildDoctor30dSparklineStats(
			[
				{ date: "2026-12-01", grossRevenueKopecks: 1_000_000, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 1 },
				{ date: "2026-12-02", grossRevenueKopecks: 3_000_000, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 2 },
			],
			1_000_000,
			4_000_000,
		);
		assert.equal(proportionalStats.hasSeriesData, true);
		assert.deepEqual(proportionalStats.sparklineValues, [250_000, 750_000]);
		assert.equal(html.includes("style="), false, "Must have zero inline style attributes");
		assert.equal(html.includes("Физиологическая норма"), false, "Must have zero norm duplicates");
		assert.equal((html.match(/data-testid="btn-doctor-statement"/g) ?? []).length, 1, "Must render a single print statement button without duplicate");

		const gradIds = [...html.matchAll(/<linearGradient[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
		assert.equal(gradIds.length, 2, "Two mounted cards must each emit a linearGradient");
		assert.equal(new Set(gradIds).size, 2, "SVG gradient IDs must be isolated across instances via useId()");
	});

	it("Mandate 8n RBAC: hides DoctorShiftEarningsCard (0px) in irrelevant roles (registrar, assistant, curator)", () => {
		assert.equal(isDoctorEarningsRoleVisible("doctor"), true);
		assert.equal(isDoctorEarningsRoleVisible("solo_doctor"), true);
		assert.equal(isDoctorEarningsRoleVisible("registrar"), false);
		assert.equal(isDoctorEarningsRoleVisible("assistant"), false);
		assert.equal(isDoctorEarningsRoleVisible("curator"), false);

		for (const role of ["registrar", "assistant", "curator", "nurse", "marketer"]) {
			const html = renderToStaticMarkup(
				<DoctorShiftCashSection
					totalRevenueRub={50000}
					doctorCommissionPct={30}
					estimatedDoctorPayoutRub={15000}
					userRole={role}
				/>,
			);
			assert.equal(html, "", `Role ${role} must render 0px empty output for DoctorShiftCashSection`);
		}
	});

	it("ShiftSecondaryAccordion expands and collapses on real DenteButton click", async () => {
		interface TestClickEvent {
			type: string;
			bubbles: boolean;
			cancelable: boolean;
			target: TestDomNode;
			currentTarget: TestDomNode | null;
			defaultPrevented: boolean;
			preventDefault: () => void;
			stopPropagation: () => void;
			_stopped?: boolean | undefined;
		}
		interface TestDomNode {
			nodeType: number;
			tagName: string;
			nodeName: string;
			namespaceURI?: string | undefined;
			textContent: string;
			style: Record<string, string>;
			dataset: Record<string, string>;
			childNodes: TestDomNode[];
			children: TestDomNode[];
			parentNode: TestDomNode | null;
			ownerDocument: TestDocument | null;
			disabled?: boolean | undefined;
			value?: string | undefined;
			type?: string | undefined;
			className?: string | undefined;
			appendChild: (child: TestDomNode) => TestDomNode;
			insertBefore: (child: TestDomNode, ref: TestDomNode | null) => TestDomNode;
			removeChild: (child: TestDomNode) => TestDomNode;
			setAttribute: (name: string, val: string) => void;
			getAttribute: (name: string) => string | null;
			hasAttribute: (name: string) => boolean;
			removeAttribute: (name: string) => void;
			addEventListener: (type: string, fn: (ev: TestClickEvent) => void) => void;
			removeEventListener: (type: string, fn: (ev: TestClickEvent) => void) => void;
			dispatchEvent: (ev: TestClickEvent) => boolean;
			querySelectorAll: (selector: string) => TestDomNode[];
			focus: () => void;
			blur: () => void;
			contains: (other: TestDomNode | null) => boolean;
		}
		interface TestDocument {
			nodeType: number;
			activeElement: TestDomNode | null;
			documentElement: TestDomNode | null;
			body: TestDomNode | null;
			createElement: (tag: string) => TestDomNode;
			createElementNS: (ns: string, tag: string) => TestDomNode;
			createTextNode: (txt: string) => TestDomNode;
			createComment: () => TestDomNode;
			addEventListener: (type: string, fn: (ev: TestClickEvent) => void) => void;
			removeEventListener: (type: string, fn: (ev: TestClickEvent) => void) => void;
		}

		const makeTextNode = (getDoc: () => TestDocument, txt: string): TestDomNode => {
			let text = txt;
			const textNode: TestDomNode = {
				nodeType: 3,
				tagName: "#text",
				nodeName: "#text",
				get textContent() {
					return text;
				},
				set textContent(v: string) {
					text = String(v);
				},
				style: {},
				dataset: {},
				childNodes: [],
				children: [],
				parentNode: null,
				ownerDocument: getDoc(),
				appendChild: (c) => c,
				insertBefore: (c) => c,
				removeChild: (c) => c,
				setAttribute: () => {},
				getAttribute: () => null,
				hasAttribute: () => false,
				removeAttribute: () => {},
				addEventListener: () => {},
				removeEventListener: () => {},
				dispatchEvent: () => true,
				querySelectorAll: () => [],
				focus: () => {},
				blur: () => {},
				contains: () => false,
			};
			return textNode;
		};

		const makeElement = (getDoc: () => TestDocument, tag: string, ns?: string): TestDomNode => {
			const attrs = new Map<string, string>();
			const listeners = new Map<string, Array<(ev: TestClickEvent) => void>>();
			const childNodes: TestDomNode[] = [];
			const node: TestDomNode = {
				nodeType: 1,
				tagName: tag.toUpperCase(),
				nodeName: tag.toUpperCase(),
				namespaceURI: ns,
				get textContent() {
					return childNodes.map((c) => c.textContent).join("");
				},
				set textContent(v: string) {
					childNodes.length = 0;
					if (v) {
						node.appendChild(makeTextNode(getDoc, String(v)));
					}
				},
				style: {},
				dataset: {},
				childNodes,
				children: childNodes,
				parentNode: null,
				ownerDocument: getDoc(),
				appendChild(child) {
					if (child.parentNode) child.parentNode.removeChild(child);
					child.parentNode = node;
					childNodes.push(child);
					return child;
				},
				insertBefore(child, ref) {
					if (child.parentNode) child.parentNode.removeChild(child);
					child.parentNode = node;
					const idx = ref ? childNodes.indexOf(ref) : -1;
					if (idx >= 0) childNodes.splice(idx, 0, child);
					else childNodes.push(child);
					return child;
				},
				removeChild(child) {
					const idx = childNodes.indexOf(child);
					if (idx >= 0) childNodes.splice(idx, 1);
					child.parentNode = null;
					return child;
				},
				setAttribute(name, val) {
					attrs.set(name, String(val));
					if (name === "disabled") node.disabled = true;
				},
				getAttribute(name) {
					return attrs.get(name) ?? null;
				},
				hasAttribute(name) {
					return attrs.has(name);
				},
				removeAttribute(name) {
					attrs.delete(name);
					if (name === "disabled") node.disabled = false;
				},
				addEventListener(type, fn) {
					const arr = listeners.get(type) ?? [];
					arr.push(fn);
					listeners.set(type, arr);
				},
				removeEventListener(type, fn) {
					const arr = listeners.get(type);
					if (arr) listeners.set(type, arr.filter((f) => f !== fn));
				},
				dispatchEvent(ev) {
					let cur: TestDomNode | null = node;
					while (cur && !ev._stopped) {
						ev.currentTarget = cur;
						const curListeners = cur === node ? listeners.get(ev.type) : undefined;
						if (curListeners) {
							for (const fn of [...curListeners]) fn(ev);
						}
						if (cur !== node) {
							cur.dispatchEvent({ ...ev, bubbles: false, currentTarget: cur });
						}
						if (!ev.bubbles) break;
						cur = cur.parentNode;
					}
					return !ev.defaultPrevented;
				},
				querySelectorAll(selector) {
					const match = /^\[([a-z0-9-]+)="([^"]+)"\]$/i.exec(selector.trim());
					if (!match) return [];
					const attrName = match[1] ?? "";
					const attrVal = match[2] ?? "";
					const out: TestDomNode[] = [];
					const walk = (cur: TestDomNode) => {
						if (cur.nodeType === 1 && cur.getAttribute(attrName) === attrVal) {
							out.push(cur);
						}
						for (const ch of cur.childNodes) walk(ch);
					};
					walk(node);
					return out;
				},
				focus() {},
				blur() {},
				contains(other) {
					let cur = other;
					while (cur) {
						if (cur === node) return true;
						cur = cur.parentNode;
					}
					return false;
				},
			};
			return node;
		};

		const docListeners = new Map<string, Array<(ev: TestClickEvent) => void>>();
		const doc: TestDocument = {
			nodeType: 9,
			activeElement: null,
			documentElement: null,
			body: null,
			createElement: (tag) => makeElement(() => doc, tag),
			createElementNS: (ns, tag) => makeElement(() => doc, tag, ns),
			createTextNode: (txt) => makeTextNode(() => doc, txt),
			createComment: () => makeTextNode(() => doc, ""),
			addEventListener(type, fn) {
				const arr = docListeners.get(type) ?? [];
				arr.push(fn);
				docListeners.set(type, arr);
			},
			removeEventListener(type, fn) {
				const arr = docListeners.get(type);
				if (arr) docListeners.set(type, arr.filter((f) => f !== fn));
			},
		};
		const htmlEl = makeElement(() => doc, "html");
		const bodyEl = makeElement(() => doc, "body");
		htmlEl.appendChild(bodyEl);
		doc.documentElement = htmlEl;
		doc.body = bodyEl;

		const triggerClick = (target: Element) => {
			let stopped = false;
			const ev = {
				type: "click",
				bubbles: true,
				cancelable: true,
				target,
				currentTarget: target,
				defaultPrevented: false,
				preventDefault() {
					this.defaultPrevented = true;
				},
				stopPropagation() {
					stopped = true;
				},
			};
			Reflect.apply(target.dispatchEvent, target, [ev]);
			if (!stopped) {
				for (const fn of docListeners.get("click") ?? []) {
					Reflect.apply(fn, doc, [ev]);
				}
			}
		};

		class FakeNode {}
		class FakeElement extends FakeNode {}
		class FakeHTMLElement extends FakeElement {}
		class FakeHTMLIFrameElement extends FakeHTMLElement {}

		const prevDoc = globalThis.document;
		const prevWin = globalThis.window;
		const prevNode = Reflect.get(globalThis, "Node");
		const prevElement = Reflect.get(globalThis, "Element");
		const prevHTMLElement = Reflect.get(globalThis, "HTMLElement");
		const prevHTMLIFrameElement = Reflect.get(globalThis, "HTMLIFrameElement");
		const prevActEnv = Reflect.get(globalThis, "IS_REACT_ACT_ENVIRONMENT");
		const prevFetch = globalThis.fetch;

		Reflect.set(globalThis, "Node", FakeNode);
		Reflect.set(globalThis, "Element", FakeElement);
		Reflect.set(globalThis, "HTMLElement", FakeHTMLElement);
		Reflect.set(globalThis, "HTMLIFrameElement", FakeHTMLIFrameElement);
		Reflect.set(globalThis, "document", doc);
		Reflect.set(globalThis, "window", {
			document: doc,
			HTMLIFrameElement: FakeHTMLIFrameElement,
			HTMLElement: FakeHTMLElement,
			Element: FakeElement,
			Node: FakeNode,
			addEventListener: () => {},
			removeEventListener: () => {},
			location: { hash: "#shift", pathname: "/" },
		});
		Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
		Reflect.set(
			globalThis,
			"fetch",
			async () =>
				new Response(JSON.stringify({ ok: true, data: { visits: [] } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
		);

		const container = globalThis.document.createElement("div");
		globalThis.document.body?.appendChild(container);
		const root = createRoot(container);

		try {
			await act(async () => {
				root.render(<ShiftSecondaryAccordion />);
			});

			const toggleBtnInitial = container.querySelectorAll('[data-testid="btn-shift-secondary-toggle"]')[0];
			assert.ok(toggleBtnInitial, "Toggle button must be rendered");
			assert.equal(toggleBtnInitial.getAttribute("aria-expanded"), "false");
			assert.ok((toggleBtnInitial.textContent ?? "").includes("Развернуть"), "Initial label must be Развернуть");
			assert.equal(
				(container.textContent ?? "").includes("Контроль качества ЭМК Главным врачом"),
				false,
				"Collapsed accordion must not mount EMK board",
			);

			await act(async () => {
				triggerClick(toggleBtnInitial);
			});

			const toggleBtnExpanded = container.querySelectorAll('[data-testid="btn-shift-secondary-toggle"]')[0];
			assert.ok(toggleBtnExpanded);
			assert.equal(toggleBtnExpanded.getAttribute("aria-expanded"), "true");
			assert.ok((toggleBtnExpanded.textContent ?? "").includes("Свернуть"), "Expanded label must switch to Свернуть");
			assert.ok(
				(container.textContent ?? "").includes("Контроль качества ЭМК Главным врачом"),
				"Clicking Развернуть must mount EmkControlBoard",
			);

			const intelTab = container.querySelectorAll('[data-testid="tab-shift-secondary-intelligence"]')[0];
			assert.ok(intelTab);
			await act(async () => {
				triggerClick(intelTab);
			});
			assert.equal(
				(container.textContent ?? "").includes("Контроль качества ЭМК Главным врачом"),
				false,
				"Switching to Операционный контроль смены tab must swap tab content",
			);

			await act(async () => {
				triggerClick(toggleBtnExpanded);
			});

			const toggleBtnCollapsed = container.querySelectorAll('[data-testid="btn-shift-secondary-toggle"]')[0];
			assert.ok(toggleBtnCollapsed);
			assert.equal(toggleBtnCollapsed.getAttribute("aria-expanded"), "false");
			assert.ok((toggleBtnCollapsed.textContent ?? "").includes("Развернуть"), "Second click must collapse back to Развернуть");
		} finally {
			await act(async () => {
				root.unmount();
			});
			Reflect.set(globalThis, "document", prevDoc);
			Reflect.set(globalThis, "window", prevWin);
			Reflect.set(globalThis, "Node", prevNode);
			Reflect.set(globalThis, "Element", prevElement);
			Reflect.set(globalThis, "HTMLElement", prevHTMLElement);
			Reflect.set(globalThis, "HTMLIFrameElement", prevHTMLIFrameElement);
			Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", prevActEnv);
			Reflect.set(globalThis, "fetch", prevFetch);
		}
	});
});
