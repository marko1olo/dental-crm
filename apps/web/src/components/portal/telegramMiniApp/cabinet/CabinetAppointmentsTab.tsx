import React, { memo, useMemo } from "react";
import { sanitizeTelHref } from "@dental/shared";
import {
	Calendar,
	Check,
	CheckCircle2,
	Clock,
	MapPin,
	Phone,
	ShieldCheck,
} from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteSegmented } from "../../../ui/DenteSegmented";
import type { PatientAppointment } from "./types";

export interface CabinetAppointmentsTabProps {
	readonly appointments: readonly PatientAppointment[];
	readonly appointmentFilter: "upcoming" | "past";
	readonly onChangeAppointmentFilter: (filter: "upcoming" | "past") => void;
	readonly onConfirmAppointment: (id: string) => void;
	readonly onBookNew: () => void;
	readonly clinicPhone?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly onTriggerHaptic?: (style?: "light" | "medium" | "heavy") => void;
}

export const CabinetAppointmentsTab: React.FC<CabinetAppointmentsTabProps> = memo(({
	appointments,
	appointmentFilter,
	onChangeAppointmentFilter,
	onConfirmAppointment,
	onBookNew,
	clinicPhone,
	clinicAddress,
	onTriggerHaptic,
}) => {
	const clinicTelHref = sanitizeTelHref(clinicPhone);
	const hasDialablePhone = Boolean(clinicTelHref);
	const trimmedClinicAddress = (clinicAddress ?? "").trim();
	const yandexMapsUrl = trimmedClinicAddress
		? `https://yandex.ru/maps/?text=${encodeURIComponent(trimmedClinicAddress)}`
		: null;

	// Фильтрованные записи
	const filteredAppointments = useMemo(
		() => appointments.filter((app) => (appointmentFilter === "upcoming" ? !app.isPast : app.isPast)),
		[appointments, appointmentFilter],
	);

	return (
		<main className="tg-tab-content">
			{/* Переключатель «Предстоящие» / «Прошедшие» */}
			<DenteSegmented
				ariaLabel="Фильтр записей"
				fullWidth
				value={appointmentFilter}
				onChange={(val) => {
					onChangeAppointmentFilter(val);
					onTriggerHaptic?.("light");
				}}
				options={[
					{
						value: "upcoming",
						label: `Предстоящие (${appointments.filter((a) => !a.isPast).length})`,
						icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
					},
					{
						value: "past",
						label: `Прошедшие (${appointments.filter((a) => a.isPast).length})`,
						icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
					},
				]}
			/>

			{/* Список визитов (Grouped Card List) */}
			<div className="tg-card-list">
				{filteredAppointments.length === 0 ? (
					<div className="tg-empty-card">
						<Calendar size={32} className="text-[var(--tg-text-muted)] mb-2" />
						<div className="text-sm font-bold">Нет запланированных визитов</div>
						<div className="text-xs text-[var(--tg-text-muted)] mt-1">
							Выберите удобное время для консультации или чистки
						</div>
					</div>
				) : (
					filteredAppointments.map((app) => (
						<div key={app.id} className="tg-grouped-card tg-appointment-card">
							{/* Шапка карточки визита */}
							<div className="tg-appointment-header">
								<div>
									<div className="tg-appointment-datetime">
										<Calendar size={14} className="text-[var(--primary-text)]" />
										<span>{app.timeStr ? `${app.dateStr} в ${app.timeStr}` : app.dateStr}</span>
									</div>
									<div className="tg-appointment-cabinet">
										{app.cabinet} • {app.durationMinutes} мин
									</div>
								</div>

								{/* Бейдж статуса */}
								{app.isPast ? (
									<span className="tg-status-badge tg-badge-completed">
										Завершён
									</span>
								) : app.isConfirmed ? (
									<span className="tg-status-badge tg-badge-confirmed">
										<Check size={11} />
										<span>Подтверждён</span>
									</span>
								) : (
									<span className="tg-status-badge tg-badge-pending">
										Требует подтверждения
									</span>
								)}
							</div>

							{/* Тело карточки: Врач и Процедура */}
							<div className="tg-appointment-body">
								<div className="tg-appointment-procedure">
									{app.toothNumber && (
										<span className="tg-tooth-chip">Зуб #{app.toothNumber}</span>
									)}
									<span>{app.procedureTitle}</span>
								</div>
								{app.doctorName.trim() ? (
									<div className="tg-appointment-doctor">
										<div className="tg-doctor-circle">
											{app.doctorName.replace("Д-р ", "").trim().charAt(0)}
										</div>
										<div>
											<div className="tg-doctor-name">{app.doctorName}</div>
											{app.doctorRole ? (
												<div className="tg-doctor-role">{app.doctorRole}</div>
											) : null}
										</div>
									</div>
								) : null}
							</div>

							{/* Действия по визиту */}
							{!app.isPast ? (
								<div className="tg-appointment-actions">
									{!app.isConfirmed ? (
										<DenteButton
											variant="secondary"
											size="md"
											fullWidth
											className="tg-confirm-btn"
											leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
											onClick={() => onConfirmAppointment(app.id)}
										>
											Подтвердить визит
										</DenteButton>
									) : (
										<div className="tg-confirmed-note">
											<ShieldCheck size={14} className="text-[var(--primary-text)]" />
											<span>Вы подтвердили визит. Доктор ожидает вас в клинике!</span>
										</div>
									)}

									{(hasDialablePhone || yandexMapsUrl) ? (
										<div className="tg-appointment-sub-actions">
											{clinicTelHref ? (
												<a
													href={clinicTelHref}
													className="tg-sub-action-btn"
													onClick={() => onTriggerHaptic?.("light")}
												>
													<Phone size={14} />
													<span>Позвонить</span>
												</a>
											) : null}
											{yandexMapsUrl ? (
												<a
													href={yandexMapsUrl}
													target="_blank"
													rel="noopener noreferrer"
													className="tg-sub-action-btn"
													onClick={() => onTriggerHaptic?.("light")}
												>
													<MapPin size={14} />
													<span>Маршрут</span>
												</a>
											) : null}
										</div>
									) : null}
								</div>
							) : (
								/* Для архивного визита — финансовая строка и кэшбэк */
								<div className="tg-past-summary">
									<div className="flex justify-between items-center text-xs">
										<span className="text-[var(--tg-text-muted)]">Стоимость лечения:</span>
										<span className="font-bold text-[var(--tg-text)]">
											{app.costRub?.toLocaleString("ru-RU")} ₽
										</span>
									</div>
									{app.cashbackEarned && (
										<div className="flex justify-between items-center text-xs text-[var(--warn-fg)] mt-1">
											<span>Начислено кэшбэка 5%:</span>
											<span className="font-bold">+{app.cashbackEarned} бонусов</span>
										</div>
									)}
								</div>
							)}
						</div>
					))
				)}
			</div>

			{/* Быстрая плашка записи на новый приём */}
			<div className="tg-quick-book-banner">
				<div>
					<div className="tg-quick-book-title">Нужен осмотр или чистка?</div>
					<div className="tg-quick-book-subtitle">Выберите свободное время к вашему доктору</div>
				</div>
				<DenteButton
					variant="primary"
					size="md"
					onClick={onBookNew}
					leftIcon={<Calendar className="w-4 h-4 shrink-0" />}
				>
					Записаться
				</DenteButton>
			</div>
		</main>
	);
});

CabinetAppointmentsTab.displayName = "CabinetAppointmentsTab";
