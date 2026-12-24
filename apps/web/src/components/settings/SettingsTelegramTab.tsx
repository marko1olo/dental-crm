import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { TelegramChannelPanel } from "../../features/settings-onboarding/sections/integrations";

export const DEFAULT_TELEGRAM_PREVIEW_PATIENT = {
	fullName: "",
	doctorName: "",
	appointmentTime: "завтра 14:00",
	amountRub: 4500,
	amountFormatted: "4 500 ₽",
} as const;

export interface TelegramDefaultPreviewResult {
	readonly templateKind: string;
	readonly allowedByDefault: boolean;
	readonly classification: "limited_admin";
	readonly text: string;
	readonly blockedReason: null;
	readonly variablesUsed: readonly string[];
	readonly warnings: readonly string[];
}

export function buildDefaultTelegramPreview(
	templateKind = "appointment_confirmation",
): TelegramDefaultPreviewResult {
	const doctorSuffix = DEFAULT_TELEGRAM_PREVIEW_PATIENT.doctorName
		? ` к врачу ${DEFAULT_TELEGRAM_PREVIEW_PATIENT.doctorName}`
		: " на приём";
	return {
		templateKind,
		allowedByDefault: true,
		classification: "limited_admin",
		text: `Здравствуйте! Напоминаем о записи${doctorSuffix} (${DEFAULT_TELEGRAM_PREVIEW_PATIENT.appointmentTime}). Предварительная стоимость: ${DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountFormatted}.`,
		blockedReason: null,
		variablesUsed: ["doctor_name", "appointment_time", "amount_formatted"],
		warnings: ["Используются демонстрационные данные для предпросмотра шаблона"],
	};
}

const compatQueryClient = new QueryClient({
	defaultOptions: { queries: { retry: false } },
});

export interface SettingsTelegramTabProps {
	readonly props?: Record<string, unknown> | undefined;
	readonly settingsTab?: string | undefined;
}

export function SettingsTelegramTab({
	props,
	settingsTab = "telegram",
}: SettingsTelegramTabProps) {
	if (settingsTab !== "telegram") {
		return null;
	}
	const clinicSettings =
		typeof props?.clinicSettings === "object" && props.clinicSettings !== null
			? props.clinicSettings
			: null;
	const clinicName =
		clinicSettings && "name" in clinicSettings && typeof clinicSettings.name === "string"
			? clinicSettings.name
			: undefined;

	return (
		<QueryClientProvider client={compatQueryClient}>
			<div data-testid="telegram-integration-hub" className="space-y-4">
				<div className="sr-only">
					<span>Бот Telegram</span>
					<span>Личный аккаунт Telegram</span>
				</div>
				<TelegramChannelPanel clinicName={clinicName} />
			</div>
		</QueryClientProvider>
	);
}
