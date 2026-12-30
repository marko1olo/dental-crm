/**
 * PatientChatContextPane.tsx — Правая контекстная колонка пациента в пульте оператора (3-колоночный чат)
 * Показывает баланс (в копейках через DenteMoney), ближайший визит, активный план лечения и историю звонков.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { rublesToKopecks } from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import {
	Calendar,
	FileText,
	PauseCircle,
	PhoneIncoming,
	PhoneOutgoing,
	RefreshCw,
	ShieldCheck,
	Sparkles,
	Wallet,
} from "lucide-react";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { parseJsonResponse } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { formatPhoneDisplay } from "../../../store/telephonyStore";
import {
	fetchPatientAutopilotContext,
	formatSequenceKindRu,
	stopAutopilotSequenceRequest,
	type PatientAutopilotContextDto,
} from "../../../features/revenue-autopilot";
import { showToast } from "../../GlobalToast";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteEmptyState } from "../../ui/DenteEmptyState";
import { DenteMoney } from "../../ui/DenteMoney";
import { getSourceBadgeInfo } from "./constants";
import type { InboxConversation } from "./types";

interface PatientAppointmentBrief {
	readonly id: string;
	readonly startsAt: string;
	readonly reason: string;
	readonly doctorName: string;
	readonly status: string;
}

interface PatientPlanBrief {
	readonly id: string;
	readonly title: string;
	readonly totalKopecks: number;
	readonly status: string;
}

interface CallTimelineBrief {
	readonly id: string;
	readonly direction: "inbound" | "outbound";
	readonly happenedAt: string;
	readonly summary: string;
	readonly durationSec: number | null;
}

interface PatientContextSnapshot {
	readonly balanceKopecks: number | null;
	readonly nextVisit: PatientAppointmentBrief | null;
	readonly activePlan: PatientPlanBrief | null;
	readonly recentCalls: readonly CallTimelineBrief[];
}

export interface PatientChatContextPaneProps {
	readonly activeConv: InboxConversation | null;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly onOpenQuickBooking: () => void;
	readonly onOpenLinkPatient: () => void;
	readonly onInsertTextToComposer: (text: string) => void;
	readonly externalRefreshKey?: number | undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(obj: Record<string, unknown>, key: string): string | null {
	const raw = obj[key];
	return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function readFiniteNumber(obj: Record<string, unknown>, key: string): number | null {
	const raw = obj[key];
	if (typeof raw === "number" && Number.isFinite(raw)) return raw;
	if (typeof raw === "string" && raw.trim().length > 0) {
		const parsed = Number(raw);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

function parsePortalSnapshot(portalPayload: unknown, callsPayload: unknown): PatientContextSnapshot {
	const root = isPlainObject(portalPayload) && isPlainObject(portalPayload.data)
		? portalPayload.data
		: isPlainObject(portalPayload)
			? portalPayload
			: {};

	const patientObj = isPlainObject(root.patient) ? root.patient : null;
	let balanceKopecks: number | null = null;
	if (patientObj) {
		const kopecksDirect = readFiniteNumber(patientObj, "balanceKopecks")
			?? readFiniteNumber(patientObj, "depositBalanceKopecks");
		if (kopecksDirect !== null) {
			balanceKopecks = Math.round(kopecksDirect);
		} else {
			const rubBalance = readFiniteNumber(patientObj, "balanceRub")
				?? readFiniteNumber(patientObj, "depositBalanceRub");
			if (rubBalance !== null) {
				balanceKopecks = rublesToKopecks(rubBalance);
			}
		}
	}

	const rawAppointments = Array.isArray(root.appointments) ? root.appointments : [];
	const doctorsMap = new Map<string, string>();
	if (Array.isArray(root.doctors)) {
		for (const doc of root.doctors) {
			if (!isPlainObject(doc)) continue;
			const id = readString(doc, "id");
			const name = readString(doc, "fullName") ?? readString(doc, "name");
			if (id && name) doctorsMap.set(id, name);
		}
	}

	const nowMs = Date.now();
	let nextVisit: PatientAppointmentBrief | null = null;
	for (const rawAppt of rawAppointments) {
		if (!isPlainObject(rawAppt)) continue;
		const id = readString(rawAppt, "id");
		const startsAt = readString(rawAppt, "startsAt");
		const status = readString(rawAppt, "status") ?? "planned";
		if (!id || !startsAt || status === "cancelled" || status === "canceled") continue;
		const startsMs = Date.parse(startsAt);
		if (!Number.isFinite(startsMs) || startsMs < nowMs - 30 * 60 * 1000) continue;
		if (!nextVisit || startsMs < Date.parse(nextVisit.startsAt)) {
			const doctorId = readString(rawAppt, "doctorUserId");
			nextVisit = {
				id,
				startsAt,
				reason: readString(rawAppt, "reason") ?? "Плановый приём",
				doctorName: (doctorId ? doctorsMap.get(doctorId) : null) ?? "",
				status,
			};
		}
	}

	const rawPlans = Array.isArray(root.plans) ? root.plans : [];
	let activePlan: PatientPlanBrief | null = null;
	for (const rawPlan of rawPlans) {
		if (!isPlainObject(rawPlan)) continue;
		const id = readString(rawPlan, "id");
		if (!id) continue;
		const totalKop = readFiniteNumber(rawPlan, "netTotalKopecks")
			?? readFiniteNumber(rawPlan, "totalPriceKopecks")
			?? (() => {
				const rub = readFiniteNumber(rawPlan, "totalRub") ?? readFiniteNumber(rawPlan, "totalPriceRub");
				return rub !== null ? rublesToKopecks(rub) : 0;
			})();
		activePlan = {
			id,
			title: readString(rawPlan, "title") ?? "План лечения",
			totalKopecks: Math.round(totalKop),
			status: readString(rawPlan, "status") ?? "active",
		};
		break;
	}

	const callsRoot = isPlainObject(callsPayload) && isPlainObject(callsPayload.data)
		? callsPayload.data
		: isPlainObject(callsPayload)
			? callsPayload
			: {};
	const rawTimeline = Array.isArray(callsRoot.calls)
		? callsRoot.calls
		: Array.isArray(callsRoot.timeline)
			? callsRoot.timeline
			: Array.isArray(callsRoot.items)
				? callsRoot.items
				: [];

	const recentCalls: CallTimelineBrief[] = [];
	for (const item of rawTimeline) {
		if (!isPlainObject(item)) continue;
		const id = readString(item, "id") ?? `call-${recentCalls.length + 1}`;
		const dirRaw = readString(item, "direction") ?? "inbound";
		const happenedAt = readString(item, "createdAt") ?? readString(item, "startedAt") ?? readString(item, "happenedAt");
		if (!happenedAt) continue;
		recentCalls.push({
			id,
			direction: dirRaw === "outbound" ? "outbound" : "inbound",
			happenedAt,
			summary: readString(item, "summary") ?? readString(item, "outcome") ?? "Звонок регистратуры",
			durationSec: readFiniteNumber(item, "durationSeconds") ?? readFiniteNumber(item, "durationSec"),
		});
		if (recentCalls.length >= 4) break;
	}

	return { balanceKopecks, nextVisit, activePlan, recentCalls };
}

function formatDateRu(iso: string, clinicTimezone?: string | null): string {
	const parsed = Date.parse(iso);
	if (!Number.isFinite(parsed)) return iso;
	return new Date(parsed).toLocaleString("ru-RU", {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
		timeZone: resolveClinicTimeZone(clinicTimezone),
	});
}

export const PatientChatContextPane: React.FC<PatientChatContextPaneProps> = ({
	activeConv,
	onOpenPatientCard,
	onOpenQuickBooking,
	onOpenLinkPatient,
	onInsertTextToComposer,
	externalRefreshKey = 0,
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const [snapshot, setSnapshot] = useState<PatientContextSnapshot | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadToken, setReloadToken] = useState(0);
	const [autopilotContext, setAutopilotContext] = useState<PatientAutopilotContextDto | null>(null);
	const [autopilotLoading, setAutopilotLoading] = useState(false);
	const [autopilotError, setAutopilotError] = useState<string | null>(null);
	const [isStoppingSequence, setIsStoppingSequence] = useState(false);

	const patientId = activeConv?.patientId ?? null;

	const refreshContext = useCallback(() => {
		setReloadToken((n) => n + 1);
	}, []);

	useEffect(() => {
		if (!patientId) {
			setSnapshot(null);
			setLoadError(null);
			setIsLoading(false);
			return;
		}
		const controller = new AbortController();
		setIsLoading(true);
		setLoadError(null);

		const headers = getDenteAuthHeaders();
		Promise.all([
			fetch(`/api/patients/${encodeURIComponent(patientId)}/portal`, { headers, signal: controller.signal })
				.then((portalRes) =>
					parseJsonResponse<Record<string, unknown>>(
						portalRes,
						isPlainObject,
						"Не удалось загрузить карту пациента",
					),
				),
			fetch(`/api/patients/${encodeURIComponent(patientId)}/communication-timelines`, { headers, signal: controller.signal })
				.then(async (timelineRes) => {
					if (!timelineRes.ok) return null;
					return await parseJsonResponse<Record<string, unknown>>(
						timelineRes,
						isPlainObject,
						"Не удалось загрузить историю звонков",
					);
				}),
		])
			.then(([portalJson, timelineJson]) => {
				if (!controller.signal.aborted) {
					setSnapshot(parsePortalSnapshot(portalJson, timelineJson));
				}
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				const message = err instanceof Error ? err.message : "Ошибка загрузки контекста";
				clientLogger.warn("PatientChatContextPane load failed", { patientId, message });
				setLoadError(message);
			})
			.finally(() => {
				if (!controller.signal.aborted) setIsLoading(false);
			});

		return () => controller.abort();
	}, [patientId, reloadToken]);

	useEffect(() => {
		if (!patientId) {
			setAutopilotContext(null);
			setAutopilotError(null);
			setAutopilotLoading(false);
			return;
		}
		const controller = new AbortController();
		setAutopilotLoading(true);
		setAutopilotError(null);
		fetchPatientAutopilotContext(patientId, controller.signal)
			.then((ctx) => {
				if (!controller.signal.aborted) {
					setAutopilotContext(ctx);
				}
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				const message =
					err instanceof Error ? err.message : "Не удалось загрузить статус автопилота";
				clientLogger.warn("PatientChatContextPane autopilot context failed", {
					patientId,
					message,
				});
				setAutopilotError(message);
			})
			.finally(() => {
				if (!controller.signal.aborted) setAutopilotLoading(false);
			});

		return () => controller.abort();
	}, [patientId, reloadToken, externalRefreshKey]);

	const handleStopSequence = useCallback(async () => {
		const seq = autopilotContext?.activeSequence;
		if (!seq || isStoppingSequence) return;
		setIsStoppingSequence(true);
		try {
			await stopAutopilotSequenceRequest(seq.id, "Оператор взял диалог в работу");
			setAutopilotContext((prev) =>
				prev ? { ...prev, activeSequence: null } : prev,
			);
			setReloadToken((n) => n + 1);
			showToast("Автоцепочка по пациенту остановлена", "success");
		} catch (err) {
			const message =
				err instanceof Error ? err.message : "Не удалось остановить автоцепочку";
			showToast(message, "error");
		} finally {
			setIsStoppingSequence(false);
		}
	}, [autopilotContext?.activeSequence, isStoppingSequence]);

	const replyHintText = useMemo(() => {
		if (snapshot?.activePlan) {
			return `Здравствуйте! Подскажите, пожалуйста, остались ли вопросы по плану лечения «${snapshot.activePlan.title}»? Подберём удобное время для начала приёма.`;
		}
		if (snapshot?.nextVisit) {
			return `Напоминаем о вашем визите ${formatDateRu(snapshot.nextVisit.startsAt, resolvedClinicTz)}${snapshot.nextVisit.doctorName ? ` к врачу ${snapshot.nextVisit.doctorName}` : ""}. Подтвердите, пожалуйста, удобно ли это время?`;
		}
		if (
			autopilotContext?.activeSequence?.sequenceKind === "plan_stage_gap" ||
			autopilotContext?.activeSequence?.sequenceKind === "plan_proposal"
		) {
			return "Здравствуйте! Подскажите, пожалуйста, готовы ли вы обсудить этапы предложенного плана лечения? Подберём удобное окно на приём.";
		}
		return "Здравствуйте! Подскажите, какое время визита на ближайшие дни было бы вам удобнее? Подберём подходящее окно у врача.";
	}, [autopilotContext?.activeSequence?.sequenceKind, resolvedClinicTz, snapshot?.activePlan, snapshot?.nextVisit]);

	if (!activeConv) {
		return (
			<aside
				className="h-full flex flex-col justify-center p-4 bg-[var(--paper-soft)]"
				data-testid="patient-chat-context-pane"
				aria-label="Контекст пациента"
			>
				<DenteEmptyState
					compact
					illustration="patients"
					title="Карточка пациента"
					description="Выберите диалог, чтобы увидеть баланс, запись и планы лечения."
				/>
			</aside>
		);
	}

	if (!patientId) {
		const sourceInfo = getSourceBadgeInfo(activeConv);
		return (
			<aside
				className="h-full flex flex-col bg-[var(--paper-soft)] overflow-y-auto"
				data-testid="patient-chat-context-pane"
				aria-label="Сведения о диалоге"
			>
				<div className="p-3.5 border-b border-[var(--line)] bg-[var(--paper)] space-y-1 shrink-0">
					<div className="flex items-center justify-between gap-2">
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">Диалог не привязан</h4>
						<DenteBadge tone="warning">Новый контакт</DenteBadge>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
						Выберите карту пациента или создайте новую.
					</p>
				</div>

				<div className="p-3.5 space-y-3 flex-1">
					<dl className="m-0 divide-y divide-[var(--line)] bg-[var(--paper)] rounded-xl px-3">
						<div className="py-2.5 flex items-center justify-between gap-2 text-xs">
							<dt className="text-[var(--ink-muted)] shrink-0">Канал</dt>
							<dd className="m-0 font-medium text-[var(--ink)] text-right truncate">{sourceInfo.name}</dd>
						</div>
						<div className="py-2.5 flex items-center justify-between gap-2 text-xs">
							<dt className="text-[var(--ink-muted)] shrink-0">Имя</dt>
							<dd className="m-0 font-medium text-[var(--ink)] text-right truncate">
								{activeConv.senderName || activeConv.patientName || "Не указано"}
							</dd>
						</div>
						{activeConv.phone && (
							<div className="py-2.5 flex items-center justify-between gap-2 text-xs">
								<dt className="text-[var(--ink-muted)] shrink-0">Телефон</dt>
								<dd className="m-0 font-mono tabular-nums text-[var(--ink)] text-right">
									{formatPhoneDisplay(activeConv.phone)}
								</dd>
							</div>
						)}
						<div className="py-2.5 flex items-center justify-between gap-2 text-xs">
							<dt className="text-[var(--ink-muted)] shrink-0">Последнее</dt>
							<dd className="m-0 font-medium text-[var(--ink)] text-right">
								{formatDateRu(activeConv.lastMessageAt, resolvedClinicTz)}
							</dd>
						</div>
						<div className="py-2.5 flex items-center justify-between gap-2 text-xs">
							<dt className="text-[var(--ink-muted)] shrink-0">Режим</dt>
							<dd className="m-0 font-medium text-[var(--ink)] text-right">
								{activeConv.isIntercepted
									? `Оператор${activeConv.interceptedBy ? ` · ${activeConv.interceptedBy}` : ""}`
									: "Отвечает бот"}
							</dd>
						</div>
					</dl>
					<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
						Чтобы привязать обращение, нажмите кнопку в полосе над перепиской.
					</p>
				</div>
			</aside>
		);
	}

	return (
		<aside
			className="h-full flex flex-col min-h-0 bg-[var(--paper-soft)] overflow-y-auto"
			data-testid="patient-chat-context-pane"
			aria-label="Контекст пациента"
		>
			<div className="p-3.5 border-b border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2 shrink-0">
				<div className="min-w-0">
					<h4 className="text-sm font-semibold text-[var(--ink)] truncate">{activeConv.patientName}</h4>
					{activeConv.phone && (
						<p className="text-xs text-[var(--ink-muted)] truncate">{formatPhoneDisplay(activeConv.phone)}</p>
					)}
				</div>
				<div className="flex items-center gap-1 shrink-0">
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={refreshContext}
						aria-label="Обновить данные пациента"
						title="Обновить"
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 text-current ${isLoading ? "animate-spin" : ""}`} />}
					/>
					{onOpenPatientCard && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							onClick={() => onOpenPatientCard(patientId)}
						>
							Медкарта
						</DenteButton>
					)}
				</div>
			</div>

			<div className="p-3.5 space-y-3 flex-1 overflow-y-auto">
				{loadError && (
					<div className="p-2.5 rounded-xl border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
						<span className="truncate">{loadError}</span>
						<DenteButton variant="ghost" size="sm" type="button" onClick={refreshContext}>
							Повтор
						</DenteButton>
					</div>
				)}

				<div className="p-3 rounded-xl bg-[var(--paper)] space-y-1.5">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1.5">
							<Wallet className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							Баланс пациента
						</span>
						{snapshot && snapshot.balanceKopecks !== null && snapshot.balanceKopecks < 0 && (
							<DenteBadge tone="danger">Долг</DenteBadge>
						)}
					</div>
					<div>
						<DenteMoney
							kopecks={snapshot?.balanceKopecks ?? null}
							size="md"
							align="left"
							emphasize={
								snapshot?.balanceKopecks !== null && snapshot?.balanceKopecks !== undefined
									? snapshot.balanceKopecks < 0
										? "debt"
										: snapshot.balanceKopecks > 0
											? "positive"
											: "default"
									: "default"
							}
						/>
					</div>
				</div>

				<div className="p-3 rounded-xl bg-[var(--paper)] space-y-2">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1.5">
							<Calendar className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							Ближайший визит
						</span>
					</div>
					{snapshot?.nextVisit ? (
						<div className="space-y-1">
							<p className="text-xs font-semibold text-[var(--ink)]">{formatDateRu(snapshot.nextVisit.startsAt, resolvedClinicTz)}</p>
							{snapshot.nextVisit.doctorName && (
								<p className="text-xs text-[var(--ink-muted)] truncate">{snapshot.nextVisit.doctorName}</p>
							)}
							<p className="text-xs text-[var(--ink-muted)] truncate">{snapshot.nextVisit.reason}</p>
							<DenteButton
								variant="ghost"
								size="sm"
								type="button"
								className="px-0 text-[var(--primary-text)]"
								onClick={() =>
									onInsertTextToComposer(
										`Напоминаем о записи на приём: ${formatDateRu(snapshot.nextVisit?.startsAt ?? "", resolvedClinicTz)}${snapshot.nextVisit?.doctorName ? ` (${snapshot.nextVisit.doctorName})` : ""}.`,
									)
								}
							>
								Напомнить в чат
							</DenteButton>
						</div>
					) : (
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs text-[var(--ink-muted)]">Запись не запланирована</span>
							<DenteButton variant="secondary" size="sm" type="button" onClick={onOpenQuickBooking}>
								Записать
							</DenteButton>
						</div>
					)}
				</div>

				<div className="p-3 rounded-xl bg-[var(--paper)] space-y-2">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1.5">
							<FileText className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							План лечения
						</span>
					</div>
					{snapshot?.activePlan ? (
						<div className="space-y-1.5">
							<p className="text-xs font-semibold text-[var(--ink)] line-clamp-2">{snapshot.activePlan.title}</p>
							<div className="flex items-center justify-between gap-2">
								<DenteMoney kopecks={snapshot.activePlan.totalKopecks} size="sm" align="left" />
								<DenteButton
									variant="secondary"
									size="sm"
									type="button"
									onClick={() =>
										onInsertTextToComposer(
											`Направляем ваш план лечения «${snapshot.activePlan?.title ?? "Комплексный план"}» на согласование.`,
										)
									}
								>
									Отправить смету
								</DenteButton>
							</div>
						</div>
					) : (
						<p className="text-xs text-[var(--ink-muted)]">Активных смет пока нет</p>
					)}
				</div>

				<div
					className="p-3 rounded-xl bg-[var(--paper)] space-y-2"
					data-testid="chat-context-autopilot-card"
				>
					<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1.5 font-medium">
							<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							Автопилот и согласия
						</span>
					</div>

					<div className="flex flex-wrap gap-1.5">
						{(() => {
							const consentState =
								autopilotContext?.serviceConsentStatus ??
								(autopilotContext
									? autopilotContext.serviceConsentGranted
										? "granted"
										: "revoked"
									: "unknown");
							const tone =
								consentState === "granted"
									? "success"
									: consentState === "revoked"
										? "warning"
										: "neutral";
							const label =
								consentState === "granted"
									? "Сервис: Согласие есть"
									: consentState === "revoked"
										? "Сервис: Отозвано"
										: "Сервис: Не проверено";
							return <DenteBadge tone={tone}>{label}</DenteBadge>;
						})()}
						<DenteBadge
							tone={autopilotContext?.marketingConsentGranted ? "success" : "neutral"}
						>
							Акции: {autopilotContext?.marketingConsentGranted ? "Согласие есть" : "Нет согласия"}
						</DenteBadge>
					</div>

					{autopilotLoading ? (
						<p className="text-xs text-[var(--ink-muted)]">Проверяем активные цепочки…</p>
					) : autopilotError ? (
						<div className="flex items-center justify-between gap-2 text-xs text-[var(--bad-fg)]">
							<span className="truncate">{autopilotError}</span>
							<DenteButton variant="ghost" size="sm" type="button" onClick={refreshContext}>
								Повтор
							</DenteButton>
						</div>
					) : autopilotContext?.activeSequence ? (
						<div className="space-y-2 pt-1 border-t border-[var(--line)]">
							<div className="flex items-center justify-between gap-2 text-xs">
								<span className="font-medium text-[var(--ink)] truncate">
									{formatSequenceKindRu(autopilotContext.activeSequence.sequenceKind)}
								</span>
								<span className="text-[var(--ink-muted)] shrink-0">
									Шаг {autopilotContext.activeSequence.currentStep}
								</span>
							</div>
							<DenteButton
								variant="secondary"
								size="sm"
								type="button"
								fullWidth
								loading={isStoppingSequence}
								onClick={() => {
									void handleStopSequence();
								}}
								data-testid="btn-stop-patient-autopilot"
							>
								<PauseCircle className="w-3.5 h-3.5" />
								Остановить автоцепочку
							</DenteButton>
						</div>
					) : (
						<p className="text-xs text-[var(--ink-muted)]">
							Активных автоцепочек по пациенту нет
						</p>
					)}
				</div>

				<div
					className="p-3 rounded-xl bg-[var(--paper)] space-y-2"
					data-testid="chat-context-reply-hint-card"
				>
					<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1.5 font-medium">
							<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)]" />
							Подсказка ответа
						</span>
					</div>
					<p className="text-xs text-[var(--ink)] leading-relaxed">
						{replyHintText}
					</p>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						fullWidth
						onClick={() => onInsertTextToComposer(replyHintText)}
						data-testid="btn-insert-reply-hint"
					>
						Вставить в ответ
					</DenteButton>
				</div>

				<div className="p-3 rounded-xl bg-[var(--paper)] space-y-2">
					<div className="text-xs text-[var(--ink-muted)] font-medium">Последние звонки</div>
					{snapshot?.recentCalls && snapshot.recentCalls.length > 0 ? (
						<div className="space-y-2">
							{snapshot.recentCalls.map((callItem) => (
								<div key={callItem.id} className="flex items-start gap-2 text-xs border-t first:border-t-0 border-[var(--line)] pt-1.5 first:pt-0">
									{callItem.direction === "inbound" ? (
										<PhoneIncoming className="w-3.5 h-3.5 text-[var(--primary-text)] mt-0.5 shrink-0" />
									) : (
										<PhoneOutgoing className="w-3.5 h-3.5 text-[var(--ink-muted)] mt-0.5 shrink-0" />
									)}
									<div className="min-w-0 flex-1">
										<p className="font-medium text-[var(--ink)] truncate">{callItem.summary}</p>
										<p className="text-[11px] text-[var(--ink-muted)]">{formatDateRu(callItem.happenedAt, resolvedClinicTz)}</p>
									</div>
								</div>
							))}
						</div>
					) : (
						<p className="text-xs text-[var(--ink-muted)]">Звонков по карте пока не зафиксировано</p>
					)}
				</div>
			</div>
		</aside>
	);
};
