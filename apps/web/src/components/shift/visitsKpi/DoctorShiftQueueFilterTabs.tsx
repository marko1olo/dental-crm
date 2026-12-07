import React from "react";
import { DenteSegmented } from "../../ui";

export type QueueFilterId = "all" | "in_chair" | "waiting" | "payment";

export interface DoctorShiftQueueFilterTabsProps {
	readonly queueFilter: QueueFilterId;
	readonly onSelectFilter: (filter: QueueFilterId) => void;
	readonly allCount: number;
	readonly inChairCount: number;
	readonly waitingCount: number;
	readonly paymentCount: number;
	readonly showPaymentTab?: boolean | undefined;
}

export const DoctorShiftQueueFilterTabs: React.FC<DoctorShiftQueueFilterTabsProps> = ({
	queueFilter,
	onSelectFilter,
	allCount,
	inChairCount,
	waitingCount,
	paymentCount,
	showPaymentTab = false,
}) => {
	const tabs: Array<{ value: QueueFilterId; label: string }> = [
		{ value: "all", label: `Все (${allCount})` },
		{ value: "in_chair", label: `В кресле (${inChairCount})` },
		{ value: "waiting", label: `Ожидают (${waitingCount})` },
		...(showPaymentTab ? [{ value: "payment" as const, label: `Оплата (${paymentCount})` }] : []),
	];

	return (
		<div className="mb-3 max-w-full overflow-x-auto">
			<DenteSegmented<QueueFilterId>
				size="sm"
				value={queueFilter}
				onChange={onSelectFilter}
				ariaLabel="Очереди приёмов смены"
				options={tabs}
			/>
		</div>
	);
};
