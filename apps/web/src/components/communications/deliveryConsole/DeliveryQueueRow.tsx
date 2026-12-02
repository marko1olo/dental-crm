import React from "react";
import { DenteButton } from "../../ui";
import type { OutboxItem } from "./types";

export interface DeliveryQueueRowProps {
	item: OutboxItem;
	busy: boolean;
	outboxAction: (outboxId: string, action: "cancel" | "retry") => Promise<void>;
}

export function DeliveryQueueRow({ item, busy, outboxAction }: DeliveryQueueRowProps) {
	const isPending = item.status === "queued" || item.status === "sending";
	const isFailedOrCancelled = item.status === "failed" || item.status === "cancelled" || item.status === "suppressed";

	if (isPending) {
		return (
			<DenteButton variant="ghost" size="sm" type="button" disabled={busy} onClick={() => void outboxAction(item.id, "cancel")}>
				Отменить
			</DenteButton>
		);
	}
	if (isFailedOrCancelled) {
		return (
			<DenteButton variant="secondary" size="sm" type="button" disabled={busy} onClick={() => void outboxAction(item.id, "retry")}>
				Повторить
			</DenteButton>
		);
	}
	return <span className="text-[var(--muted)]">—</span>;
}
