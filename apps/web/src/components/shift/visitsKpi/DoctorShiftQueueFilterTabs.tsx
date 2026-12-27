import React from "react";
import { useTranslation } from "../../../i18n";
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
	const { t } = useTranslation("nav");
	const tabs: Array<{ value: QueueFilterId; label: string }> = [
		{ value: "all", label: t("nav.shiftQueueTabAll", { count: allCount }) },
		{ value: "in_chair", label: t("nav.shiftQueueTabInChair", { count: inChairCount }) },
		{ value: "waiting", label: t("nav.shiftQueueTabWaiting", { count: waitingCount }) },
		...(showPaymentTab ? [{ value: "payment" as const, label: t("nav.shiftQueueTabPayment", { count: paymentCount }) }] : []),
	];

	return (
		<div className="mb-3 max-w-full overflow-x-auto">
			<DenteSegmented<QueueFilterId>
				size="sm"
				value={queueFilter}
				onChange={onSelectFilter}
				ariaLabel={t("nav.shiftQueueFilterAria")}
				options={tabs}
			/>
		</div>
	);
};
