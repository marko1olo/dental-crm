import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { denteAdminSecretRequestHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { useSettingsStore } from "../../store/settings";
import { showToast } from "../GlobalToast";
import { MessengerChannelGridItem } from "./messengers/MessengerChannelGridItem";
import {
	type MessengerChannelItem,
	type MessengersOverviewSummary,
	DEFAULT_OVERVIEW_CHANNELS,
} from "./messengers/messengerChannelTypes";
import { MessengersOverviewHeader } from "./messengers/MessengersOverviewHeader";

export interface MessengersOverviewCardProps {
	onSelectTab: (tabId: string) => void;
	onOpenOperatorDesk?: () => void;
	onOpenBotStudio?: () => void;
	className?: string;
}

export function MessengersOverviewCard({ onSelectTab, className = "" }: MessengersOverviewCardProps) {
	const [channels, setChannels] = useState<MessengerChannelItem[]>(DEFAULT_OVERVIEW_CHANNELS);
	const [summary, setSummary] = useState<MessengersOverviewSummary | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [testingChannelId, setTestingChannelId] = useState<string | null>(null);

	const fetchOverview = useCallback(async () => {
		setIsLoading(true);
		try {
			const adminSecret = useSettingsStore.getState().settingsAdminSecretSession;
			const res = await fetch("/api/messengers/overview", {
				headers: denteAdminSecretRequestHeaders({}, adminSecret),
			});
			if (res.ok) {
				const raw: unknown = await res.json();
				const root = typeof raw === "object" && raw !== null ? raw : null;
				const payload =
					root && "data" in root && typeof root.data === "object" && root.data !== null
						? root.data
						: root;
				if (payload && "channels" in payload && Array.isArray(payload.channels)) {
					setChannels(payload.channels);
				}
				if (payload && "summary" in payload && typeof payload.summary === "object" && payload.summary !== null) {
					setSummary(payload.summary as MessengersOverviewSummary);
				}
			}
		} catch (err) {
			clientLogger.warn("[MessengersOverviewCard] Failed to fetch overview", err);
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => { void fetchOverview(); }, [fetchOverview]);

	const handleTestChannel = async (ch: MessengerChannelItem) => {
		setTestingChannelId(ch.id);
		try {
			const adminSecret = useSettingsStore.getState().settingsAdminSecretSession;
			const res = await fetch("/api/messengers/test-connection", {
				method: "POST",
				headers: denteAdminSecretRequestHeaders(
					{
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					},
					adminSecret,
				),
				body: JSON.stringify({ channelId: ch.id }),
			});
			let raw: unknown = null;
			try {
				raw = await res.json();
			} catch (parseErr) {
				clientLogger.warn("[MessengersOverviewCard] Non-JSON test-connection response", parseErr);
			}
			const rootObj = typeof raw === "object" && raw !== null ? raw : null;
			const payloadObj =
				rootObj && "data" in rootObj && typeof rootObj.data === "object" && rootObj.data !== null
					? rootObj.data
					: rootObj;
			const okFlag = payloadObj && "ok" in payloadObj && typeof payloadObj.ok === "boolean" ? payloadObj.ok : undefined;
			const msgText =
				payloadObj && "message" in payloadObj && typeof payloadObj.message === "string" && payloadObj.message
					? payloadObj.message
					: undefined;
			if (!res.ok || okFlag === false) {
				showToast(msgText || `${ch.title}: ошибка проверки канала (${res.status})`, "error");
				return;
			}
			showToast(msgText || `${ch.title}: связь стабильна`, "success");
		} catch (err) {
			clientLogger.warn("[MessengersOverviewCard] Failed to test channel connection", err);
			showToast(`${ch.title}: не удалось проверить соединение`, "error");
		} finally {
			setTestingChannelId(null);
		}
	};

	const connectedCount = summary?.connectedCount ?? channels.filter((c) => c.status === "connected").length;
	const pendingCount = summary?.pendingCount ?? channels.filter((c) => c.status === "pending_qr").length;
	const unconfiguredCount = summary?.unconfiguredCount ?? channels.filter((c) => c.status === "unconfigured").length;

	return (
		<div
			className={`w-full rounded-2xl border border-[var(--line)] bg-[var(--paper)] shadow-xs p-5 flex flex-col gap-4 ${className}`}
			data-testid="messengers-overview-card"
		>
			<MessengersOverviewHeader
				connectedCount={connectedCount}
				pendingCount={pendingCount}
				unconfiguredCount={unconfiguredCount}
				isLoading={isLoading}
				onRefresh={fetchOverview}
			/>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
				{channels.map((ch) => (
					<MessengerChannelGridItem
						key={ch.id}
						channel={ch}
						isTesting={testingChannelId === ch.id}
						onTest={handleTestChannel}
						onSelectTab={onSelectTab}
					/>
				))}
			</div>
		</div>
	);
}

export default MessengersOverviewCard;
