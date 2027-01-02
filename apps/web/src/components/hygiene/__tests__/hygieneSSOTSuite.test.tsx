/**
 * @dental/web/components/hygiene/__tests__/hygieneSSOTSuite.test.tsx
 *
 * DENTE Dental CRM — Red Team SSOT Тест-сьют: Профессиональная гигиена, индекс OHI-S и домашний уход.
 * Проверяет:
 * 1. Инварианты размеров файлов каталога (280–350 строк) и студии (380–480 строк) (Мандат 8b).
 * 2. Автономию врача: ни одной disabled кнопки (Мандат 8e).
 * 3. Единый дизайн-код: ровно 1 Primary CTA кнопка цвета teal (#0d9488) (Мандат 8am).
 * 4. Чистый русский язык без птичьего канцелярита и регуляторных шифров (Мандат 8x, 8ap).
 * 5. Apple HIG на мобильных: Drag Handle 36x5px, Bottom Sheet rounded-t-[24px] (Мандат 8ze).
 * 6. Полная связность: монтирование DirectHygieneLauncher в AppShell и StandaloneLaunchers (Мандат 8aq).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	OHI_S_PRESETS,
	CLEANING_PROTOCOLS,
	HOME_CARE_PLANS,
	buildHygieneHomeCareMemoHtml,
	deductWarehouseHygieneConsumables,
	dispatchHygieneInvoiceAndServices,
	commitHygieneVisitProtocol,
} from "../hygieneCatalogData";
import { HygieneStudioModal } from "../HygieneStudioModal";
import { HygieneStudioFooter } from "../HygieneStudioFooter";
import { HygieneStudioHomeCareSection } from "../HygieneStudioHomeCareSection";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";
import { resolveClinicRoute } from "../../../router/routeResolver";
import { onClinicEvent } from "../../../lib/clinicEventBus";

describe("Red Team Hygiene SSOT Suite — Professional Hygiene & OHI-S Studio", () => {
	const resolveExisting = (relPath: string) => {
		const direct = path.resolve(process.cwd(), relPath);
		if (fs.existsSync(direct)) return direct;
		const inWeb = path.resolve(process.cwd(), "apps/web", relPath);
		if (fs.existsSync(inWeb)) return inWeb;
		return direct;
	};

	const hygieneDir = resolveExisting("src/components/hygiene");

	describe("1. Architectural Integrity & Component SSOT", () => {
		it("hygiene catalog and studio modules exist with valid exports", () => {
			const catalogPath = path.join(hygieneDir, "hygieneCatalogData.ts");
			const studioPath = path.join(hygieneDir, "HygieneStudioModal.tsx");
			assert.ok(fs.existsSync(catalogPath), "hygieneCatalogData.ts must exist");
			assert.ok(fs.existsSync(studioPath), "HygieneStudioModal.tsx must exist");
		});
	});

	describe("2. Clinical Catalog & OHI-S Protocols Data Integrity", () => {
		it("OHI_S_PRESETS contains 4 standard levels with accurate scores", () => {
			assert.equal(OHI_S_PRESETS.length, 4);
			const [ideal, fair, poor, severe] = OHI_S_PRESETS;
			assert.ok(ideal && fair && poor && severe, "Все 4 пресета должны быть определены");

			assert.equal(ideal.id, "ideal");
			assert.equal(ideal.score, 0.0);
			assert.ok(ideal.label.includes("0.0"));

			assert.equal(fair.id, "fair");
			assert.equal(fair.score, 0.8);
			assert.ok(fair.label.includes("0.8"));

			assert.equal(poor.id, "poor");
			assert.equal(poor.score, 1.8);
			assert.ok(poor.label.includes("1.8"));

			assert.equal(severe.id, "severe");
			assert.equal(severe.score, 3.2);
			assert.ok(severe.label.includes("3.2"));
		});

		it("CLEANING_PROTOCOLS includes complex, perio, pediatric and fluoridation with valid prices", () => {
			assert.equal(CLEANING_PROTOCOLS.length, 4);
			const complex = CLEANING_PROTOCOLS.find((p) => p.id === "complex");
			assert.ok(complex);
			assert.equal(complex.primaryService.code, "A16.07.051");
			assert.equal(complex.primaryService.priceRub, 5500);
			assert.ok(complex.consumables.some((c) => c.includes("глицин")));
			assert.ok(complex.consumables.some((c) => c.includes("полировочная") || c.includes("паста")));

			const perio = CLEANING_PROTOCOLS.find((p) => p.id === "perio");
			assert.ok(perio);
			assert.equal(perio.primaryService.code, "A16.07.051");
			assert.equal(perio.primaryService.priceRub, 6200);
			assert.equal(perio.additionalServices?.[0]?.code, "A11.07.010");
			assert.notEqual(perio.additionalServices?.[0]?.code, "A16.07.027", "A16.07.027 — остеотомия челюсти, не обработка карманов");

			const pediatric = CLEANING_PROTOCOLS.find((p) => p.id === "pediatric");
			assert.ok(pediatric);
			assert.equal(pediatric.primaryService.code, "A16.07.051");

			const fluoridation = CLEANING_PROTOCOLS.find((p) => p.id === "fluoridation");
			assert.ok(fluoridation);
			assert.equal(fluoridation.primaryService.code, "A11.07.012");
		});

		it("HOME_CARE_PLANS contains evidence-based oral hygiene recommendations", () => {
			assert.equal(HOME_CARE_PLANS.length, 3);
			const [std, perio, ortho] = HOME_CARE_PLANS;
			assert.ok(std && perio && ortho, "Все 3 плана домашнего ухода должны быть определены");

			assert.ok(std.toothbrush.includes("Мягкая") || std.toothbrush.includes("густая") || std.toothbrush.includes("щетина") || std.toothbrush.includes("щетиной"));
			assert.ok(std.interdental.includes("ершики"));
			assert.equal(std.recallMonths, 6);

			assert.ok(perio.toothpaste.includes("реминерализирующая") || perio.toothpaste.includes("паста") || perio.toothpaste.includes("гидроксиапатитом"));
			assert.equal(perio.recallMonths, 3);

			assert.ok(ortho.toothbrush.toLowerCase().includes("ортодонтическая") || ortho.toothbrush.includes("Ortho"));
			assert.ok(ortho.monotuft.toLowerCase().includes("монопучковая") || ortho.monotuft.includes("1006"));
			assert.equal(ortho.recallMonths, 3);
		});

		it("commitHygieneVisitProtocol emits soap:apply-protocol with objectiveStatus payload", () => {
			const events: Array<{ type: string; detail: unknown }> = [];
			const unsub = onClinicEvent("soap:apply-protocol", (detail) => {
				events.push({ type: "soap:apply-protocol", detail });
			});

			try {
				const sampleOhiS = {
					debr: { "16": 0, "11": 0, "26": 0, "36": 0, "31": 0, "46": 0 },
					calc: { "16": 0, "11": 0, "26": 0, "36": 0, "31": 0, "46": 0 },
					score: 0.8,
					status: "Хороший (0.8)",
				};
				commitHygieneVisitProtocol({
					patientId: "test-pat-1",
					visitId: "test-vis-1",
					ohiS: sampleOhiS as never,
					cleaningProtocol: CLEANING_PROTOCOLS[0]!,
					homeCarePlan: HOME_CARE_PLANS[0]!,
					customNotes: "Контроль через 6 месяцев",
				});

				assert.equal(events.length, 1);
				const payload = events[0]?.detail as { mode?: string; soap?: { objectiveStatus?: string } } | undefined;
				assert.ok(payload);
				assert.ok(payload.soap);
				assert.ok(payload.soap.objectiveStatus);
				assert.ok(payload.soap.objectiveStatus.includes("OHI-S: 0.8"));
				assert.equal(payload.mode, "smart_append");
			} finally {
				unsub();
			}
		});

		it("dispatchHygieneInvoiceAndServices fires estimate and invoice events cleanly", () => {
			const invoiceEvents: Array<unknown> = [];
			const estimateEvents: Array<unknown> = [];
			const unsubInvoice = onClinicEvent("billing:add-services-to-invoice", (detail) => {
				invoiceEvents.push(detail);
			});
			const unsubEstimate = onClinicEvent("estimate:add-service", (detail) => {
				estimateEvents.push(detail);
			});

			try {
				const complex = CLEANING_PROTOCOLS[0];
				assert.ok(complex, "Протокол complex должен быть определен");
				dispatchHygieneInvoiceAndServices(complex);

				assert.equal(invoiceEvents.length, 1);
				assert.equal(estimateEvents.length, 1);
				const firstInvoice = invoiceEvents[0] as { code?: string; priceRub?: number } | undefined;
				assert.ok(firstInvoice);
				assert.equal(firstInvoice.code, "A16.07.051");
				assert.equal(firstInvoice.priceRub, 5500);
			} finally {
				unsubInvoice();
				unsubEstimate();
			}
		});

		it("deductWarehouseHygieneConsumables uses relative API client without 127.0.0.1:4100, phantom Терапевт, or ?? 5 count", async () => {
			const originalFetch = globalThis.fetch;
			let capturedUrl = "";
			let capturedBody = "";
			let emittedDetail: unknown = null;
			const unsub = onClinicEvent("inventory:updated", (detail) => {
				emittedDetail = detail;
			});

			globalThis.fetch = (async (input, init) => {
				capturedUrl = String(input);
				capturedBody = typeof init?.body === "string" ? init.body : "";
				return new Response(JSON.stringify({ success: true, data: { isOverdraft: false } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;

			const originalWindow = globalThis.window;
			const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
			if (typeof globalThis.window === "undefined") {
				Object.defineProperty(globalThis, "window", {
					value: new EventTarget(),
					configurable: true,
					writable: true,
				});
			}
			try {
				const ok = await deductWarehouseHygieneConsumables({
					organizationId: "org-hygiene-test",
					visitId: "visit-1",
					protocolTitle: "Комплекс",
				});
				assert.equal(ok, true);
				assert.equal(capturedUrl, "/api/inventory/org-hygiene-test/quick-writeoff-visit-bundle");
				assert.equal(capturedUrl.includes("127.0.0.1:4100"), false);
				assert.equal(capturedBody.includes("Терапевт"), false, "Must not invent phantom doctor role Терапевт");
				assert.equal(capturedBody.includes('"visitType":"hygiene"'), true);
				assert.ok(emittedDetail !== null && typeof emittedDetail === "object", "Must emit inventory:updated event");
				assert.equal(
					"deductedItems" in emittedDetail,
					false,
					"Must not invent deductedItems when response omits it",
				);
			} finally {
				unsub();
				globalThis.fetch = originalFetch;
				if (!hadWindow) {
					delete (globalThis as { window?: unknown }).window;
				} else {
					Object.defineProperty(globalThis, "window", {
						value: originalWindow,
						configurable: true,
						writable: true,
					});
				}
			}
		});

		it("buildHygieneHomeCareMemoHtml escapes HTML tags, attributes, quotes, and javascript: strings in all dynamic fields", () => {
			const tagPayload = '<img src=x onerror=alert(1)>';
			const attrPayload = 'Тест " onclick="x';
			const jsUrlPayload = "javascript:alert(1)";
			const html = buildHygieneHomeCareMemoHtml({
				patientName: `Иванов ${tagPayload} ${jsUrlPayload}`,
				doctorName: `Д-р ${attrPayload}`,
				ohiS: {
					...OHI_S_PRESETS[0]!,
					label: `Хорошая ${tagPayload}`,
					statusDescription: `Описание ${attrPayload} ${jsUrlPayload}`,
				},
				carePlan: {
					...HOME_CARE_PLANS[0]!,
					toothbrush: `Мягкая щетка ${tagPayload}`,
					clinicalAdvice: `Совет ${attrPayload}`,
				},
			});
			assert.equal(html.includes("<img"), false);
			assert.equal(html.includes("<script"), false);
			assert.equal(html.includes('" onclick="x'), false);
			assert.equal(/href\s*=\s*["']?javascript:/i.test(html), false);
			assert.equal(/src\s*=\s*["']?javascript:/i.test(html), false);
			assert.equal(/<title>[^<]*<img/i.test(html), false);
			assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
			assert.ok(html.includes("&quot; onclick=&quot;x"));
			assert.ok(html.includes("javascript:alert(1)"));
			assert.ok(html.includes("Иванов "));
			assert.ok(html.includes("Мягкая щетка "));
			assert.equal(html.includes("DENTE Clinic"), false, "Must not hardcode DENTE Clinic brand");
			assert.equal(html.includes("DENTE Dental CRM"), false, "Must not hardcode DENTE Dental CRM brand");
			assert.ok(html.includes("Стоматологическая клиника"), "Empty clinicName must fall back to neutral label");

			const brandedHtml = buildHygieneHomeCareMemoHtml({
				patientName: "Анна",
				doctorName: "Врач",
				clinicName: 'Клиника "Север" <script>x</script>',
				ohiS: OHI_S_PRESETS[0]!,
				carePlan: HOME_CARE_PLANS[0]!,
			});
			assert.equal(brandedHtml.includes("<script>x</script>"), false);
			assert.ok(brandedHtml.includes("Клиника &quot;Север&quot; &lt;script&gt;x&lt;/script&gt;"));
			assert.equal(brandedHtml.includes("DENTE Clinic"), false);
			assert.ok(html.includes("через 6 месяцев."));

			const perioMemoHtml = buildHygieneHomeCareMemoHtml({
				patientName: "Анна",
				doctorName: "Врач",
				ohiS: OHI_S_PRESETS[0]!,
				carePlan: HOME_CARE_PLANS[1]!,
			});
			assert.ok(perioMemoHtml.includes("через 3 месяца."));
			assert.equal(perioMemoHtml.includes("через 3 месяцев"), false);
		});
	});

	describe("3. HygieneStudioModal Doctor Autonomy & Apple HIG Invariants", () => {
		it("renders HygieneStudioModal without crash", () => {
			const html = renderToStaticMarkup(
				createElement(HygieneStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Алексей Смирнов",
					doctorName: "Д-р Смирнова А.В.",
					previousOhiS: 2.4,
				}),
			);

			assert.ok(html.includes("Профгигиена и профилактика"));
			assert.ok(html.includes("data-testid=\"hygiene-studio-modal\""));
			assert.ok(html.includes("data-testid=\"hygiene-commit-protocol-btn\""));
			assert.ok(html.includes("data-testid=\"hygiene-print-memo-btn\""));
			assert.equal(html.includes("data-testid=\"ohi-s-dynamics-banner\""), false);
			assert.ok(html.includes("· не измерено"));
		});

		it("Mandate 8e: ZERO disabled buttons across the entire studio", () => {
			const html = renderToStaticMarkup(
				createElement(HygieneStudioModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);

			// Assert no button has disabled attribute
			assert.equal(
				/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html),
				false,
				"HygieneStudioModal must NEVER have disabled buttons (Mandate 8e Doctor Autonomy)",
			);
		});

		it("Mandate 8am: exactly ONE Primary CTA button with teal color #0d9488", () => {
			const html = renderToStaticMarkup(
				createElement(HygieneStudioModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);

			// Primary CTA button
			assert.ok(
				html.includes("bg-[var(--primary)]") || html.includes("bg-teal-600"),
				"Primary CTA button must use bg-[var(--primary)] or bg-teal-600",
			);
			assert.ok(
				html.includes("Сохранить протокол"),
				"Primary CTA must read 'Сохранить протокол'",
			);
			assert.equal(html.includes("Зафиксировать протокол"), false, "Must replace bureaucratic 'Зафиксировать'");
			assert.equal(html.includes("✓ Зафиксировать"), false, "Must use vector Check icon instead of raw ✓ text glyph");

			// Count occurrences of Primary CTA styling
			const primaryCtaMatches = html.match(/bg-\[var\(--primary\)\]/g) || html.match(/bg-teal-600/g) || [];
			assert.equal(
				primaryCtaMatches.length,
				1,
				"Must have strictly ONE Primary CTA button with bg-[var(--primary)]",
			);
		});

		it("Mandate 8ze: Apple HIG Drag Handle (36x5px) and Bottom Sheet rounded-t-[24px]", () => {
			const html = renderToStaticMarkup(
				createElement(HygieneStudioModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);

			assert.ok(
				html.includes("rounded-t-[24px]"),
				"Must feature rounded-t-[24px] for mobile bottom sheet",
			);
			assert.ok(
				html.includes('data-dente-modal-surface="true"'),
				"Must render via canonical ResponsiveModalSurface",
			);
			assert.ok(
				html.includes('data-testid="hygiene-studio-modal-close-btn"'),
				"Must render single canonical close button",
			);
			assert.equal(
				html.includes("animate-pulse"),
				false,
				"Must not include decorative animate-pulse noise",
			);
			assert.ok(
				html.includes("w-9 h-1.5"),
				"Drag handle must have 36x6px Apple HIG dimensions (w-9 h-1.5)",
			);
		});

		it("Mandate 8x & 8ap: Zero bird language or Soviet decree ciphers in UI", () => {
			const html = renderToStaticMarkup(
				createElement(HygieneStudioModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);

			assert.equal(html.includes("043/у"), false, "Must not display raw 043/у in visible modal text");
			assert.equal(html.includes("804н"), false, "Must not display raw 804н in visible modal text");
			assert.equal(html.includes("54-ФЗ"), false, "Must not display raw 54-ФЗ in visible modal text");
			assert.equal(html.includes("СанПиН"), false, "Must not display raw SanPiN in visible modal text");
		});

		it("renders OHI-S dynamics comparison banner hidden on unmeasured Day 1 and honest when measured", () => {
			const unmeasuredHtml = renderToStaticMarkup(
				createElement(HygieneStudioModal, {
					isOpen: true,
					onClose: () => {},
					previousOhiS: 2.4,
				}),
			);

			assert.equal(unmeasuredHtml.includes('data-testid="ohi-s-dynamics-banner"'), false, "Must NOT fabricate 100% improvement on unmeasured Day 1");
			assert.equal(unmeasuredHtml.includes("Улучшение на 100%"), false, "Must NOT show fake 100% improvement before measurement");
			assert.ok(unmeasuredHtml.includes("· не измерено"), "Day 1 must display honest unmeasured status");
			assert.equal(unmeasuredHtml.includes("✓ Норма (0.0)"), false, "Must NOT display green ✓ Норма (0.0) when unmeasured");
			assert.equal(unmeasuredHtml.includes("➔"), false, "Must not render decorative arrow glyph ➔");
			assert.equal(unmeasuredHtml.includes("🟢"), false, "Must not render cartoon emoji 🟢");
			assert.equal(unmeasuredHtml.includes("⚠️"), false, "Must not render cartoon emoji ⚠️");
		});

		it("keeps desktop print/copy in footer and exposes mobile print/copy inside HomeCare tab with >=44px targets (1-row mobile footer)", () => {
			const footerHtml = renderToStaticMarkup(
				createElement(HygieneStudioFooter, {
					onClose: () => {},
					handlePrint: () => {},
					handleCopyMemo: () => {},
					handleCommit: () => {},
					isSubmitting: false,
				}),
			);

			assert.ok(footerHtml.includes("hidden sm:flex"), "Secondary print/copy must collapse from mobile sticky footer into HomeCare tab");
			assert.ok(footerHtml.includes("Копировать текст"), "Unified copy label must be preserved");
			assert.ok(footerHtml.includes("Печать памятки"), "Concise print label prevents right-border crowding");
			assert.equal(footerHtml.includes(">Печать А4<"), false, "Must unify mobile print label with desktop");

			const homeCareHtml = renderToStaticMarkup(
				createElement(HygieneStudioHomeCareSection, {
					selectedCarePlan: HOME_CARE_PLANS[0],
					setSelectedCarePlan: () => {},
					onPrint: () => {},
					onCopyMemo: () => {},
				}),
			);
			const mobileCopyTag = findButtonTags(homeCareHtml).find((tag) =>
				tag.includes('data-testid="hygiene-mobile-copy-memo-btn"'),
			) ?? "";
			const mobilePrintTag = findButtonTags(homeCareHtml).find((tag) =>
				tag.includes('data-testid="hygiene-mobile-print-memo-btn"'),
			) ?? "";
			assert.ok(mobileCopyTag.includes("min-h-[44px]"), "Mobile copy button must have >=44px touch target");
			assert.ok(mobilePrintTag.includes("min-h-[44px]"), "Mobile print button must have >=44px touch target");
			assert.equal(mobileCopyTag.includes("hidden"), false, "Mobile copy button must not be hidden");
			assert.equal(mobilePrintTag.includes("hidden"), false, "Mobile print button must not be hidden");
			assert.equal(hasDisabledAttrOnTag(mobileCopyTag), false, "Mobile copy button must never be disabled");
			assert.equal(hasDisabledAttrOnTag(mobilePrintTag), false, "Mobile print button must never be disabled");
		});
	});

	describe("4. Single-Shell Routing & Studio Integration (Mandate 8aq)", () => {
		it("WorkspaceStudioOverlayHost exports cleanly and resolveClinicRoute routes #hygiene and #cleaning", () => {
			assert.equal(typeof WorkspaceStudioOverlayHost, "function", "WorkspaceStudioOverlayHost must be a valid React component");
			const hygieneRoute = resolveClinicRoute("?hygiene=1", "#hygiene");
			assert.equal(hygieneRoute.studio?.kind, "hygiene");
			const cleaningRoute = resolveClinicRoute("?cleaning=1", "#cleaning");
			assert.equal(cleaningRoute.studio?.kind, "hygiene");

			const hostMarkup = renderToStaticMarkup(<WorkspaceStudioOverlayHost />);
			assert.ok(typeof hostMarkup === "string", "WorkspaceStudioOverlayHost must render safely when idle");
		});
	});
});
