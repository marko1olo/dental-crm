import type { UrgentScheduleRequest } from "@dental/shared";
import { AlertTriangle, Check, Clock, Flame, Stethoscope, User } from "lucide-react";
import React, { useEffect, useState } from "react";
import {
	fetchUrgentScheduleRequestsApi,
	resolveUrgentScheduleRequestApi,
} from "../../services/scheduleApi";
import { actionFailureToast } from "../../lib/panelStateText";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";

export interface UrgentScheduleRequestsWidgetProps {
	readonly onBookUrgentRequest?: ((request: UrgentScheduleRequest) => void) | undefined;
	readonly initialRequests?: readonly UrgentScheduleRequest[] | undefined;
}

export async function fetchUrgentScheduleRequests(): Promise<UrgentScheduleRequest[]> {
	return fetchUrgentScheduleRequestsApi();
}

export async function resolveUrgentScheduleRequest(id: string): Promise<{ ok: boolean; status: number }> {
	await resolveUrgentScheduleRequestApi(id);
	return { ok: true, status: 200 };
}

export function removeResolvedUrgentRequest(
	requests: readonly UrgentScheduleRequest[],
	id: string,
): UrgentScheduleRequest[] {
	return requests.filter((r) => r.id !== id);
}

function readErrorStatus(err: unknown): number | null {
	if (typeof err !== "object" || err === null) return null;
	const status = Reflect.get(err, "status");
	return typeof status === "number" ? status : null;
}

export function UrgentScheduleRequestsWidget({
	onBookUrgentRequest,
	initialRequests,
}: UrgentScheduleRequestsWidgetProps = {}) {
	const [requests, setRequests] = useState<UrgentScheduleRequest[]>(() =>
		initialRequests ? [...initialRequests] : [],
	);
	const [loading, setLoading] = useState<boolean>(initialRequests === undefined);
	const [error, setError] = useState<string | null>(null);
	const [reloadToken, setReloadToken] = useState(0);

	useEffect(() => {
		if (initialRequests !== undefined) return;
		let active = true;
		setLoading(true);
		setError(null);
		fetchUrgentScheduleRequests()
			.then((data) => {
				if (!active) return;
				setRequests(data);
				setLoading(false);
			})
			.catch((err) => {
				if (!active) return;
				logger.error("Failed to fetch urgent requests", err);
				setError("Не удалось загрузить срочные обращения");
				setLoading(false);
			});

		return () => {
			active = false;
		};
	}, [reloadToken, initialRequests]);

	const handleResolve = async (id: string) => {
		try {
			const res = await resolveUrgentScheduleRequest(id);
			if (res.ok) {
				setRequests((prev) => removeResolvedUrgentRequest(prev, id));
			} else {
				showToast(
					actionFailureToast(
						"Не удалось закрыть обращение — оно осталось в списке",
						res.status,
					),
					"error",
				);
			}
		} catch (err) {
			showToast(
				actionFailureToast(
					"Не удалось закрыть обращение — оно осталось в списке",
					readErrorStatus(err),
				),
				"error",
			);
			logger.error("Failed to resolve urgent request", err);
		}
	};

	if (loading) {
		return null;
	}

	if (error) {
		return null;
	}

	if (requests.length === 0) {
		return null;
	}

	return (
		<div className="flex flex-col gap-2.5" data-testid="urgent-schedule-requests-widget">
			<div className="flex items-center justify-between">
				<h3
					className="text-sm font-bold m-0 flex items-center gap-1.5"
					style={{ color: "var(--ink)" }}
				>
					<Flame size={16} className="text-[var(--bad-fg)] shrink-0" />
					<span>Срочные запросы на приём</span>
				</h3>
				<span className="inline-flex rounded-full bg-[var(--paper)] shrink-0">
					<span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]">
						{requests.length}
					</span>
				</span>
			</div>
			{requests.map((r) => (
				<div
					key={r.id}
					className="rounded-xl border space-y-2.5 transition-all"
					style={{
						padding: "12px 16px",
						borderColor: "var(--line)",
						background: "var(--surface)",
						color: "var(--ink)",
					}}
					data-testid={`urgent-request-card-${r.id}`}
				>
					<div className="font-semibold text-xs flex items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 min-w-0">
							<User size={14} className="text-[var(--teal-text)] shrink-0" />
							<span className="truncate font-bold text-sm text-[var(--ink)]">{r.patientName}</span>
						</div>
						<span
							className="text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0"
							style={{
								borderColor: "color-mix(in srgb, var(--bad-fg) 30%, transparent)",
								background: "var(--bad-bg)",
								color: "var(--bad-fg)",
							}}
						>
							{r.requestType}
						</span>
					</div>
					<div
						className="text-xs space-y-1"
						style={{ color: "var(--muted)" }}
					>
						<div className="flex items-center gap-1">
							<AlertTriangle size={13} className="text-[var(--warn-fg)] shrink-0" />
							<span>Уровень срочности: </span>
							<strong style={{ color: "var(--ink)" }}>{r.urgencyLevel}</strong>
						</div>
						<div className="flex items-center gap-1">
							<Stethoscope size={13} className="text-[var(--teal-text)] shrink-0" />
							<span>Врач: </span>
							<span style={{ color: "var(--ink)" }}>
								{r.doctorName || "Любой свободный дежурный врач"}
							</span>
						</div>
						<div className="flex items-center gap-1">
							<Clock size={13} className="text-[var(--info-fg)] shrink-0" />
							<span>Желаемое время: </span>
							<span style={{ color: "var(--ink)" }}>
								{r.preferredSlotTime || "Ближайшее свободное (срочно)"}
							</span>
						</div>
					</div>
					<div className="flex items-center gap-2 pt-1">
						<DenteButton
							type="button"
							variant="destructive"
							size="md"
							clinicalAutonomy
							onClick={() => {
								if (onBookUrgentRequest) {
									onBookUrgentRequest(r);
								} else {
									showToast(`Срочная запись для «${r.patientName}»`, "info");
								}
							}}
							leftIcon={<Flame size={15} className="text-current shrink-0" />}
							className="flex-1 min-h-[44px]"
							data-testid={`urgent-request-book-btn-${r.id}`}
							title="Назначить в расписание при острой боли"
						>
							Записать срочно
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => handleResolve(r.id)}
							leftIcon={<Check size={14} className="text-current shrink-0" />}
							className="min-h-[44px]"
							data-testid={`urgent-request-resolve-btn-${r.id}`}
							title="Отметить обращение решённым"
						>
							Решено
						</DenteButton>
					</div>
				</div>
			))}
		</div>
	);
}
