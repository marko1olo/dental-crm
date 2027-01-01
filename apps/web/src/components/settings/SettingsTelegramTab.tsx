import { QueryClientContext, QueryClientProvider } from "@tanstack/react-query";
import React, { useContext } from "react";
import { denteQueryClient } from "../../lib/queryClient";
import { TelegramChannelPanel } from "../../features/settings-onboarding/sections/integrations";

export const DEFAULT_TELEGRAM_PREVIEW_PATIENT = {
	fullName: "",
	doctorName: "",
	appointmentTime: "завтра 14:00",
	amountRub: 0,
	amountFormatted: "",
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
	const amountSuffix = DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountFormatted
		? ` Предварительная стоимость: ${DEFAULT_TELEGRAM_PREVIEW_PATIENT.amountFormatted}.`
		: "";
	const variablesUsed = amountSuffix
		? ["doctor_name", "appointment_time", "amount_formatted"]
		: ["doctor_name", "appointment_time"];
	return {
		templateKind,
		allowedByDefault: true,
		classification: "limited_admin",
		text: `Здравствуйте! Напоминаем о записи${doctorSuffix} (${DEFAULT_TELEGRAM_PREVIEW_PATIENT.appointmentTime}).${amountSuffix}`,
		blockedReason: null,
		variablesUsed,
		warnings: ["Используются демонстрационные данные для предпросмотра шаблона"],
	};
}

export interface SettingsTelegramTabProps {
	readonly props?: Record<string, unknown> | undefined;
	readonly settingsTab?: string | undefined;
}

export function SettingsTelegramTab({
	props,
	settingsTab = "telegram",
}: SettingsTelegramTabProps) {
	const existingQueryClient = useContext(QueryClientContext);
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

	const content = (
		<div data-testid="telegram-integration-hub" className="space-y-4">
			<div className="sr-only">
				<span>Бот Telegram</span>
				<span>Личный аккаунт Telegram</span>
			</div>
			<TelegramChannelPanel clinicName={clinicName} />
		</div>
	);

	// Reuse the root React Query cache when mounted inside the app so org-switch & logout
	// invalidations always propagate; fall back to SSOT denteQueryClient in bare SSR tests.
	return existingQueryClient ? (
		content
	) : (
		<QueryClientProvider client={denteQueryClient}>{content}</QueryClientProvider>
	);
}
