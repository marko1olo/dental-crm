import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	PATIENT_REPLY_ALERT_DOMAINS,
	buildPatientReplyAlertViewModel,
	canAcknowledgePatientReplyAlertsForRole,
	canFetchPatientReplyAlertsForRole,
	formatAlertDomainRu,
	formatPatientReplyWsToast,
	sanitizeAlertMessageForClinicMode,
	type PatientReplyAlertDto,
} from "../patientReplyAlerts";
import {
	buildAndSortNotifications,
	filterNotificationsByCategory,
	PatientNotificationCenter,
} from "../PatientNotificationCenter";
import { ChannelConversationList } from "../../chat/operatorDesk/ChannelConversationList";
import { OperatorMessageStream } from "../../chat/operatorDesk/OperatorMessageStream";
import { PatientChatContextPane } from "../../chat/operatorDesk/PatientChatContextPane";
import { QuickClinicalInsertBar } from "../../chat/operatorDesk/QuickClinicalInsertBar";
import { DentePopover } from "../../ui/DentePopover";
import {
	filterInboxConversations,
	isConversationUnlinked,
	type InboxConversation,
} from "../../chat/operatorDesk/types";
import {
	acknowledgePatientReplyAlertInFeed,
	refreshPatientReplyAlertsFeed,
	resetPatientReplyAlertsFeedForTests,
	usePatientReplyAlertsFeed,
} from "../usePatientReplyAlertsFeed";
import {
	canAccessClinicalTemplatesFromToken,
	clearClinicalTemplatesCache,
	getCachedTemplatesSync,
	getOrLoadClinical043Templates,
	setStatutoryCatalogInRam,
} from "../../../services/storage/statutoryCatalogCache";
import {
	clearInMemoryStorageCache,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage";

function makeAlert(
	domain: string,
	overrides?: Partial<PatientReplyAlertDto>,
): PatientReplyAlertDto {
	return {
		id: `alert-${domain}`,
		alertDomain: domain,
		patientId: "11111111-1111-7111-8111-111111111111",
		severity: domain === "patient_reply_urgent_pain" ? "critical" : "warning",
		title: `raw ${domain}`,
		message: `Проверка сообщения ${domain} K02.1`,
		status: "active",
		channel: "telegram",
		replyIntent: domain === "patient_reply_followup" ? "reschedule" : null,
		eventId: "22222222-2222-7222-8222-222222222222",
		acknowledgedAt: null,
		createdAt: "2026-12-26T10:00:00.000Z",
		...overrides,
	};
}

describe("Patient reply alerts (Decisions #9) — Russian copy, priority, MINE-10 & RBAC", () => {
	it("maps all 5 Decisions #9 alertDomain values to calm Russian without snake_case or ICD-10", () => {
		const alerts = PATIENT_REPLY_ALERT_DOMAINS.map((domain, idx) =>
			makeAlert(domain, {
				createdAt: new Date(Date.parse("2026-12-26T10:00:00.000Z") + idx * 1000).toISOString(),
			}),
		);

		for (const alert of alerts) {
			const vm = buildPatientReplyAlertViewModel(alert);
			assert.equal(vm.title.includes(alert.alertDomain), false, `title leaked ${alert.alertDomain}`);
			assert.equal(vm.description.includes(alert.alertDomain), false, `desc leaked ${alert.alertDomain}`);
			assert.equal(vm.description.includes("K02.1"), false, "ICD-10 code must be stripped (MINE-10)");
			assert.equal(/patient_reply_|snake_case/i.test(vm.title), false);
			assert.equal(/patient_reply_|OMNICHANNEL_DECISIONS/i.test(vm.description), false);
			assert.ok(formatAlertDomainRu(alert.alertDomain).length > 4);
			assert.equal(formatAlertDomainRu(alert.alertDomain).includes("_"), false);
		}

		// Urgent pain always sorts ahead of routine followup even when older
		const sorted = buildAndSortNotifications({
			patientReplyAlerts: [
				makeAlert("patient_reply_followup", { createdAt: "2026-12-26T12:00:00.000Z" }),
				makeAlert("patient_reply_opt_out_review", { createdAt: "2026-12-26T11:30:00.000Z" }),
				makeAlert("patient_reply_opt_out", { createdAt: "2026-12-26T11:15:00.000Z" }),
				makeAlert("patient_reply_complaint", { createdAt: "2026-12-26T11:00:00.000Z" }),
				makeAlert("patient_reply_urgent_pain", { createdAt: "2026-12-26T09:00:00.000Z" }),
			],
			readIds: new Set(),
		});
		assert.deepEqual(
			sorted.map((item) => item.alertDomain),
			[
				"patient_reply_urgent_pain",
				"patient_reply_complaint",
				"patient_reply_opt_out",
				"patient_reply_opt_out_review",
				"patient_reply_followup",
			],
		);

		const criticalOnly = filterNotificationsByCategory(sorted, "critical");
		assert.equal(criticalOnly.length, 1);
		assert.equal(criticalOnly[0]?.alertDomain, "patient_reply_urgent_pain");

		const repliesOnly = filterNotificationsByCategory(sorted, "patient_reply");
		assert.equal(repliesOnly.length, 5);
	});

	it("renders distinct opt-out controls for auto opt-out vs opt-out review and respects solo_doctor / RBAC", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientNotificationCenter, {
				patientReplyAlerts: [
					makeAlert("patient_reply_urgent_pain"),
					makeAlert("patient_reply_opt_out"),
					makeAlert("patient_reply_opt_out_review"),
					makeAlert("patient_reply_complaint", {
						message: "Передайте старшему администратору",
					}),
					makeAlert("patient_reply_followup"),
				],
				isSoloDoctor: true,
				canAcknowledgePatientReplyAlerts: true,
			}),
		);

		assert.ok(html.includes("Боль или отёк · Telegram"));
		assert.ok(html.includes("Отписан автоматически · Telegram"));
		assert.ok(html.includes("Просит паузу в рассылке · Telegram"));
		assert.ok(html.includes("Жалоба в переписке · Telegram"));
		assert.ok(html.includes("Ответ в переписке · Telegram"));
		assert.ok(html.includes("Защита от спама:"));
		assert.ok(html.includes("рекламные сообщения не уходят в течение 24 ч после сервисных"));
		assert.ok(html.includes("Активна · 24 ч"));
		assert.ok(html.includes("Открыть чат"));
		assert.ok(html.includes("Открыть карту"));
		assert.ok(html.includes("Подтвердить отписку"));
		assert.ok(html.includes("Оставить в рассылке"));
		assert.ok(html.includes("Вернуть в рассылку"));
		assert.ok(html.includes("Разберите обращение лично"));
		assert.equal(html.includes("старшему администратору"), false);
		assert.ok(html.includes("border-l-[var(--bad-fg)]"));
		assert.ok(html.includes("border-l-[var(--warn-fg)]"));
		assert.equal(html.includes('data-testid="patient-reply-alert-patient_reply_urgent_pain"'), true);
		assert.equal(/patient_reply_/.test(html.replace(/data-testid="[^"]*"/g, "")), false);
		assert.equal(html.includes("K02.1"), false);

		// Read-only / blocked roles
		assert.equal(canFetchPatientReplyAlertsForRole("marketer"), false);
		assert.equal(canFetchPatientReplyAlertsForRole("accountant"), false);
		assert.equal(canFetchPatientReplyAlertsForRole("lab_technician"), false);
		assert.equal(canFetchPatientReplyAlertsForRole("administrator"), true);
		assert.equal(canFetchPatientReplyAlertsForRole("doctor"), true);
		assert.equal(canAcknowledgePatientReplyAlertsForRole("doctor", false), false);
		assert.equal(canAcknowledgePatientReplyAlertsForRole("doctor", true), false);
		assert.equal(canAcknowledgePatientReplyAlertsForRole("owner", true), true);
		assert.equal(canAcknowledgePatientReplyAlertsForRole("senior_admin", false), true);
		assert.equal(canAcknowledgePatientReplyAlertsForRole(null, false), false);
		assert.equal(
			sanitizeAlertMessageForClinicMode("Передайте старшему администратору", true),
			"Разберите обращение лично",
		);
	});

	it("formats WS PATIENT_REPLY_CLASSIFIED toasts cleanly and ignores noise", () => {
		const pain = formatPatientReplyWsToast({
			channel: "whatsapp",
			urgentPainTriggered: true,
		});
		assert.equal(pain?.tone, "error");
		assert.ok(pain?.message.includes("Боль или отёк"));
		assert.ok(pain?.message.includes("WhatsApp"));

		const optOut = formatPatientReplyWsToast({
			channel: "telegram",
			optOutTriggered: true,
		});
		assert.equal(optOut?.tone, "warning");
		assert.ok(optOut?.message.includes("Отписан автоматически"));

		const other = formatPatientReplyWsToast({
			channel: "telegram",
			replyIntent: "other",
		});
		assert.equal(other, null);
	});

	it("surfaces unlinked conversations (RT-6 needsPatientLink) with badge, filter, and link banner", () => {
		const linked: InboxConversation = {
			key: "telegram:1001",
			channel: "telegram",
			senderId: "1001",
			senderName: "Анна Петрова",
			patientId: "11111111-1111-7111-8111-111111111111",
			patientName: "Анна Петрова",
			phone: "+79990001122",
			lastMessage: "Подтверждаю визит",
			lastMessageAt: "2026-12-26T10:00:00.000Z",
			lastMessageDirection: "inbound",
			unreadCount: 1,
			isIntercepted: false,
			interceptedBy: null,
			leadId: null,
			leadStatus: null,
			needsPatientLink: false,
		};
		const unlinked: InboxConversation = {
			key: "telegram:2002",
			channel: "telegram",
			senderId: "2002",
			senderName: "Неизвестный контакт",
			patientId: null,
			patientName: "Неизвестный контакт",
			phone: null,
			lastMessage: "Здравствуйте, болит зуб",
			lastMessageAt: "2026-12-26T10:05:00.000Z",
			lastMessageDirection: "inbound",
			unreadCount: 1,
			isIntercepted: false,
			interceptedBy: null,
			leadId: null,
			leadStatus: null,
			needsPatientLink: true,
		};

		assert.equal(isConversationUnlinked(linked), false);
		assert.equal(isConversationUnlinked(unlinked), true);
		assert.equal(isConversationUnlinked({ patientId: null, needsPatientLink: false }), true);

		const onlyUnlinked = filterInboxConversations([linked, unlinked], {
			channelFilter: "all",
			statusFilter: "unlinked",
			searchQuery: "",
		});
		assert.equal(onlyUnlinked.length, 1);
		assert.equal(onlyUnlinked[0]?.key, unlinked.key);

		const listHtml = renderToStaticMarkup(
			React.createElement(ChannelConversationList, {
				conversations: [linked, unlinked],
				filteredConversations: [linked, unlinked],
				selectedKey: unlinked.key,
				isLoadingList: false,
				unlinkedCount: 1,
				channelFilter: "all",
				statusFilter: "all",
				searchQuery: "",
				isMobileThreadOpen: false,
				onSelectConversation: () => {},
				onRefresh: () => {},
				onSetChannelFilter: () => {},
				onSetStatusFilter: () => {},
				onSetSearchQuery: () => {},
			}),
		);
		assert.ok(listHtml.includes("Без привязки к карте"));
		assert.ok(listHtml.includes("Без привязки (1)"));
		assert.ok(listHtml.includes('data-selected="true"'));
		assert.ok(listHtml.includes("bg-[var(--primary-soft)]"));

		const ctxHtml = renderToStaticMarkup(
			React.createElement(PatientChatContextPane, {
				activeConv: unlinked,
				onOpenQuickBooking: () => {},
				onOpenLinkPatient: () => {},
				onInsertTextToComposer: () => {},
			}),
		);
		assert.ok(ctxHtml.includes("Диалог не привязан"));
		assert.ok(ctxHtml.includes("Выберите карту пациента или создайте новую."));
		assert.equal(ctxHtml.includes("<button"), false, "unlinked right pane must not duplicate bind CTA button");

		const emptyUnlinkedHtml = renderToStaticMarkup(
			React.createElement(ChannelConversationList, {
				conversations: [linked],
				filteredConversations: [],
				selectedKey: null,
				isLoadingList: false,
				unlinkedCount: 0,
				channelFilter: "all",
				statusFilter: "unlinked",
				searchQuery: "",
				isMobileThreadOpen: false,
				onSelectConversation: () => {},
				onRefresh: () => {},
				onSetChannelFilter: () => {},
				onSetStatusFilter: () => {},
				onSetSearchQuery: () => {},
			}),
		);
		assert.ok(emptyUnlinkedHtml.includes("Все диалоги привязаны к картам пациентов."));
		assert.equal(emptyUnlinkedHtml.includes("Нет данных"), false);

		const streamHtml = renderToStaticMarkup(
			React.createElement(OperatorMessageStream, {
				activeConv: unlinked,
				messages: [],
				isLoadingMessages: false,
				operatorName: "Администратор",
				messagesEndRef: { current: null },
				onCloseMobileThread: () => {},
				onOpenQuickBooking: () => {},
				onOpenLinkPatient: () => {},
				onTakeover: () => {},
				onRelease: () => {},
			}),
		);
		assert.ok(streamHtml.includes("chat-unlinked-banner"));
		assert.ok(streamHtml.includes("Привязать к карте"));
		assert.ok(streamHtml.includes("max-md:static"));
		assert.ok(streamHtml.includes("bg-[var(--paper)]"));
		assert.ok(streamHtml.includes('data-testid="operator-peer-header"'));

		const insertHtml = renderToStaticMarkup(
			React.createElement(QuickClinicalInsertBar, {
				patientId: null,
				patientName: "Елена Соколова",
				onInsertText: () => {},
			}),
		);
		assert.ok(insertHtml.includes("flex-nowrap"));
		assert.ok(insertHtml.includes("overflow-x-auto"));
		assert.ok(insertHtml.includes("inline-flex items-center shrink-0"));
		assert.ok(insertHtml.includes("flex-none shrink-0 whitespace-nowrap w-auto"));

		const popoverHtml = renderToStaticMarkup(
			React.createElement(DentePopover, {
				trigger: React.createElement("span", null, "Trigger"),
				children: React.createElement("div", null, "Body"),
			}),
		);
		assert.ok(popoverHtml.includes("inline-flex items-center shrink-0"));
	});

	it("deduplicates concurrent alert feed fetches so Bell and NotificationCenter make 1 request", async () => {
		resetPatientReplyAlertsFeedForTests();
		const originalFetch = globalThis.fetch;
		let fetchCount = 0;
		globalThis.fetch = (async () => {
			fetchCount += 1;
			await new Promise((r) => setTimeout(r, 15));
			return new Response(
				JSON.stringify({
					ok: true,
					items: [makeAlert("patient_reply_urgent_pain")],
					activeCount: 1,
					clinicMode: "small_clinic",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;
		try {
			await Promise.all([
				refreshPatientReplyAlertsFeed({ force: false }),
				refreshPatientReplyAlertsFeed({ force: false }),
			]);
			assert.equal(fetchCount, 1);
			// Second non-forced read inside stale window reuses cache (0 extra requests)
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 1);
		} finally {
			globalThis.fetch = originalFetch;
			resetPatientReplyAlertsFeedForTests();
		}
	});

	it("isolates clinical templates cache across administrator and doctor role switches (152-FZ)", async () => {
		const makeToken = (payload: Record<string, unknown>) =>
			`${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}.sig`;
		const doctorToken = makeToken({ role: "doctor", userId: "doc-1" });
		const adminToken = makeToken({ role: "administrator", userId: "adm-1" });
		const investorOwnerToken = makeToken({ role: "owner", userId: "own-1", isMedicalWorker: false });
		const medicalOwnerToken = makeToken({ role: "owner", userId: "own-2", isMedicalWorker: true });
		const clinicalAdminToken = makeToken({ role: "admin", userId: "adm-2", clinicalRole: "doctor" });

		assert.equal(canAccessClinicalTemplatesFromToken(doctorToken), true);
		assert.equal(canAccessClinicalTemplatesFromToken(adminToken), false);
		assert.equal(canAccessClinicalTemplatesFromToken(investorOwnerToken), false);
		assert.equal(canAccessClinicalTemplatesFromToken(medicalOwnerToken), true);
		assert.equal(canAccessClinicalTemplatesFromToken(clinicalAdminToken), true);
		assert.equal(canAccessClinicalTemplatesFromToken(null), false);

		const prevWindow = globalThis.window;
		const store = new Map<string, string>();
		const mockWindow = {
			localStorage: {
				getItem: (k: string) => store.get(k) ?? null,
				setItem: (k: string, v: string) => {
					store.set(k, v);
				},
				removeItem: (k: string) => {
					store.delete(k);
				},
			},
		};
		Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true });
		try {
			// Populate cache under doctor
			store.set(DENTE_STAFF_TOKEN_KEY, doctorToken);
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			setStatutoryCatalogInRam("templates", [{ id: "tpl-1", title: "Протокол кариеса" }]);
			assert.equal(getCachedTemplatesSync()?.length, 1);

			// Switch doctor -> administrator in same tab without page reload
			store.set(DENTE_STAFF_TOKEN_KEY, adminToken);
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			assert.equal(getCachedTemplatesSync(), null);
			assert.deepEqual(await getOrLoadClinical043Templates(), []);

			// Explicit clear purges RAM cache cleanly for next operator
			await clearClinicalTemplatesCache();
			store.set(DENTE_STAFF_TOKEN_KEY, doctorToken);
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			assert.equal(getCachedTemplatesSync(), null);
		} finally {
			clearInMemoryStorageCache();
			resetInMemoryAuthTokens();
			if (prevWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true });
			}
		}
	});

	it("isolates alert feed cache across org switches, throwing storage, SSR, and in-flight ack races", async () => {
		resetPatientReplyAlertsFeedForTests();
		const originalFetch = globalThis.fetch;
		const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		const prevLocalDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const store = new Map<string, string>();
		let throwStorage = false;
		const mockStorage: Storage = {
			get length() {
				return store.size;
			},
			clear() {
				store.clear();
			},
			key(i: number) {
				return Array.from(store.keys())[i] ?? null;
			},
			getItem(k: string) {
				if (throwStorage) throw new Error("SecurityError: storage blocked");
				return store.get(k) ?? null;
			},
			setItem(k: string, v: string) {
				store.set(k, v);
			},
			removeItem(k: string) {
				store.delete(k);
			},
		};
		Object.defineProperty(globalThis, "localStorage", { value: mockStorage, configurable: true, writable: true });
		Object.defineProperty(globalThis, "window", { value: { localStorage: mockStorage }, configurable: true, writable: true });

		let fetchCount = 0;
		let releaseAck: (() => void) | null = null;
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (init?.method === "POST" || url.includes("acknowledge")) {
				await new Promise<void>((resolve) => {
					releaseAck = resolve;
				});
				return new Response(
					JSON.stringify({
						ok: true,
						id: "shared-alert-id",
						status: "acknowledged",
						resolution: "acknowledged",
						acknowledgedAt: "2026-12-26T10:05:00.000Z",
					}),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				);
			}
			fetchCount += 1;
			return new Response(
				JSON.stringify({
					ok: true,
					items: [makeAlert("patient_reply_followup", { id: "shared-alert-id" })],
					activeCount: 1,
					clinicMode: "small_clinic",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		const readAlertIds = (): string => {
			function Probe() {
				const feed = usePatientReplyAlertsFeed(true);
				return React.createElement("span", null, feed.items.map((i) => i.id).join(","));
			}
			return renderToStaticMarkup(React.createElement(Probe));
		};

		try {
			store.set("dente_organization_id", "org-a");
			clearInMemoryStorageCache();
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 1);
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 1);

			// Alternate org storage key (dente_active_organization_id) must invalidate org-a cache
			store.clear();
			store.set("dente_active_organization_id", "org-b");
			clearInMemoryStorageCache();
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 2);

			// Start ack in org-b, switch to org-a before response, reload org-a, then resolve stale ack
			const ackPromise = acknowledgePatientReplyAlertInFeed("shared-alert-id", "acknowledged");
			store.clear();
			store.set("dente_organization_id", "org-a");
			clearInMemoryStorageCache();
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 3);
			assert.ok(readAlertIds().includes("shared-alert-id"));
			releaseAck?.();
			await ackPromise;
			assert.ok(readAlertIds().includes("shared-alert-id"), "stale ack from org-b must not remove org-a alert");

			// Empty storage resolves to unscoped_pending (distinct from org-a)
			store.clear();
			clearInMemoryStorageCache();
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 4);

			// Throwing storage stays in unscoped_pending (no crash, no throw, does not fall back to a separate "default" bucket)
			throwStorage = true;
			clearInMemoryStorageCache();
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 4);

			// SSR without window uses separate "ssr" scope
			Reflect.deleteProperty(globalThis, "window");
			await refreshPatientReplyAlertsFeed({ force: false });
			assert.equal(fetchCount, 5);
		} finally {
			globalThis.fetch = originalFetch;
			clearInMemoryStorageCache();
			resetPatientReplyAlertsFeedForTests();
			if (prevWindowDesc) Object.defineProperty(globalThis, "window", prevWindowDesc);
			else Reflect.deleteProperty(globalThis, "window");
			if (prevLocalDesc) Object.defineProperty(globalThis, "localStorage", prevLocalDesc);
			else Reflect.deleteProperty(globalThis, "localStorage");
		}
	});
});
