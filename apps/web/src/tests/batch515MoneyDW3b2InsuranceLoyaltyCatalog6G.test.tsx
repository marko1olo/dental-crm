import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculateDmsGuaranteeSplit,
	RU_MONEY_MINUS,
	type WorldCurrencyCode,
} from "@dental/shared";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState";
import { formatMinorDisplayMoney } from "../i18n/formatDisplayMoney";
import { DmsGuaranteeLetterLifecycleTools } from "../components/insurance/studio/DmsGuaranteeLetterLifecycleTools";
import { DmsGuaranteeLettersTab } from "../components/insurance/studio/DmsGuaranteeLettersTab";
import { DmsRegistriesLifecycleSection } from "../components/insurance/studio/DmsRegistriesLifecycleSection";
import { DmsSplitBillingTab } from "../components/insurance/studio/DmsSplitBillingTab";
import { LoyaltyAbonementsTab } from "../components/loyalty/LoyaltyAbonementsTab";
import {
	LoyaltyStudioModal,
	resolveLoyaltyCertificateDisplayTitle,
} from "../components/loyalty/LoyaltyStudioModal";
import {
	actionIssueCertificate,
	actionVerifyCertificate,
} from "../components/loyalty/loyaltyStudioActions";
import {
	calculateLoyaltyRedemption,
	generateGiftCertificateSerial,
	redeemGiftCertificate,
} from "../components/loyalty/loyaltyCatalogData";
import {
	formatKopecksToRubles,
	parseRublesToKopecks,
} from "../components/catalog/pricelistCatalogData";
import {
	PriceDiffBatchGroup,
	PriceDiffToolbar,
} from "../components/catalog/mappingDiff/PriceDiffControls";
import { PriceDiffComparisonRow } from "../components/catalog/mappingDiff/panes/PriceDiffComparisonRow";
import {
	formatCatalogOptionPrice,
	PriceDiffItemRow,
} from "../components/catalog/mappingDiff/panes/PriceDiffItemRow";
import {
	BulkPriceAdjusterSheet,
	validateBulkAdjustInputs,
} from "../components/catalog/pricelist/BulkPriceAdjusterSheet";
import { PACKAGE_GIFT_KAPA_PRESETS } from "../components/catalog/pricelist/presets/packagePresets";
import {
	formatKopecksRu as tierFormatKopecksRu,
	formatRubles as tierFormatRubles,
} from "../components/catalog/pricelist/servicePricelist/tierPricing";
import { extractPriceFromLine } from "../components/catalog/pricelist/servicePricelist/unstructuredPriceLineExtractor";

const noop = () => undefined;

const NON_RUB_LOCALES: ReadonlyArray<{
	readonly code: WorldCurrencyCode;
	readonly locale: string;
	readonly expectedStep: string;
	readonly expectedInputMode: string;
}> = [
	{ code: "KZT", locale: "kk-KZ", expectedStep: "0.01", expectedInputMode: "decimal" },
	{ code: "EUR", locale: "de-DE", expectedStep: "0.01", expectedInputMode: "decimal" },
	{ code: "KWD", locale: "en-KW", expectedStep: "0.001", expectedInputMode: "decimal" },
	{ code: "JPY", locale: "ja-JP", expectedStep: "1", expectedInputMode: "numeric" },
	{ code: "UZS", locale: "uz-Latn-UZ", expectedStep: "0.01", expectedInputMode: "decimal" },
];

function withActiveLocale(
	code: WorldCurrencyCode,
	locale: "ru-RU" | "en-US" | "de-DE" | "kk-KZ" | "uz-Latn-UZ" | "ar-AE",
	fn: () => void | Promise<void>,
): void | Promise<void> {
	const prevCode = activeStaffUiLocaleState.currencyCode;
	const prevLocale = activeStaffUiLocaleState.current;
	activeStaffUiLocaleState.currencyCode = code;
	activeStaffUiLocaleState.current = locale;
	try {
		const res = fn();
		if (res instanceof Promise) {
			return res.finally(() => {
				activeStaffUiLocaleState.currencyCode = prevCode;
				activeStaffUiLocaleState.current = prevLocale;
			});
		}
		activeStaffUiLocaleState.currencyCode = prevCode;
		activeStaffUiLocaleState.current = prevLocale;
		return res;
	} catch (err) {
		activeStaffUiLocaleState.currencyCode = prevCode;
		activeStaffUiLocaleState.current = prevLocale;
		throw err;
	}
}

describe("Batch515 — Audit32-RO D-W3b Part 2: Insurance / Loyalty / Catalog Multi-Currency (RUB/EUR/KWD/JPY/UZS)", () => {
	it("1. DmsGuaranteeLetterLifecycleTools, DmsGuaranteeLettersTab & DmsRegistriesLifecycleSection adapt symbol, step and inputMode", () => {
		for (const cfg of NON_RUB_LOCALES) {
			const lifecycleHtml = renderToStaticMarkup(
				React.createElement(DmsGuaranteeLetterLifecycleTools, {
					patientId: "11111111-1111-4111-8111-111111111111",
					patientFullName: "Тест Пациент",
					selectedInsurerKey: "test",
					selectedInsurerTitle: "Страховая",
					selectedLetter: {
						id: "22222222-2222-4222-8222-222222222222",
						letterNumber: "GL-515",
						patientFullName: "Тест Пациент",
						companyName: "Страховая",
						policyNumber: "P-515",
						maxCoverageRub: 500,
						usedAmountRub: 0,
						status: "active",
					},
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(lifecycleHtml.includes("₽"), false, `${cfg.code} lifecycle tools leaked ₽`);
			assert.ok(lifecycleHtml.includes(`step="${cfg.expectedStep}"`), `${cfg.code} missing step=${cfg.expectedStep}`);
			assert.ok(lifecycleHtml.includes(`inputMode="${cfg.expectedInputMode}"`), `${cfg.code} missing inputMode=${cfg.expectedInputMode}`);

			const lettersHtml = renderToStaticMarkup(
				React.createElement(DmsGuaranteeLettersTab, {
					availableInsurers: [{ id: "ins-1", shortNameRu: "Insurer" }],
					selectedInsurerId: "ins-1",
					onSelectInsurerId: noop,
					newLetterNumber: "GL-1",
					onChangeNewLetterNumber: noop,
					newLetterLimitRub: 1000,
					onChangeNewLetterLimitRub: noop,
					onAddLetter: noop,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(lettersHtml.includes("₽"), false, `${cfg.code} letters tab leaked ₽`);
			assert.ok(lettersHtml.includes(`inputMode="${cfg.expectedInputMode}"`));

			const registriesHtml = renderToStaticMarkup(
				React.createElement(DmsRegistriesLifecycleSection, {
					insurerKey: "ins-1",
					insurerName: "Insurer",
					todayYmd: "2027-01-01",
					registryRecords: [],
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(registriesHtml.includes("₽"), false, `${cfg.code} registries leaked ₽`);
			assert.ok(registriesHtml.includes(`inputMode="${cfg.expectedInputMode}"`));
		}
	});

	it("2. DmsSplitBillingTab never leaks ₽ from parent formatDisplayRub on non-RUB currencies and keeps step metadata", () => {
		const rubParentFormatter = (v: number) => `${v} ₽`;
		const sampleLine = {
			serviceId: "srv-515",
			serviceName: "Consultation",
			toothNumber: "16",
			quantity: 1,
			totalPriceRub: 12.345,
			dmsCoveredRub: 10,
			patientCoPayRub: 2.345,
			effectiveCoveragePct: 81,
			splitReason: "Limit",
		};
		for (const cfg of NON_RUB_LOCALES) {
			const html = renderToStaticMarkup(
				React.createElement(DmsSplitBillingTab, {
					availableInsurers: [{ id: "ins-1", shortNameRu: "Insurer" }],
					selectedInsurerId: "ins-1",
					onSelectInsurerId: noop,
					letterRemainingLimitRub: 12.345,
					franchisePercent: 10,
					onSelectFranchisePercent: noop,
					effectiveBillItems: [],
					lineItems: [sampleLine],
					totalDmsCoveredRub: 10,
					totalPatientCoPayRub: 2.345,
					paymentMethod: "mixed",
					onSelectPaymentMethod: noop,
					mixedCashRubInput: "1",
					onChangeMixedCashRubInput: noop,
					mixedCardRub: 1.345,
					patientDueRub: 2.345,
					selectedInsurerTitle: "Insurer",
					formatDisplayRub: rubParentFormatter,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(html.includes("₽"), false, `${cfg.code} DmsSplitBillingTab leaked ₽`);
			assert.ok(html.includes(`step="${cfg.expectedStep}"`), `${cfg.code} mixed step mismatch`);
			if (cfg.code === "KWD") {
				assert.ok(html.includes("12.345"), "KWD must preserve 3 decimals in DmsSplitBillingTab");
				assert.ok(html.includes("KWD"));
			}
		}

		const rubHtml = renderToStaticMarkup(
			React.createElement(DmsSplitBillingTab, {
				availableInsurers: [],
				selectedInsurerId: "",
				onSelectInsurerId: noop,
				letterRemainingLimitRub: 5000,
				franchisePercent: 0,
				onSelectFranchisePercent: noop,
				effectiveBillItems: [],
				lineItems: [],
				totalDmsCoveredRub: 0,
				totalPatientCoPayRub: 0,
				paymentMethod: "mixed",
				onSelectPaymentMethod: noop,
				mixedCashRubInput: "0",
				onChangeMixedCashRubInput: noop,
				mixedCardRub: 0,
				patientDueRub: 0,
				selectedInsurerTitle: "СК",
				formatDisplayRub: rubParentFormatter,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(rubHtml.includes("Наличными (₽):"));
		assert.ok(rubHtml.includes('step="0.01"'));
	});

	it("3. LoyaltyAbonementsTab & LoyaltyStudioModal render 0 ₽ on non-RUB currencies and preserve RU_MONEY_MINUS on RUB", () => {
		for (const cfg of NON_RUB_LOCALES) {
			const abonHtml = renderToStaticMarkup(
				React.createElement(LoyaltyAbonementsTab, {
					patientId: "pat-515",
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(abonHtml.includes("₽"), false, `${cfg.code} LoyaltyAbonementsTab leaked ₽`);
			assert.ok(abonHtml.includes(`step="${cfg.expectedStep}"`), `${cfg.code} abonement step mismatch`);
			assert.ok(abonHtml.includes(`inputMode="${cfg.expectedInputMode}"`));

			const modalHtml = renderToStaticMarkup(
				React.createElement(LoyaltyStudioModal, {
					isOpen: true,
					onClose: noop,
					patientId: "pat-515",
					patientName: "Test Patient",
					initialPointsBalance: 500,
					currentInvoiceAmountKop: 200000,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(modalHtml.includes("₽"), false, `${cfg.code} LoyaltyStudioModal leaked ₽`);
			if (cfg.code === "EUR") {
				assert.ok(modalHtml.includes("€"));
			}
			if (cfg.code === "KWD") {
				assert.ok(modalHtml.includes("KWD"));
			}

			const certTitle = resolveLoyaltyCertificateDisplayTitle(
				{ titleRu: "Подарочный сертификат 5 000 ₽", nominalKop: 500000 },
				cfg.code,
				(minor) =>
					formatMinorDisplayMoney(minor, {
						currencyCode: cfg.code,
						locale: cfg.locale,
						trimWholeFraction: true,
					}),
			);
			assert.equal(certTitle.includes("₽"), false, `${cfg.code} cert title leaked ₽: ${certTitle}`);
		}

		const rubCertTitle = resolveLoyaltyCertificateDisplayTitle(
			{ titleRu: "Подарочный сертификат 5 000 ₽", nominalKop: 500000 },
			"RUB",
			(minor) => formatMinorDisplayMoney(minor, { currencyCode: "RUB", locale: "ru-RU", trimWholeFraction: true }),
		);
		assert.equal(rubCertTitle, "Подарочный сертификат 5 000 ₽");

		const rubModalHtml = renderToStaticMarkup(
			React.createElement(LoyaltyStudioModal, {
				isOpen: true,
				onClose: noop,
				patientId: "pat-515",
				patientName: "Тест",
				initialPointsBalance: 1000,
				currentInvoiceAmountKop: 300000,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(rubModalHtml.includes("₽"));
		assert.ok(rubModalHtml.includes(`${RU_MONEY_MINUS}`), "RUB bonus deduction must preserve RU_MONEY_MINUS");
	});

	it("4. loyaltyStudioActions formats feedback & ledger notes in active non-RUB currency", async () => {
		const originalFetch = globalThis.fetch;
		try {
			await withActiveLocale("EUR", "de-DE", async () => {
				let issueFeedback = "";
				let issueNotes = "";
				globalThis.fetch = (async () =>
					new Response(
						JSON.stringify({ data: { certificate: { serialNumber: "7701-0000-0000-0001" } } }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					)) as typeof fetch;

				await actionIssueCertificate({
					nominalKop: 500000,
					title: "Gift Cert",
					patientId: "pat-515",
					patientName: "Test",
					medicalCardNumber: "MC-1",
					pointsBalance: 0,
					setCertSerial: noop,
					setCertFeedback: (v) => {
						issueFeedback = v ?? "";
					},
					setLedger: (fn) => {
						const rows = fn([]);
						issueNotes = rows[0]?.noteRu ?? "";
					},
				});
				assert.ok(issueFeedback.includes("€"));
				assert.equal(issueFeedback.includes("₽"), false);
				assert.ok(issueNotes.includes("€"));
				assert.equal(issueNotes.includes("₽"), false);

				const serial = generateGiftCertificateSerial(2027, 515);
				let verifyFeedback = "";
				globalThis.fetch = (async () =>
					new Response(
						JSON.stringify({
							data: {
								certificate: {
									id: "cert-515",
									serialNumber: serial,
									status: "active",
									nominalKop: 100000,
									currentBalanceKop: 80050,
									issuedAtIso: "2026-01-01",
									expiresAtIso: "2030-01-01",
								},
							},
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					)) as typeof fetch;

				await actionVerifyCertificate({
					certSerial: serial,
					currentInvoiceAmountKop: 50000,
					setCertFeedback: (v) => {
						verifyFeedback = v ?? "";
					},
					setVerifiedCertificate: noop,
				});
				assert.ok(verifyFeedback.includes("€"));
				assert.equal(verifyFeedback.includes("₽"), false);
			});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("5. PriceDiffControls, PriceDiffComparisonRow & PriceDiffItemRow use active currency and RU_MONEY_MINUS", () => {
		const stubRubFormat = (r: number) => `${r} ₽`;
		const sampleItem = {
			id: "pd-515",
			sourceLineNumber: 1,
			rawLine: "Cleaning 100",
			cleanedTitle: "Cleaning",
			code804n: "A16.07.051",
			statutoryTitle804n: "Hygiene",
			category: "hygiene",
			specialty: "hygienist",
			priceRub: 100,
			priceKopecks: 10000,
			confidence: 0.95,
			confidenceKind: "exact_code" as const,
			suggestedAction: "update_existing" as const,
			matchedExistingPriceRub: 200,
			isApproved: true,
		};

		for (const cfg of NON_RUB_LOCALES) {
			const batchHtml = renderToStaticMarkup(
				React.createElement(PriceDiffBatchGroup, {
					onBatchMarkup: noop,
					onBatchRounding: noop,
					onBatchSetZero: noop,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(batchHtml.includes("₽"), false, `${cfg.code} PriceDiffBatchGroup leaked ₽`);

			const toolbarHtml = renderToStaticMarkup(
				React.createElement(PriceDiffToolbar, {
					stats: {
						total: 1,
						approvedCount: 1,
						exactCount: 1,
						newCount: 0,
						updateCount: 1,
						attentionCount: 0,
						avgConfidence: 95,
					},
					filterTab: "all",
					onFilterTabChange: noop,
					searchTerm: "",
					onSearchTermChange: noop,
					searchInputId: "s-515",
					onBatchMarkup: noop,
					onBatchRounding: noop,
					onBatchSetZero: noop,
					onAcceptAll: noop,
					onDeselectAll: noop,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(toolbarHtml.includes("₽"), false, `${cfg.code} PriceDiffToolbar leaked ₽`);

			const compHtml = renderToStaticMarkup(
				React.createElement(PriceDiffComparisonRow, {
					item: sampleItem,
					formatPrice: stubRubFormat,
					onModifyDelta: noop,
					onSetZero: noop,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(compHtml.includes("₽"), false, `${cfg.code} PriceDiffComparisonRow leaked ₽`);
			assert.ok(compHtml.includes(`${RU_MONEY_MINUS}`), `${cfg.code} comparison row must use RU_MONEY_MINUS`);

			const rowHtml = renderToStaticMarkup(
				React.createElement(PriceDiffItemRow, {
					item: sampleItem,
					isLinking: true,
					isHovered: false,
					editingPriceId: "pd-515",
					editingPriceBuffer: "100",
					existingCatalog: [
						{ id: "cat-1", code: "C1", title: "Existing", basePriceRub: 50, category: "hygiene" },
					],
					onHover: noop,
					onToggleApprove: noop,
					onSetCreateNew: noop,
					onStartLinking: noop,
					onCancelLinking: noop,
					onLinkExisting: noop,
					onStartEditPrice: noop,
					onPriceBufferChange: noop,
					onCommitPrice: noop,
					onCancelEditPrice: noop,
					onModifyDelta: noop,
					onSetZeroPrice: noop,
					formatPrice: stubRubFormat,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(rowHtml.includes("₽"), false, `${cfg.code} PriceDiffItemRow leaked ₽`);
			assert.ok(rowHtml.includes(`${RU_MONEY_MINUS}`), `${cfg.code} item row must use RU_MONEY_MINUS`);
			assert.ok(rowHtml.includes(`inputMode="${cfg.expectedInputMode}"`));
		}

		const rubBatch = renderToStaticMarkup(
			React.createElement(PriceDiffBatchGroup, {
				onBatchMarkup: noop,
				onBatchRounding: noop,
				onBatchSetZero: noop,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(rubBatch.includes("До 100\u00a0₽"));
		assert.ok(rubBatch.includes("До 500\u00a0₽"));
	});

	it("6. BulkPriceAdjusterSheet, packagePresets, pricelistCatalogData & tierPricing stay multi-currency safe", () => {
		assert.equal(
			PACKAGE_GIFT_KAPA_PRESETS[0]?.commercialTitle.includes("₽") ?? false,
			false,
			"Static package preset title must not hardcode ₽",
		);

		assert.equal(formatKopecksToRubles(450000, { currencyCode: "RUB", locale: "ru-RU" }), "4\u00a0500\u00a0₽");
		const kwdFmt = formatKopecksToRubles(12345, { currencyCode: "KWD", locale: "en-KW" });
		assert.ok(kwdFmt.includes("12.345") && kwdFmt.includes("KWD") && !kwdFmt.includes("₽"));
		const uzsFmt = formatKopecksToRubles(1500000, { currencyCode: "UZS", locale: "uz-Latn-UZ" });
		assert.ok(!uzsFmt.includes("₽") && !uzsFmt.includes(".00"));
		const jpyFmt = formatKopecksToRubles(1500, { currencyCode: "JPY", locale: "ja-JP" });
		assert.ok(jpyFmt.includes("1,500") && !jpyFmt.includes("₽"));

		assert.equal(parseRublesToKopecks("4 500 ₽", "RUB"), 450000);
		assert.equal(parseRublesToKopecks("12.345 KWD", "KWD"), 12345);
		assert.equal(parseRublesToKopecks("1 200,50 €", "EUR"), 120050);
		assert.equal(parseRublesToKopecks("15 000 сўм", "UZS"), 1500000);
		assert.equal(parseRublesToKopecks("15,000 JPY", "JPY"), 15000);
		assert.equal(parseRublesToKopecks("мусор", "RUB"), 0);

		const tierKwd = tierFormatKopecksRu(12345, { currencyCode: "KWD", locale: "en-KW" });
		assert.ok(tierKwd.includes("12.345") && !tierKwd.includes("₽"));
		const tierEur = tierFormatRubles(150.5, { currencyCode: "EUR", locale: "de-DE" });
		assert.ok(tierEur.includes("€") && !tierEur.includes("₽"));

		const rubBounds = validateBulkAdjustInputs("0", "2 000 000", "RUB");
		assert.ok(rubBounds.fixedRubError?.includes("1 000 000"));
		assert.ok(rubBounds.fixedRubError?.includes("₽"));

		const kwdBounds = validateBulkAdjustInputs("0", "2 000 000", "KWD");
		assert.ok(kwdBounds.fixedRubError?.includes("1,000,000"), `KWD error lost number: ${kwdBounds.fixedRubError}`);
		assert.equal(kwdBounds.fixedRubError?.includes("₽"), false);
		assert.ok(kwdBounds.fixedRubError?.includes("KWD"));
		assert.equal(kwdBounds.fixedRubError?.includes("от −KWD до"), false, "Must never strip digits from prefix-symbol currency");

		for (const cfg of NON_RUB_LOCALES) {
			const sheetHtml = renderToStaticMarkup(
				React.createElement(BulkPriceAdjusterSheet, {
					open: true,
					onClose: noop,
					allItems: [{ id: "1", code: "", title: "Test", category: "therapy", priceKopecks: 12345 }],
					visibleCategoryItems: [],
					selectedIds: [],
					onApplied: noop,
					currencyCode: cfg.code,
					locale: cfg.locale,
				}),
			);
			assert.equal(sheetHtml.includes("₽"), false, `${cfg.code} BulkPriceAdjusterSheet leaked ₽`);
			assert.ok(sheetHtml.includes(`inputMode="${cfg.expectedInputMode}"`));
		}
	});

	it("7. unstructuredPriceLineExtractor handles RUB, EUR, KWD (3dp), JPY, USD, UZS (high nominal) without matching Russian preposition 'с'", () => {
		const rubEnd = extractPriceFromLine("Лечение кариеса 4 500 ₽");
		assert.equal(rubEnd.priceRub, 4500);
		assert.equal(rubEnd.lineWithoutPrice, "Лечение кариеса");

		const rubShort = extractPriceFromLine("Осмотр первичный 1500 р.");
		assert.equal(rubShort.priceRub, 1500);

		const kwd = extractPriceFromLine("Ceramic crown 12.345 KWD");
		assert.equal(kwd.priceRub, 12.345);
		assert.equal(kwd.lineWithoutPrice, "Ceramic crown");

		const eurSuffix = extractPriceFromLine("Consultation 150 €");
		assert.equal(eurSuffix.priceRub, 150);

		const eurPrefix = extractPriceFromLine("Cleaning €120.50 (promo)");
		assert.equal(eurPrefix.priceRub, 120.5);
		assert.equal(eurPrefix.lineWithoutPrice, "Cleaning (promo)");

		const usdPrefix = extractPriceFromLine("Implant $1,250.50");
		assert.equal(usdPrefix.priceRub, 1250.5);

		const jpy = extractPriceFromLine("Cleaning ¥15,000");
		assert.equal(jpy.priceRub, 15000);

		const jpyFull = extractPriceFromLine("Cleaning ￥15,000");
		assert.equal(jpyFull.priceRub, 15000);

		const uzsHigh = extractPriceFromLine("Имплантация 15 000 000 сўм");
		assert.equal(uzsHigh.priceRub, 15_000_000);

		const prepFalsePos = extractPriceFromLine("Удаление зуба 1 с анестезией");
		assert.equal(prepFalsePos.priceRub, 0, "Russian preposition 'с' must not trigger KGS currency extraction");
	});

	it("8. L1 edge checks: null catalog price renders em-dash, DMS partial/full limit, loyalty over-balance clamp & clinicTimezone expiry", () => {
		assert.equal(formatCatalogOptionPrice(null, (r) => `${r} ₽`), "—");
		assert.equal(formatCatalogOptionPrice(undefined, (r) => `${r} ₽`), "—");
		assert.equal(formatCatalogOptionPrice(Number.NaN, (r) => `${r} ₽`), "—");
		assert.equal(formatCatalogOptionPrice(0, (r) => `${r} ₽`), "0 ₽");

		const rowWithNullPriceHtml = renderToStaticMarkup(
			React.createElement(PriceDiffItemRow, {
				item: {
					id: "pd-null",
					sourceLineNumber: 1,
					rawLine: "Implants",
					cleanedTitle: "Implant",
					code804n: "A16.07.054",
					statutoryTitle804n: "Implantation",
					category: "implantology",
					specialty: "surgeon",
					priceRub: 100,
					priceKopecks: 10000,
					confidence: 0.9,
					confidenceKind: "exact_code" as const,
					suggestedAction: "link_existing" as const,
					matchedExistingServiceId: "cat-null",
					isApproved: true,
				},
				isLinking: true,
				isHovered: false,
				editingPriceId: null,
				editingPriceBuffer: "",
				existingCatalog: [
					{
						id: "cat-null",
						code: "C0",
						title: "PriceOnRequest",
						basePriceRub: Number.NaN,
						category: "implantology",
					},
				],
				onHover: noop,
				onToggleApprove: noop,
				onSetCreateNew: noop,
				onStartLinking: noop,
				onCancelLinking: noop,
				onLinkExisting: noop,
				onStartEditPrice: noop,
				onPriceBufferChange: noop,
				onCommitPrice: noop,
				onCancelEditPrice: noop,
				onModifyDelta: noop,
				onSetZeroPrice: noop,
				formatPrice: (r) => `${r} ₽`,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(rowWithNullPriceHtml.includes("PriceOnRequest (—)"));
		assert.equal(rowWithNullPriceHtml.includes("PriceOnRequest (0"), false);

		const partialSplit = calculateDmsGuaranteeSplit(
			{
				id: "gl-part",
				letterNumber: "GL-PART",
				patientFullName: "Test",
				companyName: "Insurer",
				policyNumber: "P1",
				maxCoverageRub: 5000,
				usedAmountRub: 2000,
				status: "active",
			},
			[{ serviceId: "s1", category: "therapy", priceRub: 4500, quantity: 1 }],
		);
		assert.equal(partialSplit.totalDmsCoveredRub, 3000);
		assert.equal(partialSplit.totalPatientCoPayRub, 1500);
		assert.equal(partialSplit.letterRemainingLimitRub, 0);

		const exhaustedSplit = calculateDmsGuaranteeSplit(
			{
				id: "gl-full",
				letterNumber: "GL-FULL",
				patientFullName: "Test",
				companyName: "Insurer",
				policyNumber: "P1",
				maxCoverageRub: 5000,
				usedAmountRub: 5000,
				status: "active",
			},
			[{ serviceId: "s1", category: "therapy", priceRub: 4500, quantity: 1 }],
		);
		assert.equal(exhaustedSplit.totalDmsCoveredRub, 0);
		assert.equal(exhaustedSplit.totalPatientCoPayRub, 4500);

		const clampedRedeem = calculateLoyaltyRedemption({
			grossInvoiceKop: 1_000_000,
			availablePointsBalanceRub: 500,
			requestedPointsRub: 10_000,
			tierId: "silver",
			isDoctorOverride: true,
		});
		assert.equal(clampedRedeem.actualRedeemedPointsRub, 500);
		assert.equal(clampedRedeem.remainingPointsBalanceRub, 0);
		assert.equal(clampedRedeem.remainingPayableKop, 950_000);

		const utcEdge = new Date("2026-12-31T21:30:00.000Z");
		const cert = {
			id: "cert-tz",
			serialNumber: generateGiftCertificateSerial("9900", 515),
			nominalKop: 500_000,
			initialBalanceKop: 500_000,
			currentBalanceKop: 500_000,
			status: "active" as const,
			issuedAtIso: "2026-01-01",
			expiresAtIso: "2026-12-31",
		};
		assert.equal(redeemGiftCertificate(cert, 100_000, undefined, "Europe/Moscow", utcEdge).newStatus, "expired");
		assert.equal(redeemGiftCertificate(cert, 100_000, undefined, "America/New_York", utcEdge).success, true);
	});
});
