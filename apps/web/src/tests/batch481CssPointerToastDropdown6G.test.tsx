/**
 * batch481CssPointerToastDropdown6G.test.tsx
 *
 * PostCSS AST + SSR + Behavioral verification for Batch 481 (Audit30-RO §4):
 * 1. All 7 `touchStyles/*.css` files scope `[data-pointer="coarse"]` and `[data-platform="android"]`
 *    under `@media (max-width: 1023px)` (plus explicit `html.mobile-touch-shell`), protecting
 *    touchscreen PCs >= 1024px from 44-48px bloat.
 * 2. `modalMobileBottomSheet.css` removes `!important` from `animation` (and legacy sheet props),
 *    uses `88dvh` (and `calc(88dvh - 140px)`), and removes the duplicate `@media (max-width: 768px)` block.
 * 3. `overflowModalViewport.css` drops dead `#payment-checkout-bar` selectors, uses RTL logical
 *    properties, and carries zero `!important` inside `layer(overrides)`.
 * 4. `components/ui/uiPrimitives.css` removes duplicate `:root { --z-* }` and omits duplicate
 *    `@layer` order declaration so `styles/index.css` remains the single SSOT
 *    (`tokens, theme, base, legacy, components, utilities, overrides`, matching `tailwind.css`).
 * 5. `GlobalToast` + `shadowAnalystMobile.css` align on bottom-right desktop modal toast,
 *    top-modal mobile bottom placement (`data-modal-placement="top"`), `--bottom-nav-height` SSOT,
 *    `aria-label="Закрыть уведомление"`, and zero `subtree+class` `MutationObserver`.
 * 6. `DenteDropdownMenu` exports `computeDropdownGeometry` clamping real measured widths (`300px`/`320px`)
 *    within viewport bounds, raises mobile sheet backdrop to `z-[var(--z-modal-popover,150)]`, and drops
 *    silent `truncate` from menu labels/descriptions.
 * 7. `DenteButton` preserves Mandate 8e autonomy, reports ignored `disabled={true}` via
 *    `resolveDenteButtonAutonomy`, and drops silent `truncate` on regular single-line CTAs while
 *    preserving `sr-only` compatibility.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type AtRule, type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GlobalToast, GlobalToastView } from "../components/GlobalToast";
import {
	DenteButton,
	resolveDenteButtonAutonomy,
} from "../components/ui/DenteButton";
import {
	computeDropdownGeometry,
	DenteDropdownMenu,
} from "../components/ui/DenteDropdownMenu";
import { ResponsiveModalSurface } from "../components/ui/ResponsiveModalSurface";
import { createComponentRunner } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TOUCH_COARSE_FILES = [
	"styles/touchStyles/touchTargetPrimitives.css",
	"styles/touchStyles/touchBottomBarActions.css",
	"styles/touchStyles/touchChairsideGlove.css",
	"styles/touchStyles/touchDrawerPills.css",
	"styles/touchStyles/touchGloveSpacing.css",
	"styles/touchStyles/touchHeaderControls.css",
	"styles/touchStyles/touchTableActions.css",
] as const;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), {
		from: relPath,
	});
}

function hasMaxWidthAtMost1023(node: postcss.Node): boolean {
	let curr = node.parent;
	while (curr) {
		if (curr.type === "atrule" && (curr as AtRule).name.toLowerCase() === "media") {
			const params = (curr as AtRule).params;
			const m = /max-width\s*:\s*(\d+(?:\.\d+)?)px/i.exec(params);
			if (m && Number(m[1]) <= 1023) return true;
		}
		curr = curr.parent;
	}
	return false;
}

function findUnboundedCoarseOrAndroidSelectors(root: Root, label: string): string[] {
	const hits: string[] = [];
	root.walkRules((rule) => {
		const sel = rule.selector;
		if (!sel.includes('[data-pointer="coarse"]') && !sel.includes('[data-platform="android"]')) {
			return;
		}
		if (!hasMaxWidthAtMost1023(rule)) {
			hits.push(`${label}:${rule.source?.start?.line ?? 0} ${sel.replace(/\s+/g, " ").trim()}`);
		}
	});
	return hits;
}

function collectImportantDecls(root: Root, label: string): string[] {
	const hits: string[] = [];
	root.walkDecls((decl) => {
		if (decl.important) {
			hits.push(`${label}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value} !important`);
		}
	});
	return hits;
}

function collectGlobalToastRootViolations(root: Root): string[] {
	const issues: string[] = [];
	root.walkAtRules("media", (at) => {
		if (!at.params.includes("min-width: 768px")) return;
		at.walkRules((rule) => {
			if (rule.selector.includes(":not(.copilot-studio-open)")) {
				rule.walkDecls((decl) => {
					if (decl.prop === "top" && decl.value !== "auto") {
						issues.push(`Desktop modal toast sets top: ${decl.value}`);
					}
					if (decl.prop === "left" && decl.value === "50%") {
						issues.push("Desktop modal toast centers over header (left: 50%)");
					}
				});
			}
		});
	});
	return issues;
}

describe("Batch 481: Touch PC density, CSS DAG, Modal/RTL hygiene, GlobalToast, Dropdown & Button (6G)", () => {
	it("1. All 7 touchStyles/*.css scope [data-pointer=coarse] & [data-platform=android] to <=1023px and keep html.mobile-touch-shell", () => {
		for (const relPath of TOUCH_COARSE_FILES) {
			const root = parseCss(relPath);
			assert.deepEqual(
				findUnboundedCoarseOrAndroidSelectors(root, relPath),
				[],
				`${relPath} must not inflate controls on PC >=1024px`,
			);
			const raw = root.toString();
			assert.ok(
				raw.includes("html.mobile-touch-shell"),
				`${relPath} must preserve explicit html.mobile-touch-shell opt-in`,
			);
		}

		// Negative synthetic guard: unbounded coarse rule must be caught
		const bad = postcss.parse('[data-pointer="coarse"] .primary-button { min-height: 44px !important; }');
		assert.equal(findUnboundedCoarseOrAndroidSelectors(bad, "synthetic.css").length, 1);
		const badAndroid = postcss.parse('[data-platform="android"] select { min-height: 44px; }');
		assert.equal(findUnboundedCoarseOrAndroidSelectors(badAndroid, "synthetic.css").length, 1);
		const good = postcss.parse('@media (max-width: 1023px) { [data-pointer="coarse"] .primary-button { min-height: 44px; } }');
		assert.equal(findUnboundedCoarseOrAndroidSelectors(good, "synthetic.css").length, 0);
	});

	it("2. modalMobileBottomSheet.css drops !important, uses 88dvh, and removes duplicate mobile close block", () => {
		const root = parseCss("styles/modalStyles/modalMobileBottomSheet.css");
		assert.deepEqual(collectImportantDecls(root, "modalMobileBottomSheet.css"), []);

		const raw = root.toString();
		assert.ok(raw.includes("max-height: 88dvh;"), "Bottom sheet must enforce 88dvh");
		assert.ok(raw.includes("max-height: calc(88dvh - 140px);"), "Modal body must use 88dvh");
		assert.equal(raw.includes("calc(88vh - 140px)"), false);

		let mediaCount = 0;
		let closeRuleCount = 0;
		root.walkAtRules("media", () => {
			mediaCount += 1;
		});
		root.walkRules((r) => {
			if (r.selector.includes(".modal-close-btn")) closeRuleCount += 1;
		});
		assert.equal(mediaCount, 1, "Duplicate @media (max-width: 768px) block must stay removed");
		assert.equal(closeRuleCount, 1, "Duplicate .modal-close-btn rule must stay removed");

		// Negative guard catches injected !important animation
		const badAnim = postcss.parse(".modal-content { animation: modal-sheet-slide-up 0.25s !important; }");
		assert.equal(collectImportantDecls(badAnim, "bad.css").length, 1);
	});

	it("3. overflowModalViewport.css drops dead #payment-checkout-bar, uses RTL logical properties and 0 !important in layer(overrides)", () => {
		const root = parseCss("styles/overflowStyles/overflowModalViewport.css");
		assert.deepEqual(collectImportantDecls(root, "overflowModalViewport.css"), []);

		const liveSelectors: string[] = [];
		root.walkRules((rule) => {
			liveSelectors.push(rule.selector);
			assert.equal(rule.selector.includes("payment-checkout-bar"), false, "Dead payment-checkout-bar must stay removed");
			assert.equal(rule.selector.includes("payment-total-due-banner"), false, "Dead payment-total-due-banner must stay removed");
			rule.walkDecls((decl) => {
				assert.notEqual(decl.prop, "left", "Physical left must be replaced with inset-inline-start");
				assert.notEqual(decl.prop, "right", "Physical right must be replaced with inset-inline-end");
			});
		});
		assert.ok(
			liveSelectors.some((sel) => sel.includes(".modal-viewport-guard")),
			"Live .modal-viewport-guard selector must remain",
		);
		assert.ok(
			liveSelectors.some((sel) => sel.includes('[data-testid="lan-qr-connection-modal-backdrop"]')),
			"Live lan-qr-connection-modal-backdrop z-index guard must remain",
		);
		assert.equal(root.toString().includes("padding-left:"), false);
		assert.equal(root.toString().includes("padding-right:"), false);
	});

	it("4. styles/index.css is the single @layer DAG SSOT (theme before base) and uiPrimitives.css drops duplicate @layer order and :root --z-*", () => {
		const indexCss = readFileSync(path.join(WEB_SRC, "styles/index.css"), "utf8");
		const uiPrimitivesRoot = parseCss("components/ui/uiPrimitives.css");
		const indexRoot = parseCss("styles/index.css");

		const indexLayer = indexRoot.nodes.find((n): n is AtRule => n.type === "atrule" && n.name === "layer" && !n.nodes);
		const uiLayer = uiPrimitivesRoot.nodes.find((n): n is AtRule => n.type === "atrule" && n.name === "layer" && !n.nodes);
		assert.ok(indexLayer, "styles/index.css must declare canonical @layer order");
		assert.equal(
			indexLayer.params.trim(),
			"tokens, theme, base, legacy, components, utilities, overrides",
			"styles/index.css must keep Tailwind v4 theme layer between tokens and base (B599)",
		);
		assert.equal(
			uiLayer,
			undefined,
			"uiPrimitives.css must not redeclare a conflicting @layer order (single SSOT in styles/index.css)",
		);
		assert.ok(indexCss.includes("../components/ui/uiPrimitives.css"));

		let rootZCount = 0;
		uiPrimitivesRoot.walkRules((r) => {
			if (r.selector.trim() === ":root") {
				r.walkDecls((d) => {
					if (d.prop.startsWith("--z-")) rootZCount += 1;
				});
			}
		});
		assert.equal(rootZCount, 0, "Duplicate :root --z-* tokens must stay removed (SSOT: 01-tokens.css)");
	});

	it("5. GlobalToast & shadowAnalystMobile keep desktop modal toast clear of header and avoid heavy class/role subtree observer", () => {
		const saMobile = parseCss("styles/shadowAnalystStyles/shadowAnalystMobile.css");
		assert.deepEqual(collectGlobalToastRootViolations(saMobile), []);
		assert.ok(saMobile.toString().includes('body:has([data-modal-placement="top"]) .sa-toast'));
		assert.ok(
			saMobile.toString().includes("calc(var(--bottom-nav-height, 68px) + 90px + env(safe-area-inset-bottom, 0px))"),
		);

		const topModalSurfaceHtml = renderToStaticMarkup(
			React.createElement(ResponsiveModalSurface, {
				open: true,
				onClose: () => {},
				title: "Фильтры",
				placement: "top",
				disablePortal: true,
				children: React.createElement("div", null, "Тело"),
			}),
		);
		assert.ok(topModalSurfaceHtml.includes('data-modal-placement="top"'));

		const modalToastHtml = renderToStaticMarkup(
			React.createElement(GlobalToastView, {
				toast: { id: 481, text: "Сохранено", type: "success", duration: 3000 },
				isModalOpen: true,
				isTopModalOpen: false,
			}),
		);
		assert.ok(modalToastHtml.includes("md:bottom-4 md:right-4 md:left-auto md:top-auto md:translate-x-0"));
		assert.equal(modalToastHtml.includes("md:top-2"), false);
		assert.ok(modalToastHtml.includes('aria-label="Закрыть уведомление"'));

		const topToastHtml = renderToStaticMarkup(
			React.createElement(GlobalToastView, {
				toast: { id: 482, text: "Ошибка", type: "error", duration: 3000 },
				isModalOpen: true,
				isTopModalOpen: true,
			}),
		);
		assert.ok(topToastHtml.includes("sa-toast--modal-top"));
		assert.ok(topToastHtml.includes("max-md:top-auto max-md:bottom-[max(12px,env(safe-area-inset-bottom,12px))]"));

		// Verify live observer registration uses split body(class) + subtree(no class/role) config and disconnects on unmount
		const observedConfigs: Array<{ targetIsBody: boolean; options: MutationObserverInit }> = [];
		let disconnectCount = 0;
		const prevMutationObserver = globalThis.MutationObserver;
		const prevDocument = globalThis.document;
		const fakeBody = {
			classList: { contains: () => false },
		};
		const fakeDoc = {
			body: fakeBody,
			querySelector: () => null,
		};
		try {
			Object.defineProperty(globalThis, "document", { value: fakeDoc, configurable: true, writable: true });
			class SpyObserver {
				constructor(_cb: MutationCallback) {}
				observe(target: Node, options: MutationObserverInit) {
					observedConfigs.push({
						targetIsBody: Object.is(target, fakeBody),
						options,
					});
				}
				disconnect() {
					disconnectCount += 1;
				}
			}
			Object.defineProperty(globalThis, "MutationObserver", {
				value: SpyObserver,
				configurable: true,
				writable: true,
			});

			const runner = createComponentRunner(() => React.createElement(GlobalToast));
			runner.render({});
			assert.equal(observedConfigs.length, 2, "Expected split body-class and dialog observers");
			const bodyObs = observedConfigs.find((c) => !c.options.subtree);
			const subtreeObs = observedConfigs.find((c) => Boolean(c.options.subtree));
			assert.ok(bodyObs && subtreeObs);
			assert.equal(bodyObs.targetIsBody, true);
			assert.deepEqual(bodyObs.options.attributeFilter, ["class"]);
			assert.equal(subtreeObs.options.attributeFilter?.includes("class"), false, "Subtree observer must not watch class");
			assert.equal(subtreeObs.options.attributeFilter?.includes("role"), false, "Subtree observer must not watch role");
			assert.equal(subtreeObs.options.attributeFilter?.includes("data-modal-placement"), true);
			runner.unmount();
			assert.equal(disconnectCount, 2, "Both MutationObservers must disconnect on unmount");
		} finally {
			Object.defineProperty(globalThis, "MutationObserver", {
				value: prevMutationObserver,
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "document", {
				value: prevDocument,
				configurable: true,
				writable: true,
			});
		}

		// Negative guard catches regression back to top-center desktop toast
		const badToast = postcss.parse(
			"@media (min-width: 768px) { body:where(:not(.copilot-studio-open)) .sa-toast--modal-active { top: 8px; left: 50%; } }",
		);
		assert.equal(collectGlobalToastRootViolations(badToast).length, 2);
	});

	it("6. DenteDropdownMenu clamps real measured width (300px/320px), uses z-modal-popover (150), and avoids label truncate", () => {
		const wideRight = computeDropdownGeometry({
			rect: { top: 100, bottom: 136, left: 1350, right: 1410 },
			viewportWidth: 1440,
			viewportHeight: 900,
			menuWidth: 300,
			align: "end",
			insideModal: true,
		});
		assert.equal(wideRight.left, 1110, "End-aligned 300px menu must subtract real 300px width (1410 - 300)");
		assert.equal(wideRight.left + 300 <= 1432, true, "Menu must not clip off right edge");
		assert.equal(wideRight.measuredWidth, 300);

		const wideStartOverflow = computeDropdownGeometry({
			rect: { top: 100, bottom: 136, left: 1280, right: 1340 },
			viewportWidth: 1440,
			viewportHeight: 900,
			menuWidth: 300,
			align: "start",
			insideModal: false,
		});
		assert.equal(wideStartOverflow.left, 1132, "Start-aligned 300px menu must clamp to viewportWidth - 300 - 8");

		const narrowViewport = computeDropdownGeometry({
			rect: { top: 800, bottom: 836, left: 300, right: 360 },
			viewportWidth: 390,
			viewportHeight: 844,
			menuWidth: 360,
			align: "start",
			insideModal: false,
		});
		assert.equal(narrowViewport.openUpward, true, "Menu near bottom must flip upward");
		assert.equal(narrowViewport.left, 22, "360px menu on 390px viewport must clamp to 390 - 360 - 8 = 22");

		const oversizedViewport = computeDropdownGeometry({
			rect: { top: 800, bottom: 836, left: 300, right: 360 },
			viewportWidth: 390,
			viewportHeight: 844,
			menuWidth: 420,
			align: "start",
			insideModal: false,
		});
		assert.equal(oversizedViewport.left, 8, "Menu wider than viewport-16 (374px) must clamp left to 8");

		// Mount DenteDropdownMenu open on mobile and verify backdrop z-index and non-truncated labels (zero readFileSync)
		const prevWindow = globalThis.window;
		const prevDocument = globalThis.document;
		const prevNode = globalThis.Node;
		try {
			Object.defineProperty(globalThis, "Node", { value: class FakeNode {}, configurable: true, writable: true });
			Object.defineProperty(globalThis, "window", {
				value: {
					innerWidth: 390,
					innerHeight: 844,
					matchMedia: (q: string) => ({ matches: q.includes("767.98px") }),
					addEventListener: () => {},
					removeEventListener: () => {},
				},
				configurable: true,
				writable: true,
			});
			Object.defineProperty(globalThis, "document", {
				value: {
					nodeType: 9,
					documentElement: { classList: { contains: () => false } },
					body: { nodeType: 1 },
					addEventListener: () => {},
					removeEventListener: () => {},
				},
				configurable: true,
				writable: true,
			});

			const runnerOpen = createComponentRunner((props: { open: boolean }) =>
				React.createElement(DenteDropdownMenu, {
					open: props.open,
					title: "Действия карты пациента",
					trigger: React.createElement("button", { type: "button" }, "Ещё"),
					items: [
						{
							id: "copy",
							label: "Скопировать длинное название действия",
							description: "Подробное описание пункта без обрезки",
							onSelect: () => {},
						},
					],
				}),
			);
			runnerOpen.render({ open: false });
			const wrap = runnerOpen.findAll(
				(el) => el.type === "div" && el.props.className === "inline-flex items-center",
			)[0];
			assert.ok(wrap);
			const wrapRef = wrap.props.ref as { current: unknown };
			wrapRef.current = {
				getBoundingClientRect: () => ({ top: 100, bottom: 136, left: 20, right: 80 }),
				closest: () => null,
			};
			runnerOpen.rerender({ open: true });

			const backdrop = runnerOpen.findAll(
				(el) => el.props.role === "presentation" && String(el.props.className ?? "").includes("dente-modal-backdrop"),
			)[0];
			assert.ok(backdrop, "Mobile dropdown must render portal backdrop");
			assert.ok(
				String(backdrop.props.className).includes("z-[var(--z-modal-popover,150)]"),
				"Mobile dropdown backdrop must sit above parent modals via --z-modal-popover (150)",
			);

			const menuSpans = runnerOpen.findAll((el) => el.type === "span");
			for (const sp of menuSpans) {
				assert.equal(
					String(sp.props.className ?? "").includes("truncate"),
					false,
					`Dropdown menu label/title must not truncate: ${String(sp.props.className)}`,
				);
			}
			runnerOpen.unmount();
		} finally {
			Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
			Object.defineProperty(globalThis, "document", { value: prevDocument, configurable: true, writable: true });
			Object.defineProperty(globalThis, "Node", { value: prevNode, configurable: true, writable: true });
		}
	});

	it("7. DenteButton keeps Mandate 8e autonomy, flags ignored disabled={true}, and removes silent truncate", () => {
		const primaryDis = resolveDenteButtonAutonomy({
			variant: "primary",
			disabled: true,
			loading: false,
		});
		assert.equal(primaryDis.isAutonomous, true);
		assert.equal(primaryDis.effectiveDisabled, false);
		assert.equal(primaryDis.shouldWarnIgnoredDisabled, true);

		const primaryLoading = resolveDenteButtonAutonomy({
			variant: "primary",
			disabled: true,
			loading: true,
		});
		assert.equal(primaryLoading.effectiveDisabled, false);
		assert.equal(primaryLoading.shouldWarnIgnoredDisabled, false);

		const secondaryDis = resolveDenteButtonAutonomy({
			variant: "secondary",
			disabled: true,
			loading: false,
		});
		assert.equal(secondaryDis.isAutonomous, false);
		assert.equal(secondaryDis.effectiveDisabled, true);
		assert.equal(secondaryDis.shouldWarnIgnoredDisabled, false);

		const btnHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "primary" }, "Сохранить визит"),
		);
		assert.equal(btnHtml.includes("truncate"), false, "Regular single-line CTA must not force truncate");
		assert.ok(btnHtml.includes("whitespace-nowrap"));

		const srHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "ghost", className: "sr-only" }, "Скрыто"),
		);
		assert.ok(srHtml.includes("truncate"), "sr-only button preserves 07-tablet-chairside.css compatibility");
	});
});
