import React, { useMemo } from "react";
import { Users } from "lucide-react";
import {
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../ui";
import {
	MEDICAL_STAFF_ROLES,
	type CabinetDefinition,
	type StaffMember,
} from "../doctorShiftRosterPresets";
import type { DoctorShift } from "../doctorShiftRosterEngine";
import type { ActivePopoverCell, FlatChairItem, WeekDayItem } from "./types";

interface RosterDoctorsTabViewProps {
	weekDays: WeekDayItem[];
	weekStartDateIso: string;
	weekEndDateIso: string;
	cabinets: CabinetDefinition[];
	staffList: StaffMember[];
	shifts: DoctorShift[];
	flatChairsList: FlatChairItem[];
	onCellClick: (cell: ActivePopoverCell) => void;
}

export const RosterDoctorsTabView: React.FC<RosterDoctorsTabViewProps> = ({
	weekDays,
	weekStartDateIso,
	weekEndDateIso,
	cabinets,
	staffList,
	shifts,
	flatChairsList,
	onCellClick,
}) => {
	const resolveStaffCellContext = (staff: StaffMember) => {
		const docChair = staff.preferredChairId || flatChairsList[0]?.chairId || "";
		const cabForChair =
			cabinets.find((c) => c.chairs.some((ch) => ch.id === docChair))?.id ||
			cabinets[0]?.id ||
			"";
		return { docChair, cabForChair };
	};

	const columns = useMemo<readonly DenteVirtualColumn<StaffMember>[]>(
		() => [
			{
				key: "staff",
				header: "Сотрудник / Должность",
				widthClass: "w-[240px]",
				render: (staff) => (
					<div>
						<div className="flex items-center gap-2">
							<span
								className="w-2.5 h-2.5 rounded-full shrink-0"
								style={{ backgroundColor: staff.avatarColor }}
							/>
							<span className="font-bold text-[var(--ink)]">{staff.fullName}</span>
						</div>
						<div className="text-xs text-[var(--ink-muted)] mt-0.5">
							Таб. № {staff.tabNumber} • {MEDICAL_STAFF_ROLES[staff.role]?.nameRu}
						</div>
					</div>
				),
			},
			...weekDays.map<DenteVirtualColumn<StaffMember>>((day) => ({
				key: day.dateIso,
				header: `${day.dayName}, ${day.dayNumber}.${weekStartDateIso.substring(5, 7)}`,
				render: (staff) => {
					const { docChair, cabForChair } = resolveStaffCellContext(staff);
					const dayShifts = shifts.filter(
						(s) =>
							(s.doctorId === staff.id || s.assistantId === staff.id) &&
							s.dateIso === day.dateIso &&
							s.status !== "cancelled" &&
							s.durationHours > 0,
					);
					return (
						<div
							className="cursor-pointer space-y-1 min-w-[96px]"
							onClick={() =>
								onCellClick({
									dateIso: day.dateIso,
									cabinetId: cabForChair,
									chairId: docChair,
									doctorId: staff.id,
								})
							}
						>
							{dayShifts.map((s) => {
								const cabId =
									cabinets.find((c) => c.chairs.some((ch) => ch.id === s.chairId))?.id ||
									cabinets[0]?.id ||
									"";
								return (
									<div
										key={s.id}
										className="roster-shift-pill bg-[var(--paper-soft)] border border-[var(--line)] min-h-[44px] flex flex-col justify-center cursor-pointer"
										onClick={(e) => {
											e.stopPropagation();
											onCellClick({
												dateIso: day.dateIso,
												cabinetId: cabId,
												chairId: s.chairId,
												doctorId: staff.id,
											});
										}}
										title="Выбрать смену или пресет"
									>
										<div className="font-bold text-xs">
											{s.startTime}–{s.endTime}
										</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											{s.chairId} • {s.durationHours}ч
										</div>
									</div>
								);
							})}
							{dayShifts.length === 0 && (
								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="roster-cell-add-btn"
									style={{ minHeight: "44px", marginTop: "0.25rem" }}
									onClick={(e) => {
										e.stopPropagation();
										onCellClick({
											dateIso: day.dateIso,
											cabinetId: cabForChair,
											chairId: docChair,
											doctorId: staff.id,
										});
									}}
									title={`Назначить смену: ${staff.fullName}`}
								>
									+ Смена
								</DenteButton>
							)}
						</div>
					);
				},
			})),
			{
				key: "summary",
				header: "Неделя / Норма (33 ч)",
				widthClass: "w-[160px]",
				render: (staff) => {
					const userShifts = shifts.filter(
						(s) =>
							(s.doctorId === staff.id || s.assistantId === staff.id) &&
							s.dateIso >= weekStartDateIso &&
							s.dateIso <= weekEndDateIso &&
							s.status !== "cancelled" &&
							s.durationHours > 0,
					);
					const totalWeekHours = userShifts.reduce((sum, s) => sum + s.durationHours, 0);
					const isOverLimit = totalWeekHours > staff.weeklyHourLimit;
					return (
						<div>
							<div className="flex justify-between text-[13px] font-bold">
								<span>{totalWeekHours.toFixed(1)} ч</span>
								<span className={isOverLimit ? "text-[var(--bad-fg)]" : "text-[var(--ink-muted)]"}>
									макс {staff.weeklyHourLimit} ч
								</span>
							</div>
							<div
								className="h-1.5 rounded-full overflow-hidden mt-1"
								style={{ background: "var(--line)" }}
							>
								<div
									style={{
										width: `${Math.min(100, (totalWeekHours / staff.weeklyHourLimit) * 100)}%`,
										height: "100%",
										backgroundColor: isOverLimit ? "var(--danger)" : "var(--primary)",
									}}
								/>
							</div>
						</div>
					);
				},
			},
		],
		[cabinets, flatChairsList, onCellClick, shifts, weekDays, weekEndDateIso, weekStartDateIso],
	);

	return (
		<div className="flex flex-col gap-4">
			<DenteVirtualTable
				rows={staffList}
				columns={columns}
				getRowKey={(staff) => staff.id}
				rowHeightPx={76}
				containerHeightPx={520}
				ariaLabel="График смен по врачам и сотрудникам"
				emptyState={
					<DenteEmptyState
						icon={<Users className="w-8 h-8" />}
						title="В штате клиники пока нет сотрудников"
						description="Добавьте врачей и ассистентов в настройках штата"
					>
						<a
							href="/settings?tab=staff"
							className="roster-btn roster-btn-secondary inline-flex items-center gap-2 min-h-[36px] no-underline"
						>
							+ Добавить сотрудника в штат
						</a>
					</DenteEmptyState>
				}
				renderMobileCard={(staff) => {
					const { docChair, cabForChair } = resolveStaffCellContext(staff);
					const userShifts = shifts.filter(
						(s) =>
							(s.doctorId === staff.id || s.assistantId === staff.id) &&
							s.dateIso >= weekStartDateIso &&
							s.dateIso <= weekEndDateIso &&
							s.status !== "cancelled" &&
							s.durationHours > 0,
					);
					const totalWeekHours = userShifts.reduce((sum, s) => sum + s.durationHours, 0);
					return (
						<div className="space-y-2.5">
							<div className="flex items-start justify-between gap-2">
								<div>
									<div className="font-bold text-sm text-[var(--ink)]">{staff.fullName}</div>
									<div className="text-xs text-[var(--ink-muted)]">
										Таб. № {staff.tabNumber} • {MEDICAL_STAFF_ROLES[staff.role]?.nameRu}
									</div>
								</div>
								<span className="text-xs font-bold text-[var(--primary-text)] shrink-0">
									{totalWeekHours.toFixed(1)} / {staff.weeklyHourLimit} ч
								</span>
							</div>
							<div className="grid grid-cols-1 gap-1.5">
								{weekDays.map((day) => {
									const dayShifts = userShifts.filter((s) => s.dateIso === day.dateIso);
									return (
										<div
											key={day.dateIso}
											className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs"
										>
											<span className="font-medium text-[var(--ink)] shrink-0">
												{day.dayName}, {day.dayNumber}.{weekStartDateIso.substring(5, 7)}
											</span>
											{dayShifts.length > 0 ? (
												<div className="flex flex-wrap gap-1 justify-end">
													{dayShifts.map((s) => (
														<DenteButton
															key={s.id}
															variant="secondary"
															size="sm"
															onClick={() =>
																onCellClick({
																	dateIso: day.dateIso,
																	cabinetId:
																		cabinets.find((c) => c.chairs.some((ch) => ch.id === s.chairId))?.id ||
																		cabinets[0]?.id ||
																		"",
																	chairId: s.chairId,
																	doctorId: staff.id,
																})
															}
														>
															{s.startTime}–{s.endTime}
														</DenteButton>
													))}
												</div>
											) : (
												<DenteButton
													variant="ghost"
													size="sm"
													className="roster-cell-add-btn"
													style={{ minHeight: "44px" }}
													onClick={() =>
														onCellClick({
															dateIso: day.dateIso,
															cabinetId: cabForChair,
															chairId: docChair,
															doctorId: staff.id,
														})
													}
												>
													+ Смена
												</DenteButton>
											)}
										</div>
									);
								})}
							</div>
						</div>
					);
				}}
			/>
		</div>
	);
};
