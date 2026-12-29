import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import {
	clinics,
	clinicServicePriceOverrides,
	organizations,
	patients,
	serviceCatalogItems,
	users,
	visits,
} from "../db/schema.js";
import { OnlineBookingPlugin } from "../services/bots/plugins/OnlineBookingPlugin.js";
import { resolveFaqZeroTokenAnswer } from "../services/bots/plugins/FaqZeroTokenResolver.js";
import {
	PriceFaqPlugin,
	extractPriceFaqIntent,
	rankPriceFaqServices,
	type PriceFaqServiceCandidate,
} from "../services/bots/plugins/PriceFaqPlugin.js";
import { ReviewCollectionPlugin } from "../services/bots/plugins/ReviewCollectionPlugin.js";
import { ServiceReminderPlugin } from "../services/bots/plugins/ServiceReminderPlugin.js";
import type { OmnichannelBotRuntime } from "../services/bots/types.js";
import { TelegramVoiceIntakeService } from "../services/telegram/TelegramVoiceIntakeService.js";
import {
	buildDefaultStages,
	calculateAllInstallmentOptions,
	getCuratorCallBookedScreen,
	getInstallmentCalcScreen,
	getInstallmentSubmittedScreen,
	getObjectionFamilyScreen,
	getObjectionFearScreen,
	getObjectionsRootScreen,
	getPlanCloserRootScreen,
	getPlanStagesScreen,
} from "../services/telegram/planCloser/planMessagePresenter.js";
import type { PendingTreatmentPlanSummary } from "../services/telegram/planCloser/types.js";
import {
	get3HoursScreen,
	getDay1Screen,
	getDay3Screen,
	getDay7Screen,
} from "../services/telegram/postOpCare/careTemplates.js";
import { findChurnCandidates } from "../services/telegram/referralLoyalty/familyAndChurnManager.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = "priceFaqAndTelegramHtmlSecurity";
const ORG_RICH = fixtureUuid(NS, 1);
const ORG_ONLY_REMOVAL = fixtureUuid(NS, 2);
const ORG_EMPTY = fixtureUuid(NS, 3);
const ORG_CHURN = fixtureUuid(NS, 4);
const CLINIC_RICH = fixtureUuid(NS, 10);
const CLINIC_CHURN = fixtureUuid(NS, 11);
const DOC_XSS = fixtureUuid(NS, 20);
const PAT_CHURN = fixtureUuid(NS, 30);
const VISIT_CHURN = fixtureUuid(NS, 40);

function makeRuntime(orgId: string, clinicId: string | null = null): OmnichannelBotRuntime {
	return {
		botId: `telegram:${orgId}:default`,
		channel: "telegram",
		organizationId: orgId,
		clinicId,
		botConfigId: "default",
		tokenHash: "test-hash",
		isActive: true,
		enabledPlugins: ["price_faq", "online_booking", "review_collection", "service_reminders"],
		registeredAt: new Date(),
		lastActiveAt: null,
		lastError: null,
		metadata: {
			clinicName: 'Клиника <script>alert("c")</script> & Co',
			yandexMapsUrl: "https://yandex.ru/maps/org/test/1",
		},
		metrics: {
			totalMessages: 0,
			successMessages: 0,
			failedMessages: 0,
			rateLimitedMessages: 0,
			avgLatencyMs: 0,
			lastLatencyMs: 0,
		},
	};
}

describe("PriceFaqPlugin relevance, anti-phantom discount & Telegram HTML escaping", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_RICH, ORG_ONLY_REMOVAL, ORG_EMPTY, ORG_CHURN]);

		await withFixtureTenant(ORG_RICH, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RICH,
				name: 'Стоматология <b>"Альфа"</b> & Co',
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_RICH,
				organizationId: ORG_RICH,
				name: 'Филиал <img src=x> & Центр',
				address: 'ул. Примерная <script>alert("a")</script>, 1 & 2',
				phone: '+7900<script>p</script>111',
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOC_XSS,
				organizationId: ORG_RICH,
				fullName: 'Доктор <b>Иванов</b> & Co',
				email: `doc-${DOC_XSS.slice(0, 8)}@example.test`,
				passwordHash: "synthetic-hash",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: fixtureUuid(NS, 101),
					organizationId: ORG_RICH,
					code: "IMP-DEL",
					order804nCode: "A16.07.099",
					title: "Удаление имплантата",
					category: "surgery",
					basePriceKopecks: 300000n,
					priceKopecks: 300000n,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 102),
					organizationId: ORG_RICH,
					code: "A16.07.054<x>&",
					order804nCode: "A16.07.054",
					title: 'Установка дентального имплантата <script>alert(1)</script> & <b>Премиум</b>',
					category: "surgery",
					basePriceKopecks: 3500050n,
					priceKopecks: 3500050n,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 103),
					organizationId: ORG_RICH,
					code: "A16.07.002.001",
					order804nCode: "A16.07.002.001",
					title: "Пломба цементная базового класса",
					category: "therapy",
					basePriceKopecks: 90000n,
					priceKopecks: 90000n,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 104),
					organizationId: ORG_RICH,
					code: "A16.07.002.010",
					order804nCode: "A16.07.002.010",
					title: "Восстановление зуба пломбой I класс (фотополимер)",
					category: "therapy",
					basePriceKopecks: 450000n,
					priceKopecks: 450000n,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 105),
					organizationId: ORG_RICH,
					code: "A16.07.053",
					order804nCode: "A16.07.053",
					title: "Снятие коронки",
					category: "prosthetics",
					basePriceKopecks: 180000n,
					priceKopecks: 180000n,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 106),
					organizationId: ORG_RICH,
					code: "A16.07.006.004",
					order804nCode: "A16.07.006.004",
					title: "Коронка из диоксида циркония",
					category: "prosthetics",
					basePriceKopecks: 2600000n,
					priceKopecks: 2600000n,
					isActive: true,
				},
			]);
			await tx.insert(clinicServicePriceOverrides).values({
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				serviceId: fixtureUuid(NS, 106),
				priceKopecks: 2950050n,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_ONLY_REMOVAL, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONLY_REMOVAL,
				name: "Клиника Только Удаление",
			});
			await tx.insert(serviceCatalogItems).values({
				id: fixtureUuid(NS, 120),
				organizationId: ORG_ONLY_REMOVAL,
				code: "IMP-REM",
				title: "Удаление имплантата",
				category: "surgery",
				basePriceKopecks: 300000n,
				priceKopecks: 300000n,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY,
				name: "Пустая Клиника День 1",
			});
		});

		await withFixtureTenant(ORG_CHURN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CHURN,
				name: "Клиника Ретеншн",
			});
			await tx.insert(clinics).values({
				id: CLINIC_CHURN,
				organizationId: ORG_CHURN,
				name: "Филиал Ретеншн",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PAT_CHURN,
				organizationId: ORG_CHURN,
				fullName: '<b>Имя</b> Тестов',
				phone: "+79005554433",
				status: "active",
			});
			const oldDate = new Date();
			oldDate.setMonth(oldDate.getMonth() - 8);
			await tx.insert(visits).values({
				id: VISIT_CHURN,
				organizationId: ORG_CHURN,
				patientId: PAT_CHURN,
				status: "signed",
				createdAt: oldDate,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_RICH, ORG_ONLY_REMOVAL, ORG_EMPTY, ORG_CHURN]);
	});

	test("rankPriceFaqServices prioritizes canonical 804n codes, excludes removal/cement traps, and honors explicit removal intent", () => {
		const catalog: PriceFaqServiceCandidate[] = [
			{ id: "1", title: "Удаление имплантата", code: "IMP-DEL", basePriceKopecks: 300000n },
			{ id: "2", title: "Коррекция протеза на имплантатах", code: "IMP-CORR", basePriceKopecks: 200000n },
			{
				id: "3",
				title: "Установка дентального имплантата",
				code: "LOC-IMP",
				order804nCode: "A16.07.054",
				basePriceKopecks: 3500000n,
			},
			{
				id: "4",
				title: "Восстановление зуба пломбой цементной",
				code: "A16.07.002.001",
				order804nCode: "A16.07.002.001",
				basePriceKopecks: 90000n,
			},
			{
				id: "5",
				title: "Восстановление зуба пломбой II класс",
				code: "A16.07.002.011",
				order804nCode: "A16.07.002.011",
				basePriceKopecks: 420000n,
			},
		];

		const implantIntent = extractPriceFaqIntent("Сколько стоит имплантация?");
		const implantRanked = rankPriceFaqServices(catalog.slice(0, 3), implantIntent);
		assert.deepEqual(
			implantRanked.map((r) => r.id),
			["3"],
		);

		const removalImplantIntent = extractPriceFaqIntent("Сколько стоит удаление импланта?");
		assert.equal(removalImplantIntent.explicitRemovalIntent, true);
		const removalRanked = rankPriceFaqServices(catalog.slice(0, 3), removalImplantIntent);
		assert.equal(removalRanked[0]?.id, "1");

		const cariesIntent = extractPriceFaqIntent("Сколько стоит лечение кариеса?");
		const cariesRanked = rankPriceFaqServices(catalog.slice(3, 5), cariesIntent);
		assert.deepEqual(
			cariesRanked.map((r) => r.id),
			["5"],
		);
	});

	test("PriceFaqPlugin escapes HTML in title and code, removes phantom discount, keeps fractional kopecks, and excludes removal items on PG18", async () => {
		const plugin = new PriceFaqPlugin();
		const reply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-user-1",
				text: "Сколько стоит имплантация?",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(reply);
		assert.equal(reply.actionExecuted, "specific_prices_presented");
		assert.equal(reply.text.includes("<script>alert(1)</script>"), false);
		assert.equal(reply.text.includes("<b>Премиум</b>"), false);
		assert.equal(reply.text.includes("A16.07.054<x>&"), false);
		assert.ok(reply.text.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(reply.text.includes("&amp; &lt;b&gt;Премиум&lt;/b&gt;"));
		assert.ok(reply.text.includes("A16.07.054&lt;x&gt;&amp;"));
		assert.equal(reply.text.includes("Удаление имплантата"), false);
		assert.ok(reply.text.replace(/\u00a0/g, " ").includes("35 000,50 ₽"));
		assert.equal(reply.text.includes("включены все необходимые расходные материалы"), false);

		const allButtonLabels = (reply.keyboard?.buttons ?? []).flat().map((b) => b.text).join(" ");
		assert.equal(allButtonLabels.includes("со скидкой"), false);
		assert.ok(allButtonLabels.includes("Записаться на приём"));

		// Explicit removal query matches removal item
		const removalReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-user-1",
				text: "Сколько стоит удаление импланта?",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(removalReply?.text.includes("Удаление имплантата"));

		// Only removal item exists in catalog when user asks about implantation -> honest no_exact_price_match_presented
		const onlyRemovalReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_ONLY_REMOVAL,
				botConfigId: "default",
				senderId: "tg-user-2",
				text: "Сколько стоит имплантация?",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_ONLY_REMOVAL),
		);
		assert.equal(onlyRemovalReply?.actionExecuted, "no_exact_price_match_presented");
		assert.equal(onlyRemovalReply?.text.includes("Удаление имплантата"), false);
		assert.equal(onlyRemovalReply?.text.includes("3 000"), false);

		// Empty Day-1 catalog -> honest empty state with 0 invented prices
		const emptyReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_EMPTY,
				botConfigId: "default",
				senderId: "tg-user-3",
				text: "прайс",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_EMPTY),
		);
		assert.equal(emptyReply?.actionExecuted, "empty_price_catalog_presented");
		assert.equal(emptyReply?.text.includes("₽"), false);
	});

	test("PriceFaqPlugin escapes HTML in defaultServices fallback too", async () => {
		const plugin = new PriceFaqPlugin();
		const reply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-user-4",
				text: "прайс на брекеты",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(reply);
		assert.equal(reply.actionExecuted, "default_services_presented");
		assert.equal(reply.text.includes("<script>alert(1)</script>"), false);
		assert.equal(reply.text.includes("<b>Премиум</b>"), false);

		// General catalog request ("цены") includes escaped <script> service (ordered by title ASC, 6th item vs limit 5)
		const allReply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-user-4",
				text: "цены",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(allReply);
		assert.equal(allReply.text.includes("<script>alert(1)</script>"), false);
		assert.ok(allReply.text.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

		// Branch price override in PriceFaqPlugin: CLINIC_RICH gets 29 500,50 ₽; org-wide (no clinicId) gets base 26 000 ₽
		const branchCrown = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-user-5",
				text: "Сколько стоит коронка?",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(branchCrown);
		assert.ok(
			branchCrown.text.replace(/\u00a0/g, " ").includes("29 500,50 ₽"),
			`Expected branch override price 29 500,50 ₽, got: ${branchCrown.text}`,
		);
		assert.equal(branchCrown.text.replace(/\u00a0/g, " ").includes("26 000 ₽"), false);

		const baseCrown = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				botConfigId: "default",
				senderId: "tg-user-6",
				text: "Сколько стоит коронка?",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, null),
		);
		assert.ok(baseCrown);
		assert.ok(
			baseCrown.text.replace(/\u00a0/g, " ").includes("26 000 ₽"),
			`Expected base catalog price 26 000 ₽ without clinicId, got: ${baseCrown.text}`,
		);

		// FaqZeroTokenResolver escapes dynamic title, address, phone and uses branch override
		const faqPrice = await resolveFaqZeroTokenAnswer({
			organizationId: ORG_RICH,
			clinicId: CLINIC_RICH,
			text: "Сколько стоит имплантат и какой адрес?",
		});
		assert.ok(faqPrice);
		assert.equal(faqPrice.text.includes("<script>alert(1)</script>"), false);
		assert.equal(faqPrice.text.includes('<script>alert("a")</script>'), false);
		assert.equal(faqPrice.text.includes("<script>p</script>"), false);
		assert.equal(faqPrice.text.includes("<b>Премиум</b>"), false);
		assert.ok(faqPrice.text.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(faqPrice.text.includes("&lt;script&gt;alert(&quot;a&quot;)&lt;/script&gt;"));
		assert.ok(faqPrice.text.includes("&lt;script&gt;p&lt;/script&gt;"));
	});

	test("OnlineBookingPlugin, ReviewCollectionPlugin & ServiceReminderPlugin escape dynamic HTML", async () => {
		const bookingPlugin = new OnlineBookingPlugin();
		const bookingReply = await bookingPlugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-book-1",
				text: "Записаться",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(bookingReply);
		assert.equal(bookingReply.text.includes("<b>Иванов</b>"), false);
		assert.ok(bookingReply.text.includes("&lt;b&gt;Иванов&lt;/b&gt; &amp; Co"));

		const reviewPlugin = new ReviewCollectionPlugin();
		const reviewReply = await reviewPlugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_RICH,
				clinicId: CLINIC_RICH,
				botConfigId: "default",
				senderId: "tg-rev-1",
				text: "оставить отзыв",
				timestamp: Date.now(),
			},
			makeRuntime(ORG_RICH, CLINIC_RICH),
		);
		assert.ok(reviewReply);
		assert.equal(reviewReply.text.includes("<b>&quot;Альфа&quot;</b>"), false);
		assert.equal(reviewReply.text.includes("<img src=x>"), false);
		assert.ok(reviewReply.text.includes("&lt;img src=x&gt; &amp; Центр"));

		const invite = ReviewCollectionPlugin.createCompletedVisitReviewInvitation(
			"Клиника",
			'<a href="https://evil.test">Врач</a>',
		);
		assert.equal(invite.text.includes("<a href="), false);
		assert.ok(invite.text.includes("&lt;a href=&quot;https://evil.test&quot;&gt;Врач&lt;/a&gt;"));

		const reminder = ServiceReminderPlugin.createReminderPayload({
			appointmentId: "appt-1",
			patientName: 'Анна <script>x</script>',
			dateFormatted: "10 <b>мая</b>",
			timeFormatted: "10:00 & 11:00",
			doctorName: 'Доктор <i>Петров</i>',
			leadHours: 24,
		});
		assert.equal(reminder.text.includes("<script>x</script>"), false);
		assert.equal(reminder.text.includes("<b>мая</b>"), false);
		assert.equal(reminder.text.includes("<i>Петров</i>"), false);
		assert.ok(reminder.text.includes("Анна &lt;script&gt;x&lt;/script&gt;"));
		assert.ok(reminder.text.includes("10:00 &amp; 11:00"));
	});

	test("planMessagePresenter, careTemplates, TelegramVoiceIntakeService & familyAndChurnManager escape dynamic HTML", async () => {
		const xss = '<script>alert("x")</script> & <b>tag</b>';
		const allInst = calculateAllInstallmentOptions(120000);
		const plan: PendingTreatmentPlanSummary = {
			planId: fixtureUuid(NS, 200),
			organizationId: ORG_RICH,
			patientId: fixtureUuid(NS, 201),
			patientName: xss,
			patientPhone: "+79001234567",
			doctorId: DOC_XSS,
			doctorName: xss,
			doctorTitle: "Врач",
			clinicName: xss,
			isSoloDoctor: false,
			title: xss,
			name: xss,
			status: "Draft",
			totalPriceKopecks: 12000000,
			totalPriceRub: 120000,
			teeth: [16],
			createdAt: new Date(),
			hoursSinceCreation: 48,
			followUpEligible: true,
			telegramChatLinked: true,
			telegramChatId: "12345",
			stages: buildDefaultStages(120000).map((s) => ({
				...s,
				name: xss,
				description: xss,
			})),
			installments: {
				3: { monthlyPaymentRub: allInst[3].monthlyPaymentRub, monthlyPaymentFormatted: allInst[3].monthlyPaymentRu },
				6: { monthlyPaymentRub: allInst[6].monthlyPaymentRub, monthlyPaymentFormatted: allInst[6].monthlyPaymentRu },
				12: { monthlyPaymentRub: allInst[12].monthlyPaymentRub, monthlyPaymentFormatted: allInst[12].monthlyPaymentRu },
				24: { monthlyPaymentRub: allInst[24].monthlyPaymentRub, monthlyPaymentFormatted: allInst[24].monthlyPaymentRu },
			},
		};

		const screens = [
			getPlanCloserRootScreen(plan),
			getPlanStagesScreen(plan),
			getInstallmentCalcScreen(plan, 12),
			getInstallmentSubmittedScreen(plan, 12, "lead-1"),
			getObjectionsRootScreen(plan),
			getObjectionFearScreen(plan),
			getObjectionFamilyScreen(plan),
			getCuratorCallBookedScreen(plan),
			get3HoursScreen(xss),
			getDay1Screen(xss),
			getDay3Screen(xss),
			getDay7Screen(xss),
		];
		for (const screen of screens) {
			assert.equal(screen.text.includes("<script>"), false, `Unescaped <script> in: ${screen.text}`);
			assert.equal(screen.text.includes("<b>tag</b>"), false, `Unescaped <b>tag</b> in: ${screen.text}`);
			assert.ok(screen.text.includes("&lt;script&gt;"), `Expected escaped script in: ${screen.text}`);
		}

		// Voice transcript escaping
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-voice-xss-"));
		const origFetch = globalThis.fetch;
		try {
			const ogg = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
			globalThis.fetch = async (url) => {
				if (String(url).includes("/getFile")) {
					return new Response(
						JSON.stringify({ ok: true, result: { file_id: "f1", file_unique_id: "u1", file_size: ogg.length, file_path: "voice/v.oga" } }),
						{ status: 200 },
					);
				}
				return new Response(ogg, { status: 200 });
			};
			const voiceRes = await TelegramVoiceIntakeService.handleVoiceIntake({
				botToken: "test-token",
				organizationId: ORG_EMPTY,
				chatId: "chat-xss",
				fileId: "f1",
				updateId: 8801,
				storageDir: tmpDir,
				transcriber: async () => 'Хочу записаться <script>alert(1)</script> & <b>завтра</b>',
			});
			assert.equal(voiceRes.responseScreen.text.includes("<script>"), false);
			assert.equal(voiceRes.responseScreen.text.includes("<b>завтра</b>"), false);
			assert.ok(voiceRes.responseScreen.text.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;завтра&lt;/b&gt;"));
		} finally {
			globalThis.fetch = origFetch;
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}

		// Churn candidate HTML escaping (PG18)
		const churn = await findChurnCandidates(ORG_CHURN, { minMonths: 6, limit: 10 });
		assert.equal(churn.length, 1);
		assert.equal(churn[0]?.inviteText.includes("<b>Имя</b>"), false);
		assert.ok(churn[0]?.inviteText.includes("&lt;b&gt;Имя&lt;/b&gt;"));
		const patCheck = await withFixtureTenant(ORG_CHURN, (tx) =>
			tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PAT_CHURN)),
		);
		assert.equal(patCheck.length, 1);
	});
});
