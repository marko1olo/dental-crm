import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { CommunicationsView } from "../../../CommunicationsView";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { useAppStore } from "../../../store/appStore";
import { useScheduleStore } from "../../../store/scheduleStore";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { documentLabels, staffRoleLabels } from "../../../workspaceUiLabels";
import { CommunicationTaskCard } from "../CommunicationTaskCard";
import { CommunicationsChannelFilterBar } from "../communicationsViewModules/CommunicationsChannelFilterBar";
import { MessengerHeaderBar } from "../mobileMessenger/MessengerHeaderBar";
import {
	buildAndSortNotifications,
	PatientNotificationCenter,
} from "../../notifications/PatientNotificationCenter";
import { executeBookAppointmentFromChat } from "../bookFromChatAutonomy";
import { CopilotSettingsModal } from "../../copilot/CopilotSettingsModal";
import { CopilotSettingsModelRouting } from "../../copilot/settings/CopilotSettingsModelRouting";
import { CopilotSettingsVoicePrivacyTab } from "../../copilot/settings/CopilotSettingsVoicePrivacyTab";
import { ClinicalPhaseCompletionForm } from "../../tasks/panelModules/ClinicalPhaseCompletionForm";
import { AuditTrailFilterToolbar } from "../../security/auditTrailHubModalModules/AuditTrailFilterToolbar";

const SAMPLE_PATIENT: Dashboard["patients"][number] = {
	id: "pat-99",
	organizationId: "org-1",
	fullName: "Смирнов Иван",
	phone: "+79001112233",
	birthDate: null,
	email: null,
	address: null,
	notes: null,
	allergies: [],
	createdAt: "2026-12-15T10:00:00.000Z",
	updatedAt: "2026-12-15T10:00:00.000Z",
};

describe("H-71A ZG-NEON-06: Communications Tab Sync, Unified Empty State & Cross-Links", () => {
	it("1. Desktop and Mobile tabs share unified clinical vocabulary without legacy jargon ('Боты', 'Очередь и рассылки')", () => {
		const desktopHtml = renderToStaticMarkup(
			React.createElement(CommunicationsChannelFilterBar, {
				activeSection: "tasks",
				onSelectSection: () => {},
				onOpenRecallsHub: () => {},
				onOpenOmnichannelHub: () => {},
				onGoToSchedule: () => {},
				isMoreMenuOpen: false,
				onToggleMoreMenu: () => {},
				onCloseMoreMenu: () => {},
			}),
		);
		const mobileHtml = (["dialogs", "tasks", "autopilot", "notifications", "staff_chat"] as const)
			.map((activeSection) =>
				renderToStaticMarkup(
					React.createElement(MessengerHeaderBar, {
						activeSection,
						setActiveSection: () => {},
						dialogsCount: 1,
						tasksCount: 2,
						eventsCount: 0,
					}),
				),
			)
			.join("\n");

		for (const sharedTab of ["Задачи", "Диалоги", "Автопилот", "Уведомления", "Чат клиники"]) {
			assert.ok(desktopHtml.includes(sharedTab), `Desktop missing shared tab: ${sharedTab}`);
			assert.ok(mobileHtml.includes(sharedTab), `Mobile missing shared tab: ${sharedTab}`);
		}

		assert.equal(desktopHtml.includes("Очередь и рассылки"), false);
		assert.equal(desktopHtml.includes("Чаты и мессенджеры"), false);
		assert.equal(mobileHtml.includes("Боты"), false);
		assert.equal(/>Авто</.test(mobileHtml), false);
	});

	it("2. Empty CommunicationsView renders a single unified EmptyState with Primary CTA 'Подключить канал связи'", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { dashboard: { patients: [], appointments: [], communicationTasks: [], communicationEvents: [] } } },
				React.createElement(CommunicationsView, {
					communicationChannelLabels: {
						whatsapp: "WhatsApp", telegram: "Telegram", sms: "СМС", max: "MAX",
						phone: "Телефон", email: "Почта", vk: "ВКонтакте", in_person: "Лично",
					},
					communicationDocumentTaskActionLabels: {},
					communicationIntentLabels: {
						appointment_confirmation: "Подтверждение", callback_requested: "Обратный звонок",
						payment_reminder: "Оплата", post_visit_instruction: "После приёма",
						recall: "Профосмотр", document_ready: "Документы", general: "Связь",
						imaging_review: "Снимок", lead_capture: "Обращение", transactional_reply: "Ответ",
					},
					communicationNote: "",
					communicationPriorityLabels: { urgent: "Срочно", high: "Высокий", normal: "Обычный", low: "Низкий" },
					communicationSavingTaskId: null,
					communicationStatusLabels: {
						scheduled: "К выполнению", completed: "Выполнено", queued: "В очереди",
						sent: "Отправлено", delivered: "Доставлено", failed: "Ошибка",
						skipped: "Пропущено", needs_call: "Требует звонка",
					},
					completeCommunicationTask: () => {},
					documentKindsForCommunicationTask: () => [],
					documentLabels,
					formatDateTime: (v: string) => v,
					onCommunicationNoteChange: () => {},
					onGoToSchedule: () => {},
					openCommunicationTaskDocumentWorkflow: () => {},
					sortedCommunicationTasks: [],
					staffRoleLabels,
				}),
			),
		);

		assert.ok(html.includes('data-testid="communications-unified-empty-state"'));
		assert.ok(html.includes("Подключить канал связи"));
		assert.ok(html.includes("задачи на подтверждение визитов, журнал доставки сообщений и рассылки."));
		assert.equal(html.includes("задачи подтверждения визитов"), false);
		assert.equal(html.includes("Очередь связи пуста"), false);
		assert.equal(html.includes("Журнал связи пуст"), false);
		assert.equal(html.includes("Отправленных сообщений пока нет"), false);
	});

	it("3. Missed call notification resolves matching patientId by phone and provides booking + card actions", () => {
		const notifications = buildAndSortNotifications({
			callHistory: [
				{
					id: "c-missed-1",
					phone: "+7 (999) 456-78-90",
					status: "missed",
					timestamp: "2026-12-15T10:00:00.000Z",
				},
			],
			patients: [
				{
					id: "pat-456",
					fullName: "Воронова Елена Павловна",
					phone: "89994567890",
				},
			],
			appointments: [],
			readIds: new Set(),
		});

		assert.equal(notifications.length, 1);
		assert.equal(notifications[0]?.patientId, "pat-456");
		assert.equal(notifications[0]?.patientName, "Воронова Елена Павловна");

		const html = renderToStaticMarkup(
			React.createElement(PatientNotificationCenter, {
				extraNotifications: notifications,
			}),
		);
		assert.ok(html.includes('data-testid="notif-book-call-call-c-missed-1"'));
		assert.ok(html.includes('data-testid="notif-patient-card-call-c-missed-1"'));

		useAppStore.setState({ currentView: "communications" });
		useUiSurfaceStore.setState({ activeDrawer: null });
		executeBookAppointmentFromChat({
			id: notifications[0]?.patientId,
			fullName: notifications[0]?.patientName || "Пациент",
			phone: notifications[0]?.phone || "",
			reason: notifications[0]?.title,
		});
		assert.equal(useAppStore.getState().currentView, "schedule");
		assert.equal(useUiSurfaceStore.getState().activeDrawer, "quick_booking");
		assert.equal(useScheduleStore.getState().newAppointmentDraft.patientId, "pat-456");
	});

	it("4. CommunicationTaskCard renders direct 'Записать' and 'Карта' cross-links for callback tasks", () => {
		const html = renderToStaticMarkup(
			React.createElement(CommunicationTaskCard, {
				communicationChannelLabels: {
					whatsapp: "WhatsApp", telegram: "Telegram", sms: "СМС", max: "MAX",
					phone: "Телефон", email: "Почта", vk: "ВКонтакте", in_person: "Лично",
				},
				communicationDocumentTaskActionLabels: {},
				communicationIntentLabels: {
					appointment_confirmation: "Подтверждение", callback_requested: "Обратный звонок",
					payment_reminder: "Оплата", post_visit_instruction: "После приёма",
					recall: "Профосмотр", document_ready: "Документы", general: "Связь",
					imaging_review: "Снимок", lead_capture: "Обращение", transactional_reply: "Ответ",
				},
				communicationPriorityLabels: { urgent: "Срочно", high: "Высокий", normal: "Обычный", low: "Низкий" },
				communicationSavingTaskId: null,
				communicationStatusLabels: {
					scheduled: "К выполнению", completed: "Выполнено", queued: "В очереди",
					sent: "Отправлено", delivered: "Доставлено", failed: "Ошибка",
					skipped: "Пропущено", needs_call: "Требует звонка",
				},
				completionNoteDescriptionId: "desc-id",
				completeCommunicationTask: () => {},
				documentKinds: [],
				documentLabels,
				formatDateTime: (v) => v,
				openCommunicationTaskDocumentWorkflow: () => {},
				staffRoleLabels,
				appointments: [],
				patients: [SAMPLE_PATIENT],
				task: {
					id: "task-cb-1",
					organizationId: "org-1",
					patientId: "pat-99",
					appointmentId: null,
					visitId: null,
					documentId: null,
					assignedRole: "administrator",
					title: "Обратный звонок: Смирнов Иван",
					body: "Просит подобрать время на чистку",
					intent: "callback_requested",
					channel: "phone",
					priority: "high",
					status: "needs_call",
					dueAt: "2026-12-15T12:00:00.000Z",
					lastEventAt: null,
					createdAt: "2026-12-15T10:00:00.000Z",
				},
			}),
		);
		assert.ok(html.includes("Записать на приём: Обратный звонок: Смирнов Иван"));
		assert.ok(html.includes("Карта пациента: Смирнов Иван"));
	});

	it("5. CopilotSettingsModal hides desktop folder on web and renders 3 clinical tabs in desktop_native with zero dev-jargon and unlocked Save CTA", () => {
		const jargonRe =
			/\b(?:ReAct|BiDi|LLM|RAG|API|WebSocket|indexeddb|UUID|endpoint|relay|manifest|fallback|BYOK|Token Budget|CoT)\b|Температура|DICOM Dropzone|Матрица возможностей|Офлайн 100%|Турбо|1 клик|<50мс|<300мс|идемпотентност|копеечная точность/i;
		const webHtml = renderToStaticMarkup(
			React.createElement(CopilotSettingsModal, {
				isOpen: true,
				embedded: true,
				onClose: () => {},
			}),
		);
		assert.equal(jargonRe.test(webHtml), false, `Dev jargon leaked into CopilotSettingsModal (web): ${webHtml.match(jargonRe)?.[0]}`);
		assert.ok(webHtml.includes("Стиль и ответы"));
		assert.ok(webHtml.includes("Голос и микрофон"));
		assert.equal(webHtml.includes("Папка КЛКТ на ПК"), false, "Web mode must hide desktop-only radiology folder tab");
		assert.ok(webHtml.includes("Сохранить настройки"));

		const desktopHtml = renderToStaticMarkup(
			React.createElement(CopilotSettingsModal, {
				isOpen: true,
				embedded: true,
				runtimeModeOverride: "desktop_native",
				onClose: () => {},
			}),
		);
		assert.equal(jargonRe.test(desktopHtml), false, `Dev jargon leaked into CopilotSettingsModal (desktop): ${desktopHtml.match(jargonRe)?.[0]}`);
		assert.ok(desktopHtml.includes("Стиль и ответы"));
		assert.ok(desktopHtml.includes("Голос и микрофон"));
		assert.ok(desktopHtml.includes("Папка КЛКТ на ПК"));
		assert.ok(desktopHtml.includes("Сохранить настройки"));
		assert.equal(/<button\b[^>]*\sdisabled(?:=""|\s|>)/i.test(desktopHtml.replace(/class="[^"]*"/g, "")), false);
	});

	it("6. CopilotSettingsModelRouting and VoicePrivacyTab show honest 429/unavailable statuses without lying about offline autonomy", () => {
		const routing429Html = renderToStaticMarkup(
			React.createElement(CopilotSettingsModelRouting, {
				modelRoutingMode: "server_managed",
				setModelRoutingMode: () => {},
				byokProvider: "gemini",
				setByokProvider: () => {},
				byokApiKey: "",
				setByokApiKey: () => {},
				byokModel: "gemini-3.6-flash",
				setByokModel: () => {},
				serviceStatus: "rate_limited",
			}),
		);
		assert.ok(routing429Html.includes("Превышен лимит запросов — повторите позже"));
		assert.equal(routing429Html.includes("Офлайн 100%"), false);
		assert.equal(routing429Html.includes("Автоматический выбор профиля клиники активен"), false);

		const voice429Html = renderToStaticMarkup(
			React.createElement(CopilotSettingsVoicePrivacyTab, {
				webSpeechSensitivity: "normal",
				setSpeechSensitivity: () => {},
				autoSaveDrafts: true,
				setAutoSaveDrafts: () => {},
				maskPhiData: true,
				setMaskPhiData: () => {},
				autoMicOnAppointmentOpen: false,
				setAutoMic: () => {},
				voiceGatewayStatus: "rate_limited",
			}),
		);
		assert.ok(voice429Html.includes("Сервис временно недоступен — повторите позже"));
		assert.equal(voice429Html.includes("Облачная медицинская диктовка активна"), false);

		const voiceUnconfiguredHtml = renderToStaticMarkup(
			React.createElement(CopilotSettingsVoicePrivacyTab, {
				webSpeechSensitivity: "normal",
				setSpeechSensitivity: () => {},
				autoSaveDrafts: true,
				setAutoSaveDrafts: () => {},
				maskPhiData: true,
				setMaskPhiData: () => {},
				autoMicOnAppointmentOpen: false,
				setAutoMic: () => {},
				voiceGatewayStatus: "unconfigured",
			}),
		);
		assert.ok(voiceUnconfiguredHtml.includes("Ключ не настроен администратором"));
	});

	it("7. ClinicalPhaseCompletionForm and AuditTrailFilterToolbar use DenteTextarea and DenteSelect UI Kit primitives", () => {
		const phaseHtml = renderToStaticMarkup(
			React.createElement(ClinicalPhaseCompletionForm, {
				notes: "",
				onNotesChange: () => {},
				submittingPhase: null,
				onCompletePhase: () => {},
				customTaskTypes: null,
			}),
		);
		assert.ok(/<textarea[^>]*id="clinical-tasks-notes"/.test(phaseHtml));
		assert.equal(/\sdisabled(?:\s*=|[\s>])/.test(phaseHtml), false);

		const auditHtml = renderToStaticMarkup(
			React.createElement(AuditTrailFilterToolbar, {
				searchQuery: "",
				onSearchQueryChange: () => {},
				selectedEventType: "all",
				onEventTypeChange: () => {},
				selectedSeverity: "all",
				onSeverityChange: () => {},
				selectedStatus: "all",
				onStatusChange: () => {},
				onlyAnomalies: false,
				onToggleOnlyAnomalies: () => {},
				anomaliesCount: 0,
			}),
		);
		assert.equal((auditHtml.match(/aria-haspopup="listbox"/g) ?? []).length, 3);
		assert.equal(auditHtml.includes("<select"), false);
	});
});
