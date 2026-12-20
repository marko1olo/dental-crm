import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	WhatsappIntegrationHub,
	WhatsappSettingsPanel,
} from "../WhatsappSettingsPanel.js";
import { WhatsappInstanceConnectionCard } from "../whatsapp/WhatsappInstanceConnectionCard.js";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import type { ToastEventDetail } from "../../GlobalToast.js";
import type {
	WhatsappSettings,
	WhatsappConnectionStatus,
	WhatsappSettingsLoadState,
	useWhatsappSettings,
} from "../../../hooks/useWhatsappSettings.js";

const SAMPLE_SETTINGS: WhatsappSettings = {
	id: "wa-settings-test-1",
	organizationId: "org-001",
	phoneNumberId: "109876543210987",
	hasToken: true,
	webhookVerifyToken: "my_verify_secret_123",
	enabledFeatures: ["appointment_reminders", "appointment_confirmation"],
	staffRouting: {
		defaultUserId: "user-1",
		rules: [],
	},
	isActive: true,
	updatedAt: "2026-10-05T12:00:00.000Z",
};

const SAMPLE_STATUS: WhatsappConnectionStatus = {
	channel: "whatsapp",
	connected: true,
	detail: "Подключен рабочий номер клиники",
};

const READY_LOAD_STATE: WhatsappSettingsLoadState = {
	phase: "ready",
	configured: true,
};

function createMockSettingsHook(): ReturnType<typeof useWhatsappSettings> {
	return {
		settings: SAMPLE_SETTINGS,
		status: SAMPLE_STATUS,
		statusUnknown: false,
		loading: false,
		loadState: READY_LOAD_STATE,
		loadFailureStatus: null,
		canSave: true,
		saveState: "idle",
		saveError: null,
		phoneNumberIdDraft: "109876543210987",
		setPhoneNumberIdDraft: () => {},
		accessTokenDraft: "",
		setAccessTokenDraft: () => {},
		webhookVerifyTokenDraft: "my_verify_secret_123",
		setWebhookVerifyTokenDraft: () => {},
		isActiveDraft: true,
		setIsActiveDraft: () => {},
		enabledFeaturesDraft: ["appointment_reminders", "appointment_confirmation"],
		setEnabledFeaturesDraft: () => {},
		staffRoutingDraft: {
			defaultUserId: "user-1",
			rules: [],
		},
		setStaffRoutingDraft: () => {},
		save: async () => {},
		reload: async () => {},
	};
}

describe("WhatsappIntegrationHub UI Component Tests", () => {
	it("renders both connection modes (Cloud API and QR Gateway)", () => {
		const html = renderToStaticMarkup(
			<WhatsappIntegrationHub
				staffOptions={[{ id: "user-1", fullName: "Иванова А.В." }]}
				useSettingsHook={() => createMockSettingsHook()}
			/>,
		);

		// Проверяем наличие режимов подключения
		assert.ok(html.includes("Meta Cloud API (Официальный)"), "Должна быть опция Meta Cloud API");
		assert.ok(html.includes("WhatsApp QR-шлюз"), "Должна быть опция QR-шлюза");
		assert.ok(html.includes("data-testid=\"wa-mode-cloud-btn\""), "Должен быть data-testid кнопки Cloud API");
		assert.ok(html.includes("data-testid=\"wa-mode-qr-btn\""), "Должен быть data-testid кнопки QR");
		assert.ok(html.includes("data-testid=\"whatsapp-mode-selector\""), "Должен быть data-testid селектора режима");
	});

	it("renders integrated WhatsappSettingsPanel with Hub controls without breaking legacy contract", () => {
		const html = renderToStaticMarkup(
			<WhatsappSettingsPanel
				staffOptions={[{ id: "user-1", fullName: "Иванова А.В." }]}
				useSettingsHook={() => createMockSettingsHook()}
			/>,
		);

		assert.ok(html.includes("whatsapp-panel") || html.includes("whatsapp-integration-hub"));
		assert.ok(html.includes("WhatsApp"));
		assert.ok(html.includes("Подключён"), "Должен отображаться статус подключения");
	});

	it("never renders or copies fake 7A4K-9M2N pairingCode when pairingCode is null, and warns loudly when clipboard fails", async () => {
		const html = renderToStaticMarkup(
			<WhatsappInstanceConnectionCard
				connectedPhone={null}
				deviceModel={null}
				qrDataUrl={null}
				pairingCode={null}
				secondsLeft={60}
				isPairingCodeMode={true}
				phoneInput=""
				isQrLoading={false}
				openQrStep={null}
				onRefreshQr={() => {}}
				onTogglePairingMode={() => {}}
				onPhoneInputChange={() => {}}
				onDisconnectQr={() => {}}
				onToggleQrStep={() => {}}
			/>,
		);
		assert.equal(html.includes("7A4K-9M2N"), false, "Фейковый код сопряжения 7A4K-9M2N запрещён");
		assert.ok(html.includes('data-testid="whatsapp-pairing-code-value"'));

		const toasts: ToastEventDetail[] = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});
		const origDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		try {
			// 1) Пустой pairingCode -> предупреждение без записи в clipboard
			const written: string[] = [];
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {
					clipboard: {
						writeText: async (txt: string) => {
							written.push(txt);
						},
					},
				},
			});

			const findCopyBtn = (node: React.ReactNode): React.ReactElement<Record<string, unknown>> | null => {
				if (Array.isArray(node)) {
					for (const child of node) {
						const found = findCopyBtn(child);
						if (found) return found;
					}
					return null;
				}
				if (!React.isValidElement<Record<string, unknown>>(node)) return null;
				if (node.props["data-testid"] === "whatsapp-copy-pairing-code-btn") return node;
				return node.props?.children !== undefined ? findCopyBtn(node.props.children as React.ReactNode) : null;
			};

			const emptyCard = WhatsappInstanceConnectionCard({
				connectedPhone: null,
				deviceModel: null,
				qrDataUrl: null,
				pairingCode: null,
				secondsLeft: 60,
				isPairingCodeMode: true,
				phoneInput: "",
				isQrLoading: false,
				openQrStep: null,
				onRefreshQr: () => {},
				onTogglePairingMode: () => {},
				onPhoneInputChange: () => {},
				onDisconnectQr: () => {},
				onToggleQrStep: () => {},
			});
			const emptyBtn = findCopyBtn(emptyCard);
			assert.ok(emptyBtn && typeof emptyBtn.props.onClick === "function");
			(emptyBtn.props.onClick as () => void)();
			assert.deepEqual(written, []);
			assert.equal(toasts[0]?.type, "warning");

			// 2) Реальный код, но clipboard бросает ошибку и document отсутствует -> warning вместо ложного успеха
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {
					clipboard: {
						writeText: async () => {
							throw new Error("HTTP LAN clipboard denied");
						},
					},
				},
			});
			const prevDoc = (globalThis as Record<string, unknown>).document;
			(globalThis as Record<string, unknown>).document = undefined;
			try {
				const realCard = WhatsappInstanceConnectionCard({
					connectedPhone: null,
					deviceModel: null,
					qrDataUrl: null,
					pairingCode: "9182-3746",
					secondsLeft: 60,
					isPairingCodeMode: true,
					phoneInput: "",
					isQrLoading: false,
					openQrStep: null,
					onRefreshQr: () => {},
					onTogglePairingMode: () => {},
					onPhoneInputChange: () => {},
					onDisconnectQr: () => {},
					onToggleQrStep: () => {},
				});
				const realBtn = findCopyBtn(realCard);
				assert.ok(realBtn && typeof realBtn.props.onClick === "function");
				(realBtn.props.onClick as () => void)();
				await new Promise((r) => setTimeout(r, 20));
				assert.equal(toasts[1]?.type, "warning");
				assert.match(toasts[1]?.text ?? "", /Не удалось скопировать/);
			} finally {
				(globalThis as Record<string, unknown>).document = prevDoc;
			}
		} finally {
			unsub();
			if (origDesc) {
				Object.defineProperty(globalThis, "navigator", origDesc);
			}
		}
	});
});
