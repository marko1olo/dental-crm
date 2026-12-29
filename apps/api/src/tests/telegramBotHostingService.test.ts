import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_PATIENT_BOT_COMMANDS,
	DEFAULT_STAFF_BOT_COMMANDS,
	TelegramBotHostingService,
} from "../services/telegram/TelegramBotHostingService.js";
import { TelegramPollingRunner } from "../services/telegram/TelegramPollingRunner.js";
import { fixtureUuid } from "./support/fixtureOrganizations.js";

const TEST_ORG_ID = fixtureUuid("telegramBotHostingService", 1);

describe("TelegramBotHostingService & VPS Deployment Suite", () => {
	describe("1. Token Validation & Command Menus", () => {
		it("rejects malformed bot tokens without colon separator", async () => {
			const result = await TelegramBotHostingService.verifyBotToken("invalidtoken123");
			assert.strictEqual(result.ok, false);
			assert.match(result.error ?? "", /Некорректный формат токена/);
		});

		it("rejects empty token", async () => {
			const result = await TelegramBotHostingService.verifyBotToken("");
			assert.strictEqual(result.ok, false);
			assert.match(result.error ?? "", /Некорректный формат токена/);
		});

		it("provides standard command catalog for patient bot", () => {
			const commands = DEFAULT_PATIENT_BOT_COMMANDS;
			assert.ok(commands.length >= 5);
			const startCmd = commands.find((c) => c.command === "start");
			const scheduleCmd = commands.find((c) => c.command === "schedule");
			const careCmd = commands.find((c) => c.command === "care");
			const docsCmd = commands.find((c) => c.command === "documents");

			assert.ok(startCmd, "Command /start must exist");
			assert.ok(scheduleCmd, "Command /schedule must exist");
			assert.ok(careCmd, "Command /care must exist");
			assert.ok(docsCmd, "Command /documents must exist");
		});

		it("provides specialized command catalog for clinic staff bot", () => {
			const commands = DEFAULT_STAFF_BOT_COMMANDS;
			assert.ok(commands.length >= 4);
			const scheduleCmd = commands.find((c) => c.command === "schedule");
			const tomorrowCmd = commands.find((c) => c.command === "tomorrow");
			const intercomCmd = commands.find((c) => c.command === "intercom");

			assert.ok(scheduleCmd, "Staff command /schedule must exist");
			assert.ok(tomorrowCmd, "Staff command /tomorrow must exist");
			assert.ok(intercomCmd, "Staff command /intercom must exist");
		});
	});

	describe("2. Clinical Post-Op Care Catalog (Medical Invariants)", () => {
		it("provides comprehensive extraction instructions adhering to SanPiN & clinical protocols", () => {
			const instruction = TelegramBotHostingService.getClinicalCareInstruction("extraction");
			assert.ok(instruction.title.includes("удаления"));
			assert.equal(instruction.text.includes("КАТЕГОРИЧЕСКИ НЕ ПОЛОСКАТЬ"), false);
			assert.match(instruction.text, /не полоскать рот в первые 24 часа/i);
			assert.match(instruction.text, /Холод к щеке/i);
			assert.match(instruction.text, /Не пить напитки через трубочку/i);
			assert.match(instruction.text, /кровяной сгусток/i);
		});

		it("provides dental implantation and sinus lift instructions", () => {
			const instruction = TelegramBotHostingService.getClinicalCareInstruction("implantation");
			assert.ok(instruction.title.includes("имплантации"));
			assert.match(instruction.text, /синус-лифтинг/i);
			assert.match(instruction.text, /запрещено сильно сморкаться/i);
			assert.match(instruction.text, /ванночки с антисептиком/i);
		});

		it("provides professional hygiene Air-Flow white diet instructions", () => {
			const instruction = TelegramBotHostingService.getClinicalCareInstruction("hygiene");
			assert.ok(instruction.title.includes("гигиены"));
			assert.match(instruction.text, /белую диету/i);
			assert.match(instruction.text, /Замените зубную щетку на новую/i);
			assert.match(instruction.text, /48 часов/i);
		});

		it("provides filling restoration precautions regarding local anesthesia", () => {
			const instruction = TelegramBotHostingService.getClinicalCareInstruction("filling");
			assert.ok(instruction.title.includes("пломбирования"));
			assert.match(instruction.text, /Анестезия действует 2–4 часа/i);
			assert.match(instruction.text, /не прикусите губу/i);
		});

		it("provides endodontic canal post-treatment expectations without OTC brands", () => {
			const instruction = TelegramBotHostingService.getClinicalCareInstruction("endo");
			assert.ok(instruction.title.includes("корневых каналов"));
			assert.match(instruction.text, /болезненность при накусывании/i);
			for (const brand of ["Sensodyne", "Biorepair", "Нимесил", "Ибупрофен", "DENTE"]) {
				assert.equal(
					instruction.text.includes(brand),
					false,
					`Care instruction leaked ${brand}`,
				);
			}
		});

		it("removes OTC brands and DENTE branding from hygiene and fallback care instructions", () => {
			const hygiene = TelegramBotHostingService.getClinicalCareInstruction("hygiene");
			for (const brand of ["Sensodyne", "Biorepair", "Нимесил", "Ибупрофен", "DENTE"]) {
				assert.equal(hygiene.text.includes(brand), false, `Hygiene leaked ${brand}`);
			}
			const fallbackNeutral = TelegramBotHostingService.getClinicalCareInstruction("unknown_topic");
			assert.equal(fallbackNeutral.title.includes("DENTE"), false);
			assert.equal(fallbackNeutral.title, "Памятка после приёма");
			const fallbackClinic = TelegramBotHostingService.getClinicalCareInstruction(
				"unknown_topic",
				"  Улыбка   Плюс  ",
			);
			assert.equal(fallbackClinic.title, "Памятка клиники «Улыбка Плюс»");
		});
	});

	describe("3. Telegram Intercom Ack Protocol", () => {
		it("rejects non-intercom callback formats gracefully", async () => {
			const result = await TelegramBotHostingService.handleIntercomAckCallback({
				organizationId: TEST_ORG_ID,
				callbackData: "some_other_action",
				chatFingerprint: "hash123",
			});
			assert.strictEqual(result.handled, false);
		});

		it("rejects malformed intercom_ack callbacks with insufficient parts", async () => {
			const result = await TelegramBotHostingService.handleIntercomAckCallback({
				organizationId: TEST_ORG_ID,
				callbackData: "intercom_ack:only_id",
				chatFingerprint: "hash123",
			});
			assert.strictEqual(result.handled, true);
			assert.strictEqual(result.ok, false);
			assert.match(result.responseText, /Неверный формат/);
		});

		it("removes DENTE brand prefix across all 6 Telegram modules and handles clinicName/empty/XSS safely", async () => {
			const {
				createDenteTelegramContactRequest,
				createDenteTelegramDocumentRequest,
				createDenteTelegramCareRequest,
				buildDenteTelegramLinkedScheduleReply,
			} = await import("../routes/telegram/canonicalStore/telegramCareRequestsAndCallbacks.js");
			const {
				suggestedReplyFor,
				startCommandReplyFor,
				helpCommandReplyFor,
				privacyCommandReplyFor,
				clinicCommandReplyFor,
				featureDisabledReplyFor,
				documentsReplyFor,
				careReplyFor,
				documentSubmenuReplyFor,
				mapReplyFor,
				unsafeTelegramAttachmentReplyFor,
			} = await import("../routes/telegram/telegramReplyWizards.js");
			const { denteTelegramBotSettings } = await import(
				"../routes/telegram/canonicalStore/telegramRuntimeDefaults.js"
			);

			const settings = {
				...denteTelegramBotSettings,
				patientPortalBaseUrl: null,
				clinicMapsUrl: null,
			};

			const clinicCases: Array<{ label: string; clinicName: string | null }> = [
				{ label: "normal", clinicName: "Белый Кит" },
				{ label: "empty", clinicName: "" },
				{ label: "whitespace", clinicName: "   " },
				{ label: "null", clinicName: null },
				{ label: "xss", clinicName: "<script>alert(1)</script>" },
			];

			for (const testCase of clinicCases) {
				const scope = {
					organizationId: TEST_ORG_ID,
					clinicName: testCase.clinicName,
				};
				const outputs: Array<string | null> = [
					(await createDenteTelegramContactRequest(null, scope)).text,
					(await createDenteTelegramDocumentRequest(null, "tax", scope)).text,
					(await createDenteTelegramCareRequest(null, "extraction", scope)).text,
					(await buildDenteTelegramLinkedScheduleReply(null, scope, settings)).text,
					(await startCommandReplyFor(settings, null, scope)).text,
					helpCommandReplyFor(settings, testCase.clinicName).text,
					privacyCommandReplyFor(settings, testCase.clinicName).text,
					clinicCommandReplyFor(settings, testCase.clinicName).text,
					featureDisabledReplyFor(settings, "Налоговые запросы", testCase.clinicName).text,
					documentsReplyFor(settings, testCase.clinicName).text,
					careReplyFor(settings, testCase.clinicName).text,
					documentSubmenuReplyFor(settings, "tax", null, testCase.clinicName).text,
					documentSubmenuReplyFor(settings, "billing", null, testCase.clinicName).text,
					documentSubmenuReplyFor(settings, "medical", null, testCase.clinicName).text,
					documentSubmenuReplyFor(settings, "patientForms", null, testCase.clinicName).text,
					mapReplyFor(settings, testCase.clinicName).text,
					unsafeTelegramAttachmentReplyFor(settings, "photo", testCase.clinicName).text,
					(
						await suggestedReplyFor(
							"/unknown",
							null,
							settings,
							null,
							"text",
							"/unknown",
							scope,
						)
					).text,
				];

				for (const text of outputs) {
					assert.ok(text && text.length > 0, `Empty reply for case ${testCase.label}`);
					assert.equal(text.includes("DENTE"), false, `Leaked DENTE in ${testCase.label}: ${text}`);
					assert.equal(/\s{2,}/.test(text), false, `Double space in ${testCase.label}: ${text}`);
					assert.equal(/«\s*»/.test(text), false, `Empty guillemets in ${testCase.label}: ${text}`);
					if (testCase.label === "normal") {
						assert.equal(text.includes("Белый Кит"), true, `Expected clinicName in: ${text}`);
					}
					if (testCase.label === "xss") {
						// Telegram plain-text transport (no parse_mode: HTML); verify literal text preserved without crashing
						assert.equal(text.includes("<script>alert(1)</script>"), true);
					}
				}
			}

			// Verify staff notifier callback toast and staff schedule formatter contain no DENTE prefix
			const { TelegramIntercomStaffNotifier } = await import(
				"../services/telegram/hosting/intercomStaffNotifier.js"
			);
			const { TelegramStaffScheduleFormatter } = await import(
				"../services/telegram/hosting/staffScheduleFormatter.js"
			);
			const { withTenantWriteCtx } = await import("../db/rls.js");
			const { organizations, clinics, users } = await import("../db/schema.js");
			const { purgeFixtureOrganizations } = await import("./support/fixtureOrganizations.js");

			const STAFF_ID = fixtureUuid("telegramBotHostingService", 2);
			const CLINIC_ID = fixtureUuid("telegramBotHostingService", 3);
			await purgeFixtureOrganizations([TEST_ORG_ID]);
			const originalFetch = globalThis.fetch;
			const capturedBodies: string[] = [];
			try {
				await withTenantWriteCtx(TEST_ORG_ID, async (tx) => {
					await tx.insert(organizations).values({
						id: TEST_ORG_ID,
						name: "Тест TG Клиника",
						loginId: `tg-host-${TEST_ORG_ID.slice(0, 8)}`,
					});
					await tx.insert(clinics).values({
						id: CLINIC_ID,
						organizationId: TEST_ORG_ID,
						name: "Филиал TG",
						timezone: "Europe/Moscow",
					});
					await tx.insert(users).values({
						id: STAFF_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Доктор TG",
						role: "doctor",
						isActive: true,
					});
				});

				globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
					if (typeof init?.body === "string") {
						capturedBodies.push(init.body);
					}
					return new Response(JSON.stringify({ ok: true, result: true }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}) as typeof fetch;

				const ackRes = await TelegramIntercomStaffNotifier.handleIntercomAckCallback({
					organizationId: TEST_ORG_ID,
					callbackData: "intercom_ack:00000000-0000-4000-8000-000000000099:on_my_way",
					chatFingerprint: "missing-link-fp",
					botToken: "123456:test-token",
					callbackQueryId: "cbq-1",
				});
				assert.equal(ackRes.ok, true);
				assert.equal(capturedBodies.length, 1);
				const payload = JSON.parse(capturedBodies[0] ?? "{}") as { text?: string; parse_mode?: string };
				assert.equal(payload.parse_mode, undefined);
				assert.equal((payload.text ?? "").includes("DENTE"), false);
				assert.match(payload.text ?? "", /передан врачу/);

				const schedRes = await TelegramStaffScheduleFormatter.buildStaffScheduleReply({
					organizationId: TEST_ORG_ID,
					staffUserId: STAFF_ID,
					dayOffset: 1,
				});
				assert.equal(schedRes.appointmentCount, 0);
				assert.equal(schedRes.text.includes("DENTE"), false);
				assert.match(schedRes.text, /Смена на завтра: запланированных приёмов нет\./);
			} finally {
				globalThis.fetch = originalFetch;
				await purgeFixtureOrganizations([TEST_ORG_ID]);
			}
		});

		it("removes DENTE brand from portal buttons and link-code shareText while preserving code format and URL params", async () => {
			const { portalButton } = await import("../routes/telegram/telegramKeyboards.js");
			const {
				denteTelegramPortalRowForTemplate,
				resolveTelegramClinicLabel,
			} = await import("../routes/telegram/telegramUrlHelpers.js");
			const { createDenteTelegramLinkCode } = await import(
				"../routes/telegram/canonicalStore/telegramLinkCodesStore.js"
			);
			const { denteTelegramBotSettings } = await import(
				"../routes/telegram/canonicalStore/telegramRuntimeDefaults.js"
			);

			const portalSettings = {
				...denteTelegramBotSettings,
				patientPortalBaseUrl: "https://portal.example.test/lk",
			};

			const kbRow = portalButton(portalSettings, "documents");
			assert.equal(kbRow.length, 1);
			assert.equal(kbRow[0]?.text, "Открыть портал клиники");
			assert.equal(kbRow[0]?.text.includes("DENTE"), false);
			assert.ok(kbRow[0]?.url?.includes("dente_source=telegram"));
			assert.ok(kbRow[0]?.url?.includes("dente_section=documents"));

			const tplRow = denteTelegramPortalRowForTemplate("tax_document_request_status", portalSettings);
			assert.equal(tplRow.length, 1);
			assert.equal(tplRow[0]?.text, "Открыть портал клиники");
			assert.equal(tplRow[0]?.text.includes("DENTE"), false);
			assert.ok(tplRow[0]?.url?.includes("dente_section=tax"));

			assert.equal(resolveTelegramClinicLabel("  Белый   Кит  "), "Белый Кит");
			assert.equal(resolveTelegramClinicLabel("   "), null);
			assert.equal(resolveTelegramClinicLabel(null), null);

			const linkNeutral = createDenteTelegramLinkCode({
				organizationId: TEST_ORG_ID,
				subjectType: "patient",
				subjectId: fixtureUuid("telegramBotHostingService", 9),
				ttlMinutes: 15,
			});
			assert.match(linkNeutral.code, /^DENTE-[A-F0-9]{24}$/);
			assert.equal(linkNeutral.shareText.replaceAll(linkNeutral.code, "").includes("DENTE"), false);
			assert.ok(linkNeutral.shareText.includes("Telegram-бот клиники."));

			const linkBranded = createDenteTelegramLinkCode({
				organizationId: TEST_ORG_ID,
				subjectType: "patient",
				subjectId: fixtureUuid("telegramBotHostingService", 10),
				botUsername: "clinic_test_bot",
				clinicName: "  Белый   Кит ",
				ttlMinutes: 15,
			});
			assert.match(linkBranded.code, /^DENTE-[A-F0-9]{24}$/);
			assert.equal(linkBranded.shareText.replaceAll(linkBranded.code, "").includes("DENTE"), false);
			assert.match(linkBranded.shareText, /^Откройте https:\/\/t\.me\/clinic_test_bot\?start=DENTE-[A-F0-9]{24}/);
			assert.ok(linkBranded.shareText.includes("Telegram-бот клиники «Белый Кит»."));
			assert.ok(linkBranded.shareText.includes(`https://t.me/clinic_test_bot?start=${linkBranded.code}`));
		});

		it("buildFeaturePlan omits DENTE branding in releaseReadyLayers", async () => {
			const { buildFeaturePlan } = await import("../routes/telegram/telegramStatusService.js");
			const { denteTelegramBotSettings } = await import(
				"../routes/telegram/canonicalStore/telegramRuntimeDefaults.js"
			);
			const plan = buildFeaturePlan(denteTelegramBotSettings);
			assert.equal(
				plan.releaseReadyLayers.some((line: string) => line.includes("DENTE")),
				false,
			);
			assert.ok(plan.releaseReadyLayers.some((line: string) => line.includes("CRM клиники")));
		});
	});

	describe("4. Autonomous Long Polling Runner Lifecycle", () => {
		it("initializes in inactive state and toggles active state properly", () => {
			const runner = new TelegramPollingRunner({
				botToken: "123456:dummy-token",
				organizationId: TEST_ORG_ID,
				pollIntervalMs: 100,
				timeoutSeconds: 1,
				onUpdate: async () => {},
			});

			assert.strictEqual(runner.isActive(), false);
			runner.start();
			assert.strictEqual(runner.isActive(), true);
			runner.stop();
			assert.strictEqual(runner.isActive(), false);
		});
	});
});
