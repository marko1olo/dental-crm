/**
 * batch134DiplomaEgiszChannelsFamily6G.test.tsx
 *
 * Verifies Batch134 fixes (6G, zero source-grep, zero any/! / as unknown as):
 * 1. PediatricBraveryDiplomaPreview matches diplomaPrint ("Этим дипломом награждается").
 * 2. EgiszRolePermissionsTable strips legacy "043/у" code; EgiszAuditLogDrawer defaults to honest empty state.
 * 3. PediatricResorptionTimeline renders age presets without chancery copy.
 * 4. FamilyWalletModalHeader uses text-[var(--primary-fg)] and FamilyWalletSpendSection uses dente-money font-sans tabular-nums.
 * 5. channelLabels.ts maps messenger codes cleanly and recognizes both new localized and legacy uppercase sentinels.
 * 6. LinkPatientModal and launchMarketingCampaign emit human-readable channel labels (not raw VK / WHATSAPP / TELEGRAM).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateEruptionTimelineByAge } from "@dental/shared";
import { PediatricBraveryDiplomaPreview } from "../components/pediatric/diploma/PediatricBraveryDiplomaPreview";
import { generateBraveryDiplomaHtml } from "../components/pediatric/diploma/diplomaPrint";
import { EgiszRolePermissionsTable } from "../components/integrations/egiszModules/EgiszRolePermissionsTable";
import { EgiszAuditLogDrawer } from "../components/integrations/egiszModules/EgiszAuditLogDrawer";
import { PediatricResorptionTimeline } from "../components/odontogram/pediatricModal/PediatricResorptionTimeline";
import { FamilyWalletModalHeader } from "../components/patients/family/familyWalletModal/FamilyWalletModalHeader";
import { FamilyWalletSpendSection } from "../components/patients/family/familyWalletModal/FamilyWalletSpendSection";
import { LinkPatientModal } from "../components/chat/operatorDesk/LinkPatientModal";
import { launchMarketingCampaign } from "../components/marketing/launchCampaignService";
import { DEFAULT_ACTIVE_PROMOS } from "../components/marketing/marketingPresets";
import {
	formatBotChannelLabel,
	isBotChannelPlaceholderName,
} from "../lib/channelLabels";

describe("Batch134 — Diploma, EGISZ, FamilyWallet & Channel Labels (6G)", () => {
	it("1. PediatricBraveryDiplomaPreview matches diplomaPrint lead phrase across all themes", () => {
		for (const themeId of ["fairy", "space", "lion"] as const) {
			const previewHtml = renderToStaticMarkup(
				createElement(PediatricBraveryDiplomaPreview, {
					effectiveClinicName: "Клиника Тест",
					heroName: "Тестовый Герой",
					praiseText: "За смелость на приёме",
					doctorName: "Тестовый Врач",
					effectiveDate: "15 декабря 2026 г.",
					themeId,
				}),
			);
			const printHtml = generateBraveryDiplomaHtml({
				heroName: "Тестовый Герой",
				doctorName: "Тестовый Врач",
				clinicName: "Клиника Тест",
				visitDate: "15 декабря 2026 г.",
				themeId,
			});
			assert.equal(previewHtml.includes("Этим дипломом награждается"), true);
			assert.equal(previewHtml.includes("Настоящим дипломом награждается"), false);
			assert.equal(printHtml.includes("Этим дипломом награждается"), true);
			assert.equal(printHtml.includes("Настоящим дипломом награждается"), false);
		}
	});

	it("2. EgiszRolePermissionsTable hides legacy 043/у code and renders clinical title", () => {
		const html = renderToStaticMarkup(
			createElement(EgiszRolePermissionsTable, {
				items: [
					{
						id: "perm-legacy-card",
						formCode: "043/у",
						fieldName: "Анамнез и дневник визита",
						isExportAllowed: true,
						patientOptOutRespect: true,
						requiredStaffRole: "Врач-стоматолог",
					},
				],
				updatingId: null,
				onTogglePermission: () => {},
			}),
		);
		assert.equal(html.includes("Медицинская карта стоматологического пациента"), true);
		assert.equal(html.includes("043/у"), false);
	});

	it("3. EgiszAuditLogDrawer defaults to honest empty state with zero phantom names or fabricated REMD IDs", () => {
		const emptyHtml = renderToStaticMarkup(
			createElement(EgiszAuditLogDrawer, { isOpen: true, onClose: () => {} }),
		);
		assert.equal(emptyHtml.includes('data-testid="egisz-audit-log-empty"'), true);
		assert.equal(emptyHtml.includes("Квитанции выгрузки появятся здесь"), true);
		assert.equal(emptyHtml.includes("РЭМД-77-2026-"), false);
		assert.equal(emptyHtml.includes("Смирнов Алексей Петрович"), false);

		const filledHtml = renderToStaticMarkup(
			createElement(EgiszAuditLogDrawer, {
				isOpen: true,
				onClose: () => {},
				logs: [
					{
						id: "synth-1",
						timestamp: "15.12.2026 10:00",
						formTitle: "Медицинская карта стоматологического пациента",
						patientName: "Тестовый Пациент",
						doctorName: "Тестовый Врач",
						status: "Error",
						flkError: "FLK-TEST: Ошибка формата",
					},
				],
			}),
		);
		assert.equal(filledHtml.includes("Тестовый Пациент"), true);
		assert.equal(filledHtml.includes("Повторить отправку"), true);
		assert.equal(filledHtml.includes("FLK-TEST: Ошибка формата"), true);
	});

	it("4. PediatricResorptionTimeline renders age preset controls cleanly without copy-slop", () => {
		const timeline = calculateEruptionTimelineByAge(6.5);
		const html = renderToStaticMarkup(
			createElement(PediatricResorptionTimeline, {
				selectedAge: 6.5,
				onSelectAge: () => {},
				timelineAnalysis: timeline,
				hasFirstPermanentMolars: true,
				upperRow: timeline.expectedUpperArchTeeth,
				lowerRow: timeline.expectedLowerArchTeeth,
				onApplyAgeArch: () => {},
			}),
		);
		assert.equal(html.includes('data-testid="pediatric-timeline-apply-early_mixed"'), true);
		assert.equal(html.includes("успешно применен"), false);
	});

	it("5. FamilyWalletModalHeader uses primary-fg token (not text-white) on var(--primary) badge", () => {
		const html = renderToStaticMarkup(
			createElement(FamilyWalletModalHeader, {
				familyData: null,
				patientName: "Тестовый Пациент",
				onClose: () => {},
			}),
		);
		assert.equal(html.includes("bg-[var(--primary)] text-[var(--primary-fg)]"), true);
		assert.equal(html.includes("bg-[var(--primary)] text-white"), false);
	});

	it("6. FamilyWalletSpendSection uses dente-money font-sans tabular-nums without font-mono", () => {
		const html = renderToStaticMarkup(
			createElement(FamilyWalletSpendSection, {
				familyData: { id: "fam-1", name: "Семья Тест", balance: 12000, headPatientId: "pat-1" },
				familyBalanceNumeric: 12000,
				spendPatientId: "pat-1",
				setSpendPatientId: () => {},
				spendAmount: "2500",
				setSpendAmount: () => {},
				membersList: [{ id: "pat-1", fullName: "Тестовый Пациент" }],
				submitting: false,
				spendAmountInputId: "spend-amount-test",
				onSubmitSpend: () => {},
			}),
		);
		assert.equal(html.includes("dente-money text-base font-bold text-[var(--primary-text)] font-sans tabular-nums"), true);
		assert.equal(html.includes("dente-money font-semibold font-sans tabular-nums"), true);
		assert.equal(html.includes("font-mono"), false);
	});

	it("7. formatBotChannelLabel & isBotChannelPlaceholderName cover localized and legacy sentinels", () => {
		assert.equal(formatBotChannelLabel("vk"), "ВКонтакте");
		assert.equal(formatBotChannelLabel(" VK "), "ВКонтакте");
		assert.equal(formatBotChannelLabel("whatsapp"), "WhatsApp");
		assert.equal(formatBotChannelLabel("telegram"), "Telegram");
		assert.equal(formatBotChannelLabel("max"), "MAX");
		assert.equal(formatBotChannelLabel("maxibot"), "MAX");
		assert.equal(formatBotChannelLabel("sms"), "SMS");
		assert.equal(formatBotChannelLabel("email"), "Email");
		assert.equal(formatBotChannelLabel("custom_bus"), "custom_bus");
		assert.equal(formatBotChannelLabel(""), "");

		assert.equal(isBotChannelPlaceholderName("ВКонтакте Пациент", "vk"), true);
		assert.equal(isBotChannelPlaceholderName("VK Пациент", "vk"), true);
		assert.equal(isBotChannelPlaceholderName("Telegram Пациент", "telegram"), true);
		assert.equal(isBotChannelPlaceholderName("TELEGRAM Пациент", "telegram"), true);
		assert.equal(isBotChannelPlaceholderName("WhatsApp Пациент", "whatsapp"), true);
		assert.equal(isBotChannelPlaceholderName("WHATSAPP Пациент", "whatsapp"), true);
		assert.equal(isBotChannelPlaceholderName("MAX Пациент", "max"), true);
		assert.equal(isBotChannelPlaceholderName("", "vk"), true);
		assert.equal(isBotChannelPlaceholderName(null, "vk"), true);
		assert.equal(isBotChannelPlaceholderName("Анна Тестова", "vk"), false);
		assert.equal(isBotChannelPlaceholderName("VK Пациент Тестов", "vk"), false);
	});

	it("8. LinkPatientModal displays localized channel name in subtitle", () => {
		const html = renderToStaticMarkup(
			createElement(LinkPatientModal, {
				isOpen: true,
				activeConv: {
					key: "vk:101",
					channel: "vk",
					senderId: "101",
					senderName: "ВКонтакте Пациент",
					patientId: null,
					patientName: "ВКонтакте Пациент",
					phone: null,
					lastMessage: "Здравствуйте",
					lastMessageAt: "2026-12-30T10:00:00.000Z",
					lastMessageDirection: "inbound",
					unreadCount: 1,
					isIntercepted: false,
					interceptedBy: null,
					leadId: null,
					leadStatus: null,
					needsPatientLink: true,
				},
				newPatientFullName: "",
				newPatientPhone: "",
				isLinkingSubmitting: false,
				onClose: () => {},
				onFullNameChange: () => {},
				onPhoneChange: () => {},
				onSubmit: () => {},
			}),
		);
		assert.equal(html.includes("ВКонтакте · ВКонтакте Пациент"), true);
		assert.equal(html.includes("VK · "), false);
	});

	it("9. launchMarketingCampaign creates campaign title with human-readable channel label", async () => {
		const promo = DEFAULT_ACTIVE_PROMOS[0];
		assert.ok(promo, "Expected at least one default active promo");
		const originalFetch = globalThis.fetch;
		const capturedTitles: string[] = [];

		globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (url.endsWith("/api/communications/templates") && method === "GET") {
				return new Response(
					JSON.stringify({
						data: {
							templates: [
								{ id: "tpl-wa", title: promo.title, channel: "whatsapp", intent: "general", isActive: true },
								{ id: "tpl-tg", title: promo.title, channel: "telegram", intent: "general", isActive: true },
							],
						},
					}),
					{ status: 200 },
				);
			}
			if (url.endsWith("/api/communications/campaigns") && method === "POST") {
				const bodyText = typeof init?.body === "string" ? init.body : "{}";
				const parsed: unknown = JSON.parse(bodyText);
				if (typeof parsed === "object" && parsed !== null && "title" in parsed && typeof parsed.title === "string") {
					capturedTitles.push(parsed.title);
				}
				return new Response(JSON.stringify({ data: { campaign: { id: "cmp-test" } } }), { status: 201 });
			}
			if (url.endsWith("/api/communications/campaigns/cmp-test/launch")) {
				return new Response(JSON.stringify({ data: { queued: 3, alreadyQueued: 0, matched: 3 } }), { status: 200 });
			}
			return new Response(JSON.stringify({}), { status: 404 });
		};

		try {
			await launchMarketingCampaign({
				promo,
				channel: "whatsapp",
				segmentId: "no_visit_6m",
				consentOnly: true,
				mutationHeaders: { Authorization: "Bearer synth-token" },
			});
			await launchMarketingCampaign({
				promo,
				channel: "telegram",
				segmentId: "no_visit_6m",
				consentOnly: true,
				mutationHeaders: { Authorization: "Bearer synth-token" },
			});
		} finally {
			globalThis.fetch = originalFetch;
		}

		assert.deepEqual(capturedTitles, [
			`${promo.title} · WhatsApp`,
			`${promo.title} · Telegram`,
		]);
		assert.equal(capturedTitles.some((t) => t.includes("WHATSAPP") || t.includes("TELEGRAM")), false);
	});
});
