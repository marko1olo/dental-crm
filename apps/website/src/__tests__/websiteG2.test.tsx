import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isUuidV7 } from "../../../../packages/shared/src/sync/hashing";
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
	it("1. Tariff math uses exact integer kopecks across periods and chair counts", () => {
		const free = calculateTariffQuote({
			tariffCode: "start_free",
			chairsCount: 5,
			periodMonths: 12,
		});
		assert.equal(free.totalPayableKopecks, 0);
		assert.equal(free.chairsCount, 1);

		const solo12 = calculateTariffQuote({
			tariffCode: "solo_1_3",
			chairsCount: 3,
			periodMonths: 12,
		});
		assert.equal(solo12.totalPayableKopecks, 3_900 * 12 * 100);
		assert.equal(solo12.periodDiscountKopecks, (4_900 - 3_900) * 12 * 100);

		const pro6 = calculateTariffQuote({
			tariffCode: "clinic_pro",
			chairsCount: 7,
			periodMonths: 6,
		});
		const grossMonthlyKopecks = (6_500 + 2 * 600) * 100;
		const gross6 = grossMonthlyKopecks * 6;
		const expected6 = gross6 - Math.trunc((gross6 * 1000) / 10_000);
		assert.equal(pro6.totalPayableKopecks, expected6);
		assert.ok(Number.isInteger(pro6.totalPayableKopecks));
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
				currentPath="/"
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
	});
});
