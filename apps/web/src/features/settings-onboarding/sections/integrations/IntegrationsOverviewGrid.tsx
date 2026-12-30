import { CheckCircle2, ChevronDown, Globe, MessageCircle, RefreshCw, Send, Smartphone } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { DenteBadge, DenteButton, DenteStatusBanner } from "../../../../components/ui";
import {
	ConnectionTesterCard,
	type CanonicalTesterTarget,
} from "../../shared";
import {
	fetchMessengersOverview,
	type ChannelId,
	type ChannelOverviewEntry,
} from "./integrationsApi";

export interface IntegrationsOverviewGridProps {
	readonly activeChannel: ChannelId | "cadence" | "templates";
	readonly onSelectChannel: (channel: ChannelId) => void;
	readonly channelSwitcher?: React.ReactNode | undefined;
	readonly hideHeaderBarOnMobile?: boolean | undefined;
}

const DEFAULT_CHANNELS: readonly ChannelOverviewEntry[] = [
	{ id: "telegram", label: "Telegram", configured: false, connected: false, summary: "Бот клиники и рассылка записей" },
	{ id: "whatsapp", label: "WhatsApp", configured: false, connected: false, summary: "Деловая переписка и напоминания" },
	{ id: "vk", label: "ВКонтакте", configured: false, connected: false, summary: "Сообщения из сообщества клиники" },
	{ id: "max", label: "MAX", configured: false, connected: false, summary: "Российский деловой мессенджер" },
	{ id: "sms", label: "SMS-шлюз", configured: false, connected: false, summary: "Резервная доставка кодов и визитов" },
];

function renderChannelIcon(id: ChannelId): React.ReactNode {
	if (id === "telegram") return <Send className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />;
	if (id === "whatsapp") return <MessageCircle className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />;
	if (id === "sms") return <Smartphone className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />;
	return <Globe className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />;
}

export const IntegrationsOverviewGrid: React.FC<IntegrationsOverviewGridProps> = ({
	activeChannel,
	onSelectChannel,
	channelSwitcher,
	hideHeaderBarOnMobile = false,
}) => {
	const [channels, setChannels] = useState<readonly ChannelOverviewEntry[]>(DEFAULT_CHANNELS);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [isExpanded, setIsExpanded] = useState(false);

	const loadOverview = useCallback(async () => {
		setLoading(true);
		setErrorText(null);
		try {
			const data = await fetchMessengersOverview();
			if (data.length > 0) {
				setChannels(data);
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось получить статус каналов связи";
			setErrorText(msg);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadOverview();
	}, [loadOverview]);

	const handleRefreshClick = async () => {
		await loadOverview();
		showToast("Статусы каналов связи обновлены", "info");
	};

	const target: CanonicalTesterTarget = "messengers";

	const configuredCount = channels.filter((c) => c.configured || c.connected).length;

	return (
		<div
			className={
				hideHeaderBarOnMobile && !errorText && !isExpanded
					? "hidden sm:block space-y-2"
					: "space-y-2"
			}
			data-testid="integrations-overview-grid"
		>
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-2 py-1.5">
				<div
					className={[
						"flex-wrap items-center justify-between gap-1.5",
						hideHeaderBarOnMobile ? "hidden sm:flex" : "flex",
					].join(" ")}
				>
					{channelSwitcher ? (
						<div className="flex-1 min-w-0">{channelSwitcher}</div>
					) : (
						<div className="flex items-center gap-2 min-w-0">
							<span className="text-xs sm:text-sm font-semibold text-[var(--ink)] truncate">
								Каналы связи с пациентами
							</span>
						</div>
					)}
					<div className="flex items-center gap-1 shrink-0">
						<DenteBadge
							tone={configuredCount > 0 ? "success" : "neutral"}
							className="dark:text-[var(--ink)]"
						>
							Каналов: {configuredCount} из {channels.length}
						</DenteBadge>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void handleRefreshClick()}
							loading={loading}
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Обновить</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setIsExpanded((prev) => !prev)}
							aria-expanded={isExpanded}
							className="max-sm:min-h-[44px]"
							rightIcon={<ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${isExpanded ? "rotate-180" : ""}`} aria-hidden="true" />}
						>
							<span>{isExpanded ? "Свернуть" : "Обзор"}</span>
						</DenteButton>
					</div>
				</div>

				{errorText ? (
					<div className={hideHeaderBarOnMobile ? "sm:mt-2" : "mt-2"}>
						<DenteStatusBanner
							tone="warning"
							message="Статус каналов временно недоступен"
							detail={errorText}
							actionLabel="Повторить"
							onAction={() => void loadOverview()}
						/>
					</div>
				) : null}

				<div className={isExpanded ? "space-y-3 pt-2.5 mt-2 border-t border-[var(--line)]" : "hidden"}>
					<div className="dente-channel-grid">
						{channels.map((ch) => {
							const isActive = activeChannel === ch.id;
							return (
								<DenteButton
									key={ch.id}
									type="button"
									variant="secondary"
									multiline={true}
									onClick={() => onSelectChannel(ch.id)}
									data-testid={`channel-overview-tile-${ch.id}`}
									className={[
										"dente-channel-tile h-auto w-full text-left",
										isActive ? "dente-channel-tile--active" : "",
									].join(" ")}
								>
									<span className="flex items-center justify-between gap-2 w-full">
										<span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
											{renderChannelIcon(ch.id)}
											<span>{ch.label}</span>
										</span>
										<DenteBadge tone={ch.connected ? "success" : ch.configured ? "warning" : "neutral"}>
											{ch.connected ? (
												<CheckCircle2 className="w-3 h-3 mr-1 shrink-0" aria-hidden="true" />
											) : null}
											{ch.connected ? "Активен" : ch.configured ? "Требует проверки" : "Не настроен"}
										</DenteBadge>
									</span>
									<span className="block mt-1.5 text-xs font-normal text-[var(--ink-muted)] line-clamp-2">
										{ch.summary || "Нажмите для настройки подключения"}
									</span>
								</DenteButton>
							);
						})}
					</div>

					<ConnectionTesterCard target={target} compact />
				</div>
			</div>
		</div>
	);
};
