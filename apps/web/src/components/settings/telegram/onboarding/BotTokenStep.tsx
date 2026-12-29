import React from "react";
import {
	CheckCircle2,
	ExternalLink,
	Eye,
	EyeOff,
	HelpCircle,
	Info,
	Radio,
} from "lucide-react";
import type { BotChannelType } from "../../../../features/settings-onboarding/sections/integrations/BotMessagePreviewCard";
import { DenteButton, DenteInput } from "../../../ui";
import type { BotTokenStepProps } from "./types";

const CHANNEL_LABELS: Record<BotChannelType, string> = {
	telegram: "Telegram",
	vk: "VK",
	whatsapp: "WhatsApp",
	max: "MAX Мессенджер",
};

export function BotTokenStep({
	activeChannel,
	onSelectChannel,
	botTokenInput,
	onBotTokenChange,
	showToken,
	onToggleShowToken,
	connectionStatus,
	statusMessage,
	onVerifyConnection,
	tokenInputId,
	configsLoadError,
	onRetryLoadConfigs,
}: BotTokenStepProps) {
	return (
		<div className="bot-wizard-step-pane">
			<div className="bot-pane-header">
				<span className="bot-step-chip">Шаг 1 из 4</span>
				<h3 className="bot-pane-title">Выберите канал автоматизации клиники</h3>
				<p className="bot-pane-subtitle">
					Подключите бота по инструкции. Выберите мессенджер, в котором общаются ваши пациенты:
				</p>
			</div>

			{configsLoadError && (
				<div
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2 text-xs text-[var(--ink)]"
					role="alert"
					data-testid="bot-configs-load-error"
				>
					<span>{configsLoadError}</span>
					{onRetryLoadConfigs && (
						<DenteButton type="button" variant="secondary" size="sm" onClick={onRetryLoadConfigs}>
							<span>Повторить</span>
						</DenteButton>
					)}
				</div>
			)}

			{/* 4 Channel Selector Cards */}
			<div className="bot-channels-grid">
				{[
					{
						id: "telegram" as BotChannelType,
						name: "Telegram Bot",
						badge: "Самый популярный",
						color: "#0284c7",
						desc: "Быстрый старт, WebApp запись, голосовые сообщения и кнопки.",
					},
					{
						id: "vk" as BotChannelType,
						name: "ВКонтакте Сообщество",
						badge: "В личке группы",
						color: "#0077ff",
						desc: "Автоответы в сообщениях группы клиники VK, запись и напоминания.",
					},
					{
						id: "whatsapp" as BotChannelType,
						name: "WhatsApp Business",
						badge: "Высокая доходимость",
						color: "#25d366",
						desc: "Официальный бизнес-канал, прямой диалог с пациентами.",
					},
					{
						id: "max" as BotChannelType,
						name: "MAX Мессенджер",
						badge: "Новый канал",
						color: "#7c3aed",
						desc: "Официальный канал MAX для записи пациентов, напоминаний и ответов клиники.",
					},
				].map((ch) => {
					const isSelected = activeChannel === ch.id;
					return (
						<DenteButton
							key={ch.id}
							type="button"
							variant={isSelected ? "secondary" : "ghost"}
							onClick={() => onSelectChannel(ch.id)}
							className={`bot-channel-card !h-auto flex-col items-stretch text-left whitespace-normal ${isSelected ? "selected" : ""}`}
							style={{
								borderColor: isSelected ? ch.color : undefined,
							}}
						>
							<div className="bot-channel-card-head">
								<span
									className="bot-channel-badge"
									style={{
										background: isSelected ? ch.color : undefined,
										color: isSelected ? "#ffffff" : undefined,
									}}
								>
									{ch.badge}
								</span>
								{isSelected && <CheckCircle2 size={16} style={{ color: ch.color }} />}
							</div>
							<h4 className="bot-channel-name">{ch.name}</h4>
							<p className="bot-channel-desc">{ch.desc}</p>
						</DenteButton>
					);
				})}
			</div>

			{/* Channel Specific 2-Step Visual Instructions */}
			<div className="bot-channel-guide-card">
				<h4 className="bot-guide-title">
					Инструкция подключения для {CHANNEL_LABELS[activeChannel] ?? activeChannel}
				</h4>

				{activeChannel === "telegram" && (
					<div className="bot-guide-steps-list">
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">1</div>
							<div className="bot-guide-row-content">
								<strong>Создайте бота в Telegram</strong>
								<p>
									Перейдите в официальный бот <code className="tg-code">@BotFather</code> и
									отправьте команду <code className="tg-code">/newbot</code>. Укажите название клиники.
								</p>
								<a
									href="https://t.me/BotFather"
									target="_blank"
									rel="noreferrer noopener"
									className="bot-external-link-btn"
								>
									<span>Открыть @BotFather в Telegram</span>
									<ExternalLink size={13} />
								</a>
							</div>
						</div>

						<div className="bot-guide-step-row">
							<div className="bot-guide-num">2</div>
							<div className="bot-guide-row-content">
								<strong>Скопируйте ключ бота и вставьте ниже</strong>
								<p>
									@BotFather пришлёт ключ вида <code className="tg-code">7123456789:AAH1bK_x77eM4…</code>.
									Вставьте его в поле ниже для подключения.
								</p>
							</div>
						</div>
					</div>
				)}

				{activeChannel === "vk" && (
					<div className="bot-guide-steps-list">
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">1</div>
							<div className="bot-guide-row-content">
								<strong>Откройте настройки сообщества ВКонтакте</strong>
								<p>
									Зайдите в управление вашей группой: <em>Управление → Настройки → Работа с API</em>.
								</p>
							</div>
						</div>
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">2</div>
							<div className="bot-guide-row-content">
								<strong>Создайте ключ доступа сообщества</strong>
								<p>
									Нажмите «Создать ключ», отметьте галочку <em>«Сообщения сообщества»</em> и скопируйте полученный ключ доступа в поле ниже.
								</p>
							</div>
						</div>
					</div>
				)}

				{activeChannel === "whatsapp" && (
					<div className="bot-guide-steps-list">
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">1</div>
							<div className="bot-guide-row-content">
								<strong>Авторизуйтесь в WhatsApp Business / Meta</strong>
								<p>
									Откройте настройки бизнес-аккаунта WhatsApp или подключите рабочий номер клиники.
								</p>
							</div>
						</div>
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">2</div>
							<div className="bot-guide-row-content">
								<strong>Вставьте постоянный ключ подключения</strong>
								<p>
									Скопируйте ключ с правом отправки сообщений из настроек бизнес-аккаунта.
								</p>
							</div>
						</div>
					</div>
				)}

				{activeChannel === "max" && (
					<div className="bot-guide-steps-list">
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">1</div>
							<div className="bot-guide-row-content">
								<strong>Откройте настройки канала MAX Мессенджер</strong>
								<p>
									Создайте или выберите бота клиники в кабинете мессенджера MAX.
								</p>
							</div>
						</div>
						<div className="bot-guide-step-row">
							<div className="bot-guide-num">2</div>
							<div className="bot-guide-row-content">
								<strong>Скопируйте ключ подключения и вставьте ниже</strong>
								<p>Вставьте полученный ключ доступа бота в поле ниже для проверки и запуска.</p>
							</div>
						</div>
					</div>
				)}

				{/* Token Input Row */}
				<div className="bot-token-box">
					<label htmlFor={tokenInputId} className="bot-field-label">
						Ключ подключения ({CHANNEL_LABELS[activeChannel] ?? activeChannel}):
					</label>
					<div className="bot-token-input-row">
						<div className="flex-1 min-w-0">
							<DenteInput
								id={tokenInputId}
								type={showToken ? "text" : "password"}
								placeholder={
									activeChannel === "telegram"
										? "7123456789:AAH1bK_x77eM4-pQ9…"
										: activeChannel === "vk"
											? "vk1.a.w9r08qL765…"
											: "Вставьте ключ подключения"
								}
								value={botTokenInput}
								onChange={(e) => onBotTokenChange(e.target.value)}
								className="font-mono text-xs"
								autoComplete="off"
								spellCheck="false"
								rightSlot={
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={onToggleShowToken}
										className="!h-7 !min-h-0 !px-1.5"
										title={showToken ? "Скрыть" : "Показать"}
										aria-label={showToken ? "Скрыть" : "Показать"}
									>
										{showToken ? <EyeOff size={15} /> : <Eye size={15} />}
									</DenteButton>
								}
							/>
						</div>
						<DenteButton
							type="button"
							variant="primary"
							onClick={onVerifyConnection}
							aria-busy={connectionStatus === "verifying"}
							className="bot-verify-btn"
							leftIcon={connectionStatus === "verifying" ? <Radio size={14} className="animate-pulse" /> : <CheckCircle2 size={14} />}
						>
							<span>{connectionStatus === "verifying" ? "Проверяем" : "Проверить ключ"}</span>
						</DenteButton>
					</div>

					{/* Status Feedback */}
					<div className={`bot-status-alert status-${connectionStatus}`}>
						{connectionStatus === "connected" && <CheckCircle2 size={16} className="text-emerald-500" />}
						{connectionStatus === "verifying" && <Radio size={16} className="text-[var(--warning)] animate-pulse" />}
						{connectionStatus === "error" && <HelpCircle size={16} className="text-rose-500" />}
						{connectionStatus === "idle" && <Info size={16} className="text-slate-400" />}
						<span>{statusMessage}</span>
					</div>
				</div>
			</div>
		</div>
	);
}
