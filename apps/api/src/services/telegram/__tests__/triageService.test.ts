import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_SAFE_RUB_ABS } from "@dental/shared";
import {
	CARIES_PRESETS,
	CROWN_PRESETS,
	IMPLANT_PRESETS,
	PRICE_ON_REQUEST_LABEL,
	TelegramInteractiveTriageService,
	WHITENING_PRESETS,
	calculateImplantBudget,
	calculateResolvedImplantBudget,
	findCariesPreset,
	findCrownPreset,
	findImplantPreset,
	findWhiteningPreset,
	formatNullableRubles,
	formatRubles,
	presentAestheticScreen,
	presentBrokenToothScreen,
	presentCalculatorRootScreen,
	presentCariesCalculatorScreen,
	presentCitoBookScreen,
	presentCrownCalculatorScreen,
	presentEmergencyScreen,
	presentGeneralLockSuccessScreen,
	presentGumsScreen,
	presentImplantCrownSelectionScreen,
	presentImplantLockSuccessScreen,
	presentImplantResultScreen,
	presentImplantSystemSelectionScreen,
	presentKidsScreen,
	presentPhotoIntakeSuccessScreen,
	presentRootTriageScreen,
	presentWhiteningCalculatorScreen,
} from "../TelegramInteractiveTriageService.js";
import {
	buildCariesCalculatorKeyboard,
	buildCrownCalculatorKeyboard,
	buildEmergencyKeyboard,
	buildImplantCrownSelectionKeyboard,
	buildImplantSelectionKeyboard,
	buildRootTriageKeyboard,
	buildWhiteningCalculatorKeyboard,
} from "../triageService/triageKeyboardBuilder.js";
import { pickExactServiceByCodes } from "../triageService/presets.js";

describe("Triage Service Modular DAG Suite", () => {
	describe("Layer 0: Presets & Lookups", () => {
		it("provides standard implant presets with verified warranties", () => {
			assert.ok(IMPLANT_PRESETS.length >= 3);
			const osstem = findImplantPreset("osstem");
			assert.equal(osstem.brand, "Имплантат стандарт-класса");
			assert.equal(osstem.country, undefined);
			assert.equal(osstem.priceRub, 35000);

			const straumann = findImplantPreset("straumann");
			assert.equal(straumann.brand, "Имплантат премиум-класса");
			assert.equal(straumann.country, undefined);
			assert.equal(straumann.priceRub, 65000);
			for (const preset of IMPLANT_PRESETS) {
				assert.equal(/Osstem|Dentium|Straumann/i.test(preset.brand), false);
				assert.equal(preset.country, undefined);
			}
		});

		it("provides crown presets with aesthetic rating", () => {
			assert.ok(CROWN_PRESETS.length >= 3);
			const zirconia = findCrownPreset("zirconia");
			assert.equal(zirconia.aestheticRating, 5);
			assert.equal(zirconia.priceRub, 32000);
		});

		it("provides caries and whitening presets", () => {
			assert.ok(CARIES_PRESETS.length >= 3);
			assert.ok(WHITENING_PRESETS.length >= 3);
			const caries = findCariesPreset("deep");
			assert.ok(caries);
			assert.equal(caries.priceRub, 7200);

			const whitening = findWhiteningPreset("zoom4");
			assert.ok(whitening);
			assert.equal(whitening.priceRub, 34000);
		});
	});

	describe("Layer 1: Keyboard Builders", () => {
		it("builds root triage keyboard with expected branches", () => {
			const kb = buildRootTriageKeyboard();
			assert.ok(kb.inline_keyboard.length >= 7);
			const callbacks = kb.inline_keyboard.flat().map((b) => b.callback_data);
			assert.ok(callbacks.includes("triage:emergency"));
			assert.ok(callbacks.includes("triage:broken_tooth"));
			assert.ok(callbacks.includes("triage:calc:root"));
			assert.ok(callbacks.includes("triage:human_request"));
		});

		it("builds emergency CITO keyboard with safety routes", () => {
			const kb = buildEmergencyKeyboard();
			const callbacks = kb.inline_keyboard.flat().map((b) => b.callback_data);
			assert.ok(callbacks.includes("triage:cito_book"));
			assert.ok(callbacks.includes("triage:human_request"));
			assert.ok(callbacks.includes("triage:root"));
		});

		it("builds implant selection keyboard with all presets", () => {
			const kb = buildImplantSelectionKeyboard();
			assert.ok(kb.inline_keyboard.length >= IMPLANT_PRESETS.length);
		});

		it("builds implant crown selection keyboard with chosen implant code", () => {
			const kb = buildImplantCrownSelectionKeyboard("osstem");
			const callbacks = kb.inline_keyboard.flat().map((b) => b.callback_data);
			assert.ok(callbacks.some((cb) => cb?.startsWith("triage:calc:res:imp:osstem:")));
		});
	});

	describe("Layer 2: Cost Calculator & Screen Presenters", () => {
		it("calculates turnkey implant budget combining surgical and orthopedic phases", () => {
			const budget = calculateImplantBudget("straumann", "emax");
			assert.equal(budget.implant.brand, "Имплантат премиум-класса");
			assert.equal(/Straumann/i.test(budget.implant.brand), false);
			assert.equal(budget.crown.name, "Прессованная безметалловая керамика");
			assert.equal(/E\.max/i.test(budget.crown.name), false);
			assert.equal(budget.surgicalRub, 65000);
			assert.equal(budget.orthopedicRub, 35000);
			assert.equal(budget.totalRub, 100000);
			assert.equal(formatRubles(budget.totalRub), "100 000 ₽");
			assert.equal(formatRubles(0), "0 ₽");
			assert.equal(formatRubles(-0), "0 ₽");
			assert.equal(formatRubles(1500.5), "1\u00a0501 ₽");
			assert.equal(formatRubles(-1500), "−1\u00a0500 ₽");
			assert.equal(formatRubles(Number.NaN), "0 ₽");
			assert.equal(formatRubles(Number.POSITIVE_INFINITY), "0 ₽");
			assert.equal(formatRubles(Number.NEGATIVE_INFINITY), "0 ₽");
			assert.equal(formatRubles(MAX_SAFE_RUB_ABS), "90\u00a0071\u00a0992\u00a0547\u00a0409 ₽");
			assert.equal(formatRubles(MAX_SAFE_RUB_ABS + 1), "0 ₽");
			assert.equal(formatRubles(-(MAX_SAFE_RUB_ABS + 1)), "0 ₽");
		});

		it("presents root triage screen with clinical title, neutral fallback, escaped clinicName, and zero DENTE brand", () => {
			const neutral = presentRootTriageScreen();
			assert.ok(neutral.text.includes("Клинический экспресс-опросник"));
			assert.doesNotMatch(neutral.text, /\bDENTE\b/i);
			assert.ok(neutral.replyMarkup.inline_keyboard.length >= 7);

			const branded = presentRootTriageScreen("Улыбка <Плюс>");
			assert.ok(branded.text.includes("клиники «Улыбка &lt;Плюс&gt;»"));
			assert.equal(branded.text.includes("<Плюс>"), false);

			const screensWithOptionalClinic = [
				presentRootTriageScreen(),
				presentAestheticScreen(),
				presentKidsScreen(),
				presentCalculatorRootScreen(),
				presentPhotoIntakeSuccessScreen(),
			];
			for (const s of screensWithOptionalClinic) {
				assert.doesNotMatch(s.text, /\bDENTE\b/i);
			}
			assert.ok(presentAestheticScreen(undefined, "Улыбка").text.includes("клиники «Улыбка»"));
			assert.ok(presentKidsScreen("Улыбка").text.includes("клиники «Улыбка»"));
			assert.ok(presentCalculatorRootScreen("Улыбка").text.includes("клиники «Улыбка»"));
			assert.ok(presentPhotoIntakeSuccessScreen("Улыбка").text.includes("клиники «Улыбка»"));
			assert.ok(presentPhotoIntakeSuccessScreen().text.includes("защищённой базе клиники ("));
		});

		it("presents emergency CITO screen with mandatory NO HEAT invariant", () => {
			const screen = presentEmergencyScreen();
			assert.ok(screen.text.includes("Не грейте щёку и десну."));
			assert.equal(screen.text.includes("КАТЕГОРИЧЕСКИ НЕ ГРЕТЬ"), false);
			assert.ok(screen.text.includes("обезболивающий препарат по назначению врача"));
			assert.equal(/НПВП|Ибупрофен|Кетонал|Нимесулид|\d+\s*мг/i.test(screen.text), false, "Must not recommend unprescribed NSAID names or dosages");
			assert.ok(screen.replyMarkup.inline_keyboard.length >= 2);
		});

		it("presents broken tooth scenarios correctly", () => {
			const general = presentBrokenToothScreen();
			assert.ok(general.text.includes("Откололся зуб"));

			const sharp = presentBrokenToothScreen("sharp");
			assert.ok(sharp.text.includes("Острый край травмирует слизистую"));

			const pain = presentBrokenToothScreen("pain");
			assert.ok(pain.text.includes("Боль при накусывании"));
		});

		it("presents aesthetic, gums, kids and calculator screens", () => {
			assert.ok(presentGumsScreen().text.includes("Здоровье десен"));
			assert.ok(presentAestheticScreen().text.includes("Эстетическая стоматология"));
			assert.ok(presentKidsScreen().text.includes("подготовка ребенка"));
			assert.ok(presentCalculatorRootScreen().text.includes("Калькулятор стоимости"));
			assert.ok(presentImplantSystemSelectionScreen().text.includes("Шаг 1 из 2"));
			assert.ok(presentImplantCrownSelectionScreen("dentium").text.includes("Шаг 2 из 2"));
			assert.ok(presentImplantResultScreen("dentium", "zirconia").text.includes("Итоговая смета"));
			assert.ok(presentCrownCalculatorScreen().text.includes("Коронки на зубы"));
			assert.ok(presentCariesCalculatorScreen().text.includes("Лечение кариеса"));
			assert.ok(presentWhiteningCalculatorScreen().text.includes("отбеливание"));
			assert.ok(presentCitoBookScreen().text.includes("CITO"));
		});

		it("formats all calculator screens and keyboards via SSOT formatRubles", () => {
			const step2 = presentImplantCrownSelectionScreen("osstem");
			assert.ok(step2.text.includes(formatRubles(35000)));
			const result = presentImplantResultScreen("straumann", "emax");
			assert.ok(result.text.includes(formatRubles(65000)));
			assert.ok(result.text.includes(formatRubles(35000)));
			assert.ok(result.text.includes(formatRubles(100000)));

			const implantKbTexts = buildImplantSelectionKeyboard().inline_keyboard.flat().map((b) => b.text).join("\n");
			assert.ok(implantKbTexts.includes(formatRubles(35000)));
			assert.ok(implantKbTexts.includes(formatRubles(65000)));
			assert.equal(/Швейцария|Южная Корея|\(\)/.test(implantKbTexts), false);
			assert.equal(/Швейцария|Южная Корея|\(\)/.test(step2.text), false);
			assert.equal(/Швейцария|Южная Корея|\(\)/.test(result.text), false);

			const implantCrownKbTexts = buildImplantCrownSelectionKeyboard("osstem").inline_keyboard.flat().map((b) => b.text).join("\n");
			assert.ok(implantCrownKbTexts.includes(formatRubles(32000)));

			const crownKbTexts = buildCrownCalculatorKeyboard().inline_keyboard.flat().map((b) => b.text).join("\n");
			assert.ok(crownKbTexts.includes(formatRubles(18000)));

			const cariesKbTexts = buildCariesCalculatorKeyboard().inline_keyboard.flat().map((b) => b.text).join("\n");
			assert.ok(cariesKbTexts.includes(formatRubles(5500)));

			const whiteningKbTexts = buildWhiteningCalculatorKeyboard().inline_keyboard.flat().map((b) => b.text).join("\n");
			assert.ok(whiteningKbTexts.includes(formatRubles(34000)));
		});
	});

	describe("Layer 3: Facade Delegation Parity", () => {
		it("delegates static methods 1:1 to presenters", () => {
			const root = TelegramInteractiveTriageService.getRootTriageScreen();
			assert.equal(root.text, presentRootTriageScreen().text);

			const em = TelegramInteractiveTriageService.getEmergencyScreen();
			assert.equal(em.text, presentEmergencyScreen().text);

			const calc = TelegramInteractiveTriageService.getCalculatorRootScreen();
			assert.equal(calc.text, presentCalculatorRootScreen().text);

			const impStep1 = TelegramInteractiveTriageService.getImplantSystemSelectionScreen();
			assert.equal(impStep1.text, presentImplantSystemSelectionScreen().text);

			const impStep2 = TelegramInteractiveTriageService.getImplantCrownSelectionScreen("osstem");
			assert.equal(impStep2.text, presentImplantCrownSelectionScreen("osstem").text);

			const impRes = TelegramInteractiveTriageService.getImplantResultScreen("osstem", "zirconia");
			assert.equal(impRes.text, presentImplantResultScreen("osstem", "zirconia").text);
		});

		it("shows honest 'Уточняется по прайсу клиники' on Day 1 empty pricelist, applies live overrides, escapes HTML XSS, and never lies about persistence on lock screens", async () => {
			const day1ImplantStep1 = presentImplantSystemSelectionScreen({});
			const day1ImplantTexts = day1ImplantStep1.replyMarkup.inline_keyboard.flat().map((b) => b.text).join("\n");
			assert.ok(day1ImplantTexts.includes(PRICE_ON_REQUEST_LABEL));
			assert.doesNotMatch(day1ImplantTexts, /35\s*000|38\s*000|65\s*000/);

			const day1Result = presentImplantResultScreen("straumann", "emax", {});
			assert.ok(day1Result.text.includes(PRICE_ON_REQUEST_LABEL));
			assert.doesNotMatch(day1Result.text, /65\s*000|35\s*000|100\s*000/);
			assert.equal(formatNullableRubles(null), PRICE_ON_REQUEST_LABEL);
			assert.equal(formatNullableRubles(0), PRICE_ON_REQUEST_LABEL);
			assert.equal(formatNullableRubles(42000), formatRubles(42000));

			const liveOverrides = {
				implants: {
					straumann: { priceKopecks: 7100000, title: "Установка имплантата", order804nCode: "A16.07.054.001" },
				},
				crowns: {
					emax: { priceKopecks: 2950000, title: "Коронка безметалловая", order804nCode: "A16.07.004.002" },
				},
			};
			const liveBudget = calculateResolvedImplantBudget("straumann", "emax", liveOverrides);
			assert.equal(liveBudget.surgicalRub, 71000);
			assert.equal(liveBudget.orthopedicRub, 29500);
			assert.equal(liveBudget.totalRub, 100500);

			const liveScreen = presentImplantResultScreen("straumann", "emax", liveOverrides);
			assert.ok(liveScreen.text.includes(formatRubles(71000)));
			assert.ok(liveScreen.text.includes(formatRubles(29500)));
			assert.ok(liveScreen.text.includes(formatRubles(100500)));

			const firstImplant = IMPLANT_PRESETS[0];
			const firstCrown = CROWN_PRESETS[0];
			assert.ok(firstImplant && firstCrown);
			const origBrand = firstImplant.brand;
			const origCountry = firstImplant.country;
			const origCrown = firstCrown.name;
			try {
				firstImplant.brand = '<script>alert("imp")</script>';
				firstImplant.country = '<b>X</b>';
				firstCrown.name = '<img src=x onerror=alert(1)>';
				const step2Xss = presentImplantCrownSelectionScreen("osstem", {});
				assert.equal(step2Xss.text.includes("<script>"), false);
				assert.equal(step2Xss.text.includes("<b>X</b>"), false);
				assert.ok(step2Xss.text.includes("&lt;script&gt;alert(&quot;imp&quot;)&lt;/script&gt;"));
				const resXss = presentImplantResultScreen("osstem", "zirconia", {});
				assert.equal(resXss.text.includes("<img"), false);
				assert.ok(resXss.text.includes("&lt;img src=x onerror=alert(1)&gt;"));
			} finally {
				firstImplant.brand = origBrand;
				firstImplant.country = origCountry;
				firstCrown.name = origCrown;
			}

			const impNotPersisted = presentImplantLockSuccessScreen({ persisted: false });
			assert.doesNotMatch(impNotPersisted.text, /сохранили расчёт за вашим номером|зафиксирован/i);
			assert.ok(impNotPersisted.text.includes("Расчёт имплантации готов"));
			const genNotPersisted = presentGeneralLockSuccessScreen({ persisted: false });
			assert.doesNotMatch(genNotPersisted.text, /Стоимость зафиксирована|сохранён/i);
			assert.ok(genNotPersisted.text.includes("Предварительный расчёт готов"));

			const impPersisted = presentImplantLockSuccessScreen({ persisted: true });
			assert.ok(impPersisted.text.includes("Заявка с расчётом имплантации передана"));
			const genPersisted = presentGeneralLockSuccessScreen({ persisted: true });
			assert.ok(genPersisted.text.includes("Предварительный расчёт передан администратору"));

			const callbackDay1 = await TelegramInteractiveTriageService.handleCallbackQuery({
				callbackData: "triage:calc:res:imp:straumann:emax",
				callbackQueryId: null,
				chatFingerprint: "day1_cb",
				chatId: "",
				messageId: null,
				botToken: "",
				organizationId: "00000000-0000-4000-8000-000000000001",
				skipLivePriceLookup: true,
			});
			assert.equal(callbackDay1.handled, true);
			assert.ok(callbackDay1.screen?.text.includes(PRICE_ON_REQUEST_LABEL));
			assert.doesNotMatch(callbackDay1.screen?.text ?? "", /65\s*000|35\s*000|100\s*000/);

			const callbackLockUnpersisted = await TelegramInteractiveTriageService.handleCallbackQuery({
				callbackData: "triage:calc:lock:imp:straumann:emax",
				callbackQueryId: null,
				chatFingerprint: "day1_lock",
				chatId: "",
				messageId: null,
				botToken: "",
				organizationId: "00000000-0000-4000-8000-000000000001",
				skipLivePriceLookup: true,
			});
			assert.equal(callbackLockUnpersisted.handled, true);
			assert.doesNotMatch(callbackLockUnpersisted.screen?.text ?? "", /сохранили расчёт за вашим номером/i);
		});

		it("pickExactServiceByCodes selects deterministic lowest-price row regardless of input order", () => {
			const expensive = {
				id: "svc-z",
				code: "IMP-2",
				order804nCode: "A16.07.054",
				title: "Имплантация премиум",
				priceKopecks: 5500000,
			};
			const cheaper = {
				id: "svc-a",
				code: "IMP-1",
				order804nCode: "A16.07.054",
				title: "Имплантация базовая",
				priceKopecks: 3500000,
			};
			const tieOtherId = {
				id: "svc-b",
				code: "IMP-3",
				order804nCode: "A16.07.054",
				title: "Имплантация базовая",
				priceKopecks: 3500000,
			};
			const pickForward = pickExactServiceByCodes([expensive, tieOtherId, cheaper], ["A16.07.054"]);
			const pickReverse = pickExactServiceByCodes([cheaper, tieOtherId, expensive], ["A16.07.054"]);
			assert.deepEqual(pickForward, pickReverse);
			assert.equal(pickForward?.priceKopecks, 3500000);
			assert.equal(pickForward?.title, "Имплантация базовая");

			// Priority order of codes still beats a cheaper fallback code
			const primaryCode = {
				id: "svc-p",
				code: "LOC",
				order804nCode: "A16.07.054.001",
				title: "Установка точный код",
				priceKopecks: 4200000,
			};
			const priorityPick = pickExactServiceByCodes(
				[cheaper, primaryCode],
				["A16.07.054.001", "A16.07.054"],
			);
			assert.equal(priorityPick?.order804nCode, "A16.07.054.001");
			assert.equal(priorityPick?.priceKopecks, 4200000);
		});
	});
});
