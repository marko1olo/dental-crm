/**
 * DENTE Dental CRM — Doctor Shift Roster Date Navigation & Tabs
 * Layer 4: Presentation Subcomponent (RosterWeekNav, RosterNavBar, RosterDateNavigation)
 */

import React from "react";
import {
	ChevronLeft,
	ChevronRight,
	Clock,
	FileSpreadsheet,
	Layers,
	Sparkles,
	Users,
} from "lucide-react";
import { DenteButton, DenteSegmented } from "../../../ui";
import type { RosterDateNavigationProps } from "./types";

export interface RosterWeekNavProps {
	weekStartDateIso: string;
	weekEndDateIso: string;
	selectedYear: number;
	onPrevWeek: () => void;
	onNextWeek: () => void;
}

export const RosterWeekNav: React.FC<RosterWeekNavProps> = React.memo(
	function RosterWeekNav({
		weekStartDateIso,
		weekEndDateIso,
		selectedYear,
		onPrevWeek,
		onNextWeek,
	}) {
		return (
			<div className="roster-week-nav">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onPrevWeek}
					title="Предыдущая неделя"
					aria-label="Предыдущая неделя"
					leftIcon={<ChevronLeft />}
				/>
				<div className="roster-week-label">
					<span className="roster-week-dates">
						{weekStartDateIso} — {weekEndDateIso}
					</span>
					<span className="roster-week-year">{selectedYear} г.</span>
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onNextWeek}
					title="Следующая неделя"
					aria-label="Следующая неделя"
					leftIcon={<ChevronRight />}
				/>
			</div>
		);
	},
);

export interface RosterNavBarProps {
	activeTab: "cabinets" | "doctors" | "t13" | "utilization";
	onSelectTab: (tab: "cabinets" | "doctors" | "t13" | "utilization") => void;
	weekStartDateIso: string;
	weekEndDateIso: string;
	selectedYear: number;
	onPrevWeek: () => void;
	onNextWeek: () => void;
	onAutoFillDefault: () => void;
}

export const RosterNavBar: React.FC<RosterNavBarProps> = React.memo(
	function RosterNavBar({
		activeTab,
		onSelectTab,
		weekStartDateIso,
		weekEndDateIso,
		selectedYear,
		onPrevWeek,
		onNextWeek,
		onAutoFillDefault,
	}) {
		return (
			<div className="roster-nav-bar">
				<DenteSegmented<"cabinets" | "doctors" | "t13" | "utilization">
					size="sm"
					value={activeTab}
					onChange={onSelectTab}
					ariaLabel="Разделы графика смен"
					options={[
						{ value: "cabinets", label: "По кабинетам", icon: <Layers className="w-3.5 h-3.5" /> },
						{ value: "doctors", label: "Расписание врачей", icon: <Users className="w-3.5 h-3.5" /> },
						{ value: "t13", label: "Учет рабочих смен врача", icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
						{ value: "utilization", label: "Загрузка кресел", icon: <Clock className="w-3.5 h-3.5" /> },
					]}
				/>

				<div className="roster-period-controls">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onPrevWeek}
						title="Предыдущая неделя"
						aria-label="Предыдущая неделя"
						leftIcon={<ChevronLeft />}
					/>
					<div className="font-bold text-sm min-w-[13rem] text-center">
						{weekStartDateIso.substring(8, 10)}.
						{weekStartDateIso.substring(5, 7)} —{" "}
						{weekEndDateIso.substring(8, 10)}.
						{weekEndDateIso.substring(5, 7)}.{selectedYear}
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onNextWeek}
						title="Следующая неделя"
						aria-label="Следующая неделя"
						leftIcon={<ChevronRight />}
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onAutoFillDefault}
						title="Заполнить неделю стандартным шаблоном смен"
						leftIcon={<Sparkles />}
					>
						Авто-шаблон
					</DenteButton>
				</div>
			</div>
		);
	},
);

export const RosterDateNavigation: React.FC<RosterDateNavigationProps> = React.memo(
	function RosterDateNavigation(props) {
		return (
			<>
				<RosterWeekNav
					weekStartDateIso={props.weekStartDateIso}
					weekEndDateIso={props.weekEndDateIso}
					selectedYear={props.selectedYear}
					onPrevWeek={props.onPrevWeek}
					onNextWeek={props.onNextWeek}
				/>
				<RosterNavBar {...props} />
			</>
		);
	},
);
