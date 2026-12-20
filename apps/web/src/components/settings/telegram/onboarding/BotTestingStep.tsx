import React from "react";
import {
	Activity,
	AlertTriangle,
	Download,
	Play,
	Radio,
	Sparkles,
} from "lucide-react";
import { DenteBadge, DenteButton, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui";
import type { BotTestingStepProps } from "./types";

const CHANNEL_LABELS: Record<string, string> = {
	telegram: "Telegram",
	vk: "VK",
	whatsapp: "WhatsApp",
	max: "MAX",
};

type LeadRow = BotTestingStepProps["liveLeads"][number];

const LEAD_COLUMNS: readonly DenteVirtualColumn<LeadRow>[] = [
	{
		key: "patient",
		header: "Пациент",
		render: (lead) => (
			<div>
				<div className="font-semibold text-xs text-[var(--ink)]">{lead.patientName}</div>
				<div className="text-xs text-[var(--muted)] font-mono">{lead.phone}</div>
			</div>
		),
	},
	{
		key: "action",
		header: "Событие",
		render: (lead) => <span className="text-xs text-[var(--ink)]">{lead.action}</span>,
	},
	{
		key: "detail",
		header: "Детализация",
		render: (lead) => <span className="text-xs text-[var(--muted)]">{lead.detail}</span>,
	},
	{
		key: "status",
		header: "Статус",
		render: (lead) => (
			<DenteBadge
				tone={lead.status === "booked" ? "success" : lead.status === "escalated" ? "warning" : "info"}
			>
				{lead.statusLabel}
			</DenteBadge>
		),
	},
	{
		key: "time",
		header: "Время",
		render: (lead) => <span className="text-xs text-[var(--muted)] whitespace-nowrap font-mono">{lead.time}</span>,
	},
];

export function BotTestingStep({
	isBotRunningLive,
	isLaunching,
	activeChannel,
	botUsername,
	liveNotice,
	clinicAddress,
	clinicPhone,
	onLaunchLiveBot,
	onDownloadZip,
	pluginBooking,
	pluginReminders,
	pluginReviews,
	pluginPriceFaq,
	pluginAdminChat,
	liveLeads,
}: BotTestingStepProps) {
	const missingContactFields: string[] = [];
	if (!clinicAddress.trim()) missingContactFields.push("адрес");
	if (!clinicPhone.trim()) missingContactFields.push("телефон");

	return (
		<div className="bot-wizard-step-pane">
			<div className="bot-pane-header">
				<span className="bot-step-chip">Шаг 4 из 4</span>
				<h3 className="bot-pane-title">Запуск бота и управление лидами</h3>
				<p className="bot-pane-subtitle">
					Бот полностью сконфигурирован. Запустите его на защищённом сервере DENTE либо скачайте архив с исходным кодом:
				</p>
			</div>

			{/* Launch Control Panel Card */}
			<div className="bot-launch-control-card">
				<div className="bot-launch-head">
					<div className="flex items-center gap-3">
						<div className={`bot-live-pulse-badge ${isBotRunningLive ? "online" : "ready"}`}>
							<span className="bot-pulse-dot" />
							<span className="font-semibold text-xs">
								{isBotRunningLive ? "Бот активен и слушает вебхук 24/7" : "Готов к запуску"}
							</span>
						</div>
						<span className="text-xs text-[var(--muted)]">
							Канал: <strong>{CHANNEL_LABELS[activeChannel] ?? activeChannel}</strong> ({botUsername})
						</span>
					</div>

					<div className="bot-launch-buttons-row">
						<DenteButton
							type="button"
							variant="primary"
							onClick={onLaunchLiveBot}
							loading={isLaunching}
							leftIcon={
								isLaunching
									? <Radio className="w-4 h-4 animate-pulse shrink-0" aria-hidden="true" />
									: <Play className="w-4 h-4 shrink-0" aria-hidden="true" />
							}
						>
							<span>
								{isLaunching
									? "Подключение..."
									: isBotRunningLive
										? "Бот запущен (перезапустить)"
										: "Запустить бота в облаке DENTE"}
							</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							onClick={onDownloadZip}
							leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
							title="Скачать полный архив с исходным кодом Node.js, Python и конфигами"
						>
							<span>Скачать исходники бота (ZIP)</span>
						</DenteButton>
					</div>
				</div>

				{missingContactFields.length > 0 && (
					<div
						className="flex items-start gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--ink)]"
						role="status"
						data-testid="bot-export-missing-contacts-warning"
					>
						<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
						<span>
							Перед скачиванием архива не заполнены {missingContactFields.join(" и ")} клиники —
							укажите их в настройках профиля или на шаге 2, иначе поля в файле конфигурации останутся пустыми.
						</span>
					</div>
				)}

				{liveNotice && (
					<div className="bot-live-notice-alert" role="status">
						<Sparkles className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
						<span>{liveNotice}</span>
					</div>
				)}

				{/* Feature Summary Checklist */}
				<div className="bot-launch-features-summary">
					<span className="text-xs font-semibold text-[var(--ink)]">
						Активные модули в боте:
					</span>
					<div className="bot-summary-tags-row">
						{pluginBooking && <span className="bot-summary-tag">Онлайн-запись 24/7</span>}
						{pluginReminders && <span className="bot-summary-tag">Напоминания 24ч и 2ч</span>}
						{pluginReviews && <span className="bot-summary-tag">Отзывы Яндекс и 2ГИС</span>}
						{pluginPriceFaq && <span className="bot-summary-tag">Прейскурант и FAQ</span>}
						{pluginAdminChat && <span className="bot-summary-tag">Связь с регистратурой</span>}
					</div>
				</div>
			</div>

			{/* Leads & Messages Live Log Section */}
			<div className="bot-leads-log-card">
				<div className="bot-leads-head">
					<div className="flex items-center gap-2">
						<Activity className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
						<h4 className="font-semibold text-sm text-[var(--ink)]">
							Журнал диалогов и лидов от бота
						</h4>
					</div>
					<span className="text-xs text-[var(--muted)] font-mono">
						Синхронизация: <strong className="text-[var(--ok-fg)]">Live</strong> (задержка 0.2с)
					</span>
				</div>

				<DenteVirtualTable
					rows={liveLeads}
					columns={LEAD_COLUMNS}
					getRowKey={(lead) => lead.id}
					rowHeightPx={56}
					containerHeightPx={340}
					ariaLabel="Журнал диалогов и лидов от бота"
					renderMobileCard={(lead) => (
						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1 text-xs">
							<div className="flex items-center justify-between gap-2">
								<span className="font-semibold text-[var(--ink)]">{lead.patientName}</span>
								<DenteBadge tone={lead.status === "booked" ? "success" : "info"}>{lead.statusLabel}</DenteBadge>
							</div>
							<div className="text-[var(--ink)]">{lead.action}</div>
							<div className="flex items-center justify-between text-[var(--muted)]">
								<span>{lead.detail}</span>
								<span className="font-mono">{lead.time}</span>
							</div>
						</div>
					)}
				/>
			</div>
		</div>
	);
}
