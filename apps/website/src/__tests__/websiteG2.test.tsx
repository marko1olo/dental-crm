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
import {
	DESKTOP_DOWNLOAD_OPTIONS,
	DESKTOP_RELEASE_VERSION,
	resolveDesktopDownloadState,
} from "../data/downloadConfig";
import {
	COMPETITOR_COMPARISONS,
	COMPETITOR_PRICING_SNAPSHOT_DATE,
	calculateCompetitorTco,
	estimateTypicalMarketAnnualKopecks,
} from "../data/competitorPricingAtlas";
import { LEGAL_DOCUMENTS, LEGAL_OPERATOR_CONFIG } from "../data/legalDocuments";
import {
	LOSS_CALCULATOR_ASSUMPTIONS,
	calculateClinicLoss,
	formatChairsGenitive,
	formatChairsNominative,
} from "../data/lossCalculator";
import { CASE_STUDIES, CHANGELOG_ENTRIES, FEATURE_PAGES, SUITABLE_ROLES } from "../data/siteCatalog";
import { TARIFF_PLANS, calculateTariffQuote } from "../data/tariffsConfig";
import { LossFlowSankeySvg, buildLossFlowSankeyLayout } from "../components/LossFlowSankeySvg";
import { TrustZonesDiagram } from "../components/TrustZonesDiagram";
import { CompetitorTcoIsland } from "../islands/CompetitorTcoIsland";
import { LOSS_CALCULATOR_PRESETS, LossCalculatorIsland } from "../islands/LossCalculatorIsland";
import { PartnerCabinetIsland } from "../islands/PartnerCabinetIsland";
import {
	PaidCheckoutFormSchema,
	SelfServiceCheckoutIsland,
	buildCheckoutPaybackNote,
	isValidCheckoutPhone,
	isValidRussianInn,
	parseCheckoutDeepLinkParams,
} from "../islands/SelfServiceCheckoutIsland";
import { VOICE_DIARY_SCENARIOS, VoiceDiaryDemoIsland } from "../islands/VoiceDiaryDemoIsland";
import { WheelerHeroIsland, computeHeroPlanTotals } from "../islands/WheelerHeroIsland";
import { WhiteLabelPhonePreviewIsland, buildShortClinicName } from "../islands/WhiteLabelPhonePreviewIsland";
import { BaseLayout, resolveSiteCopyrightYear } from "../layouts/BaseLayout";
import { auditWebsiteBuiltCss, scanWebsiteHtmlForCspViolations } from "../shell/cspAudit";
import {
	buildCheckoutPayloadSignature,
	buildControlPlaneCheckoutPayload,
	createCheckoutIdempotencyKey,
	mapDeploymentModeToControlPlane,
	mapPaymentMethodToControlPlane,
	mapTariffToControlPlanePlan,
	readStoredCheckoutAttribution,
	submitControlPlaneCheckout,
	toSafeHttpsUrl,
} from "../lib/checkoutClient";
import { buildDemoPageUrl, buildLiveDemoUrl } from "../lib/demoLinks";
import { RU_MONEY_NBSP, formatWebsiteRubles } from "../lib/money";
import {
	VariantAPage,
	VariantBPage,
	VariantCPage,
	VariantDPage,
} from "../pages/AbVariantPages";
import { CompetitorComparisonPage } from "../pages/CompetitorComparisonPage";
import { DownloadPage } from "../pages/DownloadPage";
import { HomePage } from "../pages/HomePage";
import { LegalDocumentPage } from "../pages/LegalDocumentPage";
import { CaseStudyView, FeatureView, SuitableRoleView } from "../pages/SeoClusterPages";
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
	/257\/у/i,
	/\bПСО\b/,
	/\bЦСО\b/,
	/ФФД\s*1\.2/i,
	/КНД\s*1151156/i,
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
			tradeInVerified: hasValidTradeIn,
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
			tradeInVerified: true,
		});
		assert.equal(pro12TradeIn.totalBeforeDiscountKopecks, 9_480_000);
		assert.equal(pro12TradeIn.periodDiscountKopecks, 1_422_000);
		assert.equal(pro12TradeIn.tradeInDiscountKopecks, 1_611_600);
		assert.equal(pro12TradeIn.potentialTradeInDiscountKopecks, 0);
		assert.equal(pro12TradeIn.totalPayableKopecks, 6_446_400);

		const pro12TradeInPending = calculateTariffQuote({
			tariffCode: "clinic_pro",
			chairsCount: 4,
			periodMonths: 12,
			hasValidTradeIn: true,
		});
		assert.equal(pro12TradeInPending.tradeInDiscountKopecks, 0);
		assert.equal(pro12TradeInPending.potentialTradeInDiscountKopecks, 1_611_600);
		assert.equal(pro12TradeInPending.totalPayableKopecks, 8_058_000);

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
		assert.equal(baseline.recommendedTariffName, "Личная практика");

		const clamped = calculateClinicLoss({
			chairsCount: 99,
			avgCheckRubles: 100,
			primaryPatientsPerMonth: 1,
		});
		assert.equal(clamped.chairsCount, 20);
		assert.equal(clamped.avgCheckKopecks, 150_000);
		assert.equal(clamped.primaryPatientsPerMonth, 5);

		// ROT-066: competitorAnnual scales monotonically with chairsCount (1..20), never flat 652 960 ₽ on 1 chair
		const chairPoints = [1, 2, 3, 5, 10, 20] as const;
		const marketAnnuals = chairPoints.map((c) => estimateTypicalMarketAnnualKopecks(c));
		for (let i = 1; i < marketAnnuals.length; i += 1) {
			assert.ok(
				(marketAnnuals[i] ?? 0) > (marketAnnuals[i - 1] ?? 0),
				`Ожидался строгий рост ориентира рынка по числу кресел: ${chairPoints[i - 1]} -> ${chairPoints[i]}`,
			);
		}
		const solo1 = calculateClinicLoss({
			chairsCount: 1,
			avgCheckRubles: 9_500,
			primaryPatientsPerMonth: 20,
		});
		assert.ok(
			solo1.annualTcoSavingsVsCompetitorKopecks > 0 &&
				solo1.annualTcoSavingsVsCompetitorKopecks < 20_000_000,
			`Для 1 кресла экономия должна быть реалистичной (<200 тыс. ₽), получено ${solo1.annualTcoSavingsVsCompetitorKopecks}`,
		);
		const clinic10 = calculateClinicLoss({
			chairsCount: 10,
			avgCheckRubles: 15_000,
			primaryPatientsPerMonth: 120,
		});
		assert.ok(
			clinic10.annualTcoSavingsVsCompetitorKopecks > solo1.annualTcoSavingsVsCompetitorKopecks,
			"Экономия на 10 креслах должна быть выше, чем на 1 кресле",
		);
		const lowLeak = calculateClinicLoss({
			chairsCount: 3,
			avgCheckRubles: 3_000,
			primaryPatientsPerMonth: 10,
		});
		const highLeak = calculateClinicLoss({
			chairsCount: 3,
			avgCheckRubles: 30_000,
			primaryPatientsPerMonth: 80,
		});
		assert.ok(
			lowLeak.paybackMonthsEstimate >= highLeak.paybackMonthsEstimate,
			`Меньшие потери должны окупать годовую лицензию не быстрее больших: low=${lowLeak.paybackMonthsEstimate}, high=${highLeak.paybackMonthsEstimate}`,
		);
		assert.equal(highLeak.paybackMonthsEstimate, 1);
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

	it("5. Checkout renders 3 separate unchecked 152-FZ consents linking to /legal/* pages (zero dead marketing checkbox) and honest СБП label", () => {
		const html = renderToStaticMarkup(<SelfServiceCheckoutIsland initialTariff="clinic_pro" />);
		for (const testId of ["consent-offer", "consent-pdn", "consent-dpa"]) {
			const inputMatch = new RegExp(`<input[^>]*data-testid="${testId}"[^>]*>`).exec(html);
			assert.ok(inputMatch?.[0], `Отсутствует отдельный чекбокс ${testId}`);
			assert.equal(/\bchecked\b/.test(inputMatch[0]), false, `Чекбокс ${testId} не должен быть отмечен по умолчанию`);
		}
		assert.equal(html.includes('data-testid="consent-marketing"'), false, "Мёртвый чекбокс acceptedMarketing должен быть удалён");
		assert.equal(html.includes("не отправляется на сервер"), false);
		assert.equal(html.includes("СБП или карта"), false, "Недопустимо обещать оплату картой до подключения эквайринга");
		assert.ok(html.includes(">СБП<"), "Кнопка должна честно называться «СБП»");
		for (const href of [
			"/legal/offer",
			"/legal/pdn-consent",
			"/legal/privacy",
			"/legal/dpa",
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
		assert.equal(COMPETITOR_MIGRATIONS.length, 8);
		assert.equal(COMPETITOR_COMPARISONS.length, 5);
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

		const unsafeHref = scanWebsiteHtmlForCspViolations(
			'<a href="javascript:alert(1)">Tap</a>',
			"e2.html",
		);
		assert.equal(unsafeHref.violations.some((v) => v.kind === "unsafe-url-scheme"), true);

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

	it("13. HomePage renders short concrete H1, ProductProofSwitcher (6 screens), tariffs, honest-fit, and FAQ", () => {
		const homeHtml = renderToStaticMarkup(<HomePage />);
		const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(homeHtml);
		assert.ok(h1Match?.[1], "На главной отсутствует заголовок <h1>");
		const h1Text = extractVisibleText(h1Match[1]);
		const h1WordCount = h1Text.split(/\s+/).filter(Boolean).length;
		assert.ok(h1WordCount >= 5 && h1WordCount <= 10, `H1 должен быть 5–10 слов, получено ${h1WordCount}: "${h1Text}"`);

		// ProductProofSwitcher: 7 tabs + 7 panels + real WebP showcase paths + Darkroom frame
		const tabMatches = homeHtml.match(/data-proof-tab="/g) ?? [];
		const panelMatches = homeHtml.match(/data-proof-panel="/g) ?? [];
		assert.equal(tabMatches.length, 7, "ProductProofSwitcher должен содержать 7 вкладок (вкл. Голос и ассистент)");
		assert.equal(panelMatches.length, 7, "ProductProofSwitcher должен содержать 7 панелей");
		for (const webpPath of [
			"/showcase/chairside-odontogram.webp",
			"/showcase/chairside-odontogram-dark.webp",
			"/showcase/cbct-mpr-studio.webp",
			"/showcase/cbct-panoramic.webp",
			"/showcase/treatment-plans.webp",
			"/showcase/cashbox-checkout.webp",
			"/showcase/schedule-grid.webp",
			"/showcase/patient-portal-dark.webp",
		]) {
			assert.ok(homeHtml.includes(`src="${webpPath}"`), `На главной отсутствует скриншот ${webpPath}`);
		}
		assert.ok(homeHtml.includes("dente-darkroom-window"), "Отсутствует тёмный Darkroom-фрейм для КЛКТ/ОПТГ");
		assert.match(
			homeHtml,
			/<img[^>]*src="\/showcase\/chairside-odontogram\.webp"[^>]*loading="eager"[^>]*decoding="sync"/i,
			"Первый слайд Light обязан грузиться eager + decoding=sync",
		);
		assert.match(
			homeHtml,
			/<img[^>]*src="\/showcase\/chairside-odontogram-dark\.webp"[^>]*loading="eager"[^>]*decoding="sync"/i,
			"Первый слайд Dark обязан грузиться eager + decoding=sync (без чёрного мигания при переключении темы)",
		);
		assert.match(
			homeHtml,
			/<img[^>]*src="\/showcase\/cbct-mpr-studio\.webp"[^>]*loading="lazy"[^>]*decoding="async"/i,
			"Неактивные вкладки остаются lazy/async до наведения, фокуса или idle-прогрева",
		);

		// Tariffs, Honest-Fit ("Кому НЕ подойдёт"), and FAQ directly on HomePage
		const visible = extractVisibleText(homeHtml);
		assert.ok(visible.includes("Кому DENTE НЕ подойдёт"), "Отсутствует честный блок «Кому DENTE НЕ подойдёт»");
		assert.ok(homeHtml.includes('data-testid="honest-fit-section"'));
		const mobileCardsStart = homeHtml.indexOf('data-testid="comparison-mobile-cards"');
		const desktopTableStart = homeHtml.indexOf('<table', mobileCardsStart);
		assert.ok(mobileCardsStart > 0 && desktopTableStart > mobileCardsStart, "Отсутствуют мобильные карточки #comparison перед таблицей");
		const mobileCardsSlice = homeHtml.slice(mobileCardsStart, desktopTableStart);
		assert.equal(
			(mobileCardsSlice.match(/<article\b/g) ?? []).length,
			7,
			"Мобильный блок #comparison должен рендерить все 7 карточек сравнения",
		);
		assert.equal(
			(mobileCardsSlice.match(/DENTE CRM/g) ?? []).length,
			7,
			"Каждая мобильная карточка #comparison должна явно показывать колонку DENTE CRM",
		);
		assert.equal((homeHtml.match(/id="comparison"/g) ?? []).length, 1, "id=\"comparison\" не должен дублироваться");
		assert.equal(
			/<table[^>]*min-w-\[(?:[6-9]\d\d|\d{4,})px\]/i.test(homeHtml),
			false,
			"Таблица #comparison не должна задавать min-w-[600+px]",
		);
		assert.ok(
			homeHtml.includes('min-h-[44px] md:min-h-0'),
			"Ссылка на примеры расчёта должна иметь мобильную высоту >=44px",
		);
		assert.ok(visible.includes("Частые вопросы перед переходом на DENTE"), "Отсутствует блок FAQ на главной");
		assert.ok(visible.includes("Личная практика") && visible.includes("Клиника Про") && visible.includes("Клиника или сеть"));
		assert.ok(visible.includes("2 465") && visible.includes("6 715") && visible.includes("16 915"));
		assert.ok(!visible.includes("Иллюстративный расчёт потерь"), "Убрать шаблонную карточку «Иллюстративный расчёт потерь» с главной");

		// Apple HIG touch-targets (>=44px on mobile) on sliders and consent labels
		const calcHtml = renderToStaticMarkup(<LossCalculatorIsland />);
		assert.equal(
			(calcHtml.match(/type="range"[^>]*h-11 md:h-6/g) ?? []).length,
			3,
			"Все 3 слайдера калькулятора должны иметь класс h-11 md:h-6",
		);
		const checkoutTouchHtml = renderToStaticMarkup(<SelfServiceCheckoutIsland initialTariff="clinic_pro" />);
		assert.equal(
			(checkoutTouchHtml.match(/type="range"[^>]*h-11 md:h-6/g) ?? []).length,
			1,
			"Слайдер кресел в чекауте должен иметь класс h-11 md:h-6",
		);
		assert.equal(
			(checkoutTouchHtml.match(/<label[^>]*min-h-\[44px\][^>]*>/g) ?? []).length,
			3,
			"Все 3 строки согласий в чекауте должны иметь min-h-[44px]",
		);

		// OG raster preview metadata in BaseLayout
		const layoutHtml = renderToStaticMarkup(
			<BaseLayout
				title="DENTE"
				description="Desc"
				canonicalPath="/"
				cssHref="/assets/style.css"
				shellJsHref="/assets/site-shell-test.js"
				currentPath="/"
			>
				<HomePage />
			</BaseLayout>,
		);
		assert.ok(layoutHtml.includes('property="og:image" content="https://dentecrm.ru/og-preview.png"'));
		assert.ok(layoutHtml.includes('property="og:image:width" content="1200"'));
		assert.ok(layoutHtml.includes('property="og:image:height" content="630"'));
		assert.ok(layoutHtml.includes('name="twitter:image" content="https://dentecrm.ru/og-preview.png"'));
	});

	it("14. siteShell.js switches ProductProofSwitcher tabs via click and keyboard arrows", () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const shellCode = fs.readFileSync(path.resolve(testDir, "../shell/siteShell.js"), "utf8");

		const tabIds = ["odontogram", "cbct", "plans"];
		let focusedId: string | null = null;
		const tabAttrs = new Map<string, Map<string, string>>();
		const panelAttrs = new Map<string, Map<string, string>>();
		const panelHiddenClasses = new Map<string, Set<string>>();
		const tabHandlers = new Map<string, Map<string, Array<(ev?: unknown) => void>>>();

		for (const [i, id] of tabIds.entries()) {
			tabAttrs.set(
				id,
				new Map([
					["data-proof-tab", id],
					["aria-selected", i === 0 ? "true" : "false"],
					["data-active", i === 0 ? "true" : "false"],
					["tabindex", i === 0 ? "0" : "-1"],
				]),
			);
			panelAttrs.set(
				id,
				new Map(i === 0 ? [["data-proof-panel", id]] : [["data-proof-panel", id], ["hidden", ""]]),
			);
			panelHiddenClasses.set(id, new Set(i === 0 ? [] : ["hidden"]));
			tabHandlers.set(id, new Map());
		}

		const tabs = tabIds.map((id) => ({
			getAttribute: (k: string) => tabAttrs.get(id)?.get(k) ?? null,
			setAttribute: (k: string, v: string) => tabAttrs.get(id)?.set(k, v),
			focus: () => {
				focusedId = id;
			},
			addEventListener: (ev: string, fn: (e?: unknown) => void) => {
				const map = tabHandlers.get(id);
				if (!map) return;
				const arr = map.get(ev) ?? [];
				arr.push(fn);
				map.set(ev, arr);
			},
		}));

		const panelImgs = new Map<string, Array<{ loading: string; decoding: string; attrs: Map<string, string>; setAttribute: (k: string, v: string) => void }>>();
		for (const id of tabIds) {
			const attrs = new Map([
				["loading", id === "odontogram" ? "eager" : "lazy"],
				["decoding", id === "odontogram" ? "sync" : "async"],
			]);
			panelImgs.set(id, [
				{
					loading: attrs.get("loading") ?? "lazy",
					decoding: attrs.get("decoding") ?? "async",
					attrs,
					setAttribute: (k: string, v: string) => attrs.set(k, v),
				},
			]);
		}

		const panels = tabIds.map((id) => ({
			getAttribute: (k: string) => panelAttrs.get(id)?.get(k) ?? null,
			setAttribute: (k: string, v: string) => panelAttrs.get(id)?.set(k, v),
			removeAttribute: (k: string) => panelAttrs.get(id)?.delete(k),
			querySelectorAll: (sel: string) => (sel === "img" ? panelImgs.get(id) ?? [] : []),
			classList: {
				add: (c: string) => panelHiddenClasses.get(id)?.add(c),
				remove: (c: string) => panelHiddenClasses.get(id)?.delete(c),
			},
		}));

		const switcherRoot = {
			querySelectorAll: (sel: string) => {
				if (sel === "[data-proof-tab]") return tabs;
				if (sel === "[data-proof-panel]") return panels;
				return [];
			},
		};

		const sandbox = {
			URL,
			URLSearchParams,
			document: {
				readyState: "complete",
				cookie: "",
				documentElement: { getAttribute: () => "light", setAttribute: () => {} },
				addEventListener: () => {},
				querySelector: () => null,
				querySelectorAll: (sel: string) => (sel === "[data-proof-switcher]" ? [switcherRoot] : []),
			},
			window: {
				location: { origin: "https://dentecrm.ru", pathname: "/", search: "" },
				matchMedia: () => ({ matches: false }),
			},
			localStorage: { getItem: () => "light", setItem: () => {} },
			sessionStorage: { getItem: () => null, setItem: () => {} },
			console: { warn: () => {} },
		};

		vm.runInNewContext(shellCode, sandbox, { filename: "siteShell.js" });

		// Hover/focus pre-warming on plans tab promotes lazy/async -> eager/sync before click
		assert.equal(panelImgs.get("plans")?.[0]?.loading, "lazy");
		for (const fn of tabHandlers.get("plans")?.get("pointerenter") ?? []) fn();
		assert.equal(panelImgs.get("plans")?.[0]?.loading, "eager");
		assert.equal(panelImgs.get("plans")?.[0]?.decoding, "sync");

		// Click second tab (cbct)
		assert.equal(panelImgs.get("cbct")?.[0]?.loading, "lazy");
		for (const fn of tabHandlers.get("cbct")?.get("click") ?? []) fn();
		assert.equal(panelImgs.get("cbct")?.[0]?.loading, "eager");
		assert.equal(panelImgs.get("cbct")?.[0]?.decoding, "sync");
		assert.equal(panelImgs.get("cbct")?.[0]?.attrs.get("loading"), "eager");
		assert.equal(tabAttrs.get("cbct")?.get("aria-selected"), "true");
		assert.equal(tabAttrs.get("odontogram")?.get("aria-selected"), "false");
		assert.equal(panelAttrs.get("cbct")?.has("hidden"), false);
		assert.equal(panelHiddenClasses.get("cbct")?.has("hidden"), false);
		assert.equal(panelAttrs.get("odontogram")?.has("hidden"), true);
		assert.equal(panelHiddenClasses.get("odontogram")?.has("hidden"), true);

		// Keyboard ArrowRight from cbct -> plans
		let prevented = false;
		for (const fn of tabHandlers.get("cbct")?.get("keydown") ?? []) {
			fn({ key: "ArrowRight", preventDefault: () => { prevented = true; } });
		}
		assert.equal(prevented, true);
		assert.equal(focusedId, "plans");
		assert.equal(tabAttrs.get("plans")?.get("aria-selected"), "true");
		assert.equal(panelAttrs.get("plans")?.has("hidden"), false);
		assert.equal(panelAttrs.get("cbct")?.has("hidden"), true);
	});

	it("15. Built dist/ contains valid 1200x630 og-preview.png, 8 budgeted WebP screenshots, 0 broken refs, and 0 CSP violations", () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const distDir = path.resolve(testDir, "../../dist");
		assert.equal(
			fs.existsSync(path.join(distDir, "index.html")),
			true,
			"dist/index.html не найден — сначала соберите сайт: npm run build -w @dental/website",
		);

		// Verify 1200x630 PNG header on dist/og-preview.png
		const ogPath = path.join(distDir, "og-preview.png");
		assert.equal(fs.existsSync(ogPath), true, "dist/og-preview.png отсутствует");
		const ogBuf = fs.readFileSync(ogPath);
		assert.deepEqual(
			Array.from(ogBuf.subarray(0, 8)),
			[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
			"dist/og-preview.png имеет неверную PNG-сигнатуру",
		);
		assert.equal(ogBuf.readUInt32BE(16), 1200, "Ширина og-preview.png должна быть 1200px");
		assert.equal(ogBuf.readUInt32BE(20), 630, "Высота og-preview.png должна быть 630px");

		// Verify all 8 WebP showcase screenshots exist, have RIFF/WEBP signature, and fit 5 KB .. 180 KB
		const expectedWebps = [
			"chairside-odontogram.webp",
			"chairside-odontogram-dark.webp",
			"cbct-mpr-studio.webp",
			"cbct-panoramic.webp",
			"treatment-plans.webp",
			"cashbox-checkout.webp",
			"schedule-grid.webp",
			"patient-portal-dark.webp",
		];
		for (const file of expectedWebps) {
			const full = path.join(distDir, "showcase", file);
			assert.equal(fs.existsSync(full), true, `Отсутствует dist/showcase/${file}`);
			const buf = fs.readFileSync(full);
			assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF", `${file} не RIFF`);
			assert.equal(buf.subarray(8, 12).toString("ascii"), "WEBP", `${file} не WEBP`);
			assert.ok(buf.byteLength > 5 * 1024, `${file} слишком мал (${buf.byteLength} байт)`);
			assert.ok(buf.byteLength <= 180 * 1024, `${file} превышает лимит 180 KB (${buf.byteLength} байт)`);
		}

		// Scan every HTML file in dist/ for CSP violations and broken internal <a href> / <img src> / <script src>
		const htmlFiles: string[] = [];
		const walkHtml = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const p = path.join(dir, entry.name);
				if (entry.isDirectory()) walkHtml(p);
				else if (entry.isFile() && entry.name.endsWith(".html")) htmlFiles.push(p);
			}
		};
		walkHtml(distDir);
		assert.ok(htmlFiles.length >= 79, `Ожидалось >= 79 HTML в dist/ (с учётом /download), получено ${htmlFiles.length}`);

		const brokenRefs: string[] = [];
		const bannedDistEditorialPatterns: readonly RegExp[] = [
			/прайс-переопределени/i,
			/сервер\s+биллинга/i,
			/рекуррентн/i,
			/White-Label/i,
			/автовозврат/i,
			/Предпочитаемый\s+режим/i,
			/Сформируйте\s+заказ/i,
			/Сформировать\s+счёт/i,
			/\bMPR\b/,
			/откатыва(?:ет|ют)/i,
			/\bИНН\s*[:№]?\s*\d{10,12}\b/i,
			/\bОГРН(?:ИП)?\s*[:№]?\s*\d{13,15}\b/i,
		];
		const editorialViolations: string[] = [];
		for (const file of htmlFiles) {
			const rel = path.relative(distDir, file).replace(/\\/g, "/");
			const html = fs.readFileSync(file, "utf8");
			const csp = scanWebsiteHtmlForCspViolations(html, rel);
			assert.deepEqual(csp.violations, [], `CSP нарушение в ${rel}`);

			if (/aggregateRating/i.test(html)) {
				editorialViolations.push(`${rel}: aggregateRating`);
			}
			if (/<table[^>]*min-w-\[(?:[6-9]\d\d|\d{4,})px\]/i.test(html)) {
				editorialViolations.push(`${rel}: wide min-w-[600+px] <table>`);
			}

			const visibleText = extractVisibleText(html);
			for (const pat of bannedDistEditorialPatterns) {
				if (pat.test(visibleText)) {
					editorialViolations.push(`${rel}: ${pat}`);
				}
			}

			for (const match of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
				const raw = match[1] ?? "";
				if (!raw || raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("tel:")) continue;
				if (/^https?:\/\//i.test(raw)) continue;
				const clean = (raw.split("#")[0] ?? "").split("?")[0] ?? "";
				if (!clean) continue;
				const target = clean.replace(/^\/+/, "");
				const ok =
					fs.existsSync(path.join(distDir, target)) ||
					fs.existsSync(path.join(distDir, target, "index.html")) ||
					fs.existsSync(path.join(distDir, `${target}.html`));
				if (!ok) brokenRefs.push(`${rel} -> ${raw}`);
			}
		}
		assert.deepEqual(brokenRefs, [], `Найдены битые ссылки/картинки в dist/: ${brokenRefs.join(", ")}`);
		assert.deepEqual(
			editorialViolations,
			[],
			`Найдены запрещённые редактурные штампы в dist/: ${editorialViolations.join(", ")}`,
		);

		// Verify built CSS includes scroll-margin-top and --accent-text token for Dark Mode contrast
		const assetsDir = path.join(distDir, "assets");
		const cssFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".css"));
		assert.ok(cssFiles.length >= 1, "В dist/assets не найден собранный CSS-файл");
		const combinedCss = cssFiles.map((f) => fs.readFileSync(path.join(assetsDir, f), "utf8")).join("\n");
		const cssAudit = auditWebsiteBuiltCss(combinedCss);
		assert.equal(
			cssAudit.hasScrollMarginTop,
			true,
			"В собранном CSS отсутствует scroll-margin-top: 84px для якорных секций",
		);
		assert.equal(
			cssAudit.hasAccentTextToken,
			true,
			"В собранном CSS отсутствует токен --accent-text для контраста Dark/Light Mode",
		);
		assert.equal(
			/rgb\(\s*var\(--primary\)/i.test(combinedCss),
			false,
			"Собранный CSS не должен содержать битый rgb(var(--primary) ...) opacity-модификатор",
		);
	});

	it("16. siteShell.js closes mobile nav panel on anchor link click and Escape key", () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const shellCode = fs.readFileSync(path.resolve(testDir, "../shell/siteShell.js"), "utf8");

		let navBtnExpanded = "false";
		let navBtnFocused = false;
		const navPanelClasses = new Set<string>(["hidden"]);
		const navBtnHandlers = new Map<string, Array<(ev?: unknown) => void>>();
		const linkHandlers: Array<() => void> = [];
		const docHandlers = new Map<string, Array<(ev?: unknown) => void>>();

		const navBtn = {
			setAttribute: (k: string, v: string) => {
				if (k === "aria-expanded") navBtnExpanded = v;
			},
			focus: () => {
				navBtnFocused = true;
			},
			addEventListener: (ev: string, fn: (e?: unknown) => void) => {
				const arr = navBtnHandlers.get(ev) ?? [];
				arr.push(fn);
				navBtnHandlers.set(ev, arr);
			},
		};
		const anchorLink = {
			addEventListener: (ev: string, fn: () => void) => {
				if (ev === "click") linkHandlers.push(fn);
			},
		};
		const navPanel = {
			classList: {
				contains: (c: string) => navPanelClasses.has(c),
				toggle: (c: string, force?: boolean) => {
					if (force === true) navPanelClasses.add(c);
					else if (force === false) navPanelClasses.delete(c);
					else if (navPanelClasses.has(c)) navPanelClasses.delete(c);
					else navPanelClasses.add(c);
				},
			},
			querySelectorAll: (sel: string) => (sel === "a" ? [anchorLink] : []),
		};

		const sandbox = {
			URL,
			URLSearchParams,
			document: {
				readyState: "complete",
				cookie: "",
				documentElement: { getAttribute: () => "light", setAttribute: () => {} },
				addEventListener: (ev: string, fn: (e?: unknown) => void) => {
					const arr = docHandlers.get(ev) ?? [];
					arr.push(fn);
					docHandlers.set(ev, arr);
				},
				querySelector: (sel: string) => {
					if (sel === "[data-mobile-nav-toggle]") return navBtn;
					if (sel === "[data-mobile-nav-panel]") return navPanel;
					return null;
				},
				querySelectorAll: () => [],
			},
			window: {
				location: { origin: "https://dentecrm.ru", pathname: "/", search: "" },
				matchMedia: () => ({ matches: false }),
			},
			localStorage: { getItem: () => "light", setItem: () => {} },
			sessionStorage: { getItem: () => null, setItem: () => {} },
			console: { warn: () => {} },
		};

		vm.runInNewContext(shellCode, sandbox, { filename: "siteShell.js" });

		// 1. Open panel via toggle button -> click anchor link -> panel closes
		for (const fn of navBtnHandlers.get("click") ?? []) fn();
		assert.equal(navPanelClasses.has("hidden"), false);
		assert.equal(navBtnExpanded, "true");
		assert.equal(linkHandlers.length, 1);
		for (const fn of linkHandlers) fn();
		assert.equal(navPanelClasses.has("hidden"), true);
		assert.equal(navBtnExpanded, "false");

		// 2. Re-open panel -> press Escape -> panel closes and returns focus to toggle button
		for (const fn of navBtnHandlers.get("click") ?? []) fn();
		assert.equal(navPanelClasses.has("hidden"), false);
		for (const fn of docHandlers.get("keydown") ?? []) fn({ key: "Escape" });
		assert.equal(navPanelClasses.has("hidden"), true);
		assert.equal(navBtnExpanded, "false");
		assert.equal(navBtnFocused, true);
	});

	it("17. LossFlowSankeySvg preserves exact flow conservation, label anti-collision under skew, zero-safe geometry, presets, details, and pluralized /tariffs bridge", () => {
		// 1. Exact flow balance across baseline calculator output
		const calc = calculateClinicLoss({
			chairsCount: 5,
			avgCheckRubles: 14_000,
			primaryPatientsPerMonth: 60,
		});
		const baseline = buildLossFlowSankeyLayout({
			stalledPlansLossKopecks: calc.stalledPlansLossKopecks,
			emptySlotsLossKopecks: calc.emptySlotsLossKopecks,
			missedRecallsLossKopecks: calc.missedRecallsLossKopecks,
		});
		assert.equal(baseline.isEmpty, false);
		assert.equal(baseline.leftNodes.length, 3);
		assert.equal(baseline.rightNodes.length, 2);
		assert.equal(baseline.links.length, 6);
		assert.equal(baseline.leftSumKopecks, calc.totalMonthlyLeakKopecks);
		assert.equal(baseline.rightSumKopecks, baseline.leftSumKopecks);
		const sumLinks = baseline.links.reduce((acc, l) => acc + l.valueKopecks, 0);
		assert.equal(sumLinks, baseline.leftSumKopecks);
		for (const link of baseline.links) {
			assert.equal(/NaN|Infinity/.test(link.pathD), false, `Битый Bezier-путь: ${link.pathD}`);
		}

		// 2. Extreme channel skew -> pairwise vertical label anti-collision >= minLabelGapPx
		const minGap = 48;
		const skewed = buildLossFlowSankeyLayout(
			{
				stalledPlansLossKopecks: 50_000_000,
				emptySlotsLossKopecks: 15_000,
				missedRecallsLossKopecks: 10_000,
			},
			{ minLabelGapPx: minGap },
		);
		assert.equal(skewed.leftSumKopecks, skewed.rightSumKopecks);
		assert.equal(skewed.leftNodes.length, 3);
		for (let i = 1; i < skewed.leftNodes.length; i += 1) {
			const prev = skewed.leftNodes[i - 1];
			const curr = skewed.leftNodes[i];
			assert.ok(prev && curr);
			assert.ok(
				curr.labelY - prev.labelY >= minGap - 0.01,
				`Коллизия меток при перекосе каналов: ${curr.labelY - prev.labelY} < ${minGap}`,
			);
		}
		for (let i = 1; i < skewed.rightNodes.length; i += 1) {
			const prev = skewed.rightNodes[i - 1];
			const curr = skewed.rightNodes[i];
			assert.ok(prev && curr);
			assert.ok(curr.labelY - prev.labelY >= minGap - 0.01);
		}

		// 3. Zero / negative / NaN inputs -> zero NaN/Infinity, honest empty state
		const zeroLayout = buildLossFlowSankeyLayout({
			stalledPlansLossKopecks: 0,
			emptySlotsLossKopecks: -500,
			missedRecallsLossKopecks: Number.NaN,
		});
		assert.equal(zeroLayout.isEmpty, true);
		assert.equal(zeroLayout.leftSumKopecks, 0);
		assert.equal(zeroLayout.rightSumKopecks, 0);
		assert.equal(zeroLayout.links.length, 0);
		assert.equal(Number.isFinite(zeroLayout.height), true);

		const emptyHtml = renderToStaticMarkup(
			<LossFlowSankeySvg
				stalledPlansLossKopecks={0}
				emptySlotsLossKopecks={0}
				missedRecallsLossKopecks={0}
			/>,
		);
		assert.ok(emptyHtml.includes('data-testid="loss-flow-sankey-empty"'));
		assert.equal(/NaN|Infinity/.test(emptyHtml), false);

		// 4. Unique SVG #ids across 2 sibling instances
		const dualSankeyHtml = renderToStaticMarkup(
			<div>
				<LossFlowSankeySvg
					stalledPlansLossKopecks={calc.stalledPlansLossKopecks}
					emptySlotsLossKopecks={calc.emptySlotsLossKopecks}
					missedRecallsLossKopecks={calc.missedRecallsLossKopecks}
				/>
				<LossFlowSankeySvg
					stalledPlansLossKopecks={calc.stalledPlansLossKopecks}
					emptySlotsLossKopecks={calc.emptySlotsLossKopecks}
					missedRecallsLossKopecks={calc.missedRecallsLossKopecks}
				/>
			</div>,
		);
		const uidMatches = [...dualSankeyHtml.matchAll(/data-sankey-uid="([^"]+)"/g)].map((m) => m[1] ?? "");
		assert.equal(uidMatches.length, 2);
		assert.notEqual(uidMatches[0], uidMatches[1]);
		assert.ok(dualSankeyHtml.includes(`url(#${uidMatches[0]}-grad-stalled_plans_to_dente_recovered)`));
		assert.ok(dualSankeyHtml.includes(`url(#${uidMatches[1]}-grad-stalled_plans_to_dente_recovered)`));

		// 5. Russian nominative & genitive pluralization + LossCalculatorIsland presets, mobile cards, <details>, and pCTA=1
		assert.equal(formatChairsNominative(1), "1 кресло");
		assert.equal(formatChairsNominative(2), "2 кресла");
		assert.equal(formatChairsNominative(3), "3 кресла");
		assert.equal(formatChairsNominative(4), "4 кресла");
		assert.equal(formatChairsNominative(5), "5 кресел");
		assert.equal(formatChairsNominative(11), "11 кресел");
		assert.equal(formatChairsNominative(21), "21 кресло");
		assert.equal(formatChairsGenitive(1), "1 кресла");
		assert.equal(formatChairsGenitive(2), "2 кресел");
		assert.equal(formatChairsGenitive(5), "5 кресел");
		assert.equal(formatChairsGenitive(11), "11 кресел");
		assert.equal(formatChairsGenitive(21), "21 кресла");
		assert.equal(LOSS_CALCULATOR_PRESETS.length, 3);

		const soloCalcHtml = renderToStaticMarkup(<LossCalculatorIsland defaultChairs={1} />);
		assert.ok(soloCalcHtml.includes('href="/tariffs?chairs=1#checkout"'));
		assert.ok(soloCalcHtml.includes("Посчитать тариф для 1 кресла"));
		assert.equal(extractVisibleText(soloCalcHtml).includes("1 кресел"), false, "Недопустимо «1 кресел»");
		assert.ok(extractVisibleText(soloCalcHtml).includes("1 кресло ×"));
		assert.ok(soloCalcHtml.includes('data-testid="loss-flow-sankey-desktop"'));
		assert.ok(soloCalcHtml.includes('data-testid="loss-flow-sankey-mobile"'));
		assert.ok(soloCalcHtml.includes('data-testid="loss-flow-sankey-mobile-legend"'));
		assert.ok(soloCalcHtml.includes('data-testid="calc-methodology-details"'));
		assert.ok(soloCalcHtml.includes("Как мы считаем? Все допущения открыты"));
		assert.ok(soloCalcHtml.includes(`${LOSS_CALCULATOR_ASSUMPTIONS.stalledPlansSharePct}%`));
		assert.ok(soloCalcHtml.includes(`${LOSS_CALCULATOR_ASSUMPTIONS.conservativeRecoverySharePct}%`));
		assert.equal(
			(soloCalcHtml.match(/class="[^"]*dente-btn-primary[^"]*"/g) ?? []).length,
			0,
			"Внутри LossCalculatorIsland не должно быть Primary CTA (только Secondary)",
		);
		assert.ok(soloCalcHtml.includes('data-testid="calc-clinic-presets"'));

		const fiveChairsHtml = renderToStaticMarkup(<LossCalculatorIsland defaultChairs={5} />);
		assert.ok(fiveChairsHtml.includes('href="/tariffs?chairs=5#checkout"'));
		assert.ok(fiveChairsHtml.includes("Посчитать тариф для 5 кресел"));
	});

	it("18. SelfServiceCheckoutIsland deep-link parser handles valid/invalid ?chairs=&?plan= and honest payback math", () => {
		// Valid ?chairs=N auto-selects matching tier
		const chairs2 = parseCheckoutDeepLinkParams("?chairs=2", "clinic_pro", 3);
		assert.deepEqual(chairs2, { applied: true, tariffCode: "solo_1_3", chairsCount: 2 });

		const chairs6 = parseCheckoutDeepLinkParams("?chairs=6", "clinic_pro", 3);
		assert.deepEqual(chairs6, { applied: true, tariffCode: "clinic_pro", chairsCount: 6 });

		const chairs14 = parseCheckoutDeepLinkParams("?chairs=14", "clinic_pro", 3);
		assert.deepEqual(chairs14, { applied: true, tariffCode: "network_enterprise", chairsCount: 14 });

		// Explicit ?plan= with chairs > maxChairs upgrades tariff cleanly
		const upgradeFromSolo = parseCheckoutDeepLinkParams("?plan=solo_1_3&chairs=6", "clinic_pro", 3);
		assert.deepEqual(upgradeFromSolo, { applied: true, tariffCode: "clinic_pro", chairsCount: 6 });

		const upgradeFromClinic = parseCheckoutDeepLinkParams("?plan=clinic&chairs=12", "clinic_pro", 3);
		assert.deepEqual(upgradeFromClinic, { applied: true, tariffCode: "network_enterprise", chairsCount: 12 });

		// Explicit ?plan= without chairs keeps plan and clamps chairs to plan range
		const explicitNet = parseCheckoutDeepLinkParams("?plan=network", "clinic_pro", 3);
		assert.deepEqual(explicitNet, { applied: true, tariffCode: "network_enterprise", chairsCount: 11 });

		// Negative / out-of-range / malformed ?chairs= safely ignored
		for (const badSearch of ["?chairs=0", "?chairs=999", "?chairs=abc", "?chairs=-4", "?chairs=3.5", ""]) {
			const res = parseCheckoutDeepLinkParams(badSearch, "clinic_pro", 3);
			assert.deepEqual(
				res,
				{ applied: false, tariffCode: "clinic_pro", chairsCount: 3 },
				`Невалидный параметр ${badSearch} должен игнорироваться`,
			);
		}

		// Honest payback line math (exact integer kopecks, zero hype)
		const freePayback = buildCheckoutPaybackNote("start_free", 0);
		assert.equal(freePayback.visitsPerMonth, 0);
		assert.equal(freePayback.text, "0 ₽ навсегда для одного врача — окупать нечего.");

		const soloQuote = calculateTariffQuote({ tariffCode: "solo_1_3", chairsCount: 3, periodMonths: 12 });
		const soloPayback = buildCheckoutPaybackNote("solo_1_3", soloQuote.effectiveMonthlyKopecks);
		assert.equal(soloPayback.visitsPerMonth, 1);
		assert.ok(soloPayback.text.includes("с 1 сохранённого приёма в месяц"));

		const pro1mQuote = calculateTariffQuote({ tariffCode: "clinic_pro", chairsCount: 5, periodMonths: 1 });
		const pro1mPayback = buildCheckoutPaybackNote("clinic_pro", pro1mQuote.effectiveMonthlyKopecks);
		assert.equal(pro1mPayback.visitsPerMonth, 2);
		assert.ok(pro1mPayback.text.includes("с 2 сохранённых приёмов в месяц"));

		const netQuote = calculateTariffQuote({ tariffCode: "network_enterprise", chairsCount: 12, periodMonths: 12 });
		const netPayback = buildCheckoutPaybackNote("network_enterprise", netQuote.effectiveMonthlyKopecks);
		assert.equal(netPayback.visitsPerMonth, 3);
		assert.ok(netPayback.text.includes("с 3 сохранённых приёмов в месяц"));

		// SSR renders payback note + deployment summary for both paid and start_free, and hides paid-only controls on start_free
		const paidHtml = renderToStaticMarkup(<SelfServiceCheckoutIsland initialTariff="clinic_pro" />);
		assert.ok(paidHtml.includes('data-testid="checkout-payback-note"'));
		assert.ok(paidHtml.includes('data-testid="checkout-deployment-summary"'));
		const paidVisible = extractVisibleText(paidHtml);
		assert.ok(paidVisible.includes("7 500 ₽"));
		assert.ok(paidVisible.includes("с 1 сохранённого приёма в месяц"));

		const freeHtml = renderToStaticMarkup(<SelfServiceCheckoutIsland initialTariff="start_free" />);
		const freeVisible = extractVisibleText(freeHtml);
		assert.ok(freeVisible.includes("0 ₽ навсегда для одного врача — окупать нечего."));
		assert.equal(freeVisible.includes("Период оплаты"), false, "На тарифе Старт 0 ₽ не должен показываться период оплаты (-15%)");
		assert.equal(freeVisible.includes("Зачёт старой программы"), false, "На тарифе Старт 0 ₽ не должен показываться зачёт старой программы (-20%)");

		// Russian INN checksum (synthetic 10-digit & 12-digit) + phone digits validation
		assert.equal(isValidRussianInn("7700000016"), true);
		assert.equal(isValidRussianInn("770000000156"), true);
		assert.equal(isValidRussianInn("7700000017"), false);
		assert.equal(isValidRussianInn("770000000157"), false);
		assert.equal(isValidRussianInn("0000000000"), false);
		assert.equal(isValidRussianInn("12345"), false);

		assert.equal(isValidCheckoutPhone("+7 (999) 123-45-67"), true);
		assert.equal(isValidCheckoutPhone("89991234567"), true);
		assert.equal(isValidCheckoutPhone("абвгдеж"), false);
		assert.equal(isValidCheckoutPhone("1234567"), false);

		const badPhoneParsed = PaidCheckoutFormSchema.safeParse({
			clinicName: "Тест Клиника",
			clinicInn: "7700000016",
			contactEmail: "owner@example.test",
			contactPhone: "абвгдеж",
			partnerCode: "",
			acceptedOffer: true,
			acceptedPdn: true,
			acceptedDpa: true,
		});
		assert.equal(badPhoneParsed.success, false);

		const badInnParsed = PaidCheckoutFormSchema.safeParse({
			clinicName: "Тест Клиника",
			clinicInn: "7700000017",
			contactEmail: "owner@example.test",
			contactPhone: "+7 999 123-45-67",
			partnerCode: "",
			acceptedOffer: true,
			acceptedPdn: true,
			acceptedDpa: true,
		});
		assert.equal(badInnParsed.success, false);

		const validFormParsed = PaidCheckoutFormSchema.safeParse({
			clinicName: "Тест Клиника",
			clinicInn: "7700000016",
			contactEmail: "owner@example.test",
			contactPhone: "+7 (999) 123-45-67",
			partnerCode: "",
			acceptedOffer: true,
			acceptedPdn: true,
			acceptedDpa: true,
		});
		assert.equal(validFormParsed.success, true);
	});

	it("19. TrustZonesDiagram on /trust (unique SVG #ids + mobile stack), HomePage bridge, and /pereezd 1-weekend timeline render cleanly with 0 banned copy", () => {
		// Unique SVG #ids across 2 instances of TrustZonesDiagram
		const dualTrustHtml = renderToStaticMarkup(
			<div>
				<TrustZonesDiagram />
				<TrustZonesDiagram />
			</div>,
		);
		const trustUids = [...dualTrustHtml.matchAll(/data-trust-uid="([^"]+)"/g)].map((m) => m[1] ?? "");
		assert.equal(trustUids.length, 2);
		assert.notEqual(trustUids[0], trustUids[1]);
		assert.ok(dualTrustHtml.includes(`url(#${trustUids[0]}-arrow)`));
		assert.ok(dualTrustHtml.includes(`url(#${trustUids[1]}-arrow)`));

		// /trust renders all 3 zones, security boundary, desktop SVG and mobile stack
		const trustHtml = renderToStaticMarkup(<TrustPage />);
		assert.ok(trustHtml.includes('data-testid="trust-zones-diagram"'));
		assert.ok(trustHtml.includes('data-testid="trust-zones-desktop"'));
		assert.ok(trustHtml.includes('data-testid="trust-zones-mobile"'));
		const trustVisible = extractVisibleText(trustHtml);
		assert.ok(trustVisible.includes("Зона 1 · Контур клиники"));
		assert.ok(trustVisible.includes("PostgreSQL 18"));
		assert.ok(trustVisible.includes("Без фамилий и диагнозов наружу"));
		assert.ok(trustVisible.includes("Зона 2 · Шифрованный шлюз в РФ (152-ФЗ)"));
		assert.ok(trustVisible.includes("Ключ из 12 слов только у владельца"));
		assert.ok(trustVisible.includes("Зона 3 · Пациент и сайт клиники"));

		// HomePage bridges directly to /trust#trust-zones
		const homeHtml = renderToStaticMarkup(<HomePage />);
		assert.ok(homeHtml.includes('href="/trust#trust-zones"'));

		// /pereezd (VariantCPage) renders the 3-step 1-weekend migration timeline
		const pereezdHtml = renderToStaticMarkup(<VariantCPage />);
		assert.ok(pereezdHtml.includes('data-testid="weekend-migration-timeline"'));
		const pereezdVisible = extractVisibleText(pereezdHtml);
		assert.ok(pereezdVisible.includes("Переезд за 1 выходной без остановки приёма"));
		assert.ok(pereezdVisible.includes("Суббота утро"));
		assert.ok(pereezdVisible.includes("Выгрузка базы и сверка авансов"));
		assert.ok(pereezdVisible.includes("Суббота вечер"));
		assert.ok(pereezdVisible.includes("Проверка расписания и пробная печать чека"));
		assert.ok(pereezdVisible.includes("Понедельник 09:00"));
		assert.ok(pereezdVisible.includes("Обычный приём без повторных чеков и потерянных карт"));

		// Zero banned words/jargon across TrustPage + VariantCPage
		const combinedVisible = `${trustVisible} ${pereezdVisible}`;
		for (const pattern of [
			...BANNED_8ZG_AND_COPY_WORDS,
			/\bПДн\b/,
			/откатыва(?:ет|ют)/i,
			/\bMPR\b/,
			/White-Label/i,
			/Сформировать/i,
			/автовозврат/i,
		]) {
			assert.equal(pattern.test(combinedVisible), false, `Запрещённый маркер ${pattern} на /trust или /pereezd`);
		}
	});

	it("20. Phase 3 Competitor Killshot: Zero-Gate demo links, indexable HomePage, VoiceDiary, CompetitorTco, 5 /vs-*, RF ecosystem, checkout deploymentMode+UTM, and Zero-PHI beacon", () => {
		const soloUrl = buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "implant" });
		assert.equal(soloUrl, "https://demo.dentecrm.ru/?demo=1&role=solo_doctor&scale=solo&preset=implant");
		const ownerUrl = buildLiveDemoUrl({ role: "owner", scale: "clinic", preset: "ortho" });
		assert.equal(ownerUrl, "https://demo.dentecrm.ru/?demo=1&role=owner&scale=clinic&preset=ortho");
		assert.equal(buildDemoPageUrl({ role: "admin", scale: "clinic" }), "/demo?role=admin&scale=clinic");

		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const distDir = path.resolve(testDir, "../../dist");
		const rootHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
		assert.equal(/noindex/i.test(rootHtml), false, "dist/index.html на / НЕ должен содержать noindex");
		assert.ok(rootHtml.includes('data-testid="header-live-demo-cta"'), "Кнопка шапки должна вести в живое демо");
		assert.ok(rootHtml.includes('data-testid="rf-ecosystem-grid"'));
		assert.ok(rootHtml.includes('data-testid="vendor-independence-section"'));
		assert.ok(rootHtml.includes('data-testid="week-one-no-sabotage"'));
		assert.ok(rootHtml.includes("ЕГИСЗ"));
		assert.ok(rootHtml.includes("Честный ЗНАК"));
		const homeRootText = extractVisibleText(rootHtml);
		assert.equal(/Watch Folder|54-ФЗ/i.test(homeRootText), false, "На / не должно быть Watch Folder / 54-ФЗ");
		assert.equal(
			(rootHtml.match(/class="[^"]*dente-btn-primary[^"]*"/g) ?? []).length,
			4,
			"На / должно быть 4 dente-btn-primary (1 в мобильном меню + Hero + Клиника Про + нижний CTA)",
		);

		for (const match of rootHtml.matchAll(/href="(https:\/\/demo\.dentecrm\.ru\/[^"]*)"/g)) {
			const rawHref = (match[1] ?? "").replace(/&amp;/g, "&");
			const parsed = new URL(rawHref);
			assert.equal(parsed.searchParams.get("demo"), "1", `Ссылка ${rawHref} обязана включать demo=1`);
			assert.ok(parsed.searchParams.get("role"), `Ссылка ${rawHref} обязана включать role`);
		}
		for (const variant of ["a", "b", "c", "d"]) {
			const abHtml = fs.readFileSync(path.join(distDir, "ab", variant, "index.html"), "utf8");
			assert.ok(abHtml.includes('<meta name="robots" content="noindex,follow"/>'));
		}

		assert.equal(VOICE_DIARY_SCENARIOS.length, 3);
		for (const sc of VOICE_DIARY_SCENARIOS) {
			const vHtml = renderToStaticMarkup(<VoiceDiaryDemoIsland initialScenario={sc.id} />);
			const vText = extractVisibleText(vHtml);
			assert.ok(vText.includes(sc.toothFdi));
			assert.ok(vText.includes(sc.estimateTotal));
			assert.ok(vText.includes("программа не ставит медицинские диагнозы"));
		}

		assert.equal(COMPETITOR_PRICING_SNAPSHOT_DATE, "декабрь 2026");
		for (const vendor of ["ident", "dentalpro", "renovatio", "stomx", "1c"] as const) {
			const t1 = calculateCompetitorTco({
				vendor,
				chairsCount: 3,
				horizonYears: 1,
				includeImaging: true,
				includePatientApp: true,
				includeVoiceAi: false,
			});
			const t3 = calculateCompetitorTco({
				vendor,
				chairsCount: 3,
				horizonYears: 3,
				includeImaging: true,
				includePatientApp: true,
				includeVoiceAi: false,
			});
			assert.ok(t3.competitorTotalKopecks > t1.competitorTotalKopecks, `${vendor} 3y > 1y`);
			assert.ok(t3.denteTotalKopecks === t1.denteTotalKopecks * 3, `${vendor} DENTE 3y === 3x 1y`);
			assert.ok(t1.competitorCaveat.includes("декабрь 2026"));
		}
		const tcoHtml = renderToStaticMarkup(<CompetitorTcoIsland initialVendor="dentalpro" initialChairs={3} />);
		assert.ok(tcoHtml.includes('data-testid="competitor-tco-island"'));
		assert.ok(tcoHtml.includes("6 мес."));

		for (const spec of COMPETITOR_COMPARISONS) {
			assert.equal(spec.axes.length, 10, `${spec.routePath} должен иметь ровно 10 критериев`);
			const builtPath = path.join(distDir, spec.routePath.slice(1), "index.html");
			assert.equal(fs.existsSync(builtPath), true, `Отсутствует собранная страница ${spec.routePath}`);
			const pageHtml = renderToStaticMarkup(<CompetitorComparisonPage spec={spec} />);
			assert.ok(pageHtml.includes('data-testid="competitor-strengths-box"'));
			assert.ok(pageHtml.includes('data-testid="reconciliation-act-card"'));
			assert.ok(pageHtml.includes("0,00 ₽"));
			assert.ok(pageHtml.includes("demo=1"));
			assert.equal(pageHtml.includes('data-testid="tco-vs-link"'), false, `${spec.routePath} не должен ссылаться сам на себя в TCO`);
			assert.ok(pageHtml.includes('data-testid="tco-tariffs-link"'));
		}

		for (const f of FEATURE_PAGES) {
			const fHtml = renderToStaticMarkup(<FeatureView feature={f} />);
			assert.ok(fHtml.includes(`src="${f.screenshotSrc}"`), `Feature ${f.slug} missing WebP`);
		}
		for (const r of SUITABLE_ROLES) {
			const rHtml = renderToStaticMarkup(<SuitableRoleView role={r} />);
			assert.ok(rHtml.includes(`src="${r.screenshotSrc}"`), `Role ${r.slug} missing WebP`);
			assert.equal(extractVisibleText(rHtml).includes("фотодинамика"), false);
		}

		assert.equal(mapDeploymentModeToControlPlane("desktop_local"), "air_gapped");
		assert.equal(mapDeploymentModeToControlPlane("hybrid"), "desktop_relay");
		assert.equal(mapDeploymentModeToControlPlane("cloud_saas"), "cloud_saas");
		assert.equal(mapDeploymentModeToControlPlane("local_lan"), "desktop_relay");
		assert.equal(mapDeploymentModeToControlPlane("solo_local"), "air_gapped");

		const attr = readStoredCheckoutAttribution("?utm_source=yandex&utm_campaign=vs_ident&ab=b", null);
		assert.deepEqual(attr, { abVariant: "b", utmSource: "yandex", utmCampaign: "vs_ident" });

		const payloadWithMode = buildControlPlaneCheckoutPayload({
			clinicName: "Клиника Тест",
			inn: "7700000016",
			contactEmail: "owner@example.test",
			contactPhone: "+79001112233",
			planCode: "clinic",
			chairsCount: 5,
			months: 12,
			paymentMethod: "sbp",
			deploymentMode: "desktop_local",
			abVariant: attr.abVariant,
			utmSource: attr.utmSource,
			utmCampaign: attr.utmCampaign,
		});
		assert.equal(payloadWithMode.deploymentMode, "air_gapped");
		assert.equal(payloadWithMode.abVariant, "b");
		assert.equal(payloadWithMode.utmSource, "yandex");
		assert.equal(payloadWithMode.utmCampaign, "vs_ident");

		const shellCode = fs.readFileSync(path.resolve(testDir, "../shell/siteShell.js"), "utf8");
		const beacons: Array<{ url: string; body: string }> = [];
		const roleAttrs = new Map<string, Map<string, string>>([
			["solo_doctor", new Map([["data-demo-role-card", "solo_doctor"]])],
			["owner", new Map([["data-demo-role-card", "owner"]])],
		]);
		const roleCards = ["solo_doctor", "owner"].map((id) => ({
			getAttribute: (k: string) => roleAttrs.get(id)?.get(k) ?? null,
			setAttribute: (k: string, v: string) => roleAttrs.get(id)?.set(k, v),
			classList: { toggle: () => {} },
			querySelector: () => ({ classList: { toggle: () => {} } }),
		}));
		const shellSandbox = {
			URL,
			URLSearchParams,
			Date,
			Uint8Array,
			crypto: { randomUUID: () => "01950000-0000-7000-8000-000000000099" },
			navigator: {
				sendBeacon: (url: string, body: string) => {
					beacons.push({ url, body: String(body) });
					return true;
				},
			},
			document: {
				readyState: "complete",
				cookie: "",
				documentElement: { getAttribute: () => "light", setAttribute: () => {} },
				addEventListener: () => {},
				querySelector: () => null,
				querySelectorAll: (sel: string) => (sel === "[data-demo-role-card]" ? roleCards : []),
			},
			window: {
				innerWidth: 1440,
				location: {
					origin: "https://dentecrm.ru",
					pathname: "/demo",
					search: "?role=owner&utm_source=yandex",
				},
				matchMedia: () => ({ matches: false }),
			},
			localStorage: { getItem: () => "light", setItem: () => {} },
			sessionStorage: { getItem: () => null, setItem: () => {} },
			console: { warn: () => {} },
		};
		vm.runInNewContext(shellCode, shellSandbox, { filename: "siteShell.js" });
		assert.equal(beacons.length, 1);
		assert.equal(beacons[0]?.url, "/api/marketing/event");
		const beaconPayload = JSON.parse(beacons[0]?.body ?? "{}") as Record<string, unknown>;
		assert.equal(beaconPayload.eventName, "lp_view");
		assert.equal(beaconPayload.landingPath, "/demo");
		assert.equal(beaconPayload.utmSource, "yandex");
		assert.equal("email" in beaconPayload, false);
		assert.equal("phone" in beaconPayload, false);
		assert.equal(roleAttrs.get("owner")?.get("data-role-selected"), "true");
		assert.equal(roleAttrs.get("solo_doctor")?.get("data-role-selected"), "false");
	});

	it("21. /download matches electron-builder artifacts honestly, all dist demo links keep demo=1/role/scale/preset, and formatWebsiteRubles is exact pure BigInt", () => {
		const testDir = path.dirname(fileURLToPath(import.meta.url));
		const repoRoot = path.resolve(testDir, "../../../..");
		const electronPkg = JSON.parse(
			fs.readFileSync(path.join(repoRoot, "electron/package.json"), "utf8"),
		) as { version?: string };
		const builderCfg = JSON.parse(
			fs.readFileSync(path.join(repoRoot, "electron/electron-builder.json"), "utf8"),
		) as { nsis?: { artifactName?: string }; portable?: { artifactName?: string } };

		assert.equal(DESKTOP_RELEASE_VERSION, electronPkg.version);
		const expectedSetup = (builderCfg.nsis?.artifactName ?? "").replace("${version}", DESKTOP_RELEASE_VERSION);
		const expectedPortable = (builderCfg.portable?.artifactName ?? "").replace("${version}", DESKTOP_RELEASE_VERSION);
		assert.equal(expectedSetup, "DENTE-Setup-0.1.0.exe");
		assert.equal(expectedPortable, "DENTE-Portable-0.1.0.exe");

		const setupOpt = DESKTOP_DOWNLOAD_OPTIONS.find((o) => o.id === "setup");
		const portableOpt = DESKTOP_DOWNLOAD_OPTIONS.find((o) => o.id === "portable");
		const webOpt = DESKTOP_DOWNLOAD_OPTIONS.find((o) => o.id === "web");
		assert.equal(setupOpt?.fileName, expectedSetup);
		assert.equal(portableOpt?.fileName, expectedPortable);
		assert.equal(setupOpt?.releaseUrl, null);
		assert.equal(portableOpt?.releaseUrl, null);
		assert.equal(setupOpt?.sha256, null);
		assert.equal(portableOpt?.sha256, null);
		assert.equal(
			webOpt?.liveDemoUrl,
			"https://demo.dentecrm.ru/?demo=1&role=solo_doctor&scale=solo&preset=implant",
		);

		// Pure state resolver: null, "#", http://, javascript: stay pending; valid https:// publishes
		for (const badUrl of [null, "#", "http://releases.dentecrm.ru/a.exe", "javascript:alert(1)"]) {
			assert.deepEqual(
				resolveDesktopDownloadState({ releaseUrl: badUrl, sha256: null, sizeLabel: null }),
				{ kind: "pending_release", label: "Публикуется перед открытым релизом" },
			);
		}
		const validSha = "a".repeat(64);
		assert.deepEqual(
			resolveDesktopDownloadState({
				releaseUrl: "https://releases.dentecrm.ru/DENTE-Setup-0.1.0.exe",
				sha256: validSha.toUpperCase(),
				sizeLabel: "184 МБ",
			}),
			{
				kind: "published",
				safeUrl: "https://releases.dentecrm.ru/DENTE-Setup-0.1.0.exe",
				verifiedSha256: validSha,
				sizeLabel: "184 МБ",
			},
		);
		assert.deepEqual(
			resolveDesktopDownloadState({
				releaseUrl: "https://releases.dentecrm.ru/DENTE-Setup-0.1.0.exe",
				sha256: "short-invalid-hash",
				sizeLabel: "  ",
			}),
			{
				kind: "published",
				safeUrl: "https://releases.dentecrm.ru/DENTE-Setup-0.1.0.exe",
				verifiedSha256: null,
				sizeLabel: null,
			},
		);

		// DownloadPage SSR: honest status, single Primary CTA, zero contact wall, zero banned copy
		const downloadHtml = renderToStaticMarkup(
			<BaseLayout
				title="Скачать DENTE CRM"
				description="Desc"
				canonicalPath="/download"
				cssHref="/assets/style.css"
				shellJsHref="/assets/site-shell-test.js"
				currentPath="/download"
			>
				<DownloadPage />
			</BaseLayout>,
		);
		const downloadVisible = extractVisibleText(downloadHtml);
		assert.ok(downloadHtml.includes('data-testid="download-page"'));
		assert.ok(downloadHtml.includes('data-testid="download-pending-setup"'));
		assert.ok(downloadHtml.includes('data-testid="download-pending-portable"'));
		assert.ok(downloadHtml.includes('data-testid="download-web-demo-cta"'));
		assert.equal(downloadHtml.includes('href="#"'), false);
		assert.equal(/<form\b|<input\b/i.test(downloadHtml), false, "/download не должен прятать демо за контактной формой");
		const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(downloadHtml);
		assert.ok(mainMatch?.[1], "На /download отсутствует <main>");
		assert.equal(
			(mainMatch[1].match(/class="[^"]*dente-btn-primary[^"]*"/g) ?? []).length,
			1,
			"В <main> на /download должна быть ровно 1 Primary CTA",
		);
		assert.ok(downloadVisible.includes("DENTE-Setup-0.1.0.exe"));
		assert.ok(downloadVisible.includes("DENTE-Portable-0.1.0.exe"));
		assert.equal(downloadVisible.includes("Сборка публикуется перед открытым релизом"), true);
		assert.equal(downloadVisible.includes("Почему файлы для Windows нельзя скачать прямо сейчас?"), true);
		assert.equal(downloadVisible.includes("В браузере клиники"), true);
		assert.equal(/Watch Folder|54-ФЗ/.test(downloadVisible), false);
		assert.ok(downloadVisible.includes("SmartScreen"));
		assert.ok(downloadVisible.includes("pgdata"));
		assert.ok(downloadVisible.includes("https://dente.local:4443"));
		for (const pattern of [
			...BANNED_8ZG_AND_COPY_WORDS,
			/\bx64\b/i,
			/\bNSIS\b/i,
			/(?<!DENTE-)\bportable\b/i,
			/\bGPU\b/i,
			/potato/i,
			/откатыва(?:ет|ют)/i,
			/…/,
		]) {
			assert.equal(pattern.test(downloadVisible), false, `Запрещённый маркер ${pattern} на /download`);
		}

		// Built dist checks across ALL HTML files: /download exists, sitemap includes it, 0 href="#", 0 legacy .exe, valid demo params
		const distDir = path.resolve(testDir, "../../dist");
		assert.equal(fs.existsSync(path.join(distDir, "download", "index.html")), true);
		assert.equal(fs.existsSync(path.join(distDir, "download.html")), true);
		const sitemap = fs.readFileSync(path.join(distDir, "sitemap.xml"), "utf8");
		assert.ok(sitemap.includes("<loc>https://dentecrm.ru/download</loc>"));

		const validRoles = new Set(["solo_doctor", "owner", "admin", "doctor", "curator", "assistant"]);
		const validScales = new Set(["solo", "clinic"]);
		const validPresets = new Set(["implant", "ortho", "therapy"]);
		const htmlFiles: string[] = [];
		const walkHtml = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walkHtml(full);
				else if (entry.isFile() && entry.name.endsWith(".html")) htmlFiles.push(full);
			}
		};
		walkHtml(distDir);
		for (const file of htmlFiles) {
			const rel = path.relative(distDir, file).replace(/\\/g, "/");
			const html = fs.readFileSync(file, "utf8");
			assert.equal(html.includes('href="#"'), false, `Найдена пустая заглушка href="#" в ${rel}`);
			assert.equal(html.includes("dente-desktop.exe"), false, `Устаревший файл dente-desktop.exe в ${rel}`);
			for (const match of html.matchAll(/href="(https:\/\/demo\.dentecrm\.ru\/[^"]*)"/g)) {
				const rawHref = (match[1] ?? "").replace(/&amp;/g, "&");
				const parsed = new URL(rawHref);
				assert.equal(parsed.searchParams.get("demo"), "1", `${rel}: ${rawHref} без demo=1`);
				assert.equal(validRoles.has(parsed.searchParams.get("role") ?? ""), true, `${rel}: неверный role в ${rawHref}`);
				assert.equal(validScales.has(parsed.searchParams.get("scale") ?? ""), true, `${rel}: неверный scale в ${rawHref}`);
				assert.equal(validPresets.has(parsed.searchParams.get("preset") ?? ""), true, `${rel}: неверный preset в ${rawHref}`);
			}
		}

		// Pure BigInt formatWebsiteRubles: zero float /100 and zero silent-zero above MAX_SAFE_INTEGER
		assert.equal(formatWebsiteRubles(0), `0${RU_MONEY_NBSP}₽`);
		assert.equal(formatWebsiteRubles(0n), `0${RU_MONEY_NBSP}₽`);
		assert.equal(formatWebsiteRubles(6_900_000), `69${RU_MONEY_NBSP}000${RU_MONEY_NBSP}₽`);
		assert.equal(formatWebsiteRubles(6_900_050), `69${RU_MONEY_NBSP}000,50${RU_MONEY_NBSP}₽`);
		assert.equal(formatWebsiteRubles(-15_099), `−150,99${RU_MONEY_NBSP}₽`);
		assert.equal(formatWebsiteRubles(-15_000), `−150${RU_MONEY_NBSP}₽`);
		assert.equal(
			formatWebsiteRubles(9_007_199_254_740_995n),
			`90${RU_MONEY_NBSP}071${RU_MONEY_NBSP}992${RU_MONEY_NBSP}547${RU_MONEY_NBSP}409,95${RU_MONEY_NBSP}₽`,
		);

		// Attribution propagation covers /download links in siteShell.js
		const shellCode = fs.readFileSync(path.resolve(testDir, "../shell/siteShell.js"), "utf8");
		let downloadHref = "/download";
		const dlLink = {
			getAttribute: (n: string) => (n === "href" ? downloadHref : null),
			setAttribute: (n: string, v: string) => {
				if (n === "href") downloadHref = v;
			},
		};
		const dlSandbox = {
			URL,
			URLSearchParams,
			document: {
				readyState: "complete",
				cookie: "dente_ab=a",
				documentElement: { getAttribute: () => "light", setAttribute: () => {} },
				addEventListener: () => {},
				querySelector: () => null,
				querySelectorAll: (sel: string) => (sel.includes("/download") ? [dlLink] : []),
			},
			window: {
				location: { origin: "https://dentecrm.ru", pathname: "/", search: "?utm_source=direct" },
				matchMedia: () => ({ matches: false }),
			},
			localStorage: { getItem: () => "light", setItem: () => {} },
			sessionStorage: { getItem: () => null, setItem: () => {} },
			console: { warn: () => {} },
		};
		vm.runInNewContext(shellCode, dlSandbox, { filename: "siteShell.js" });
		assert.equal(downloadHref, "/download?utm_source=direct&ab_variant=a");
	});

	it("22. Batch477: dynamic Moscow copyright year, honest RF ecosystem copy (no closed-spec Shtrih-M / overpromises), and clean @layer button modifiers", () => {
		// 1. Year-boundary rollover in Europe/Moscow (UTC+3): 20:59:59Z is still 2026, 21:00:00Z is already 2027
		assert.equal(resolveSiteCopyrightYear(new Date("2026-12-31T20:59:59.000Z")), 2026);
		assert.equal(resolveSiteCopyrightYear(new Date("2026-12-31T21:00:00.000Z")), 2027);

		const footer2027 = renderToStaticMarkup(
			<BaseLayout
				title="DENTE"
				description="Desc"
				canonicalPath="/"
				cssHref="/assets/style.css"
				shellJsHref="/assets/site-shell-test.js"
				currentPath="/"
				copyrightYear={2027}
			>
				<HomePage />
			</BaseLayout>,
		);
		const footerText = extractVisibleText(footer2027);
		assert.ok(footerText.includes("© 2027 DENTE CRM."), "Футер должен выводить динамический год копирайта");
		assert.equal(footerText.includes("© 2026 DENTE CRM."), false);

		// 2. Closed-spec Shtrih-M, "из коробки", "акт сверки без расхождений", "одной кнопкой", and "базовые коннекторы" removed
		//    and zero Tailwind !important button hacks across rendered components/islands.
		const renderedPagesHtml = renderToStaticMarkup(
			<div>
				<HomePage />
				<TariffsPage />
				<PartnerCabinetIsland />
				<SelfServiceCheckoutIsland initialTariff="clinic_pro" />
				<WheelerHeroIsland initialScenario="norma" />
				{COMPETITOR_COMPARISONS.map((spec) => (
					<CompetitorComparisonPage key={spec.slug} spec={spec} />
				))}
				{LEGAL_DOCUMENTS.map((doc) => (
					<LegalDocumentPage key={doc.slug} doc={doc} />
				))}
				{FEATURE_PAGES.map((f) => (
					<FeatureView key={f.slug} feature={f} />
				))}
			</div>,
		);
		const siteCheckVisible = extractVisibleText(renderedPagesHtml);
		for (const forbidden of [
			/Штрих-М/i,
			/из\s+коробки/i,
			/акт\s+сверки\s+без\s+расхождений/i,
			/одной\s+кнопкой/i,
			/базовые\s+коннекторы/i,
		]) {
			assert.equal(
				forbidden.test(siteCheckVisible),
				false,
				`Запрещённое обещание или штамп ${forbidden} в @dental/website`,
			);
		}
		assert.ok(siteCheckVisible.includes("облачные кассы"));
		assert.ok(siteCheckVisible.includes("отчёт о расхождениях"));

		// Verify clean @layer component modifiers replaced every Tailwind !important utility hack in rendered markup
		assert.equal(
			/class="[^"]*(?:md:!h-|!h-auto|!whitespace-normal|!grid\b|sm:!inline-flex|md:!min-h-|md:!py-)/.test(
				renderedPagesHtml,
			),
			false,
			"В разметке @dental/website не должно оставаться Tailwind !important костылей",
		);
		for (const cls of [
			"dente-btn-sm",
			"dente-btn-md",
			"dente-btn-chip",
			"dente-btn-wrap",
			"dente-segmented-btn-compact",
			"dente-segmented-grid-mobile",
		]) {
			assert.ok(renderedPagesHtml.includes(cls), `В отрендеренных компонентах отсутствует ${cls}`);
		}

		// Verify auditWebsiteBuiltCss enforces button modifiers (positive & negative)
		const fullCssSample =
			"section{scroll-margin-top:84px}:root{--accent-text:#0f766e}.dente-btn-xs{}.dente-btn-sm{}.dente-btn-md{}.dente-btn-chip{}.dente-btn-wrap{}.dente-segmented-btn-compact{}.dente-segmented-grid-mobile{}";
		assert.equal(auditWebsiteBuiltCss(fullCssSample).hasButtonModifiers, true);
		const missingChipAudit = auditWebsiteBuiltCss(
			fullCssSample.replace(".dente-btn-chip{}", ".dente-btn-chip-removed{}"),
		);
		assert.equal(missingChipAudit.hasButtonModifiers, false);
		assert.deepEqual(missingChipAudit.missingButtonModifiers, [".dente-btn-chip"]);
	});
});
