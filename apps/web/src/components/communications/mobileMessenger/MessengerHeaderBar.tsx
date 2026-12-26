import React, { useEffect, useRef } from "react";
import { Calendar, Search } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
import type { ActiveSection } from "./types";

export interface MessengerHeaderBarProps {
	activeSection: ActiveSection;
	setActiveSection: (sec: ActiveSection) => void;
	dialogsCount: number;
	tasksCount: number;
	eventsCount: number;
	isSearchOpen: boolean;
	setIsSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
	onGoToSchedule?: (() => void) | undefined;
}

export const MessengerHeaderBar: React.FC<MessengerHeaderBarProps> = ({
	activeSection,
	setActiveSection,
	dialogsCount,
	tasksCount,
	eventsCount,
	isSearchOpen,
	setIsSearchOpen,
	onGoToSchedule,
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

	const hasActions = activeSection === "dialogs" || Boolean(onGoToSchedule);

	return (
		<div className="mobile-messenger-header !py-1 !px-2" aria-label="Навигация связи с пациентами">
			<div className="flex items-center gap-1.5 w-full min-w-0">
				<div className="relative flex-1 min-w-0">
					<div
						ref={scrollContainerRef}
						className="w-full overflow-x-auto no-scrollbar pr-6"
					>
						<DenteSegmented<ActiveSection>
						size="sm"
						value={activeSection}
						onChange={setActiveSection}
						ariaLabel="Разделы коммуникаций"
						className="w-max min-w-full flex-nowrap [&_[role=tab]]:whitespace-nowrap [&_[role=tab]]:shrink-0 [&_[role=tab]]:px-3 [&_[role=tab]]:min-h-[44px] [&_[role=tab]]:text-xs [&_[role=tab]]:gap-1"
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
								label: "Интерком",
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
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[var(--paper)] to-transparent"
					/>
				</div>

				{hasActions && (
					<div className="mobile-messenger-header-actions shrink-0">
						{activeSection === "dialogs" && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								className="mobile-touch-btn"
								onClick={() => setIsSearchOpen((prev) => !prev)}
								aria-label="Поиск диалогов"
								title="Поиск"
								data-testid="btn-mobile-messenger-search-toggle"
								leftIcon={<Search className="w-4 h-4 shrink-0 text-current" />}
							/>
						)}
						{onGoToSchedule && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								className="mobile-touch-btn"
								onClick={onGoToSchedule}
								aria-label="Перейти в расписание"
								title="Расписание"
								data-testid="btn-mobile-messenger-schedule"
								leftIcon={<Calendar className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
							/>
						)}
					</div>
				)}
			</div>
		</div>
	);
};
