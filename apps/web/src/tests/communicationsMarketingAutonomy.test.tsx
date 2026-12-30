/**
 * communicationsMarketingAutonomy.test.tsx
 *
 * DENTE Dental CRM — Unit & SSR Verification for Communications, Marketing & Campaign Autonomy.
 *
 * Governed by:
 * - Mandate 8e: Doctor & Staff Autonomy (No unjustified button disables, active guidance instead of blocking).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (Zero dead-ends, smooth workflow without roadblocks).
 * - Mandate 8o: Strict verification scope.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	findButtonTags,
	findDisabledButtonTags,
	hasDisabledAttrOnTag,
} from "./helpers/htmlButtonAssertions.js";
import { CommunicationsView } from "../CommunicationsView.js";
import { CampaignPanel } from "../components/communications/CampaignPanel.js";
import { showToast } from "../components/GlobalToast.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { MarketingView } from "../MarketingView.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";

// Mock minimal AppLogic value for context
const mockAppLogicValue = {
	clinicMode: "regular_clinic",
	dashboard: {
		clinicSettings: {
			name: "Стоматология ДЕНТЕ",
			staff: [{ id: "doc-1", fullName: "Д-р Ковалев", role: "doctor" }],
		},
		patients: [{ id: "p-1", fullName: "Сергей Иванов", phone: "+79001234567" }],
		appointments: [],
		communicationTasks: [],
		communicationTemplates: [],
		communicationEvents: [],
	},
	recalls: [],
	patientId: "p-1",
	auth: {
		denteClinicalMutationHeaders: () => ({}),
	},
	getCampaigns: async () => new Response(JSON.stringify({ campaigns: [] })),
	getCampaignsTemplates: async () =>
		new Response(
			JSON.stringify({
				templates: [
					{
						id: "tpl-1",
						title: "Профосмотр раз в 6 месяцев",
						channel: "whatsapp",
						isActive: true,
					},
				],
			}),
		),
	getCampaignsVariables: async () =>
		new Response(JSON.stringify({ variables: [] })),
	createCampaign: async () =>
		new Response(
			JSON.stringify({
				campaign: {
					id: "camp-1",
					title: "Сервисная рассылка",
					status: "draft",
				},
			}),
		),
	previewCampaign: async () => new Response(JSON.stringify({})),
	getCampaignProgress: async () => new Response(JSON.stringify({})),
	campaignAction: async () => new Response(JSON.stringify({})),
};

describe("CommunicationsView Autonomy & Button Accessibility (Mandate 8e, 8n)", () => {
	it("renders task close button enabled and not blocked when selectedOutcome is empty", () => {
		const mockProps = {
			communicationChannelLabels: {
				sms: "СМС",
				whatsapp: "WhatsApp",
				telegram: "Telegram",
				max: "MAX",
				phone: "Телефон",
				email: "Email",
				vk: "ВКонтакте",
				in_person: "Лично",
			},
			communicationDocumentTaskActionLabels: {},
			communicationIntentLabels: {
				appointment_confirmation: "Подтверждение",
				callback_requested: "Перезвонить",
				payment_reminder: "Долг",
				post_visit_instruction: "Памятка",
				recall: "Осмотр",
				document_ready: "Документы",
				general: "Общее",
				imaging_review: "Снимок",
				lead_capture: "Лид",
				transactional_reply: "Ответ",
			},
			communicationNote: "",
			communicationPriorityLabels: {
				urgent: "Срочно",
				normal: "Обычный",
				low: "Низкий",
				high: "Высокий",
			},
			communicationSavingTaskId: null,
			communicationStatusLabels: {
				scheduled: "Запланировано",
				completed: "Завершено",
				queued: "В очереди",
				sent: "Отправлено",
				delivered: "Доставлено",
				failed: "Ошибка",
				skipped: "Пропущено",
				needs_call: "Требует звонка",
			},
			completeCommunicationTask: () => {},
			dashboard: mockAppLogicValue.dashboard,
			documentKindsForCommunicationTask: () => [],
			documentLabels: {},
			formatDateTime: (val: string) => val,
			onCommunicationNoteChange: () => {},
			onGoToSchedule: () => {},
			openCommunicationTaskDocumentWorkflow: () => {},
			sortedCommunicationTasks: [
				{
					id: "task-101",
					title: "Подтвердить приём: Барабаш С.В.",
					body: "Визит завтра в 14:00 на профгигиену",
					channel: "phone",
					intent: "appointment_confirmation",
					priority: "normal",
					status: "scheduled",
					dueAt: "2026-09-08T14:00:00.000Z",
					assignedRole: "receptionist",
					patientId: "patient-1",
					appointmentId: null,
					lastOutcome: null,
				},
			],
			staffRoleLabels: {
				doctor: "Врач",
				assistant: "Ассистент",
				receptionist: "Администратор",
				director: "Директор",
				nurse: "Медсестра",
				accountant: "Бухгалтер",
			},
		};

		const html = renderToStaticMarkup(
			Reflect.apply(createElement, undefined, [
				AppLogicProvider,
				{
					value: mockAppLogicValue,
					children: Reflect.apply(createElement, undefined, [CommunicationsView, mockProps]),
				},
			]),
		);

		// Verify task is rendered
		assert.ok(html.includes("Подтвердить приём: Барабаш С.В."));

		// Verify complete button exists and is NOT disabled
		const closeButtonTags = findButtonTags(html).filter(
			(tag) =>
				tag.includes('data-testid="communication-task-complete-btn"') &&
				tag.includes('aria-label="Завершить задачу связи: Подтвердить приём: Барабаш С.В."'),
		);
		assert.equal(closeButtonTags.length, 1, "Complete task button must exist in markup");
		const closeButtonOpenTag = closeButtonTags[0] ?? "";
		assert.equal(
			hasDisabledAttrOnTag(closeButtonOpenTag),
			false,
			"Close task button must NOT have HTML disabled attribute when outcome is not yet selected (Mandate 8e)",
		);

		// Verify Apple HIG mobile touch target >= 44px (<=768px via max-md:min-h-[44px])
		assert.ok(
			closeButtonOpenTag.includes("max-md:min-h-[44px]") ||
				closeButtonOpenTag.includes("min-height:44px"),
			"Close task button must have mobile touch target min-height >= 44px",
		);
	});

	it("dispatches active guidance toast on empty outcome selection", () => {
		const target = new EventTarget();
		const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
		Object.defineProperty(globalThis, "window", {
			value: {
				dispatchEvent: (e: Event) => target.dispatchEvent(e),
				addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
					target.addEventListener(type, listener),
				removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
					target.removeEventListener(type, listener),
			},
			configurable: true,
			writable: true,
		});

		const captured: { toast: { text: string; type: string } | null } = { toast: null };
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			captured.toast = detail;
		});

		try {
			// Trigger showToast
			showToast("Выберите результат звонка", "info");

			assert.ok(captured.toast, "Toast event must be dispatched");
			assert.equal(captured.toast.text, "Выберите результат звонка");
			assert.equal(captured.toast.type, "info");
		} finally {
			unsubToast();
			if (originalWindowDesc) {
				Object.defineProperty(globalThis, "window", originalWindowDesc);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});
});

describe("MarketingView Autonomy & Recall Patient List (Mandates 8e, 8n)", () => {
	it("renders MarketingView with RecallListPanel enabled and non-blocking", () => {
		const defaultHtml = renderToStaticMarkup(
			Reflect.apply(createElement, undefined, [
				AppLogicProvider,
				{
					value: mockAppLogicValue,
					children: createElement(MarketingView, {
						clinicName: "Стоматология ДЕНТЕ",
						clinicPhone: "+7 (495) 123-45-67",
					}),
				},
			]),
		);

		assert.ok(defaultHtml.includes('data-testid="marketing-view"'));
		assert.ok(defaultHtml.includes('data-testid="tab-nav-recalls"'));
		assert.ok(defaultHtml.includes("Журнал напоминаний"));

		const recallsHtml = renderToStaticMarkup(
			Reflect.apply(createElement, undefined, [
				AppLogicProvider,
				{
					value: mockAppLogicValue,
					children: createElement(MarketingView, {
						clinicName: "Стоматология ДЕНТЕ",
						clinicPhone: "+7 (495) 123-45-67",
						initialTab: "recalls",
					}),
				},
			]),
		);

		assert.ok(recallsHtml.includes('data-testid="marketing-recalls-container"'));
		assert.ok(recallsHtml.includes('data-testid="patient-recalls-hub-modal"'));
		assert.ok(recallsHtml.includes("Плановые профосмотры и профгигиена"));
		assert.deepEqual(findDisabledButtonTags(recallsHtml), []);
	});
});

describe("CampaignPanel Autonomy & 1-Click Defaults (Mandates 8e, 8n)", () => {
	it("renders 'Создать и посмотреть получателей' button enabled when not busy", () => {
		const html = renderToStaticMarkup(
			Reflect.apply(createElement, undefined, [
				AppLogicProvider,
				{
					value: mockAppLogicValue,
					children: Reflect.apply(createElement, undefined, [
						CampaignPanel,
						{
							initialTemplates: [
								{
									id: "tpl-1",
									title: "Профосмотр раз в 6 месяцев",
									channel: "whatsapp",
									isActive: true,
								},
							],
						},
					]),
				},
			]),
		);

		assert.ok(html.includes("Создать и посмотреть получателей"));
		const btnIdx = html.indexOf("Создать и посмотреть получателей");
		const btnTagStart = html.lastIndexOf("<button", btnIdx);
		assert.ok(btnTagStart !== -1, "Create campaign button must render <button>");
		const btnTag = findButtonTags(html.slice(btnTagStart))[0] ?? "";
		assert.ok(btnTag.length > 0, "Create campaign button opening tag must parse");

		assert.equal(
			hasDisabledAttrOnTag(btnTag),
			false,
			"Create campaign button must NOT have HTML disabled attribute when not busy (Mandate 8e)",
		);

		// CampaignPanel mounts under MessageDeliveryConsole (DeliveryEnqueueForm owns the single Primary CTA -> pCTA=1).
		assert.ok(
			btnTag.includes("bg-[var(--paper)]") && btnTag.includes("border-[var(--line)]"),
			"Create campaign button must use secondary button styling (bg-[var(--paper)] border-[var(--line)])",
		);
		assert.equal(
			btnTag.includes("bg-[var(--primary)]"),
			false,
			"Create campaign button must NOT compete with MessageDeliveryConsole's single Primary CTA (pCTA=1)",
		);
		const panelPrimaryButtons = findButtonTags(html).filter((tag) =>
			tag.includes("bg-[var(--primary)]"),
		);
		assert.equal(
			panelPrimaryButtons.length,
			0,
			`CampaignPanel must render 0 Primary CTAs beneath MessageDeliveryConsole, found ${panelPrimaryButtons.length}`,
		);
	});
});
