import React, { useState } from "react";
import { ChevronDown, Sparkles, UserX, XCircle } from "lucide-react";
import {
	APPOINTMENT_REFUSAL_REASONS_CATALOG,
	parseStrictAppointmentDateTimeMs,
	resolveValidIanaTimeZone,
	type Appointment,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui";

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_WALL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

function wallClockKey(
	year: number,
	month: number,
	day: number,
	hour: number,
	minute: number,
	second: number,
): number {
	return (
		year * 10_000_000_000 +
		month * 100_000_000 +
		day * 1_000_000 +
		hour * 10_000 +
		minute * 100 +
		second
	);
}

/**
 * Определяет в таймзоне клиники, является ли слот записи текущим или будущим (ещё не завершился).
 */
export function isFutureOrCurrentAppointmentSlot(
	appointment: Pick<Appointment, "startsAt" | "endsAt">,
	clinicTimezone?: string | null,
	now: Date | number = Date.now(),
): boolean {
	const tz = resolveValidIanaTimeZone(clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE);
	const nowMs = now instanceof Date ? now.getTime() : now;
	if (!Number.isFinite(nowMs)) return false;

	const rawTarget = (appointment.endsAt || appointment.startsAt || "").trim();
	if (!rawTarget) return false;

	const strictIsoMs = parseStrictAppointmentDateTimeMs(rawTarget);
	if (strictIsoMs !== null) {
		return strictIsoMs > nowMs;
	}

	if (DATE_ONLY_RE.test(rawTarget)) {
		try {
			const { endUtc } = getClinicDayBoundsUtc(rawTarget, tz);
			return endUtc.getTime() > nowMs;
		} catch (err) {
			clientLogger.warn("[CancellationMenuSection] Некорректная дата слота записи", err, {
				module: "Schedule",
			});
			return false;
		}
	}

	const wallMatch = LOCAL_WALL_DATETIME_RE.exec(rawTarget);
	if (wallMatch) {
		const slotKey = wallClockKey(
			Number(wallMatch[1]),
			Number(wallMatch[2]),
			Number(wallMatch[3]),
			Number(wallMatch[4]),
			Number(wallMatch[5]),
			Number(wallMatch[6] ?? "0"),
		);
		const nowParts = getClinicWallClockParts(nowMs, tz);
		const nowKey = wallClockKey(
			nowParts.year,
			nowParts.month,
			nowParts.day,
			nowParts.hour,
			nowParts.minute,
			nowParts.second,
		);
		return slotKey > nowKey;
	}

	const fallbackMs = Date.parse(rawTarget);
	return Number.isFinite(fallbackMs) && fallbackMs > nowMs;
}

export async function executeCancellationWithWaitlistOffer(params: {
	readonly appointment: Appointment;
	readonly statusToSet: Appointment["status"];
	readonly noteAppend?: string | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly now?: Date | number | undefined;
	readonly handleQuickStatusChange: (status: Appointment["status"], noteAppend?: string) => Promise<boolean | void> | void;
	readonly onFreeSlotToWaitlist?: ((appointment: Appointment) => void) | undefined;
	readonly onClose?: (() => void) | undefined;
}): Promise<boolean> {
	const {
		appointment,
		statusToSet,
		noteAppend,
		clinicTimezone,
		now,
		handleQuickStatusChange,
		onFreeSlotToWaitlist,
		onClose,
	} = params;

	onClose?.();
	try {
		const res = await handleQuickStatusChange(statusToSet, noteAppend);
		if (res === false) {
			return false;
		}
	} catch (err) {
		clientLogger.warn("[CancellationMenuSection] Не удалось обновить статус записи", err, {
			module: "Schedule",
		});
		return false;
	}

	if (
		onFreeSlotToWaitlist &&
		isFutureOrCurrentAppointmentSlot(appointment, clinicTimezone, now)
	) {
		showToast(
			statusToSet === "no_show"
				? "Отмечена неявка пациента. Время освободилось."
				: "Запись отменена. Время в расписании освободилось.",
			"info",
			7000,
			{
				label: "Подобрать из листа ожидания",
				ariaLabel: "Подобрать пациента из листа ожидания на освободившееся время",
				onAction: () => {
					onFreeSlotToWaitlist(appointment);
				},
			},
		);
		return true;
	}
	return false;
}

export function CancellationMenuSection({
	appointment,
	isQuickStatusUpdating,
	handleQuickStatusChange,
	onFreeSlotToWaitlist,
	clinicTimezone,
	onClose,
}: {
	appointment: Appointment;
	isQuickStatusUpdating: boolean;
	handleQuickStatusChange: (status: Appointment["status"], noteAppend?: string) => Promise<boolean | void> | void;
	onFreeSlotToWaitlist?: ((appointment: Appointment) => void) | undefined;
	clinicTimezone?: string | null | undefined;
	onClose: () => void;
}) {
	const [isRefusalReasonsOpen, setIsRefusalReasonsOpen] = useState(false);

	const runCancellationWithWaitlistOffer = async (
		statusToSet: Appointment["status"],
		noteAppend?: string,
	) => {
		setIsRefusalReasonsOpen(false);
		await executeCancellationWithWaitlistOffer({
			appointment,
			statusToSet,
			noteAppend,
			clinicTimezone,
			handleQuickStatusChange,
			onFreeSlotToWaitlist,
			onClose,
		});
	};

	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Статус и отмена
			</div>
			<DenteButton
				variant="destructive-ghost"
				size="sm"
				fullWidth
				loading={isQuickStatusUpdating}
				clinicalAutonomy
				role="menuitem"
				onClick={() => setIsRefusalReasonsOpen((prev) => !prev)}
				title="Отменить приём"
				data-testid="appointment-card-refusal-menu-trigger"
				leftIcon={<XCircle />}
				rightIcon={<ChevronDown className={`transition-transform ${isRefusalReasonsOpen ? "rotate-180" : ""}`} />}
				className="justify-between"
			>
				Отменить приём
			</DenteButton>
			{isRefusalReasonsOpen && (
				<div className="rounded-xl bg-[var(--paper)] my-1">
					<div className="p-1 rounded-xl bg-[var(--bad-bg)] border border-[var(--bad-line)] space-y-0.5 max-h-[190px] overflow-y-auto [scrollbar-width:thin]" data-testid="appointment-card-refusal-reasons-dropdown">
						<div className="text-[11px] font-semibold text-[var(--bad-fg)] px-1">Причины отмены:</div>
						{APPOINTMENT_REFUSAL_REASONS_CATALOG.map((refuse) => (
							<DenteButton
								key={refuse.id}
								variant="ghost"
								size="sm"
								fullWidth
								onClick={() => {
									const statusToSet = refuse.code.startsWith("no_show") ? "no_show" : "cancelled";
									void runCancellationWithWaitlistOffer(statusToSet, `[Отмена: ${refuse.nameRu}]`);
								}}
								className="justify-start text-[11px] text-[var(--ink)]"
								data-testid={`appointment-card-refusal-reason-${refuse.code}`}
								title={`${refuse.nameRu} (${refuse.responsibility === "clinic" ? "Клиника" : refuse.responsibility === "patient" ? "Пациент" : "Система"})`}
							>
								{refuse.nameRu}
							</DenteButton>
						))}
					</div>
				</div>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				disabled={isQuickStatusUpdating}
				role="menuitem"
				data-testid="appointment-card-free-to-waitlist-btn"
				onClick={() => {
					void (async () => {
						let cancelledOk = true;
						try {
							const res = await handleQuickStatusChange("cancelled", "Освобождено под лист ожидания");
							if (res === false) cancelledOk = false;
						} catch (err) {
							cancelledOk = false;
							clientLogger.warn(
								"[CancellationMenuSection] Не удалось отменить запись перед открытием листа ожидания",
								err,
								{ module: "Schedule" },
							);
						}
						onClose();
						if (cancelledOk && onFreeSlotToWaitlist) {
							onFreeSlotToWaitlist(appointment);
						}
					})();
				}}
				title="Отменить приём и подобрать пациента из листа ожидания"
				leftIcon={<Sparkles />}
				className="justify-between text-[var(--primary-text)]"
			>
				<span>В лист ожидания (отмена)</span>
			</DenteButton>
			<DenteButton
				variant="destructive-ghost"
				size="sm"
				fullWidth
				disabled={isQuickStatusUpdating}
				role="menuitem"
				onClick={() => {
					void runCancellationWithWaitlistOffer("cancelled");
				}}
				title="Отменить приём без указания причины"
				leftIcon={<XCircle />}
				className="justify-start"
			>
				Отменить без причины
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				disabled={isQuickStatusUpdating}
				role="menuitem"
				onClick={() => {
					void runCancellationWithWaitlistOffer("no_show");
				}}
				title="Отметить: пациент не явился"
				leftIcon={<UserX />}
				className="justify-start text-[var(--ink)]"
			>
				Не явился
			</DenteButton>
		</>
	);
}
