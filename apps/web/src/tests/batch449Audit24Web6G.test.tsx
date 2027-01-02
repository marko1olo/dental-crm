import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidUuidV7, parseKopecks } from "@dental/shared";
import { calculateBankInstallment, generateBankInstallmentDeepLink, BANK_INSTALLMENT_PROVIDERS } from "../components/payments/bankInstallmentEngine.js";
import { BankInstallmentQrModal } from "../components/payments/BankInstallmentQrModal.js";
import { BankInstallmentBreakdownCard } from "../components/payments/bankInstallmentModules/BankInstallmentBreakdownCard.js";
import { BankInstallmentQrView } from "../components/payments/bankInstallmentModules/BankInstallmentQrView.js";
import { MarketingCampaignDetail } from "../components/marketing/MarketingCampaignDetail.js";
import { MarketingCampaignAnalytics } from "../components/marketing/MarketingCampaignAnalytics.js";
import { MarketingNewPromoForm } from "../components/marketing/MarketingNewPromoForm.js";
import { DEFAULT_ACTIVE_PROMOS } from "../components/marketing/marketingPresets.js";
import { LoyaltyReferralActionsCard } from "../components/loyalty/LoyaltyReferralActionsCard.js";
import { LoyaltyAdvancedBonusPanel } from "../components/loyalty/LoyaltyAdvancedBonusPanel.js";
import { LoyaltyAbonementsTab } from "../components/loyalty/LoyaltyAbonementsTab.js";
import { LoyaltyStudioModal } from "../components/loyalty/LoyaltyStudioModal.js";
import { DENTAL_LOYALTY_STANDARDS, LOYALTY_TIER_PRESETS } from "../components/loyalty/loyaltyCatalogData.js";
import { formatCompactPatientName } from "../utils/formatCompactPatientName.js";
import { TopBarEmergencyBell } from "../components/appLayout/topBarModules/TopBarEmergencyBell.js";
import { ExecutiveAnalyticsStudioModal } from "../components/analytics/ExecutiveAnalyticsStudioModal.js";
import { ChairsideCopilotHUD } from "../components/copilot/ChairsideCopilotHUD.js";
import { generateBraveryDiploma } from "../utils/pediatric/braveryDiplomaGenerator.js";

describe("Batch449 — Audit24-RO Web Security, Day-1 Honesty, Loyalty UUID UX & Polish", () => {
	it("1. generateBankInstallmentDeepLink emits no fabricated URLs, no PII leaks, and uses UUIDv7", () => {
		const providers = ["sberbank", "tbank", "podeli", "yandex_split"] as const;
		for (const providerId of providers) {
			const res = generateBankInstallmentDeepLink({
				providerId,
				amountRub: 45000,
				stageTitle: "Секретный клинический этап имплантации 36",
				patientId: "11111111-2222-4333-8444-555555555555",
				patientPhone: "+79991234567",
				clinicInn: "7701234567",
				clinicName: "Клиника Тест",
				termMonths: 6,
			});
			assert.equal(res.isLinkAvailable, false);
			assert.equal(res.deepLinkUrl, "");
			assert.equal(res.qrPayload, "");
			assert.equal(isValidUuidV7(res.applicationOrderId), true);
			assert.equal(/https?:\/\//i.test(res.formattedSmsText), false);
			assert.equal(res.formattedSmsText.includes("sberbank.ru"), false);
			assert.equal(res.formattedSmsText.includes("tbank.ru"), false);
			assert.equal(res.formattedSmsText.includes("podeli.ru"), false);
			assert.equal(res.formattedSmsText.includes("yandex.ru"), false);
			assert.equal(res.formattedSmsText.includes("7701234567"), false);
			assert.equal(res.formattedSmsText.includes("11111111-2222"), false);
			assert.equal(res.formattedSmsText.includes("+79991234567"), false);
		}
	});

	it("2. BankInstallmentQrView renders honest unavailable state instead of empty QR", () => {
		const html = renderToStaticMarkup(
			createElement(BankInstallmentQrView, {
				qrPayload: "",
				activeProviderConfig: BANK_INSTALLMENT_PROVIDERS.sberbank,
				isCopied: false,
				isSmsSent: false,
				onCopyLink: () => {},
				onSendSms: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="bank-installment-link-unavailable"'));
		assert.ok(html.includes("Автоматическая ссылка недоступна"));
		assert.ok(html.includes("Копировать текст"));
	});

	it("3. Marketing components avoid hardcoded tariffs, raw {Клиника} leak, 152-FZ toast, fake 0, and prefilled 3000", () => {
		const promo = DEFAULT_ACTIVE_PROMOS[0]!;
		const detailHtml = renderToStaticMarkup(
			createElement(MarketingCampaignDetail, {
				promo,
				clinicName: "",
				onTogglePromoStatus: () => {},
			}),
		);
		assert.equal(detailHtml.includes("2.80 ₽"), false);
		assert.equal(detailHtml.includes("3.90 ₽"), false);
		assert.equal(detailHtml.includes("0.00 ₽"), false);
		assert.ok(detailHtml.includes("по тарифу провайдера"));
		assert.equal(detailHtml.includes("152-ФЗ"), false);
		const messageSectionIdx = detailHtml.indexOf("marketing-message-body");
		assert.ok(messageSectionIdx >= 0);
		const messageSnippet = detailHtml.slice(messageSectionIdx, messageSectionIdx + 350);
		assert.equal(messageSnippet.includes("{Клиника}"), false);

		const analyticsHtml = renderToStaticMarkup(
			createElement(MarketingCampaignAnalytics, { stats: promo.stats }),
		);
		assert.equal(analyticsHtml.includes("lucide-dollar-sign"), false);
		assert.ok(analyticsHtml.includes("Онлайн-запись за 30 дней:"));
		assert.ok(analyticsHtml.includes("—"));
		assert.equal(/Онлайн-запись за 30 дней:.*?<strong[^>]*>0<\/strong>/.test(analyticsHtml), false);

		const formHtml = renderToStaticMarkup(
			createElement(MarketingNewPromoForm, { onSave: () => {}, onClose: () => {} }),
		);
		assert.equal(formHtml.includes('value="3000"'), false);
		assert.ok(formHtml.includes('placeholder="0.00"'));
		assert.ok(formHtml.includes('inputMode="decimal"'));
		assert.ok(formHtml.includes("Минимальный чек (₽)"));
	});

	it("4. Loyalty aligns family cashback 7% and replaces manual UUID inputs with DenteSelect", () => {
		const familyPreset = LOYALTY_TIER_PRESETS.find((t) => t.id === "family");
		assert.equal(DENTAL_LOYALTY_STANDARDS.cashbackPercentFamily, familyPreset?.cashbackPercent);
		assert.equal(DENTAL_LOYALTY_STANDARDS.cashbackPercentFamily, 7);

		const samplePayments = [
			{
				id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
				amountKopecks: 550000,
				status: "paid",
				method: "card",
				paidAt: "2026-10-01T10:00:00.000Z",
			},
		];
		const refHtml = renderToStaticMarkup(
			createElement(LoyaltyReferralActionsCard, {
				patientId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
				paidPayments: samplePayments,
				onReferralUpdated: () => {},
			}),
		);
		assert.equal(refHtml.includes("DENTE-IVAN-4821"), false);
		assert.equal(refHtml.includes("Вставьте номер оплаченного платежа"), false);
		assert.ok(refHtml.includes("referral-reward-payment-select"));
		assert.ok(refHtml.includes("5\u00A0500") || refHtml.includes("5 500"));
		assert.ok(refHtml.includes("Карта"));

		const refEmptyHtml = renderToStaticMarkup(
			createElement(LoyaltyReferralActionsCard, {
				patientId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
				paidPayments: [],
				onReferralUpdated: () => {},
			}),
		);
		assert.ok(refEmptyHtml.includes("пока нет подтверждённых оплат"));
		assert.equal(refEmptyHtml.includes("referral-reward-payment-input"), false);

		const abonHtml = renderToStaticMarkup(
			createElement(LoyaltyAbonementsTab, {
				patientId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
			}),
		);
		assert.equal(abonHtml.includes('value="16000"'), false);
		assert.equal(abonHtml.includes('value="4500"'), false);
		assert.equal(abonHtml.includes('value="4"'), false);

		const studioHtml = renderToStaticMarkup(
			createElement(LoyaltyStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
				patientName: "Тестов Пётр",
			}),
		);
		assert.equal(studioHtml.includes("7701-XXXX"), false);
		assert.equal(studioHtml.includes("повышенным кэшбэком 7%"), false);
		assert.ok(studioHtml.includes("Семейный счёт"));

		const advHtml = renderToStaticMarkup(
			createElement(LoyaltyAdvancedBonusPanel, {
				patientId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
				currentInvoiceAmountKop: 0,
				activeHolds: [],
				paidPayments: samplePayments,
				onBalanceChanged: () => {},
			}),
		);
		// Without signed staffToken and outside solo_doctor, cashbox panel must stay physically hidden (0px)
		assert.equal(advHtml, "");
	});

	it("5. formatCompactPatientName SSOT handles 3-word, 2-word, and empty fallbacks", () => {
		assert.equal(formatCompactPatientName("Иванов Пётр Сергеевич"), "Иванов П. С.");
		assert.equal(formatCompactPatientName("Иванов Пётр"), "Иванов П.");
		assert.equal(formatCompactPatientName(""), "Пациент не выбран");
		assert.equal(formatCompactPatientName(null, "Не выбран"), "Не выбран");
	});

	it("6. TopBarEmergencyBell stays accessible on <640px, ExecutiveAnalytics empty state has CTA, ChairsideHUD polished", () => {
		const sosHtml = renderToStaticMarkup(createElement(TopBarEmergencyBell, { showSosButton: true }));
		assert.equal(sosHtml.includes("hidden sm:inline-flex"), false);
		assert.ok(sosHtml.includes("max-sm:min-h-[44px]"));
		assert.ok(sosHtml.includes("aria-label="));

		const analyticsModalHtml = renderToStaticMarkup(
			createElement(ExecutiveAnalyticsStudioModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.ok(analyticsModalHtml.includes('data-testid="analytics-empty-open-schedule-btn"'));
		assert.ok(analyticsModalHtml.includes("Открыть расписание"));

		const hudHtml = renderToStaticMarkup(
			createElement(ChairsideCopilotHUD, {
				initialOpen: true,
				activeTooth: 14,
			}),
		);
		assert.ok(hudHtml.includes("Закрепить панель"));
		assert.equal(hudHtml.includes('aria-label="Докинг"'), false);
		assert.ok(hudHtml.includes("Очистить предложения"));
		assert.ok(hudHtml.includes("Пульпит 14"));
		assert.equal(hudHtml.includes("Пульпит 26"), false);

		const d1 = generateBraveryDiploma({ isDemoOverride: false, patientName: "Тест" });
		assert.match(d1.diplomaNumber, /^Диплом-\d{4}-\d{4}$/);
	});

	it("7. Batch623 F-15: supports non-RU currencyCode/locale in calculateBankInstallment and generateBankInstallmentDeepLink", () => {
		const kwdCalc = calculateBankInstallment(parseKopecks(123.45), "sberbank", 6, {
			currencyCode: "KWD",
			locale: "en-US",
			minAmountMinor: 50000,
		});
		assert.equal(kwdCalc.isWithinLimits, false);
		assert.match(kwdCalc.validationErrorRu ?? "", /50\.000/);
		assert.equal((kwdCalc.validationErrorRu ?? "").includes("₽"), false);

		const jpyLink = generateBankInstallmentDeepLink({
			providerId: "tbank",
			amountRub: 15000,
			stageTitle: "Consultation",
			patientId: "11111111-2222-4333-8444-555555555555",
			currencyCode: "JPY",
			locale: "ja-JP",
		});
		assert.match(jpyLink.formattedSmsText, /15,000/);
		assert.equal(jpyLink.formattedSmsText.includes("₽"), false);
		assert.equal(BANK_INSTALLMENT_PROVIDERS.tbank.advantages.some((a) => a.includes("500 000 ₽")), false);

		const eurCalc = calculateBankInstallment(parseKopecks(120000), "sberbank", 6, {
			currencyCode: "EUR",
			locale: "de-DE",
		});
		const breakdownHtml = renderToStaticMarkup(
			createElement(BankInstallmentBreakdownCard, {
				calculation: eurCalc,
				selectedProvider: "sberbank",
				activeProviderConfig: BANK_INSTALLMENT_PROVIDERS.sberbank,
				currencyCode: "EUR",
				locale: "de-DE",
			}),
		);
		assert.equal(breakdownHtml.includes("₽"), false, "EUR breakdown card must not leak ruble sign");
		assert.match(breakdownHtml, /€/);

		const kwdModalHtml = renderToStaticMarkup(
			createElement(BankInstallmentQrModal, {
				isOpen: true,
				onClose: () => {},
				stageAmountKopecks: 12345,
				currencyCode: "KWD",
				locale: "en-US",
			}),
		);
		assert.equal(kwdModalHtml.includes("₽"), false, "KWD installment modal must not leak ruble sign");
		assert.match(kwdModalHtml, /12\.345/);
	});
});
