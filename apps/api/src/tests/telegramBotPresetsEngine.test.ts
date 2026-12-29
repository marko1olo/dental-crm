import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	TELEGRAM_BOT_PRESETS,
	TelegramBotPresetsEngine,
} from "../services/telegram/TelegramBotPresets.js";
import { TelegramBotHostingService } from "../services/telegram/TelegramBotHostingService.js";
import { TelegramInteractiveTriageService } from "../services/telegram/TelegramInteractiveTriageService.js";
import {
	detectSpecializedCallbackKind,
	parsePresetNavCallbackPayload,
} from "../routes/telegram/webhookModules/telegramCallbackParser.js";
import { extractSafeCallbackAction } from "../routes/telegram/webhookUpdateParser.js";
import type { TelegramBotPresetId } from "@dental/shared";
import { fixtureUuid } from "./support/fixtureOrganizations.js";

const TEST_ORG_ID = fixtureUuid("telegramBotPresetsEngine", 1);

describe("TelegramBotPresetsEngine & Multi-Tenant SaaS Archetypes", () => {
	// ========================================================================
	// 1. КАТАЛОГ 5 КЛИНИЧЕСКИХ ПРЕСЕТОВ
	// ========================================================================
	describe("1. Catalog of 5 Clinical Presets (Archetypes)", () => {
		const expectedPresetIds: TelegramBotPresetId[] = [
			"premium_implants",
			"family_pediatric",
			"orthodontics",
			"solo_doctor",
			"universal_clinic",
		];

		it("contains all 5 canonical clinic presets", () => {
			const presets = TelegramBotPresetsEngine.listPresets();
			assert.strictEqual(presets.length, 5);

			for (const id of expectedPresetIds) {
				const preset = TELEGRAM_BOT_PRESETS[id];
				assert.ok(preset, `Preset ${id} must exist in TELEGRAM_BOT_PRESETS`);
				assert.strictEqual(preset.id, id);
				assert.ok(preset.name.length > 0, "Name must not be empty");
				assert.ok(preset.tagline.length > 0, "Tagline must not be empty");
				assert.ok(preset.icon.length > 0, "Icon must not be empty");
				assert.ok(preset.description.length > 0, "Description must not be empty");
				assert.ok(preset.shortDescription.length > 0, "Short description must not be empty");
				assert.ok(preset.commands.length >= 4, "Must have at least 4 commands");
				assert.ok(preset.screens.main, "Must have main screen");
			}
		});

		it("validates premium_implants preset specializes in All-on-4 and aesthetics", () => {
			const preset = TelegramBotPresetsEngine.getPreset("premium_implants");
			assert.strictEqual(preset.id, "premium_implants");
			assert.match(preset.description, /All-on-4/i);
			assert.match(preset.description, /виниры/i);
			assert.ok(preset.screens.portfolio, "Must have portfolio screen");
			assert.ok(preset.screens.calculator, "Must have calculator screen");
			assert.ok(preset.screens.chief_doctor, "Must have chief doctor screen");
			assert.ok(preset.screens.coordinator, "Must have personal coordinator screen");
		});

		it("validates family_pediatric preset specializes in kids adaptation and without tears", () => {
			const preset = TelegramBotPresetsEngine.getPreset("family_pediatric");
			assert.strictEqual(preset.id, "family_pediatric");
			assert.match(preset.tagline, /без слёз/i);
			assert.ok(preset.screens.kids_no_tears, "Must have kids no tears screen");
			assert.ok(preset.screens.parents_memo, "Must have parents memo screen");
			assert.ok(preset.screens.family_checkup, "Must have family checkup screen");
			assert.ok(preset.screens.cito_pain, "Must have cito pain screen");
			assert.ok(preset.screens.hygiene_reminder, "Must have hygiene reminder screen");
		});

		it("validates orthodontics preset provides braces vs aligners and SOS guide", () => {
			const preset = TelegramBotPresetsEngine.getPreset("orthodontics");
			assert.strictEqual(preset.id, "orthodontics");
			assert.ok(preset.screens.braces_or_aligners_test, "Must have braces vs aligners screen");
			assert.ok(preset.screens.aligner_tracker, "Must have aligners tracker screen");
			assert.ok(preset.screens.sos_bracket_emergency, "Must have SOS detached bracket screen");
		});

		it("validates solo_doctor preset focuses on doctor bio, transparent prices and slots", () => {
			const preset = TelegramBotPresetsEngine.getPreset("solo_doctor");
			assert.strictEqual(preset.id, "solo_doctor");
			assert.ok(preset.screens.about_doctor, "Must have doctor bio screen");
			assert.ok(preset.screens.free_slots, "Must have free slots screen");
			assert.ok(preset.screens.ask_doctor, "Must have direct doctor communication screen");
		});

		it("validates universal_clinic preset provides full-spectrum routing and reviews", () => {
			const preset = TelegramBotPresetsEngine.getPreset("universal_clinic");
			assert.strictEqual(preset.id, "universal_clinic");
			assert.ok(preset.screens.services, "Must have services screen");
			assert.ok(preset.screens.reviews, "Must have reviews screen");
			assert.ok(preset.screens.directions, "Must have directions screen");
		});

		it("falls back to universal_clinic for unknown preset ID", () => {
			// @ts-expect-error Testing invalid fallback
			const preset = TelegramBotPresetsEngine.getPreset("non_existent_preset");
			assert.strictEqual(preset.id, "universal_clinic");
		});
	});

	// ========================================================================
	// 2. ДВИЖОК IN-PLACE НАВИГАЦИИ (ZERO CHAT LANDFILL)
	// ========================================================================
	describe("2. In-Place Screen Resolution & Back Navigation", () => {
		it("resolves main screen without duplicate back buttons", () => {
			const resolved = TelegramBotPresetsEngine.resolveScreen("premium_implants", "main");
			assert.ok(resolved.text.includes("Центр цифровой имплантологии"));
			assert.ok(resolved.replyMarkup.inline_keyboard.length > 0);

			// На главном экране нет кнопки « Назад
			const allButtons = resolved.replyMarkup.inline_keyboard.flat();
			const hasBack = allButtons.some((b) => b.text.includes("« Назад"));
			assert.strictEqual(hasBack, false, "Main screen should not have back button");
		});

		it("appends « Назад and 🏠 Главное меню to sub-screens", () => {
			const resolved = TelegramBotPresetsEngine.resolveScreen("premium_implants", "portfolio");
			assert.ok(resolved.text.includes("Портфолио"));

			const keyboard = resolved.replyMarkup.inline_keyboard;
			const lastRow = keyboard[keyboard.length - 1];
			assert.ok(lastRow, "Must have navigation row at the bottom");

			const backBtn = lastRow.find((b) => b.text === "« Назад");
			const homeBtn = lastRow.find((b) => b.text === "🏠 Главное меню");

			assert.ok(backBtn, "Back button must exist on sub-screen");
			assert.ok(homeBtn, "Home button must exist on sub-screen");
			assert.strictEqual(backBtn.callback_data, "preset_nav:premium_implants:main");
			assert.strictEqual(homeBtn.callback_data, "preset_nav:premium_implants:main");
		});

		it("falls back to main screen if unknown screenId is requested", () => {
			const resolved = TelegramBotPresetsEngine.resolveScreen("orthodontics", "unknown_screen_123");
			const mainScreen = TelegramBotPresetsEngine.resolveScreen("orthodontics", "main");
			assert.strictEqual(resolved.text, mainScreen.text);
			assert.deepStrictEqual(resolved.replyMarkup, mainScreen.replyMarkup);
		});

		it("routes 100% of callback_data across all 5 presets to real handlers", async () => {
			const presets = TelegramBotPresetsEngine.listPresets();
			let checkedButtons = 0;

			for (const preset of presets) {
				for (const screen of Object.values(preset.screens)) {
					const resolved = TelegramBotPresetsEngine.resolveScreen(preset.id, screen.id);
					for (const btn of resolved.replyMarkup.inline_keyboard.flat()) {
						const cb = btn.callback_data;
						assert.ok(cb, `Button "${btn.text}" on ${preset.id}:${screen.id} must define callback_data`);
						checkedButtons++;

						if (cb.startsWith("dente:")) {
							assert.strictEqual(
								extractSafeCallbackAction({ callback_query: { data: cb } }),
								cb,
								`Unknown dente callback "${cb}" on ${preset.id}:${screen.id}`,
							);
							continue;
						}

						const kind = detectSpecializedCallbackKind(cb);
						if (kind === "preset_nav") {
							const parsed = parsePresetNavCallbackPayload(cb);
							assert.ok(
								parsed.presetId in TELEGRAM_BOT_PRESETS,
								`Unknown presetId "${parsed.presetId}" in "${cb}"`,
							);
							assert.ok(
								parsed.screenId in TELEGRAM_BOT_PRESETS[parsed.presetId].screens,
								`Unknown screenId "${parsed.screenId}" in "${cb}"`,
							);
							continue;
						}

						assert.strictEqual(
							kind,
							"triage",
							`Unhandled callback "${cb}" on ${preset.id}:${screen.id}`,
						);

						if (cb === "triage:human_request") {
							continue;
						}

						const triageResult = await TelegramInteractiveTriageService.handleCallbackQuery({
							callbackData: cb,
							callbackQueryId: null,
							chatFingerprint: "preset_audit_chat",
							chatId: "",
							messageId: null,
							botToken: "",
							organizationId: TEST_ORG_ID,
						});
						assert.strictEqual(
							triageResult.handled,
							true,
							`Triage callback "${cb}" on ${preset.id}:${screen.id} is not handled`,
						);
						assert.ok(
							triageResult.screen?.text.length,
							`Triage callback "${cb}" on ${preset.id}:${screen.id} returned empty screen`,
						);
					}
				}
			}

			assert.ok(checkedButtons >= 40, `Expected at least 40 preset buttons checked, got ${checkedButtons}`);
		});

		it("keeps premium calculator and solo_doctor prices/slots honest without fabricated promises", () => {
			const calc = TelegramBotPresetsEngine.getPreset("premium_implants").screens.calculator;
			assert.ok(calc);
			const calcCallbacks = calc.buttons.flat().map((b) => b.callback_data);
			assert.ok(calcCallbacks.includes("triage:calc:cat:implant"));
			assert.ok(calcCallbacks.includes("triage:aest_veneers"));
			assert.ok(calcCallbacks.includes("triage:human_request"));
			assert.equal(calcCallbacks.includes("triage:calc:implant"), false);
			assert.equal(calcCallbacks.includes("triage:calc:all_on_4"), false);
			assert.equal(calcCallbacks.includes("triage:calc:veneers"), false);
			assert.equal(calcCallbacks.includes("triage:calc:sedation"), false);
			assert.doesNotMatch(calc.text, /35\s*000|65\s*000|185\s*000|14\s*000|гарантия по договору|под ключ/i);

			const solo = TelegramBotPresetsEngine.getPreset("solo_doctor");
			assert.ok(solo.screens.price_list);
			assert.doesNotMatch(solo.screens.price_list.text, /1\s*500|5\s*500|4\s*800|6\s*000|32\s*000|₽/);
			assert.ok(solo.screens.free_slots);
			assert.doesNotMatch(solo.screens.free_slots.text, /Вторник:|Среда:|Четверг:|Суббота:|11:00|15:30/);

			const universal = TelegramBotPresetsEngine.getPreset("universal_clinic");
			assert.ok(universal.screens.main);
			assert.ok(universal.screens.reviews);
			assert.ok(universal.screens.directions);
			assert.ok(universal.screens.services);
			const universalMainLabels = universal.screens.main.buttons.flat().map((b) => b.text).join(" ");
			assert.doesNotMatch(universalMainLabels, /4\.9|850/);
			assert.doesNotMatch(universal.screens.services.text, /98\.7%/);
			assert.doesNotMatch(universal.screens.reviews.text, /4\.9|850|Топ-10|Лучшая стоматология/);
			assert.doesNotMatch(universal.screens.directions.text, /5 минут от метро|09:00|21:00/);
			const premium = TelegramBotPresetsEngine.getPreset("premium_implants");
			assert.doesNotMatch(premium.welcomeText, /пожизненной гарантией/i);
			assert.ok(premium.screens.chief_doctor);
			assert.doesNotMatch(premium.screens.chief_doctor.text, /18\s*лет|4\s*500|\bITI\b/i);
			assert.ok(solo.screens.about_doctor);
			assert.doesNotMatch(solo.screens.about_doctor.text, /14\s*лет|25x|Германии и Швейцарии/i);

			for (const preset of TelegramBotPresetsEngine.listPresets()) {
				assert.doesNotMatch(preset.description, /\bDENTE\b/i, `Hardcoded DENTE in ${preset.id}.description`);
				assert.doesNotMatch(preset.welcomeText, /\bDENTE\b/i, `Hardcoded DENTE in ${preset.id}.welcomeText`);
				for (const screen of Object.values(preset.screens)) {
					assert.doesNotMatch(screen.text, /\bDENTE\b/i, `Hardcoded DENTE in ${preset.id}:${screen.id}.text`);
				}
			}
		});

		it("excludes fabricated discounts, unverified timing claims, and OTC drug brands from presets", () => {
			const premiumPortfolio = TelegramBotPresetsEngine.getPreset("premium_implants").screens.portfolio;
			assert.ok(premiumPortfolio);
			assert.doesNotMatch(premiumPortfolio.text, /за 24 часа|уже на следующий день/i);
			assert.match(premiumPortfolio.text, /временная конструкция после оценки врача/i);

			const family = TelegramBotPresetsEngine.getPreset("family_pediatric");
			assert.doesNotMatch(family.description, /скидк|15%|акци/i);
			assert.doesNotMatch(family.commands.map((c) => c.description).join(" "), /скидк|15%|акци/i);
			assert.ok(family.screens.main && family.screens.family_checkup && family.screens.cito_pain);
			assert.doesNotMatch(family.screens.main.buttons.flat().map((b) => b.text).join(" "), /скидк|15%|акци/i);
			assert.doesNotMatch(family.screens.family_checkup.text, /скидк|15%|акци/i);
			assert.doesNotMatch(family.screens.cito_pain.text, /Нурофен|Парацетамол/i);
			assert.match(family.screens.cito_pain.text, /жаропонижающее по возрасту \(по назначению врача\)/i);

			const orthoSos = TelegramBotPresetsEngine.getPreset("orthodontics").screens.sos_bracket_emergency;
			assert.ok(orthoSos);
			assert.doesNotMatch(orthoSos.text, /Асепта|Холисал|Метрогил/i);
			assert.match(orthoSos.text, /антисептическим гелем \(по назначению врача\)/i);

			const premiumMain = TelegramBotPresetsEngine.getPreset("premium_implants").screens.main;
			const premiumCoord = TelegramBotPresetsEngine.getPreset("premium_implants").screens.coordinator;
			const kidsNoTears = TelegramBotPresetsEngine.getPreset("family_pediatric").screens.kids_no_tears;
			const universalWelcome = TelegramBotPresetsEngine.getPreset("universal_clinic").welcomeText;
			assert.ok(premiumMain && premiumCoord && kidsNoTears);
			assert.doesNotMatch(premiumMain.text, /Швейцария|Ю\.\s*Корея/i);
			assert.doesNotMatch(premiumCoord.text, /рассрочки\s+0%/i);
			assert.doesNotMatch(kidsNoTears.text, /японск/i);
			assert.doesNotMatch(universalWelcome, /безболезненн/i);

			const criticalPostOp = TelegramBotPresetsEngine.evaluatePostOpSurvey({
				day: 1,
				painScore: 5,
				hasFever: false,
			});
			assert.doesNotMatch(criticalPostOp.patientMessage, /10–15 минут/);
		});
	});

	// ========================================================================
	// 3. КЛИНИЧЕСКИЙ ТРИАЖ СИМПТОМОВ И CITO МАРКЕР
	// ========================================================================
	describe("3. Clinical Symptom Triage & CITO Protocol", () => {
		it("tags acute pain as cito_emergency and provides strict medical advice (no warming)", () => {
			const result = TelegramBotPresetsEngine.evaluateTriageSymptom("acute_pain_cito");
			assert.strictEqual(result.severity, "cito_emergency");
			assert.strictEqual(result.isCito, true);
			assert.strictEqual(result.suggestedSlotType, "emergency_cito_slot");
			assert.ok(result.alertStaffText?.includes("CITO"));

			const adviceCombined = result.firstAidAdvice.join(" ");
			assert.match(adviceCombined, /Не грейте щёку/i);
			assert.equal(adviceCombined.includes("КАТЕГОРИЧЕСКИ"), false);
			assert.match(adviceCombined, /обезболивающий препарат по назначению врача/i);
			assert.doesNotMatch(adviceCombined, /НПВП|Ибупрофен/i);
			assert.match(adviceCombined, /холодный компресс/i);
		});

		it("tags broken tooth as urgent_same_day with sharp edge protection advice", () => {
			const result = TelegramBotPresetsEngine.evaluateTriageSymptom("broken_tooth_restoration");
			assert.strictEqual(result.severity, "urgent_same_day");
			assert.strictEqual(result.isCito, false);
			assert.strictEqual(result.suggestedSlotType, "therapy_restoration_slot");

			const adviceCombined = result.firstAidAdvice.join(" ");
			assert.match(adviceCombined, /острый край/i);
			assert.match(adviceCombined, /фото скола/i);
		});

		it("tags gum bleeding as routine_planned hygiene slot", () => {
			const result = TelegramBotPresetsEngine.evaluateTriageSymptom("gum_bleeding_perio");
			assert.strictEqual(result.severity, "routine_planned");
			assert.strictEqual(result.isCito, false);
			assert.strictEqual(result.suggestedSlotType, "hygiene_perio_slot");
		});

		it("routes kids visit without tears to pediatric adaptation slot", () => {
			const result = TelegramBotPresetsEngine.evaluateTriageSymptom("kids_adaptation_visit");
			assert.strictEqual(result.severity, "routine_planned");
			assert.strictEqual(result.suggestedSlotType, "pediatric_adaptation_slot");
			assert.match(result.firstAidAdvice.join(" "), /не бойся/i);
		});

		it("routes orthodontic request to 3D scan slot", () => {
			const result = TelegramBotPresetsEngine.evaluateTriageSymptom("orthodontic_alignment");
			assert.strictEqual(result.severity, "routine_planned");
			assert.strictEqual(result.suggestedSlotType, "orthodontic_scan_slot");
			assert.doesNotMatch(result.firstAidAdvice.join(" "), /iTero/i);
		});
	});

	// ========================================================================
	// 4. ПОСЛЕОПЕРАЦИОННЫЙ ОПРОС (DAY 1 / DAY 3 RECOVERY SURVEY)
	// ========================================================================
	describe("4. Post-Op Recovery Survey Engine", () => {
		it("confirms normal Day 1 recovery when pain is mild and no red flags", () => {
			const result = TelegramBotPresetsEngine.evaluatePostOpSurvey({
				day: 1,
				painScore: 2,
				hasFever: false,
				hasHeavyBleeding: false,
				hasSevereSwelling: false,
			});

			assert.strictEqual(result.isCriticalAlert, false);
			assert.strictEqual(result.requiresSameDayCallback, false);
			assert.strictEqual(result.alertDoctorText, null);
			assert.match(result.patientMessage, /восстановление проходит по плану/i);
			assert.match(result.patientMessage, /Холод к щеке/i);
		});

		it("triggers critical alert on Day 1 if painScore >= 4", () => {
			const result = TelegramBotPresetsEngine.evaluatePostOpSurvey({
				day: 1,
				painScore: 5,
				hasFever: false,
				hasHeavyBleeding: false,
			});

			assert.strictEqual(result.isCriticalAlert, true);
			assert.strictEqual(result.requiresSameDayCallback, true);
			assert.ok(result.alertDoctorText?.includes("высокий уровень боли (5/5)"));
			assert.match(result.patientMessage, /передано дежурному врачу/i);
			assert.match(result.patientMessage, /Не грейте место операции/i);
		});

		it("triggers critical alert on Day 1 if patient has fever > 38°C", () => {
			const result = TelegramBotPresetsEngine.evaluatePostOpSurvey({
				day: 1,
				painScore: 2,
				hasFever: true,
			});

			assert.strictEqual(result.isCriticalAlert, true);
			assert.ok(result.alertDoctorText?.includes("температура выше 38°C"));
		});

		it("triggers critical alert on Day 3 if patient has severe swelling or heavy bleeding", () => {
			const result = TelegramBotPresetsEngine.evaluatePostOpSurvey({
				day: 3,
				painScore: 2,
				hasSevereSwelling: true,
				hasHeavyBleeding: true,
			});

			assert.strictEqual(result.isCriticalAlert, true);
			assert.ok(result.alertDoctorText?.includes("продолжающееся кровотечение"));
			assert.ok(result.alertDoctorText?.includes("нарастающий отек на 3-й день"));
		});

		it("confirms normal Day 3 recovery when swelling is subsiding and pain is 1", () => {
			const result = TelegramBotPresetsEngine.evaluatePostOpSurvey({
				day: 3,
				painScore: 1,
				hasFever: false,
				hasHeavyBleeding: false,
				hasSevereSwelling: false,
			});

			assert.strictEqual(result.isCriticalAlert, false);
			assert.match(result.patientMessage, /плавно спадать/i);
		});
	});

	// ========================================================================
	// 5. ИНСТРУКЦИЯ ОНБОРДИНГА @BotFather ЗА 2 МИНУТЫ
	// ========================================================================
	describe("5. 2-Minute BotFather Onboarding Guide Generator", () => {
		it("generates 3-step markdown guide with preset-specific details", () => {
			const guide = TelegramBotPresetsEngine.getBotFatherGuideMarkdown("solo_doctor");
			assert.match(guide, /Шаг 1\. Откройте официальный бот Telegram @BotFather/);
			assert.match(guide, /Шаг 2\. Создайте нового бота/);
			assert.match(guide, /Шаг 3\. Скопируйте API токен и вставьте в CRM/);
			assert.match(guide, /setMyCommands/);
			assert.match(guide, /setMyDescription/);
			assert.match(guide, /Соло-доктор/);
			assert.match(guide, /CRM клиники/);
			assert.doesNotMatch(guide, /\bDENTE\b/i);
			assert.match(guide, /Стоматология «Пример»/);
			assert.match(guide, /example_clinic_bot/);
			assert.doesNotMatch(guide, /ДентЭлит|dentelite/i);
		});
	});

	// ========================================================================
	// 6. PIPELINE ПРИМЕНЕНИЯ ПРЕСЕТА К БОТУ (MOCKED FETCH)
	// ========================================================================
	describe("6. Apply Preset to Bot Pipeline", () => {
		const originalFetch = globalThis.fetch;

		afterEach(() => {
			globalThis.fetch = originalFetch;
		});

		it("orchestrates getMe, setMyCommands, setMyDescription, setMyShortDescription and setupWebhook", async (t) => {
			t.mock.method(dns, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
			const calls: string[] = [];

			globalThis.fetch = async (input: string | URL | Request, _init?: RequestInit): Promise<Response> => {
				const url = String(input);
				calls.push(url);

				if (url.includes("/getMe")) {
					return new Response(
						JSON.stringify({
							ok: true,
							result: {
								id: 987654321,
								is_bot: true,
								first_name: "DentElite Clinic Bot",
								username: "dentelite_bot",
							},
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}

				if (
					url.includes("/setMyCommands") ||
					url.includes("/setMyDescription") ||
					url.includes("/setMyShortDescription") ||
					url.includes("/setWebhook")
				) {
					return new Response(
						JSON.stringify({ ok: true, result: true }),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}

				return new Response(JSON.stringify({ ok: false }), { status: 404 });
			};

			const result = await TelegramBotHostingService.applyPresetToBot({
				organizationId: TEST_ORG_ID,
				presetId: "premium_implants",
				botToken: "123456789:ABCDefgh_mock_token",
				webhookUrl: "https://clinic.example.com/api/telegram/webhook",
				secretToken: "mock_secret_123",
			});

			assert.strictEqual(result.ok, true);
			assert.strictEqual(result.botUsername, "dentelite_bot");
			assert.strictEqual(result.commandsConfigured, true);
			assert.strictEqual(result.descriptionConfigured, true);
			assert.strictEqual(result.shortDescriptionConfigured, true);
			assert.strictEqual(result.webhookConfigured, true);
			assert.strictEqual(result.preset.id, "premium_implants");

			assert.ok(calls.some((u) => u.includes("/getMe")), "Must call getMe");
			assert.ok(calls.some((u) => u.includes("/setMyCommands")), "Must call setMyCommands");
			assert.ok(calls.some((u) => u.includes("/setMyDescription")), "Must call setMyDescription");
			assert.ok(calls.some((u) => u.includes("/setMyShortDescription")), "Must call setMyShortDescription");
			assert.ok(calls.some((u) => u.includes("/setWebhook")), "Must call setWebhook");
		});

		it("fails fast if getMe fails on invalid token", async () => {
			globalThis.fetch = async () => {
				return new Response(
					JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }),
					{ status: 401, headers: { "content-type": "application/json" } },
				);
			};

			const result = await TelegramBotHostingService.applyPresetToBot({
				organizationId: TEST_ORG_ID,
				presetId: "solo_doctor",
				botToken: "123456789:invalid_token",
			});

			assert.strictEqual(result.ok, false);
			assert.strictEqual(result.commandsConfigured, false);
			assert.match(result.error ?? "", /Unauthorized|Telegram Bot API отклонил токен/);
		});
	});
});
