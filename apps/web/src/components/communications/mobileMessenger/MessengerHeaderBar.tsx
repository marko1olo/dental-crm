import React from "react";
import { Calendar, Search } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect } from "../../ui";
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

const EXTRA_SECTIONS: ActiveSection[] = ["autopilot", "notifications", "staff_chat", "journal"];

function isActiveSection(value: string): value is ActiveSection {
	return (
		value === "dialogs" ||
		value === "tasks" ||
		value === "autopilot" ||
		value === "notifications" ||
		value === "staff_chat" ||
		value === "journal" ||
		value === "bots"
	);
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
	const primaryTabValue: ActiveSection = activeSection === "tasks" ? "tasks" : "dialogs";
	const extraSelectValue = EXTRA_SECTIONS.includes(activeSection) ? activeSection : "__more__";

	return (
		<div className="mobile-messenger-header !py-1.5 !px-2.5" aria-label="Навигация связи с пациентами">
			<div className="flex flex-col gap-2 w-full min-w-0">
				<div className="flex items-center justify-between gap-2 w-full min-w-0">
					<DenteSegmented<ActiveSection>
						size="sm"
						value={primaryTabValue}
						onChange={setActiveSection}
						ariaLabel="Разделы коммуникаций"
						className="flex-1 min-w-0 [&_[role=tab]]:flex-1 [&_[role=tab]]:px-2 [&_[role=tab]]:min-h-[44px] [&_[role=tab]]:text-xs [&_[role=tab]]:gap-1"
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
						]}
					/>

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
								leftIcon={<Calendar className="w-4 h-4 shrink-0 text-[var(--primary)]" />}
							/>
						)}
					</div>
				</div>

				<div className="w-full min-w-0">
					<DenteSelect
						ariaLabel="Дополнительные разделы коммуникаций"
						testId="mobile-communications-more-select"
						value={extraSelectValue}
						className="w-full text-sm"
						onChange={(val) => {
							if (isActiveSection(val)) {
								setActiveSection(val);
							}
						}}
						options={[
							{ value: "__more__", label: "Другие разделы" },
							{ value: "autopilot", label: "Автопилот" },
							{ value: "notifications", label: "Уведомления" },
							{ value: "staff_chat", label: "Интерком" },
							{
								value: "journal",
								label: eventsCount > 0 ? `Журнал (${eventsCount})` : "Журнал",
							},
						]}
					/>
				</div>
			</div>
		</div>
	);
};
