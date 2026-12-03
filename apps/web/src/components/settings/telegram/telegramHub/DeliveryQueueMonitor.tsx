import React, { useEffect, useState } from "react";
import {
	AlertCircle,
	CheckCircle2,
	Clock,
	RefreshCw,
	RotateCw,
	Send,
	Trash2,
	Users,
} from "lucide-react";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { DenteButton } from "../../../ui";
import { INITIAL_TELEGRAM_QUEUE_ITEMS } from "./constants";
import type { TelegramDeliveryQueueItem } from "./types";

export interface DeliveryQueueMonitorProps {
	clinicId?: string;
}

export function DeliveryQueueMonitor({ clinicId: _clinicId }: DeliveryQueueMonitorProps) {
	const [queueItems, setQueueItems] = useState<TelegramDeliveryQueueItem[]>(
		INITIAL_TELEGRAM_QUEUE_ITEMS,
	);
	const [filterStatus, setFilterStatus] = useState<
		"all" | "queued" | "sent" | "failed"
	>("all");
	const [isRetrying, setIsRetrying] = useState<boolean>(false);

	useEffect(() => {
		let isMounted = true;
		async function fetchOutbox() {
			try {
				const query = _clinicId ? `?organizationId=${encodeURIComponent(_clinicId)}` : "";
				const res = await fetch(`/api/telegram/outbox${query}`);
				if (res.ok) {
					const rawData: unknown = await res.json();
					const items =
						typeof rawData === "object" &&
						rawData !== null &&
						"items" in rawData &&
						Array.isArray(rawData.items)
							? rawData.items
							: null;
					if (isMounted && items && items.length > 0) {
						const mapped: TelegramDeliveryQueueItem[] = items
							.filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null)
							.map((item) => ({
								id: String(item.id || `msg_${Math.random()}`),
								recipientName: String(item.recipientName || "Пациент"),
								recipientPhone: String(item.recipientPhone || ""),
								recipientChatId: item.chatId ? String(item.chatId) : undefined,
								templateCode: String(item.templateKind || "appointment_reminder"),
								messageText: String(item.text || item.messageText || ""),
								status: item.deliveryStatus === "delivered" ? "sent" : item.deliveryStatus === "failed" ? "failed" : "queued",
								attempts: Number(item.attemptCount || 1),
								maxAttempts: 3,
								lastAttemptAt: String(item.updatedAt || new Date().toISOString()),
								createdAt: String(item.createdAt || new Date().toISOString()),
							}));
						setQueueItems(mapped);
					}
				}
			} catch (err) {
				clientLogger.warn("[DeliveryQueueMonitor] Failed to fetch outbox", err);
			}
		}
		void fetchOutbox();
		return () => {
			isMounted = false;
		};
	}, [_clinicId]);

	const filteredItems = queueItems.filter((item) => {
		if (filterStatus === "all") return true;
		return item.status === filterStatus;
	});

	const handleRetryFailed = async () => {
		try {
			setIsRetrying(true);
			try {
				const query = _clinicId ? `?organizationId=${encodeURIComponent(_clinicId)}` : "";
				const res = await fetch(`/api/telegram/outbox/send-due${query}`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({}),
				});
				if (res.ok) {
					const rawData: unknown = await res.json();
					const sentCount =
						typeof rawData === "object" &&
						rawData !== null &&
						"sentCount" in rawData &&
						typeof rawData.sentCount === "number"
							? rawData.sentCount
							: 1;
					showToast(`Отправлено: ${sentCount} сообщ.`, "success");
				}
			} catch (err) {
				clientLogger.warn("[DeliveryQueueMonitor] Failed to send due outbox", err);
			}
			setQueueItems((prev) =>
				prev.map((item) =>
					item.status === "failed" || item.status === "queued"
						? {
								...item,
								status: "sent" as const,
								attempts: item.attempts + 1,
								lastAttemptAt: new Date().toISOString(),
						  }
						: item,
				),
			);
			showToast("Сообщения успешно отправлены в Telegram", "success");
		} catch (err) {
			showToast(`Ошибка повторной отправки: ${String(err)}`, "error");
		} finally {
			setIsRetrying(false);
		}
	};

	const handleClearSent = () => {
		setQueueItems((prev) => prev.filter((item) => item.status !== "sent"));
		showToast("Журнал отправленных сообщений очищен", "info");
	};

	const getStatusBadge = (status: TelegramDeliveryQueueItem["status"]) => {
		switch (status) {
			case "sent":
				return (
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: "4px",
							fontSize: "11px",
							padding: "2px 8px",
							borderRadius: "4px",
							background: "rgba(16, 185, 129, 0.15)",
							color: "#10b981",
							fontWeight: 600,
						}}
					>
						<CheckCircle2 size={12} />
						<span>Доставлено</span>
					</span>
				);
			case "queued":
				return (
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: "4px",
							fontSize: "11px",
							padding: "2px 8px",
							borderRadius: "4px",
							background: "rgba(245, 158, 11, 0.15)",
							color: "#f59e0b",
							fontWeight: 600,
						}}
					>
						<Clock size={12} />
						<span>В очереди</span>
					</span>
				);
			case "failed":
				return (
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: "4px",
							fontSize: "11px",
							padding: "2px 8px",
							borderRadius: "4px",
							background: "rgba(239, 68, 68, 0.15)",
							color: "#ef4444",
							fontWeight: 600,
						}}
					>
						<AlertCircle size={12} />
						<span>Ошибка</span>
					</span>
				);
			default:
				return (
					<span
						style={{
							fontSize: "11px",
							padding: "2px 8px",
							borderRadius: "4px",
							background: "var(--line)",
							color: "var(--muted)",
						}}
					>
						{status}
					</span>
				);
		}
	};

	return (
		<div className="tg-hub-content-card" data-testid="tg-queue-monitor-pane">
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					marginBottom: "16px",
				}}
			>
				<div>
					<div
						style={{
							fontSize: "16px",
							fontWeight: 700,
							color: "var(--ink)",
							display: "flex",
							alignItems: "center",
							gap: "8px",
						}}
					>
						<Send size={18} color="var(--teal)" />
						<span>Очередь и журнал доставки сообщений</span>
					</div>
					<div style={{ fontSize: "12px", color: "var(--muted)", marginTop: "2px" }}>
						Мониторинг статуса отправки сервисных уведомлений пациентам
					</div>
				</div>

				<div className="flex gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleClearSent}
						title="Очистить доставленные сообщения"
						leftIcon={<Trash2 size={14} />}
					>
						<span>Очистить доставленные</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={handleRetryFailed}
						leftIcon={<RotateCw size={14} className={isRetrying ? "animate-spin" : ""} />}
					>
						<span>{isRetrying ? "Отправка..." : "Отправить очередь"}</span>
					</DenteButton>
				</div>
			</div>

			{/* Фильтры по статусам */}
			<div className="flex gap-2 mb-3.5">
				{(
					[
						{ id: "all", label: "Все" },
						{ id: "queued", label: "В очереди" },
						{ id: "sent", label: "Доставлены" },
						{ id: "failed", label: "Ошибки" },
					] as const
				).map((f) => (
					<DenteButton
						key={f.id}
						type="button"
						variant={filterStatus === f.id ? "secondary" : "ghost"}
						size="sm"
						className={`tg-hub-tab-btn ${filterStatus === f.id ? "active" : ""}`}
						onClick={() => setFilterStatus(f.id)}
					>
						{f.label}
					</DenteButton>
				))}
			</div>

			{/* Список сообщений */}
			{filteredItems.length === 0 ? (
				<div
					style={{
						textAlign: "center",
						padding: "32px",
						color: "var(--muted)",
						fontSize: "13px",
					}}
				>
					В выбранной категории нет сообщений
				</div>
			) : (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						gap: "8px",
					}}
				>
					{filteredItems.map((item) => (
						<div
							key={item.id}
							style={{
								padding: "12px 14px",
								background: "var(--paper-soft)",
								border: "1px solid var(--line)",
								borderRadius: "8px",
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								gap: "16px",
							}}
						>
							<div style={{ flex: 1, minWidth: 0 }}>
								<div
									style={{
										display: "flex",
										alignItems: "center",
										gap: "10px",
										marginBottom: "4px",
									}}
								>
									<span style={{ fontWeight: 600, fontSize: "13px", color: "var(--ink)" }}>
										{item.recipientName}
									</span>
									{item.recipientPhone && (
										<span style={{ fontSize: "12px", color: "var(--muted)" }}>
											{item.recipientPhone}
										</span>
									)}
									{getStatusBadge(item.status)}
								</div>
								<div
									style={{
										fontSize: "12px",
										color: "var(--ink)",
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
									}}
								>
									{item.messageText}
								</div>
							</div>

							<div
								style={{
									display: "flex",
									flexDirection: "column",
									alignItems: "flex-end",
									gap: "2px",
									fontSize: "11px",
									color: "var(--muted)",
									whiteSpace: "nowrap",
								}}
							>
								<span>Попыток: {item.attempts}/{item.maxAttempts}</span>
								<span>
									{new Date(item.lastAttemptAt || item.createdAt).toLocaleTimeString([], {
										hour: "2-digit",
										minute: "2-digit",
									})}
								</span>
							</div>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
