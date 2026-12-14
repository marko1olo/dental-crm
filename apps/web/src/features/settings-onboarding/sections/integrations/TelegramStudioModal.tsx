import { Check, Download, Layers, Sparkles } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteButton,
	DenteInput,
	DenteSegmented,
	DenteTextarea,
	ResponsiveModalSurface,
} from "../../../../components/ui";
import { BotMessagePreviewCard, type BotChannelType } from "./BotMessagePreviewCard";
import { CLINICAL_BOT_PRESETS, type BotPresetId } from "./botPresets";
import { downloadBotZipBundle } from "./botZipGenerator";

export interface TelegramStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialChannel?: BotChannelType | undefined;
	readonly defaultClinicName?: string | undefined;
	readonly serverWebhookUrl?: string | undefined;
}

export const TelegramStudioModal: React.FC<TelegramStudioModalProps> = ({
	isOpen,
	onClose,
	initialChannel = "telegram",
	defaultClinicName = "Клиника DENTE",
	serverWebhookUrl,
}) => {
	const [channel, setChannel] = useState<BotChannelType>(initialChannel);
	const [presetId, setPresetId] = useState<BotPresetId>("standard_clinic");
	const [clinicName, setClinicName] = useState(defaultClinicName);
	const [botUsername, setBotUsername] = useState("");
	const [welcomeText, setWelcomeText] = useState(
		CLINICAL_BOT_PRESETS.standard_clinic.welcomeText,
	);
	const [onlineBooking, setOnlineBooking] = useState(true);
	const [reminders, setReminders] = useState(true);
	const [reviews, setReviews] = useState(true);

	const activePreset = CLINICAL_BOT_PRESETS[presetId];

	const handleSelectPreset = (nextId: string) => {
		if (
			nextId === "solo_doctor" ||
			nextId === "standard_clinic" ||
			nextId === "premium" ||
			nextId === "family" ||
			nextId === "orthodontics"
		) {
			setPresetId(nextId);
			setWelcomeText(CLINICAL_BOT_PRESETS[nextId].welcomeText);
		}
	};

	const handleExportBundle = () => {
		downloadBotZipBundle({
			channel,
			clinicName,
			botToken: "",
			botUsername,
			welcomeText,
			enabledPlugins: {
				onlineBooking,
				reminders,
				reviews,
				priceFaq: true,
				adminEscalation: true,
			},
			serverWebhookUrl,
		});
		showToast("Архив конфигурации бота сохранён", "success");
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Настройка сценариев и внешнего вида бота"
			subtitle="Выберите канал, готовый сценарий диалога и проверьте предпросмотр сообщений."
			size="xl"
			testId="bot-studio-modal"
			primaryAction={{
				label: "Готово",
				onClick: onClose,
			}}
			headerActions={
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleExportBundle}
					data-testid="bot-studio-export-zip-btn"
					className="max-sm:min-h-[44px]"
					leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>Выгрузить архив бота</span>
				</DenteButton>
			}
		>
			<div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
				<div className="space-y-4 bot-modal-wizard-col">
					<div className="space-y-1.5">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Канал связи
						</span>
						<DenteSegmented
							ariaLabel="Выбор канала связи"
							value={channel}
							onChange={(val) => {
								if (
									val === "telegram" ||
									val === "whatsapp" ||
									val === "vk" ||
									val === "max"
								) {
									setChannel(val);
								}
							}}
							options={[
								{ value: "telegram", label: "Telegram" },
								{ value: "whatsapp", label: "WhatsApp" },
								{ value: "vk", label: "ВКонтакте" },
								{ value: "max", label: "MAX" },
							]}
						/>
					</div>

					<div className="space-y-1.5">
						<span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-muted)]">
							<Layers className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Сценарий клиники</span>
						</span>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{Object.values(CLINICAL_BOT_PRESETS).map((item) => {
								const selected = item.id === presetId;
								return (
									<DenteButton
										key={item.id}
										type="button"
										variant="secondary"
										multiline={true}
										onClick={() => handleSelectPreset(item.id)}
										className={[
											"h-auto min-h-[44px] w-full p-2.5 rounded-xl text-left flex-col items-start",
											selected
												? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
												: "bg-[var(--paper)]",
										].join(" ")}
									>
										<span className="block text-xs font-semibold text-[var(--ink)]">
											{item.title}
										</span>
										<span className="block text-[11px] font-normal text-[var(--ink-muted)] mt-0.5">
											{item.subtitle}
										</span>
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Название клиники в боте
							</span>
							<DenteInput
								value={clinicName}
								onChange={(e) => setClinicName(e.target.value)}
							/>
						</label>
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Имя бота (@username)
							</span>
							<DenteInput
								value={botUsername}
								placeholder="my_clinic_bot"
								onChange={(e) => setBotUsername(e.target.value)}
							/>
						</label>
					</div>

					<label className="block space-y-1">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Текст приветствия пациента</span>
						</span>
						<DenteTextarea
							rows={3}
							value={welcomeText}
							onChange={(e) => setWelcomeText(e.target.value)}
						/>
					</label>

					<div className="flex flex-wrap gap-2">
						{[
							{ key: "booking", label: "Онлайн-запись", active: onlineBooking, toggle: () => setOnlineBooking((v) => !v) },
							{ key: "reminders", label: "Напоминания о визите", active: reminders, toggle: () => setReminders((v) => !v) },
							{ key: "reviews", label: "Сбор отзывов", active: reviews, toggle: () => setReviews((v) => !v) },
						].map((opt) => (
							<DenteButton
								key={opt.key}
								type="button"
								size="sm"
								variant="secondary"
								onClick={opt.toggle}
								className={
									opt.active
										? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
										: ""
								}
								leftIcon={opt.active ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : undefined}
							>
								<span>{opt.label}</span>
							</DenteButton>
						))}
					</div>
				</div>

				<div className="space-y-3 bot-modal-simulator-col">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Как пациент увидит сообщения
					</span>
					<BotMessagePreviewCard
						preset={activePreset}
						channel={channel}
						clinicName={clinicName}
						botUsername={botUsername}
						customWelcomeText={welcomeText}
					/>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default TelegramStudioModal;
