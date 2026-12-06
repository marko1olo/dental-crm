/**
 * Appointments Tab (Domain: Portal Patient Cabinet)
 *
 * Clinical & Ergonomic appointments management complying with Mandates 8b, 8c, 8d, 8e:
 * - 18-20px bold visit times & clean dates with day-of-week context.
 * - Non-blocking inline cancellation drawer with clinical reason selector (Doctor & Patient Autonomy).
 * - 1-tap calendar export: Apple iCal (.ics), Google Calendar, Yandex Calendar.
 * - Yandex Maps direct navigation, QR reception check-in, and preparation instructions.
 * - Zero blocking alerts/confirmations (no window.alert / window.confirm).
 * - Zero cartoon emojis, strictly Lucide icons.
 * - Strict <= 800 lines ceiling (Target: ~400 lines).
 */

import React, { useState, useMemo, useCallback } from "react";
import {
	Calendar,
	Clock,
	MapPin,
	Phone,
	QrCode,
	CalendarPlus,
	ExternalLink,
	AlertCircle,
	CheckCircle2,
	XCircle,
	AlertTriangle,
	ChevronDown,
	ChevronUp,
	Ban,
	Plus,
	RefreshCw,
} from "lucide-react";
import type {
	PatientAppointment,
	PatientPersonalCabinetData,
} from "../patientCabinetEngine";
import { formatRubles } from "../patientCabinetEngine";
import { getAppointmentCalendarDates } from "./OverviewTab";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteSegmented } from "../../../ui/DenteSegmented";
import { clientLogger } from "../../../../services/logging/clientLogger";

export type AppointmentFilterType = "upcoming" | "past" | "all";

export interface AppointmentsTabProps {
	readonly data: PatientPersonalCabinetData;
	readonly onOpenReceptionQr?: ((appointment?: PatientAppointment) => void) | undefined;
	readonly onOpenReschedule?: ((appointment: PatientAppointment) => void) | undefined;
	readonly onOpenBooking?: (() => void) | undefined;
	readonly onOpenSelfCheckin?: ((appointment?: PatientAppointment) => void) | undefined;
	readonly onCancelAppointment?: ((appointmentId: string, reason: string) => void) | undefined;
	readonly onShowToast?: ((message: string) => void) | undefined;
}

const CANCELLATION_REASONS: readonly string[] = [
	"Изменились личные планы / командировка",
	"Плохое самочувствие / симптомы ОРВИ",
	"Финансовые затруднения / перенос бюджета",
	"Требуется консультация другого специалиста",
	"Другая причина",
];

const STATUS_BADGE_CONFIG: Record<
	PatientAppointment["status"],
	{ label: string; bg: string; color: string; icon: React.FC<{ size: number }> }
> = {
	confirmed: { label: "Подтверждён", bg: "rgba(16, 185, 129, 0.12)", color: "#059669", icon: CheckCircle2 },
	scheduled: { label: "Запланирован", bg: "rgba(2, 132, 199, 0.12)", color: "#0284c7", icon: Clock },
	completed: { label: "Завершён", bg: "rgba(100, 116, 139, 0.12)", color: "#64748b", icon: CheckCircle2 },
	cancelled: { label: "Отменён", bg: "rgba(239, 68, 68, 0.12)", color: "#dc2626", icon: XCircle },
	reschedule_requested: { label: "Запрос переноса", bg: "rgba(245, 158, 11, 0.12)", color: "#d97706", icon: RefreshCw },
};

export const AppointmentsTab: React.FC<AppointmentsTabProps> = ({
	data,
	onOpenReceptionQr,
	onOpenReschedule,
	onOpenBooking,
	onOpenSelfCheckin,
	onCancelAppointment,
	onShowToast,
}) => {
	const [filter, setFilter] = useState<AppointmentFilterType>("upcoming");
	const [cancellingAptId, setCancellingAptId] = useState<string | null>(null);
	const [selectedReason, setSelectedReason] = useState<string>(CANCELLATION_REASONS[0] || "Изменились личные планы");
	const [cancellationNote, setCancellationNote] = useState<string>("");
	const [localCancelledIds, setLocalCancelledIds] = useState<ReadonlySet<string>>(new Set());
	const [expandedPrepAptId, setExpandedPrepAptId] = useState<string | null>(null);

	const allAppointments = useMemo(() => {
		return (data.appointments || []).map((apt) => {
			if (localCancelledIds.has(apt.id)) {
				return { ...apt, status: "cancelled" as const };
			}
			return apt;
		});
	}, [data.appointments, localCancelledIds]);

	const { upcomingAppointments, pastAppointments } = useMemo(() => {
		const today = new Date().toISOString().slice(0, 10);
		const upcoming: PatientAppointment[] = [];
		const past: PatientAppointment[] = [];

		for (const apt of allAppointments) {
			const isPastDate = apt.dateIso < today;
			const isPastStatus = apt.status === "completed" || apt.status === "cancelled";
			if (isPastDate || isPastStatus) {
				past.push(apt);
			} else {
				upcoming.push(apt);
			}
		}

		upcoming.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
		past.sort((a, b) => b.dateIso.localeCompare(a.dateIso));
		return { upcomingAppointments: upcoming, pastAppointments: past };
	}, [allAppointments]);

	const displayedAppointments = useMemo(() => {
		if (filter === "upcoming") return upcomingAppointments;
		if (filter === "past") return pastAppointments;
		return [...upcomingAppointments, ...pastAppointments];
	}, [filter, upcomingAppointments, pastAppointments]);

	const handleExportIcs = useCallback((apt: PatientAppointment) => {
		const calDates = getAppointmentCalendarDates(apt.dateIso, apt.timeRu);
		const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//DENTE Dental CRM//Patient Cabinet//RU\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\nBEGIN:VEVENT\r\nUID:dente-appt-${apt.id}-${Date.now()}@dente.ru\r\nDTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z\r\nDTSTART:${calDates.startCompact}\r\nDTEND:${calDates.endCompact}\r\nSUMMARY:Прием в DENTE: ${apt.doctorName}\r\nDESCRIPTION:Процедура: ${apt.titleRu}\\nКлиника: ${apt.clinicName}, ${apt.roomNumber}\\nАдрес: ${apt.clinicAddressRu}\r\nLOCATION:${apt.clinicName}, ${apt.roomNumber}\r\nSTATUS:CONFIRMED\r\nBEGIN:VALARM\r\nTRIGGER:-PT2H\r\nACTION:DISPLAY\r\nDESCRIPTION:Напоминание о приеме в клинике DENTE через 2 часа\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

		const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `Dente_Appointment_${apt.dateIso.slice(0, 10)}.ics`;
		a.click();
		URL.revokeObjectURL(url);
		onShowToast?.("Файл iCal (.ics) успешно сформирован");
	}, [onShowToast]);

	const handleExportGoogle = useCallback((apt: PatientAppointment) => {
		const calDates = getAppointmentCalendarDates(apt.dateIso, apt.timeRu);
		const title = encodeURIComponent(`Прием в DENTE: ${apt.doctorName}`);
		const details = encodeURIComponent(`Процедура: ${apt.titleRu}\nКлиника: ${apt.clinicName}, ${apt.roomNumber}\nАдрес: ${apt.clinicAddressRu}`);
		const location = encodeURIComponent(`${apt.clinicName}, ${apt.roomNumber}`);
		window.open(`https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${calDates.startCompact}/${calDates.endCompact}&details=${details}&location=${location}`, "_blank");
	}, []);

	const handleExportYandex = useCallback((apt: PatientAppointment) => {
		const calDates = getAppointmentCalendarDates(apt.dateIso, apt.timeRu);
		const name = encodeURIComponent(`Прием в DENTE: ${apt.doctorName}`);
		const desc = encodeURIComponent(`Процедура: ${apt.titleRu}\nКлиника: ${apt.clinicName}, ${apt.roomNumber}\nАдрес: ${apt.clinicAddressRu}`);
		const location = encodeURIComponent(`${apt.clinicName}, ${apt.roomNumber}`);
		window.open(`https://calendar.yandex.ru/event/new?name=${name}&start_ts=${calDates.startYandex}&end_ts=${calDates.endYandex}&description=${desc}&location=${location}`, "_blank");
	}, []);

	const handleConfirmCancellation = useCallback((aptId: string) => {
		const fullReason = cancellationNote.trim() ? `${selectedReason}: ${cancellationNote.trim()}` : selectedReason;
		setLocalCancelledIds((prev) => new Set([...prev, aptId]));
		setCancellingAptId(null);
		setCancellationNote("");
		onCancelAppointment?.(aptId, fullReason);
		onShowToast?.("Запись на приём успешно отменена");
	}, [selectedReason, cancellationNote, onCancelAppointment, onShowToast]);

	const formatFullDateRu = (dateIso: string) => {
		try {
			const parsed = new Date(dateIso);
			if (Number.isNaN(parsed.getTime())) return dateIso;
			return parsed.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", weekday: "short" });
		} catch (err) {
			clientLogger.warn("[AppointmentsTab] Failed to format date:", err);
			return dateIso;
		}
	};

	const filterTabs = [
		{ id: "upcoming" as const, label: "Предстоящие", count: upcomingAppointments.length },
		{ id: "past" as const, label: "Прошедшие", count: pastAppointments.length },
		{ id: "all" as const, label: "Все", count: allAppointments.length },
	];

	return (
		<div className="pc-appointments-tab" data-testid="pc-appointments-tab" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
			<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", paddingBottom: "12px", borderBottom: "1px solid var(--pc-border, var(--line))" }}>
				<DenteSegmented
					size="sm"
					ariaLabel="Фильтр записей"
					value={filter}
					onChange={setFilter}
					className="pc-seg-controls"
					options={filterTabs.map((t) => ({
						value: t.id,
						label: t.label,
						count: t.count,
					}))}
				/>

				{onOpenBooking && (
					<DenteButton
						variant="primary"
						size="md"
						className="pc-btn-primary"
						onClick={onOpenBooking}
						leftIcon={<Plus className="w-4 h-4" />}
						data-testid="btn-book-new-appointment"
					>
						Записаться на приём
					</DenteButton>
				)}
			</div>

			{displayedAppointments.length === 0 ? (
				<div className="pc-empty-state" style={{ padding: "48px 24px", textAlign: "center", background: "var(--pc-surface, var(--paper))", borderRadius: "12px", border: "1px dashed var(--pc-border, var(--line))" }}>
					<Calendar size={40} style={{ color: "var(--pc-text-muted, var(--ink-muted))", marginBottom: "12px" }} />
					<h3 style={{ margin: "0 0 6px 0", fontSize: "1.125rem", color: "var(--pc-text-main, var(--ink))" }}>
						{filter === "upcoming" ? "Нет запланированных приёмов" : "История приёмов пуста"}
					</h3>
					<p style={{ margin: "0 0 18px 0", fontSize: "0.875rem", color: "var(--pc-text-muted, var(--ink-muted))" }}>
						{filter === "upcoming" ? "Запишитесь на плановый профилактический осмотр или консультацию" : "Здесь будут отображаться ваши завершённые визиты и протоколы приёмов"}
					</p>
					{onOpenBooking && (
						<DenteButton
							variant="primary"
							size="md"
							className="pc-btn-primary"
							onClick={onOpenBooking}
						>
							Выбрать удобное время
						</DenteButton>
					)}
				</div>
			) : (
				<div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
					{displayedAppointments.map((apt) => {
						const isCancelling = cancellingAptId === apt.id;
						const isPast = apt.status === "completed" || apt.status === "cancelled";
						const isPrepExpanded = expandedPrepAptId === apt.id;
						const badge = STATUS_BADGE_CONFIG[apt.status] || STATUS_BADGE_CONFIG.scheduled;
						const BadgeIcon = badge.icon;
						const yandexMapsUrl = `https://yandex.ru/maps/?text=${encodeURIComponent(apt.clinicAddressRu || apt.clinicName || "DENTE")}`;

						return (
							<article
								key={apt.id}
								className={`pc-appointment-card ${isPast ? "pc-appt-past" : ""}`}
								data-testid={`appointment-card-${apt.id}`}
								style={{
									background: "var(--pc-surface, #ffffff)",
									border: "1px solid var(--pc-border, #e2e8f0)",
									borderRadius: "12px",
									padding: "16px 20px",
									display: "flex",
									flexDirection: "column",
									gap: "12px",
									boxShadow: isPast ? "none" : "0 2px 8px rgba(0,0,0,0.04)",
									opacity: apt.status === "cancelled" ? 0.65 : 1,
								}}
							>
								<div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "8px" }}>
									<div style={{ display: "flex", alignItems: "baseline", gap: "12px" }}>
										<span style={{ fontSize: "1.25rem", fontWeight: 700, color: isPast ? "var(--pc-text-muted, #64748b)" : "var(--pc-primary, #0284c7)" }}>
											{apt.timeRu || "12:00"}
										</span>
										<span style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--pc-text-main, #1e293b)" }}>
											{formatFullDateRu(apt.dateIso)}
										</span>
									</div>

									<span style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px 10px", borderRadius: "9999px", fontSize: "0.75rem", fontWeight: 600, background: badge.bg, color: badge.color }}>
										<BadgeIcon size={13} />
										{badge.label}
									</span>
								</div>

								<div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
									<strong style={{ fontSize: "1rem", color: "var(--pc-text-main, #0f172a)" }}>{apt.titleRu}</strong>
									<div style={{ fontSize: "0.875rem", color: "var(--pc-text-muted, #475569)" }}>
										Врач: <strong style={{ color: "var(--pc-text-main, #1e293b)" }}>{apt.doctorName}</strong>
										{apt.doctorSpecialtyRu ? ` (${apt.doctorSpecialtyRu})` : ""}
									</div>
									<div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.8125rem", color: "var(--pc-text-muted, #64748b)" }}>
										<MapPin size={14} style={{ color: "var(--pc-primary, #0284c7)", flexShrink: 0 }} />
										<span>{apt.clinicName} &bull; {apt.roomNumber}{apt.clinicAddressRu ? ` (${apt.clinicAddressRu})` : ""}</span>
									</div>
									{typeof apt.priceRub === "number" && (
										<div style={{ fontSize: "0.875rem", fontWeight: 600, marginTop: "2px" }}>
											Стоимость приема: <span style={{ color: apt.priceRub > 0 ? "var(--pc-text-main, #0f172a)" : "#059669" }}>
												{apt.priceRub > 0 ? formatRubles(apt.priceRub) : "Бесплатно (входит в план / гарантия)"}
											</span>
										</div>
									)}
								</div>

								{apt.preparationInstructionsRu && apt.preparationInstructionsRu.length > 0 && (
									<div style={{ background: "var(--pc-bg-subtle, var(--paper-soft))", border: "1px solid var(--pc-border, var(--line))", borderRadius: "8px", overflow: "hidden" }}>
										<DenteButton
											variant="ghost"
											size="sm"
											fullWidth
											onClick={() => setExpandedPrepAptId(isPrepExpanded ? null : apt.id)}
											rightIcon={isPrepExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
											className="!justify-between !text-[var(--primary)] font-semibold"
										>
											<span className="flex items-center gap-1.5">
												<AlertCircle className="w-3.5 h-3.5" />
												Рекомендации по подготовке к приёму ({apt.preparationInstructionsRu.length})
											</span>
										</DenteButton>
										{isPrepExpanded && (
											<ul style={{ margin: 0, padding: "0 16px 10px 32px", fontSize: "0.8125rem", color: "var(--pc-text-main, var(--ink))", lineHeight: 1.5 }}>
												{apt.preparationInstructionsRu.map((item, idx) => (
													<li key={idx} style={{ marginBottom: "4px" }}>{item}</li>
												))}
											</ul>
										)}
									</div>
								)}

								{!isPast && (
									<div style={{ display: "flex", flexWrap: "wrap", gap: "8px", paddingTop: "6px", borderTop: "1px solid var(--pc-border, var(--line))" }}>
										{onOpenSelfCheckin && (
											<DenteButton
												variant="secondary"
												size="md"
												className="pc-btn-secondary !bg-[var(--primary-soft)] !border-[var(--primary)]/40 !text-[var(--primary)] font-bold"
												onClick={() => onOpenSelfCheckin(apt)}
												leftIcon={<CheckCircle2 className="w-4 h-4" />}
												data-testid={`btn-checkin-${apt.id}`}
												title="Подтвердить прибытие в клинику и получить талон"
											>
												Я на месте (чекин)
											</DenteButton>
										)}
										{onOpenReceptionQr && (
											<DenteButton
												variant="secondary"
												size="md"
												className="pc-btn-secondary"
												onClick={() => onOpenReceptionQr(apt)}
												leftIcon={<QrCode className="w-4 h-4" />}
												data-testid={`btn-reception-qr-${apt.id}`}
											>
												QR для входа
											</DenteButton>
										)}
										<a
											href={yandexMapsUrl}
											target="_blank"
											rel="noreferrer"
											className="pc-btn-secondary"
											title="Открыть маршрут в Яндекс.Картах"
											style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "6px 12px", minHeight: "44px", borderRadius: "8px", fontSize: "0.8125rem", fontWeight: 500, textDecoration: "none", touchAction: "manipulation" }}
										>
											<MapPin size={14} className="pc-icon-warning" />
											<span>Маршрут</span>
										</a>
										{onOpenReschedule && (
											<DenteButton
												variant="secondary"
												size="md"
												className="pc-btn-secondary"
												onClick={() => onOpenReschedule(apt)}
												leftIcon={<Clock className="w-4 h-4" />}
												data-testid={`btn-reschedule-${apt.id}`}
											>
												Перенести приём
											</DenteButton>
										)}
										<DenteButton
											variant="secondary"
											size="sm"
											className="pc-btn-secondary"
											onClick={() => handleExportIcs(apt)}
											leftIcon={<CalendarPlus className="w-3.5 h-3.5" />}
											title="Скачать событие Apple iCal (.ics)"
										>
											iCal
										</DenteButton>
										<DenteButton
											variant="secondary"
											size="sm"
											className="pc-btn-secondary"
											onClick={() => handleExportGoogle(apt)}
											leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
											title="Добавить в Google Календарь"
										>
											Google
										</DenteButton>
										<DenteButton
											variant="secondary"
											size="sm"
											className="pc-btn-secondary"
											onClick={() => handleExportYandex(apt)}
											leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
											title="Добавить в Яндекс Календарь"
										>
											Яндекс
										</DenteButton>
										<DenteButton
											variant="destructive-ghost"
											size="sm"
											className="pc-btn-secondary ml-auto"
											onClick={() => setCancellingAptId(isCancelling ? null : apt.id)}
											leftIcon={<Ban className="w-3.5 h-3.5" />}
											data-testid={`btn-cancel-trigger-${apt.id}`}
										>
											Отменить
										</DenteButton>
									</div>
								)}

								{isCancelling && (
									<div
										className="pc-cancellation-drawer"
										data-testid={`cancellation-drawer-${apt.id}`}
										style={{ marginTop: "8px", padding: "14px 16px", background: "rgba(239, 68, 68, 0.04)", border: "1px solid rgba(239, 68, 68, 0.25)", borderRadius: "8px", display: "flex", flexDirection: "column", gap: "10px" }}
									>
										<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
											<AlertTriangle size={18} style={{ color: "var(--bad-fg)", flexShrink: 0 }} />
											<strong style={{ fontSize: "0.875rem", color: "var(--bad-fg)" }}>Отмена записи на приём</strong>
										</div>
										<p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--pc-text-muted, var(--ink-muted))", lineHeight: 1.4 }}>
											Отмена освободит время в расписании врача. Если вам требуется другое время, рекомендуем нажать «Перенести приём».
										</p>
										<div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
											<label style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--pc-text-main, var(--ink))" }}>Укажите причину отмены:</label>
											<select
												value={selectedReason}
												onChange={(e) => setSelectedReason(e.target.value)}
												style={{ padding: "7px 10px", fontSize: "0.8125rem", borderRadius: "6px", border: "1px solid var(--pc-border, var(--line))", background: "var(--pc-surface, var(--paper))", color: "var(--pc-text-main, var(--ink))" }}
											>
												{CANCELLATION_REASONS.map((r) => (<option key={r} value={r}>{r}</option>))}
											</select>
										</div>
										<div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
											<label style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--pc-text-muted, var(--ink-muted))" }}>Комментарий (необязательно):</label>
											<input
												type="text"
												value={cancellationNote}
												onChange={(e) => setCancellationNote(e.target.value)}
												placeholder="Дополнительные детали..."
												maxLength={150}
												style={{ padding: "6px 10px", fontSize: "0.8125rem", borderRadius: "6px", border: "1px solid var(--pc-border, var(--line))", background: "var(--pc-surface, var(--paper))", color: "var(--pc-text-main, var(--ink))" }}
											/>
										</div>
										<div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap", marginTop: "4px" }}>
											<DenteButton variant="secondary" size="sm" className="pc-btn-secondary" onClick={() => setCancellingAptId(null)}>
												Сохранить запись
											</DenteButton>
											{onOpenReschedule && (
												<DenteButton
													variant="secondary"
													size="sm"
													className="pc-btn-secondary !text-[var(--primary)]"
													onClick={() => { setCancellingAptId(null); onOpenReschedule(apt); }}
												>
													Перенести вместо отмены
												</DenteButton>
											)}
											<DenteButton
												variant="destructive"
												size="sm"
												onClick={() => handleConfirmCancellation(apt.id)}
												data-testid={`btn-confirm-cancel-${apt.id}`}
											>
												Подтвердить отмену
											</DenteButton>
										</div>
									</div>
								)}
							</article>
						);
					})}
				</div>
			)}
		</div>
	);
};

export default AppointmentsTab;
