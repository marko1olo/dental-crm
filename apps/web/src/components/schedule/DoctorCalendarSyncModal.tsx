import type { Dashboard } from "@dental/shared";
import { AlertTriangle, RefreshCw, ShieldCheck } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { DenteSelect, ResponsiveModalSurface } from "../ui";
import { DoctorCalendarSyncLinks } from "./calendarSync/DoctorCalendarSyncLinks";
import { DoctorCalendarSyncTokenRotation } from "./calendarSync/DoctorCalendarSyncTokenRotation";
import { useDoctorCalendarSync } from "./calendarSync/useDoctorCalendarSync";
import { CalendarSyncSettingsCard } from "../settings/integrations/CalendarSyncSettingsCard";

export interface DoctorCalendarSyncModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly dashboard?: Dashboard | null;
	readonly initialDoctorId?: string | null;
}

export const DoctorCalendarSyncModal: React.FC<
	DoctorCalendarSyncModalProps
> = ({ isOpen, onClose, dashboard, initialDoctorId }) => {
	const staffDoctors = useMemo(() => {
		return (dashboard?.clinicSettings?.staff ?? []).filter(
			(s) =>
				s.active &&
				(s.role === "doctor" ||
					s.role === "owner" ||
					s.role === "administrator"),
		);
	}, [dashboard?.clinicSettings?.staff]);

	const [selectedDoctorId, setSelectedDoctorId] = useState<string>(
		initialDoctorId || staffDoctors[0]?.id || "",
	);

	useEffect(() => {
		if (initialDoctorId) {
			setSelectedDoctorId(initialDoctorId);
		} else if (staffDoctors[0]?.id && !selectedDoctorId) {
			setSelectedDoctorId(staffDoctors[0].id);
		}
	}, [initialDoctorId, staffDoctors, selectedDoctorId]);

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape" && isOpen) onClose();
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	const {
		feedData,
		isLoading,
		isRotating,
		copiedKey,
		errorMessage,
		handleCopy,
		handleRotateToken,
	} = useDoctorCalendarSync(isOpen, selectedDoctorId);

	if (!isOpen) return null;

	const doctorOptions = staffDoctors.map((doc) => ({
		value: doc.id,
		label: `${doc.fullName || "Врач"} (${doc.role === "owner" ? "Руководитель" : "Врач"})`,
	}));

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Синхронизация календаря врача"
			subtitle="Подписка на расписание в Apple, Google или Яндекс Календаре"
			size="lg"
			testId="doctor-calendar-sync-modal"
		>
			<div className="space-y-5">
				{staffDoctors.length > 1 && (
					<DenteSelect
						id="calendar-doctor-select"
						label="Выберите врача"
						value={selectedDoctorId}
						onChange={setSelectedDoctorId}
						options={doctorOptions}
					/>
				)}
				<div className="p-3.5 rounded-2xl bg-[var(--success-soft)] border border-[var(--success-line)] text-[var(--success-ink)] flex items-start gap-3">
					<ShieldCheck
						className="w-5 h-5 text-[var(--success)] shrink-0 mt-0.5"
						aria-hidden="true"
					/>
					<div className="text-xs leading-relaxed">
						<span className="font-bold">
							Защита персональных данных:
						</span>{" "}
						во внешние календари передаются исключительно инициалы пациента,
						номер медицинской карты и кабинет. Диагнозы и конфиденциальные
						примечания не экспортируются.
					</div>
				</div>
				{isLoading && (
					<div className="py-8 flex flex-col items-center justify-center gap-3 text-[var(--ink-muted)]">
						<RefreshCw className="w-6 h-6 animate-spin text-[var(--primary-text)]" />
						<span className="text-xs font-medium">
							Генерация защищенной персональной ссылки...
						</span>
					</div>
				)}
				{errorMessage && !isLoading && (
					<div className="p-3.5 rounded-2xl bg-[var(--danger-soft)] border border-[var(--danger-line)] text-[var(--danger)] text-xs flex items-start gap-2.5">
						<AlertTriangle className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
						<div>{errorMessage}</div>
					</div>
				)}
				{feedData && !isLoading && (
					<>
						<DoctorCalendarSyncLinks
							feedData={feedData}
							copiedKey={copiedKey}
							onCopy={handleCopy}
						/>
						<DoctorCalendarSyncTokenRotation
							isRotating={isRotating}
							onRotateToken={handleRotateToken}
						/>
					</>
				)}
				{selectedDoctorId ? (
					<CalendarSyncSettingsCard doctorUserId={selectedDoctorId} compact />
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
