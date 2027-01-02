import React, { useEffect, useRef } from "react";
import { DenteSegmented } from "../../ui";
import type { ActiveSection } from "./types";

export interface MessengerHeaderBarProps {
	activeSection: ActiveSection;
	setActiveSection: (sec: ActiveSection) => void;
	dialogsCount: number;
	tasksCount: number;
	eventsCount: number;
}

export const MessengerHeaderBar: React.FC<MessengerHeaderBarProps> = ({
	activeSection,
	setActiveSection,
	dialogsCount,
	tasksCount,
	eventsCount,
}) => {
	const scrollContainerRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		const container = scrollContainerRef.current;
		if (!container) return;
		const activeTab = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
		if (activeTab && typeof activeTab.scrollIntoView === "function") {
			activeTab.scrollIntoView({ inline: "nearest", block: "nearest" });
		}
	}, [activeSection]);

	return (
		<div className="mobile-messenger-header" aria-label="Навигация связи с пациентами">
			<div
				ref={scrollContainerRef}
				className="w-full min-w-0 max-w-full overflow-x-auto no-scrollbar snap-x snap-proximity scroll-px-1"
			>
				<DenteSegmented<ActiveSection>
					size="sm"
					value={activeSection}
					onChange={setActiveSection}
					ariaLabel="Разделы коммуникаций"
					className="mobile-messenger-segmented-bar w-max min-w-full flex-nowrap [&_[role=tab]]:whitespace-nowrap [&_[role=tab]]:shrink-0 [&_[role=tab]]:snap-start [&_[role=tab]]:px-1.5 [&_[role=tab]]:min-h-[38px] [&_[role=tab]]:h-[38px] [&_[role=tab]]:text-[11px] [&_[role=tab]]:gap-1"
					options={[
						{
							value: "tasks",
							label: "Задачи",
							...(tasksCount > 0 ? { count: tasksCount } : {}),
							testId: "tab-mobile-tasks",
						},
						{
							value: "dialogs",
							label: "Диалоги",
							...(dialogsCount > 0 ? { count: dialogsCount } : {}),
							testId: "tab-mobile-dialogs",
						},
						{
							value: "notifications",
							label: "Уведомления",
							testId: "tab-mobile-notifications",
						},
						{
							value: "autopilot",
							label: "Автопилот",
							testId: "tab-mobile-autopilot",
						},
						{
							value: "staff_chat",
							label: "Чат клиники",
							shortLabel: "Чаты",
							testId: "tab-mobile-staff-chat",
						},
						{
							value: "journal",
							label: "Журнал",
							...(eventsCount > 0 ? { count: eventsCount } : {}),
							testId: "tab-mobile-journal",
						},
					]}
				/>
			</div>
		</div>
	);
};
