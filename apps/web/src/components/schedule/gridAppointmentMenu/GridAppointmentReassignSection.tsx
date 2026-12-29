import React, { useMemo } from "react";
import { getWorkplaceChairPalette, type Appointment } from "@dental/shared";
import { DenteButton, DenteSelect } from "../../ui";
import { formatDoctorShortName } from "../appointmentCardHelpers";
import { showRollbackToast } from "../../GlobalToast";

interface Props {
	appointment: Appointment;
	effectiveChairs: Array<{ id: string; name: string; color?: string | null | undefined; colorId?: string | number | undefined; [key: string]: unknown }>;
	doctors: Array<{ id: string; fullName: string; specialties?: string[]; role?: string }>;
	onReassignChair: (appt: Appointment, chairId: string) => void;
	onReassignDoctor: (appt: Appointment, doctorId: string) => void;
}

export const GridAppointmentReassignSection: React.FC<Props> = ({
	appointment: a,
	effectiveChairs,
	doctors,
	onReassignChair,
	onReassignDoctor,
}) => {
	const doctorOptions = useMemo(
		() => doctors.map((d) => ({ value: d.id, label: formatDoctorShortName(d.fullName) })),
		[doctors],
	);

	const handleChair = (chId: string, chName: string) => {
		const prevChairId = a.chairId;
		onReassignChair(a, chId);
		showRollbackToast(`Кресло переназначено: ${chName}`, () => {
			if (prevChairId) onReassignChair(a, prevChairId);
		}, 5000, "Вернуть");
	};

	const handleDoctor = (docId: string, docName: string) => {
		const prevDocId = a.doctorUserId;
		onReassignDoctor(a, docId);
		showRollbackToast(`Врач переназначен: ${formatDoctorShortName(docName)}`, () => {
			if (prevDocId) onReassignDoctor(a, prevDocId);
		}, 5000, "Вернуть");
	};

	return (
		<>
			{effectiveChairs.length > 1 && (
				<div className="border-t border-[var(--line)] pt-1 space-y-0.5">
					<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">Сменить кресло</div>
					<div className="flex items-center gap-1 px-1 flex-wrap">
						{effectiveChairs.map((ch, chIdx) => {
							const chPalette = getWorkplaceChairPalette(ch.colorId ?? ch.id ?? chIdx);
							const chAccent = ch.color || chPalette.bright_code;
							const isCurrent = a.chairId === ch.id;
							return (
								<DenteButton
									key={ch.id}
									variant={isCurrent ? "primary" : "secondary"}
									size="sm"
									data-testid={`menu-reassign-chair-${a.id}-${ch.id}`}
									onClick={() => handleChair(ch.id, ch.name)}
									className="max-w-[140px]"
									title={`Переместить прием на кресло «${ch.name}» (${chPalette.nameRu})`}
								>
									<span className="inline-block align-middle w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: chAccent }} />
									<span className="truncate">{ch.name}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}
			{doctors.length > 1 && (
				<div className="border-t border-[var(--line)] pt-1 space-y-0.5">
					<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">Сменить врача</div>
					<div className="flex items-center gap-1 px-1 flex-wrap">
						{doctors.slice(0, 4).map((doc) => {
							const isCurrent = a.doctorUserId === doc.id;
							return (
								<DenteButton
									key={doc.id}
									variant={isCurrent ? "primary" : "secondary"}
									size="sm"
									data-testid={`menu-reassign-doctor-${a.id}-${doc.id}`}
									onClick={() => handleDoctor(doc.id, doc.fullName)}
									className="max-w-[140px]"
									title={`Передать прием врачу ${doc.fullName}`}
								>
									<span className="truncate">{formatDoctorShortName(doc.fullName)}</span>
								</DenteButton>
							);
						})}
						{doctors.length > 4 && (
							<DenteSelect
								value={a.doctorUserId || ""}
								onChange={(val) => {
									if (val) {
										const found = doctors.find((d) => d.id === val);
										handleDoctor(val, found?.fullName || val);
									}
								}}
								options={doctorOptions}
								placeholder="Все врачи..."
								ariaLabel="Выбрать другого врача"
								testId={`menu-reassign-doctor-select-${a.id}`}
								className="w-[140px]"
							/>
						)}
					</div>
				</div>
			)}
		</>
	);
};
