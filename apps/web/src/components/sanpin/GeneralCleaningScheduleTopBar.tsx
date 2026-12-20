import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { Calendar, Sparkles } from "lucide-react";
import type React from "react";
import { DenteButton, DenteCard, DenteSelect } from "../ui/index.js";
import { MONTH_NAMES_RU } from "./cleaningScheduleTypes";

export function buildCleaningYearOptions(
	clinicTimezone?: string | null,
	selectedYear?: number,
	now: Date | string | number = new Date(),
): readonly number[] {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const currentYear = Number.parseInt(getClinicTodayYmd(resolvedTz, now).slice(0, 4), 10);
	const years = [currentYear - 1, currentYear, currentYear + 1];
	if (typeof selectedYear === "number" && Number.isInteger(selectedYear) && !years.includes(selectedYear)) {
		years.push(selectedYear);
		years.sort((a, b) => a - b);
	}
	return years;
}

export interface GeneralCleaningScheduleTopBarProps {
	readonly selectedMonth: number;
	readonly setSelectedMonth: (m: number) => void;
	readonly selectedYear: number;
	readonly setSelectedYear: (y: number) => void;
	readonly roomFilter: string;
	readonly setRoomFilter: (r: string) => void;
	readonly isAutopilotLoading: boolean;
	readonly onGenerateMonthlySchedule: () => void;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
}

export const GeneralCleaningScheduleTopBar: React.FC<GeneralCleaningScheduleTopBarProps> = ({
	selectedMonth, setSelectedMonth, selectedYear, setSelectedYear,
	roomFilter, setRoomFilter, isAutopilotLoading, onGenerateMonthlySchedule,
	clinicTimezone, referenceDate,
}) => {
	const yearOptions = buildCleaningYearOptions(clinicTimezone, selectedYear, referenceDate);
	return (
		<DenteCard padding="sm" className="flex justify-between items-center flex-wrap gap-3 bg-[var(--paper-soft)]">
			<div className="flex items-center gap-2.5 flex-wrap">
				<div className="flex items-center gap-2">
					<Calendar size={18} className="text-[var(--primary)]" />
					<span className="font-semibold text-sm text-[var(--ink)]">
						График генеральных уборок:
					</span>
				</div>

				<DenteSelect
					value={String(selectedMonth)}
					onChange={(val) => setSelectedMonth(Number(val))}
					className="w-36"
					options={MONTH_NAMES_RU.map((name, idx) => ({ value: String(idx), label: name }))}
				/>

				<DenteSelect
					value={String(selectedYear)}
					onChange={(val) => setSelectedYear(Number(val))}
					className="w-28"
					options={yearOptions.map((yr) => ({ value: String(yr), label: `${yr} г.` }))}
				/>

				<DenteSelect
					value={roomFilter}
					onChange={setRoomFilter}
					className="w-56"
					options={[
						{ value: "all", label: "Все кабинеты клиники" },
						{ value: "Кабинет № 1", label: "Кабинет № 1 (Терапия)" },
						{ value: "Кабинет № 2", label: "Кабинет № 2 (Ортопедия)" },
						{ value: "Хирургический", label: "Операционная и хирургия" },
						{ value: "Стерилизационная", label: "Стерилизационная (ЦСО)" },
					]}
				/>
			</div>

			<DenteButton
				type="button"
				variant="primary"
				size="md"
				onClick={onGenerateMonthlySchedule}
				loading={isAutopilotLoading}
				leftIcon={<Sparkles className="w-4 h-4" />}
				title="Автоматически заполнить график генеральных уборок на текущий месяц с интервалом 7 дней"
				data-testid="generate-monthly-cleanings-btn"
			>
				{isAutopilotLoading ? "Формирование графика..." : "Заполнить график уборок на месяц"}
			</DenteButton>
		</DenteCard>
	);
};
