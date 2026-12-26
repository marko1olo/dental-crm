import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isUuidV7 } from "../../../../packages/shared/src/sync/hashing";
import { calculateSaasOrderPricingKopecksBigInt } from "../../../control-plane/src/types/controlPlaneTypes";
import { COMPETITOR_MIGRATIONS } from "../data/competitorMigrations";
import { LEGAL_DOCUMENTS, LEGAL_OPERATOR_CONFIG } from "../data/legalDocuments";
import { calculateClinicLoss } from "../data/lossCalculator";
import { CASE_STUDIES, CHANGELOG_ENTRIES, FEATURE_PAGES, SUITABLE_ROLES } from "../data/siteCatalog";
import { TARIFF_PLANS, calculateTariffQuote } from "../data/tariffsConfig";
import { LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { SelfServiceCheckoutIsland } from "../islands/SelfServiceCheckoutIsland";
import { WheelerHeroIsland, computeHeroPlanTotals } from "../islands/WheelerHeroIsland";
import { WhiteLabelPhonePreviewIsland, buildShortClinicName } from "../islands/WhiteLabelPhonePreviewIsland";
import { BaseLayout } from "../layouts/BaseLayout";
import { scanWebsiteHtmlForCspViolations } from "../shell/cspAudit";
import {
	buildCheckoutPayloadSignature,
	buildControlPlaneCheckoutPayload,
	createCheckoutIdempotencyKey,
	mapPaymentMethodToControlPlane,
	mapTariffToControlPlanePlan,
	submitControlPlaneCheckout,
	toSafeHttpsUrl,
} from "../lib/checkoutClient";
import {
	VariantAPage,
	VariantBPage,
	VariantCPage,
	VariantDPage,
} from "../pages/AbVariantPages";
import { HomePage } from "../pages/HomePage";
import { LegalDocumentPage } from "../pages/LegalDocumentPage";
import { CaseStudyView } from "../pages/SeoClusterPages";
import {
	ChangelogPage,
	DemoPage,
	PartnerPage,
	TariffsPage,
	TrustPage,
} from "../pages/TariffsAndDemoPages";

const BANNED_8ZG_AND_COPY_WORDS = [
	/\bLLM\b/i,
	/\bRAG\b/i,
	/\bReAct\b/i,
	/\bBiDi\b/i,
	/\bWebSocket\b/i,
	/\bindexeddb\b/i,
	/\bUUID\b/i,
	/\bAPI\b/,
	/043\/у/i,
	/804н/i,
	/КНД\s*1151156/i,
	/ЕГИСЗ/i,
	/МДЛП/i,
	/30\s*секунд/i,
	/1\s*клик/i,
	/->/,
	/Дента\s*Линия/i,
	/Белый\s*Кит/i,
	/Екатеринбург/i,
	/Долгоруковск/i,
	/под\s+ключ/i,
];

function extractVisibleText(html: string): string {
	return html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function makeMockFetch(
	handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response,
): typeof fetch {
	const fn: typeof fetch = async (input, init) => handler(input, init);
	return fn;
}

describe("Horizon-G2 Website Domain & Islands", () => {
	it("1. Tariff math uses exact BigInt kopecks matching control-plane backend across plans, periods, chairs, and trade-in", () => {
		const free = calculateTariffQuote({
			tariffCode: "start_free",
			chairsCount: 5,
			periodMonths: 12,
			hasValidTradeIn: true,
		});
		assert.equal(free.totalPayableKopecks, 0);
		assert.equal(free.effectiveMonthlyKopecks, 0);
		assert.equal(free.tradeInDiscountKopecks, 0);
		assert.equal(free.chairsCount, 1);

		const matrix: readonly {
			readonly tariff: "solo_1_3" | "clinic_pro" | "network_enterprise";
			readonly plan: "solo" | "clinic" | "network";
			readonly chairs: readonly number[];
		}[] = [
			{ tariff: "solo_1_3", plan: "solo", chairs: [1, 3, 4] },
			{ tariff: "clinic_pro", plan: "clinic", chairs: [1, 4, 5, 7, 10] },
			{ tariff: "network_enterprise", plan: "network", chairs: [11, 12, 14] },
		];

		for (const row of matrix) {
			for (const chairsCount of row.chairs) {
				for (const periodMonths of [1, 6, 12] as const) {
					for (const hasValidTradeIn of [false, true] as const) {
						const siteQuote = calculateTariffQuote({
							tariffCode: row.tariff,
							chairsCount,
							periodMonths,
							hasValidTradeIn,
						});
						const serverQuote = calculateSaasOrderPricingKopecksBigInt({
							planCode: row.plan,
							chairsCount,
							months: periodMonths,
							hasValidTradeIn,
							partnerCommissionBps: 2000,
						});
						assert.equal(
							siteQuote.totalPayableKopecks,
							Number(serverQuote.netAmountKopecks),
							`net mismatch ${row.tariff}/${chairsCount}/${periodMonths}/tradeIn=${hasValidTradeIn}`,
						);
						assert.equal(
							siteQuote.tradeInDiscountKopecks,
							Number(serverQuote.tradeInDiscountKopecks),
							`trade-in mismatch ${row.tariff}/${chairsCount}/${periodMonths}`,
						);
						assert.equal(
							siteQuote.effectiveMonthlyKopecks,
							Number(serverQuote.netAmountKopecks / BigInt(periodMonths)),
							`monthly mismatch ${row.tariff}/${chairsCount}/${periodMonths}`,
						);
						assert.ok(Number.isInteger(siteQuote.totalPayableKopecks));
						assert.ok(Number.isInteger(siteQuote.effectiveMonthlyKopecks));
						if (periodMonths !== 12) {
							assert.equal(siteQuote.periodDiscountKopecks, 0, "1 and 6 months must have 0% period discount");
						}
					}
				}
			}
		}

		// Canonical anchor checks: 2 900 / 7 900 / 19 900 monthly, 2 465 / 6 715 / 16 915 annual monthly (-15%)
		const solo12 = calculateTariffQuote({ tariffCode: "solo_1_3", chairsCount: 3, periodMonths: 12 });
		assert.equal(solo12.effectiveMonthlyKopecks, 246_500);
		assert.equal(solo12.totalPayableKopecks, 2_958_000);
		assert.equal(solo12.periodDiscountKopecks, 522_000);

		const pro6 = calculateTariffQuote({ tariffCode: "clinic_pro", chairsCount: 7, periodMonths: 6 });
		assert.equal(pro6.extraChairsKopecks, 300_000);
		assert.equal(pro6.totalPayableKopecks, (7_900 + 2 * 1_500) * 6 * 100);
		assert.equal(pro6.periodDiscountKopecks, 0);

		const pro12TradeIn = calculateTariffQuote({
			tariffCode: "clinic_pro",
			chairsCount: 4,
			periodMonths: 12,
			hasValidTradeIn: true,
		});
		assert.equal(pro12TradeIn.totalBeforeDiscountKopecks, 9_480_000);
		assert.equal(pro12TradeIn.periodDiscountKopecks, 1_422_000);
		assert.equal(pro12TradeIn.tradeInDiscountKopecks, 1_611_600);
		assert.equal(pro12TradeIn.totalPayableKopecks, 6_446_400);

		const net12 = calculateTariffQuote({ tariffCode: "network_enterprise", chairsCount: 14, periodMonths: 12 });
		assert.equal(net12.effectiveMonthlyKopecks, 1_895_500);
		assert.equal(net12.totalPayableKopecks, 22_746_000);
		assert.equal(TARIFF_PLANS.length, 4);
	});

	it("2. Loss calculator returns deterministic kopecks and clamps out-of-range inputs", () => {
		const baseline = calculateClinicLoss({
			chairsCount: 3,
			avgCheckRubles: 12_500,
			primaryPatientsPerMonth: 45,
		});
		assert.ok(Number.isInteger(baseline.totalMonthlyLeakKopecks));
		assert.equal(
			baseline.totalMonthlyLeakKopecks,
			baseline.stalledPlansLossKopecks +
				baseline.emptySlotsLossKopecks +
				baseline.missedRecallsLossKopecks,
		);
		assert.ok(baseline.annualRecoverableKopecks > baseline.totalMonthlyLeakKopecks);
		assert.ok(baseline.annualTcoSavingsVsCompetitorKopecks > 0);
		assert.equal(baseline.recommendedTariffName, "Соло и кабинет");

		const clamped = calculateClinicLoss({
			chairsCount: 99,
			avgCheckRubles: 100,
			primaryPatientsPerMonth: 1,
		});
		assert.equal(clamped.chairsCount, 15);
		assert.equal(clamped.avgCheckKopecks, 150_000);
		assert.equal(clamped.primaryPatientsPerMonth, 5);
	});

	it("3. WheelerHeroIsland scopes SVG shader #ids with unique useId() per instance", () => {
		const html = renderToStaticMarkup(
			<div>
				<WheelerHeroIsland initialScenario="implant_36" />
				<WheelerHeroIsland initialScenario="three_tier" />
			</div>,
		);

		const archMatches: string[] = [];
		const archRe = /data-arch-uid="([^"]+)"/g;
		let archMatch = archRe.exec(html);
		while (archMatch !== null) {
			if (archMatch[1]) archMatches.push(archMatch[1]);
			archMatch = archRe.exec(html);
		}
		assert.equal(archMatches.length, 2);
		assert.notEqual(archMatches[0], archMatches[1]);

		const defsIds: string[] = [];
		const defsRe = /<defs id="([^"]+)"/g;
		let defsMatch = defsRe.exec(html);
		while (defsMatch !== null) {
			if (defsMatch[1]) defsIds.push(defsMatch[1]);
			defsMatch = defsRe.exec(html);
		}
		assert.equal(defsIds.length, 2);
		assert.notEqual(defsIds[0], defsIds[1]);
		assert.ok(html.includes(`url(#${archMatches[0]}-titanium)`));
		assert.ok(html.includes(`url(#${archMatches[1]}-titanium)`));

		const norma = computeHeroPlanTotals([], "norma");
		assert.equal(norma.optimumTotalKopecks, 0);
		const plan = computeHeroPlanTotals([36, 24, 36], "three_tier");
		assert.equal(plan.rows.length, 2);
		assert.equal(plan.optimumTotalKopecks, (69_000 + 9_500) * 100);
	});

	it("4. WhiteLabelPhonePreviewIsland keeps push preview free of medical PHI and builds <=12 char short name", () => {
		assert.equal(buildShortClinicName(""), "Моя клиника");
		assert.equal(buildShortClinicName("Дента Люкс"), "Дента Люкс");
		assert.equal(buildShortClinicName("Стоматология Премиум Плюс").length <= 12, true);

		const html = renderToStaticMarkup(<WhiteLabelPhonePreviewIsland defaultClinicName="Белая Жемчужина" />);
		assert.ok(html.includes("Белая Жемчужина"));
		assert.ok(html.includes("Ждём вас завтра в 14:30"));
		assert.ok(!/пульпит|удаление|имплант/i.test(html));
	});

	it("5. Checkout renders 4 separate unchecked 152-FZ consents linking to /legal/* pages", () => {
		const html = renderToStaticMarkup(<SelfServiceCheckoutIsland initialTariff="clinic_pro" />);
		for (const testId of ["consent-offer", "consent-pdn", "consent-dpa", "consent-marketing"]) {
			const inputMatch = new RegExp(`<input[^>]*data-testid="${testId}"[^>]*>`).exec(html);
			assert.ok(inputMatch?.[0], `Отсутствует отдельный чекбокс ${testId}`);
			assert.equal(/\bchecked\b/.test(inputMatch[0]), false, `Чекбокс ${testId} не должен быть отмечен по умолчанию`);
		}
		for (const href of [
			"/legal/offer",
			"/legal/pdn-consent",
			"/legal/privacy",
			"/legal/dpa",
			"/legal/consent-comms",
		]) {
			assert.ok(html.includes(`href="${href}"`), `Отсутствует ссылка на ${href}`);
		}
		assert.equal(html.includes("data-testid=\"checkout-confirmation\""), false);
	});

	it("6. Legal documents contain zero fabricated operator requisites and render cleanly", () => {
		assert.equal(LEGAL_OPERATOR_CONFIG.fullName, null);
		assert.equal(LEGAL_OPERATOR_CONFIG.inn, null);
		assert.equal(LEGAL_OPERATOR_CONFIG.ogrn, null);
		assert.equal(LEGAL_OPERATOR_CONFIG.legalAddress, null);
		assert.equal(LEGAL_OPERATOR_CONFIG.privacyEmail, null);
		assert.equal(LEGAL_OPERATOR_CONFIG.rknRegistryNumber, null);
		assert.equal(LEGAL_OPERATOR_CONFIG.publishedDate, null);

		const paths = LEGAL_DOCUMENTS.map((d) => d.routePath);
		for (const expected of [
			"/legal/privacy",
			"/legal/offer",
			"/legal/pdn-consent",
			"/legal/dpa",
			"/legal/consent-comms",
		] as const) {
			assert.ok(paths.includes(expected), `Отсутствует страница ${expected}`);
		}
		for (const doc of LEGAL_DOCUMENTS) {
			const html = renderToStaticMarkup(<LegalDocumentPage doc={doc} />);
			const text = extractVisibleText(html);
			assert.ok(text.includes(doc.title));
			assert.ok(text.includes("Будет опубликовано до запуска приёма заявок и платежей"));
			assert.ok(!/Долгоруковск/i.test(text));
		}
	});

	it("7. Checkout client enforces exact strict backend payload, UUIDv7 idempotency, and honest error paths", async () => {
		assert.equal(mapTariffToControlPlanePlan("start_free"), null);
		assert.equal(mapTariffToControlPlanePlan("solo_1_3"), "solo");
		assert.equal(mapTariffToControlPlanePlan("clinic_pro"), "clinic");
		assert.equal(mapTariffToControlPlanePlan("network_enterprise"), "network");
		assert.equal(mapPaymentMethodToControlPlane("invoice_b2b"), "invoice_inn");
		assert.equal(mapPaymentMethodToControlPlane("sbp"), "sbp");

		assert.equal(toSafeHttpsUrl("javascript:alert(1)"), null);
		assert.equal(toSafeHttpsUrl("http://pay.dentecrm.ru/order/1"), null);
		assert.equal(toSafeHttpsUrl("https://pay.dentecrm.ru/order/1"), "https://pay.dentecrm.ru/order/1");

		const payload = buildControlPlaneCheckoutPayload({
			clinicName: "  Тест Клиника  ",
			inn: "7701234567",
			contactEmail: "owner@example.test",
			contactPhone: "+79001112233",
			planCode: "clinic",
			chairsCount: 4,
			months: 12,
			paymentMethod: "invoice_inn",
			referralCode: " part_01 ",
		});
		assert.equal(payload.clinicName, "Тест Клиника");
		assert.equal(payload.referralCode, "PART_01");
		assert.equal(payload.tradeInSourceCrm, undefined);
		assert.equal(payload.tradeInProofRef, undefined);
		assert.deepEqual(
			Object.keys(payload).sort(),
			[
				"chairsCount",
				"clinicName",
				"contactEmail",
				"contactPhone",
				"dpaAccepted",
				"dpaVersion",
				"inn",
				"months",
				"paymentMethod",
				"planCode",
				"referralCode",
			],
		);

		const sig1 = buildCheckoutPayloadSignature(payload);
		const sig2 = buildCheckoutPayloadSignature({ ...payload, chairsCount: 5 });
		assert.notEqual(sig1, sig2);

		const idemKey = createCheckoutIdempotencyKey();
		assert.equal(isUuidV7(idemKey), true);

		let capturedHeaderKey: string | null = null;
		let capturedBody: string | null = null;
		const okResult = await submitControlPlaneCheckout({
			payload,
			idempotencyKey: idemKey,
			fetchFn: makeMockFetch(async (_url, init) => {
				const headers = new Headers(init?.headers);
				capturedHeaderKey = headers.get("Idempotency-Key");
				capturedBody = typeof init?.body === "string" ? init.body : null;
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							order: {
								id: "01950000-0000-7000-8000-000000000001",
								planCode: "clinic",
								chairsCount: 4,
								months: 12,
								paymentMethod: "invoice_inn",
								grossAmountKopecks: 8058000,
								tradeInDiscountKopecks: 0,
								netAmountKopecks: 8058000,
								status: "pending_payment",
								paymentUrl: null,
								invoiceNumber: "DN-2026-1001",
							},
							orderAccessToken: "dcp_ord_synthetic_test_token",
						},
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}),
		});
		assert.equal(capturedHeaderKey, idemKey);
		assert.ok(capturedBody);
		assert.equal(okResult.ok, true);
		if (okResult.ok) {
			assert.equal(okResult.order.invoiceNumber, "DN-2026-1001");
			assert.equal(okResult.order.netAmountKopecks, 8058000);
			assert.equal(okResult.safePaymentUrl, null);
		}

		// Negative 1: 404 partner not found -> never fake success
		const err404 = await submitControlPlaneCheckout({
			payload,
			fetchFn: makeMockFetch(
				async () =>
					new Response(JSON.stringify({ ok: false, error: "REFERRAL_PARTNER_NOT_FOUND" }), {
						status: 404,
					}),
			),
		});
		assert.equal(err404.ok, false);
		if (!err404.ok) {
			assert.equal(err404.code, "REFERRAL_PARTNER_NOT_FOUND");
			assert.ok(err404.message.includes("Код партнёра не найден"));
		}

		// Negative 2: 502 HTML from proxy -> typed error, no JSON crash
		const err502 = await submitControlPlaneCheckout({
			payload,
			fetchFn: makeMockFetch(
				async () => new Response("<html>Bad Gateway</html>", { status: 502 }),
			),
		});
		assert.equal(err502.ok, false);
		if (!err502.ok) {
			assert.equal(err502.code, "INVALID_RESPONSE");
			assert.equal(err502.retryable, true);
		}

		// Negative 3: 200 with malformed envelope -> rejected honestly
		const bad200 = await submitControlPlaneCheckout({
			payload,
			fetchFn: makeMockFetch(
				async () => new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 }),
			),
		});
		assert.equal(bad200.ok, false);
		if (!bad200.ok) {
			assert.equal(bad200.code, "INVALID_ENVELOPE");
		}

		// Negative 4: network error -> honest offline banner state
		const netErr = await submitControlPlaneCheckout({
			payload,
			fetchFn: makeMockFetch(async () => {
				throw new TypeError("Failed to fetch");
			}),
		});
		assert.equal(netErr.ok, false);
		if (!netErr.ok) {
			assert.equal(netErr.code, "NETWORK_ERROR");
			assert.ok(!/Failed to fetch/i.test(netErr.message));
		}

		// Negative 5: unsafe paymentUrl stripped even on 201
		const unsafeUrlRes = await submitControlPlaneCheckout({
			payload,
			fetchFn: makeMockFetch(
				async () =>
					new Response(
						JSON.stringify({
							ok: true,
							data: {
								order: {
									id: "01950000-0000-7000-8000-000000000002",
									planCode: "clinic",
									chairsCount: 4,
									months: 12,
									paymentMethod: "sbp",
									grossAmountKopecks: 8058000,
									tradeInDiscountKopecks: 0,
									netAmountKopecks: 8058000,
									status: "pending_payment",
									paymentUrl: "javascript:alert(1)",
									invoiceNumber: null,
								},
								orderAccessToken: "dcp_ord_synthetic_test_token",
							},
						}),
						{ status: 201 },
					),
			),
		});
		assert.equal(unsafeUrlRes.ok, true);
		if (unsafeUrlRes.ok) {
			assert.equal(unsafeUrlRes.safePaymentUrl, null);
		}
	});

	it("8. Illustrative scenarios replace fabricated clinic cases with honest model math", () => {
		assert.equal(CASE_STUDIES.length, 3);
		for (const item of CASE_STUDIES) {
			assert.equal(item.isIllustrative, true);
			assert.ok(item.clinicTitle.includes("Иллюстративный расчёт"));
			const html = renderToStaticMarkup(<CaseStudyView item={item} />);
			assert.ok(!/<blockquote/i.test(html), "Расчётный сценарий не должен содержать фейковый отзыв");
			const text = extractVisibleText(html);
			for (const pattern of BANNED_8ZG_AND_COPY_WORDS) {
				assert.equal(pattern.test(text), false, `Запрещённый маркер ${pattern} в сценарии ${item.slug}`);
			}
		}
	});

	it("9. All React islands, core pages, and A/B variants render cleanly with zero banned copy", () => {
		assert.equal(COMPETITOR_MIGRATIONS.length, 6);
		assert.equal(FEATURE_PAGES.length, 7);
		assert.equal(SUITABLE_ROLES.length, 5);
		assert.ok(CHANGELOG_ENTRIES.length >= 3);

		const pagesHtml = renderToStaticMarkup(
			<BaseLayout
				title="Test"
				description="Test"
				canonicalPath="/"
				robotsMeta="noindex,follow"
				cssHref="/assets/style.css"
				shellJsHref="/assets/site-shell-test.js"
				currentPath="/"
				jsonLd={{
					"@context": "https://schema.org",
					"@type": "WebSite",
					name: "DENTE </script>",
				}}
			>
				<HomePage />
				<TariffsPage />
				<DemoPage />
				<TrustPage />
				<ChangelogPage />
				<PartnerPage />
				<VariantAPage />
				<VariantBPage />
				<VariantCPage />
				<VariantDPage />
			</BaseLayout>,
		);
		assert.ok(pagesHtml.includes('<meta name="robots" content="noindex,follow"/>'));
		assert.ok(pagesHtml.includes('<link rel="canonical" href="https://dentecrm.ru/"/>'));
		assert.ok(pagesHtml.includes('<script src="/assets/site-shell-test.js"></script>'));
		const headSlice = pagesHtml.slice(0, pagesHtml.indexOf("</head>"));
		const shellTagMatch = /<script[^>]*src="\/assets\/site-shell-test\.js"[^>]*>/.exec(headSlice);
		assert.ok(shellTagMatch?.[0], "Скрипт темы и меню должен подключаться в <head>");
		assert.equal(/\b(defer|async|type="module")\b/i.test(shellTagMatch[0]), false);
		const cspReport = scanWebsiteHtmlForCspViolations(pagesHtml, "BaseLayout");
		assert.deepEqual(cspReport.violations, []);
		assert.deepEqual(cspReport.scriptSrcs, ["/assets/site-shell-test.js"]);

		const visible = extractVisibleText(pagesHtml);
		for (const pattern of BANNED_8ZG_AND_COPY_WORDS) {
			assert.equal(
				pattern.test(visible),
				false,
				`Обнаружен запрещённый маркер ${pattern} на страницах сайта`,
			);
		}
		assert.ok(visible.includes("Открыть живое демо"));
		assert.ok(visible.includes("20% от каждого платежа"));
		assert.ok(visible.includes("Серверы строго в России"));
		assert.ok(visible.includes("Врач всегда проверяет и утверждает черновик"));
		assert.ok(visible.includes("Ориентировочный расчёт по вашим цифрам"));
		assert.ok(visible.includes("15 800 ₽ в месяц"));
		assert.ok(visible.includes("2 465"));
		assert.ok(visible.includes("6 715"));
		assert.ok(visible.includes("16 915"));
		assert.ok(visible.includes("12 мес (-15%)"));
		for (const stale of [
			/3\s*900\s*₽/,
			/4\s*900\s*₽/,
			/5\s*200\s*₽/,
			/5\s*500\s*₽/,
			/11\s*000\s*₽/,
			/12\s*900\s*₽/,
			/14\s*900\s*₽/,
			/6\s*мес\s*\(-10%\)/,
			/12\s*мес\s*\(-20%\)/,
			/до\s*6\s*мес/i,
		]) {
			assert.equal(stale.test(visible), false, `Устаревшая цена/скидка ${stale} на страницах сайта`);
		}

		const startFreeHtml = renderToStaticMarkup(<SelfServiceCheckoutIsland initialTariff="start_free" />);
		assert.ok(startFreeHtml.includes('href="/demo"'), "start_free должен вести строго на /demo");
		assert.equal(startFreeHtml.includes('type="submit"'), false, "start_free не должен рендерить кнопку отправки платного заказа");

		const tariffsHtml = renderToStaticMarkup(<TariffsPage />);
		assert.ok(tariffsHtml.includes('href="/demo"'), "Карточка «Старт» на /tariffs должна вести на /demo");

		const islandsHtml = renderToStaticMarkup(
			<div>
				<WheelerHeroIsland />
				<LossCalculatorIsland />
				<WhiteLabelPhonePreviewIsland />
				<SelfServiceCheckoutIsland />
			</div>,
		);
		const islandText = extractVisibleText(islandsHtml);
		for (const pattern of BANNED_8ZG_AND_COPY_WORDS) {
			assert.equal(
				pattern.test(islandText),
				false,
				`Обнаружен запрещённый маркер ${pattern} в UI островов`,
			);
		}
		assert.ok(islandText.includes("152-ФЗ"));
		assert.ok(islandText.includes("12 мес (-15%)"));
		assert.equal(/6\s*мес\s*\(-10%\)/.test(islandText), false);
		assert.equal(/12\s*мес\s*\(-20%\)/.test(islandText), false);
	});

	it("10. CSP audit catches executable inline scripts, external script src, and inline handlers while allowing JSON-LD", () => {
		const inlineJs = scanWebsiteHtmlForCspViolations("<html><head><script>alert(1)</script></head></html>", "a.html");
		assert.equal(inlineJs.violations.some((v) => v.kind === "inline-script"), true);

		const inlineModule = scanWebsiteHtmlForCspViolations(
			'<script type="module">import "./x.js";</script>',
			"b.html",
		);
		assert.equal(inlineModule.violations.some((v) => v.kind === "inline-script"), true);

		const externalSrc = scanWebsiteHtmlForCspViolations(
			'<script src="https://cdn.example/app.js"></script>',
			"c.html",
		);
		assert.equal(externalSrc.violations.some((v) => v.kind === "external-script-src"), true);

		const protoRelative = scanWebsiteHtmlForCspViolations(
			'<script src="//cdn.example/app.js"></script>',
			"d.html",
		);
		assert.equal(protoRelative.violations.some((v) => v.kind === "external-script-src"), true);

		const inlineHandler = scanWebsiteHtmlForCspViolations(
			'<button type="button" onclick="alert(1)">Tap</button>',
			"e.html",
		);
		assert.equal(inlineHandler.violations.some((v) => v.kind === "inline-event-handler"), true);

		const invalidLd = scanWebsiteHtmlForCspViolations(
			'<script type="application/ld+json">{broken</script>',
			"f.html",
		);
		assert.equal(invalidLd.violations.some((v) => v.kind === "invalid-jsonld"), true);

		const clean = scanWebsiteHtmlForCspViolations(
			'<html><head><script type="application/ld+json">{"@type":"Offer"}</script><script src="/assets/site-shell-1.js"></script></head><body><button data-action="onClick">text onclick=noop</button></body></html>',
			"clean.html",
		);
		assert.deepEqual(clean.violations, []);
		assert.deepEqual(clean.scriptSrcs, ["/assets/site-shell-1.js"]);
	});

	it("11. External siteShell.js sets theme synchronously, toggles theme/menu, and logs storage failures", () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const shellCode = fs.readFileSync(path.resolve(testDir, "../shell/siteShell.js"), "utf8");

		function runShellScenario(opts: {
			readonly savedTheme?: string | null;
			readonly throwRead?: boolean;
			readonly throwWrite?: boolean;
			readonly prefersDark?: boolean;
			readonly readyState?: "loading" | "complete";
		}) {
			const attrs = new Map<string, string>([["data-theme", "light"]]);
			const warnings: unknown[][] = [];
			const docListeners = new Map<string, Array<() => void>>();
			const panelClasses = new Set<string>(["hidden"]);
			const storageMap = new Map<string, string>();
			if (opts.savedTheme !== undefined && opts.savedTheme !== null) {
				storageMap.set("dente-site-theme", opts.savedTheme);
			}

			const makeEl = (handlers: Map<string, Array<() => void>>, extra: Record<string, unknown> = {}) => ({
				...extra,
				addEventListener: (event: string, fn: () => void) => {
					const list = handlers.get(event) ?? [];
					list.push(fn);
					handlers.set(event, list);
				},
			});

			const themeHandlers = new Map<string, Array<() => void>>();
			const navHandlers = new Map<string, Array<() => void>>();
			const closeHandlers = new Map<string, Array<() => void>>();
			const navBtnAttrs = new Map<string, string>([["aria-expanded", "false"]]);

			const elements = new Map<string, ReturnType<typeof makeEl>>([
				["[data-theme-toggle]", makeEl(themeHandlers)],
				[
					"[data-mobile-nav-toggle]",
					makeEl(navHandlers, {
						setAttribute: (k: string, v: string) => navBtnAttrs.set(k, v),
					}),
				],
				[
					"[data-mobile-nav-panel]",
					makeEl(new Map(), {
						classList: {
							contains: (cls: string) => panelClasses.has(cls),
							toggle: (cls: string, force?: boolean) => {
								const next = force ?? !panelClasses.has(cls);
								if (next) panelClasses.add(cls);
								else panelClasses.delete(cls);
							},
						},
					}),
				],
				["[data-mobile-nav-close]", makeEl(closeHandlers)],
			]);

			const sandbox = {
				document: {
					readyState: opts.readyState ?? "loading",
					documentElement: {
						getAttribute: (k: string) => attrs.get(k) ?? null,
						setAttribute: (k: string, v: string) => attrs.set(k, v),
					},
					addEventListener: (event: string, fn: () => void) => {
						const list = docListeners.get(event) ?? [];
						list.push(fn);
						docListeners.set(event, list);
					},
					querySelector: (selector: string) => elements.get(selector) ?? null,
				},
				window: {
					matchMedia: () => ({ matches: Boolean(opts.prefersDark) }),
				},
				localStorage: {
					getItem: (key: string) => {
						if (opts.throwRead) throw new Error("storage blocked");
						return storageMap.get(key) ?? null;
					},
					setItem: (key: string, val: string) => {
						if (opts.throwWrite) throw new Error("quota exceeded");
						storageMap.set(key, val);
					},
				},
				console: {
					warn: (...args: unknown[]) => warnings.push(args),
				},
			};

			vm.runInNewContext(shellCode, sandbox, { filename: "siteShell.js" });
			const themeBeforeDomReady = attrs.get("data-theme");
			for (const fn of docListeners.get("DOMContentLoaded") ?? []) {
				fn();
			}

			return {
				themeBeforeDomReady,
				getTheme: () => attrs.get("data-theme"),
				getSavedTheme: () => storageMap.get("dente-site-theme") ?? null,
				isPanelHidden: () => panelClasses.has("hidden"),
				getNavExpanded: () => navBtnAttrs.get("aria-expanded"),
				warnings,
				clickTheme: () => {
					for (const fn of themeHandlers.get("click") ?? []) fn();
				},
				clickNav: () => {
					for (const fn of navHandlers.get("click") ?? []) fn();
				},
				clickClose: () => {
					for (const fn of closeHandlers.get("click") ?? []) fn();
				},
			};
		}

		const savedDark = runShellScenario({ savedTheme: "dark" });
		assert.equal(savedDark.themeBeforeDomReady, "dark");
		savedDark.clickTheme();
		assert.equal(savedDark.getTheme(), "light");
		assert.equal(savedDark.getSavedTheme(), "light");
		assert.equal(savedDark.warnings.length, 0);

		savedDark.clickNav();
		assert.equal(savedDark.isPanelHidden(), false);
		assert.equal(savedDark.getNavExpanded(), "true");
		savedDark.clickClose();
		assert.equal(savedDark.isPanelHidden(), true);
		assert.equal(savedDark.getNavExpanded(), "false");

		const systemDark = runShellScenario({ savedTheme: "invalid", prefersDark: true, readyState: "complete" });
		assert.equal(systemDark.themeBeforeDomReady, "dark");
		systemDark.clickNav();
		assert.equal(systemDark.isPanelHidden(), false);

		const blockedStorage = runShellScenario({ throwRead: true, throwWrite: true, prefersDark: true });
		assert.equal(blockedStorage.themeBeforeDomReady, "light");
		assert.equal(blockedStorage.warnings.length, 1);
		blockedStorage.clickTheme();
		assert.equal(blockedStorage.getTheme(), "dark");
		assert.equal(blockedStorage.warnings.length, 2);
	});

	it("12. siteShell.js preserves UTM and A/B variant attribution on CTA links without mutating checkout schema", () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const shellCode = fs.readFileSync(path.resolve(testDir, "../shell/siteShell.js"), "utf8");

		const hrefMap = new Map<string, string>([
			["a0", "/tariffs#checkout"],
			["a1", "https://demo.dentecrm.ru/?role=owner&preset=implant"],
		]);
		const links = [0, 1].map((idx) => ({
			getAttribute: (name: string) => (name === "href" ? (hrefMap.get(`a${idx}`) ?? null) : null),
			setAttribute: (name: string, val: string) => {
				if (name === "href") hrefMap.set(`a${idx}`, val);
			},
		}));
		const sessionMap = new Map<string, string>();
		const warnings: unknown[][] = [];

		const sandbox = {
			URL,
			URLSearchParams,
			document: {
				readyState: "complete",
				cookie: "dente_ab=b",
				documentElement: {
					getAttribute: () => "light",
					setAttribute: () => {},
				},
				addEventListener: () => {},
				querySelector: () => null,
				querySelectorAll: (selector: string) => (selector.includes("tariffs") ? links : []),
			},
			window: {
				location: {
					origin: "https://dentecrm.ru",
					pathname: "/ab/c",
					search: "?utm_source=yandex&utm_campaign=mig_2026",
				},
				matchMedia: () => ({ matches: false }),
			},
			localStorage: {
				getItem: () => "light",
				setItem: () => {},
			},
			sessionStorage: {
				getItem: (k: string) => sessionMap.get(k) ?? null,
				setItem: (k: string, v: string) => sessionMap.set(k, v),
			},
			console: {
				warn: (...args: unknown[]) => warnings.push(args),
			},
		};

		vm.runInNewContext(shellCode, sandbox, { filename: "siteShell.js" });

		assert.equal(warnings.length, 0);
		assert.equal(
			hrefMap.get("a0"),
			"/tariffs?utm_source=yandex&utm_campaign=mig_2026&ab_variant=c#checkout",
		);
		assert.equal(
			hrefMap.get("a1"),
			"https://demo.dentecrm.ru/?role=owner&preset=implant&utm_source=yandex&utm_campaign=mig_2026&ab_variant=c",
		);
		const stored = JSON.parse(sessionMap.get("dente_attribution") ?? "{}") as Record<string, unknown>;
		assert.equal(stored.utm_source, "yandex");
		assert.equal(stored.ab_variant, "c");
	});
});
