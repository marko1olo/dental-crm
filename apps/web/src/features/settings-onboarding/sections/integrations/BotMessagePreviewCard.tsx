import { Calendar, CheckCircle2, MapPin, MessageSquare, Stethoscope, User } from "lucide-react";
import React, { useState } from "react";
import { DenteBadge, DenteButton, DenteSegmented } from "../../../../components/ui";
import type { BotPreset } from "./botPresets";

export type BotChannelType = "telegram" | "vk" | "whatsapp" | "max";

export interface BotMessagePreviewCardProps {
	readonly preset: BotPreset;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly samplePatientName?: string | undefined;
	readonly sampleDoctorName?: string | undefined;
	readonly sampleTime?: string | undefined;
	readonly botDisplayName?: string | undefined;
	readonly botUsername?: string | undefined;
	readonly customWelcomeText?: string | undefined;
	readonly customReminderText?: string | undefined;
	readonly customReviewText?: string | undefined;
	readonly channel?: BotChannelType | undefined;
	readonly onButtonClick?: ((action: string) => void) | undefined;
}

const CHANNEL_NAMES: Readonly<Record<BotChannelType, string>> = {
	telegram: "Telegram",
	vk: "ВКонтакте",
	whatsapp: "WhatsApp",
	max: "MAX Мессенджер",
};

function renderPreviewButtonIcon(iconName: string): React.ReactNode {
	if (iconName === "calendar") return <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
	if (iconName === "doctors") return <Stethoscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
	if (iconName === "map") return <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
	return <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

export const BotMessagePreviewCard: React.FC<BotMessagePreviewCardProps> = ({
	preset,
	clinicName = "Ваша клиника",
	clinicAddress = "",
	samplePatientName,
	sampleDoctorName,
	sampleTime,
	botDisplayName,
	botUsername,
	customWelcomeText,
	customReminderText,
	customReviewText,
	channel = "telegram",
	onButtonClick,
}) => {
	const [scenario, setScenario] = useState<"welcome" | "reminder" | "review">("welcome");

	const resolvedClinicName = clinicName.trim() || "Ваша клиника";
	const resolvedPatientName = samplePatientName?.trim() || "[имя пациента]";
	const resolvedDoctorName = sampleDoctorName?.trim() || "[ФИО врача]";
	const resolvedTime = sampleTime?.trim() || "[время]";
	const resolvedAddress = clinicAddress.trim() || "[адрес клиники]";

	const replacePlaceholders = (text: string) =>
		text
			.replace(/\{clinic_name\}/g, resolvedClinicName)
			.replace(/\{patient_name\}/g, resolvedPatientName)
			.replace(/\{doctor_name\}/g, resolvedDoctorName)
			.replace(/\{time\}/g, resolvedTime)
			.replace(/\{address\}/g, resolvedAddress);

	const rawText =
		scenario === "welcome"
			? customWelcomeText ?? preset.welcomeText
			: scenario === "reminder"
				? customReminderText ?? preset.reminder24hText
				: customReviewText ?? preset.reviewText;

	const headerTitle = botDisplayName || preset.botDisplayName;

	return (
		<div className="dente-bot-preview-frame" data-testid="bot-message-preview-card">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-8 h-8 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
						<User className="w-4 h-4" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<span className="text-sm font-semibold text-[var(--ink)] truncate">
								{headerTitle}
							</span>
							<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						</div>
						<div className="text-xs text-[var(--ink-muted)] truncate">
							{botUsername ? `@${botUsername.replace(/^@/, "")}` : CHANNEL_NAMES[channel]}
						</div>
					</div>
				</div>
				<DenteBadge tone="neutral">{CHANNEL_NAMES[channel]}</DenteBadge>
			</div>

			<DenteSegmented
				size="sm"
				ariaLabel="Сценарий сообщения"
				value={scenario}
				onChange={(val) => {
					if (val === "welcome" || val === "reminder" || val === "review") {
						setScenario(val);
					}
				}}
				options={[
					{ value: "welcome", label: "Приветствие" },
					{ value: "reminder", label: "Напоминание" },
					{ value: "review", label: "Отзыв" },
				]}
			/>

			<div className="dente-bot-preview-bubble">{replacePlaceholders(rawText)}</div>

			{scenario === "welcome" ? (
				<div className="grid grid-cols-1 gap-1.5">
					{preset.buttons.map((btn) => (
						<DenteButton
							key={btn.label}
							type="button"
							variant="secondary"
							size="sm"
							multiline={true}
							onClick={() => onButtonClick?.(btn.action)}
							className="dente-bot-preview-action h-auto min-h-[36px] py-1.5 hover:border-[var(--primary)]"
							leftIcon={renderPreviewButtonIcon(btn.icon)}
						>
							{btn.label}
						</DenteButton>
					))}
				</div>
			) : null}
		</div>
	);
};

export const TelegramPhoneSimulator = BotMessagePreviewCard;
export default BotMessagePreviewCard;
