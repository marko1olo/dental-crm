import {
	formatInClinicTz,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { formatKopecksToRub, type AuditEvent } from "@dental/shared";
import { ChevronDown, ChevronRight, FileText, RefreshCw } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "./components/GlobalToast";
import { humanizeAuditRole } from "./components/settings/auditModules/AuditLogFilterBar";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSelect,
	DenteVirtualList,
} from "./components/ui/index.js";
import { useAppLogicContext } from "./contexts/AppLogicContext";
import {
	canRoleViewAuditJournal,
	type SettingsVisibilityContext,
} from "./features/settings-onboarding/shell/types";
import {
	extractErrorMessageFromPayload,
	getErrorStatus,
	isPlainRecord,
	unwrapApiEnvelope,
} from "./lib/apiResponseHandler";
import { actionFailureToast } from "./lib/panelStateText";
import { extractCachedStaffRole } from "./native/workstation/workstationStandbyAndLeaseClient";
import { getCachedActiveStaffUser } from "./services/offline/offlineStorage";

function isAuditEventRecord(value: unknown): value is AuditEvent {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.action === "string" &&
		typeof value.entityType === "string" &&
		typeof value.entityId === "string" &&
		typeof value.createdAt === "string"
	);
}

const AUDIT_ENTITY_FILTER_OPTIONS: ReadonlyArray<{
	readonly value: string;
	readonly label: string;
}> = [
	{ value: "", label: "Все разделы" },
	{ value: "appointment", label: "Записи на приём" },
	{ value: "payment", label: "Оплаты" },
	{ value: "payroll", label: "Зарплата и ставки" },
	{ value: "config_bundle", label: "Конфигурация" },
	{ value: "user", label: "Сотрудники" },
	{ value: "visit", label: "Приёмы" },
	{ value: "patient", label: "Пациенты" },
	{ value: "document", label: "Документы" },
	{ value: "invoice", label: "Счета" },
	{ value: "treatment_plan", label: "Планы лечения" },
];

const AUDIT_ACTION_FILTER_OPTIONS: ReadonlyArray<{
	readonly value: string;
	readonly label: string;
}> = [
	{ value: "", label: "Все события" },
	{ value: "discount_apply", label: "Ручная скидка" },
	{ value: "payment_refund", label: "Возврат чека" },
	{ value: "appointment_cancel", label: "Отмена приёма" },
	{ value: "appointment_reschedule", label: "Перенос приёма" },
	{ value: "appointment_delete", label: "Удаление визита" },
	{ value: "salary_rate_change", label: "Изменение ставки ЗП" },
	{ value: "price_edit", label: "Правка прейскуранта" },
	{ value: "document_export", label: "Экспорт базы" },
];

function resolveActorLabel(event: AuditEvent): string {
	const name = typeof event.actorName === "string" ? event.actorName.trim() : "";
	if (name.length > 0) return name;
	return event.actorUserId ? "Сотрудник клиники" : "Система";
}

function formatMoment(iso: string, clinicTimezone?: string | null): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return parsed.toLocaleString("ru-RU", {
		day: "numeric",
		month: "long",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		timeZone: resolveClinicTimeZone(clinicTimezone),
	});
}

function humanizeAction(action: string): string {
	const map: Record<string, string> = {
		"visit.sign": "Подписание приёма",
		"visit.create": "Создание приёма",
		"visit.update": "Изменение приёма",
		"document.create": "Создание документа",
		"document.issue": "Выдача документа",
		"document.void": "Аннулирование документа",
		"clinical.override": "Клиническое переопределение",
		"patient.create": "Создание карты пациента",
		"patient.update": "Изменение карты пациента",
		"communication.complete": "Завершение коммуникации",
		"imaging.attach": "Прикрепление снимка",
		"chair.prepare": "Подготовка кресла",
		"config_bundle.apply": "Клонирование и обновление настроек",
		CONFIG_BUNDLE_APPLY: "Клонирование и обновление настроек",
		VIEW_AUDIT_LOG: "Просмотр журнала аудита",
		telegram_outbound_sent: "Исходящее сообщение Telegram",
		staff_unlock_success: "Вход сотрудника по ПИН-коду",
		staff_unlock_failed: "Неудачный ввод ПИН-кода",
		staff_pin_unlock: "Вход сотрудника по ПИН-коду",
		staff_login: "Вход сотрудника",
		clinic_setup_init: "Первичная настройка клиники",
		"branch.create": "Создание филиала",
		branch_create: "Создание филиала",
		"settings.update": "Обновление настроек",
		discount_apply: "Ручная скидка",
		payment_receive: "Приём оплаты",
		payment_refund: "Возврат чека",
		appointment_create: "Запись на приём",
		appointment_cancel: "Отмена приёма",
		appointment_reschedule: "Перенос приёма",
		appointment_delete: "Удаление визита",
		salary_rate_change: "Изменение ставки ЗП",
		STAFF_COMMISSION_UPDATED: "Изменение ставки ЗП",
		price_edit: "Правка прейскуранта",
		document_export: "Экспорт базы",
	};
	return map[action] ?? action;
}

function humanizeEntityType(entityType: string): string {
	const map: Record<string, string> = {
		config_bundle: "Конфигурация",
		appointment: "Запись на приём",
		payment: "Оплата",
		payroll: "Зарплата и ставки",
		doctor_commission: "Ставка врача",
		visit: "Приём",
		patient: "Пациент",
		patient_diagnosis: "Медкарта пациента",
		document: "Документ",
		audit_log: "Журнал аудита",
		medical_access_audit: "Журнал медкарт",
		chair: "Кресло",
		invoice: "Счёт",
		treatment_plan: "План лечения",
		user: "Сотрудник",
		staff: "Сотрудник",
		branch: "Филиал",
		clinic: "Клиника",
		organization: "Организация",
		settings: "Настройки",
	};
	return map[entityType] ?? entityType;
}

function readServerMessage(body: unknown): string | null {
	if (!isPlainRecord(body)) return null;
	if (typeof body.message === "string" && body.message.trim()) {
		return body.message.trim();
	}
	if (typeof body.error === "string" && body.error.trim()) {
		return body.error.trim();
	}
	return null;
}

function loadFailureText(status: number, serverMessage: string | null): string {
	if (serverMessage && /[а-яё]/i.test(serverMessage)) return serverMessage;
	if (status === 401 || status === 403) {
		return "Нет прав смотреть журнал аудита: доступ открыт владельцу, главврачу и бухгалтеру.";
	}
	if (status === 404) return "Раздел журнала аудита не отвечает.";
	if (status >= 500) return "Сбой на сервере клиники: журнал аудита не собран.";
	return `Программа не смогла получить журнал аудита (ответ ${status}).`;
}

function formatEventAmount(amountKopecks: number | string): string {
	if (typeof amountKopecks === "string" && /^-?\d+$/.test(amountKopecks)) {
		return formatKopecksToRub(BigInt(amountKopecks));
	}
	const num = typeof amountKopecks === "number" ? amountKopecks : NaN;
	if (!Number.isFinite(num)) return "—";
	const safeMinor = Number.isInteger(num) ? num : Math.round(num);
	return formatKopecksToRub(safeMinor);
}

function formatStateSummary(state: Record<string, unknown>): string {
	const parts = Object.entries(state).map(([key, value]) => {
		if (value === null || value === undefined) return `${key}: —`;
		if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
			return `${key}: ${String(value)}`;
		}
		return `${key}: ${JSON.stringify(value)}`;
	});
	return parts.length > 0 ? parts.join(" · ") : "—";
}

export interface AuditLogsPanelProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
}

/**
 * Живая лента GET /api/audit/logs — полная org-trail с фильтрами.
 * Dashboard.auditEvents — урезанный срез; эта панель ходит в настоящий API.
 * Мутации журнала запрещены (152-ФЗ) — только чтение и обновление списка.
 */
export const AuditLogsPanel: React.FC<AuditLogsPanelProps> = ({ visibility }) => {
	const appLogic = useAppLogicContext();
	const readHeadersFnRef = useRef(appLogic?.auth?.denteClinicalReadHeaders);
	readHeadersFnRef.current = appLogic?.auth?.denteClinicalReadHeaders;
	const clinicTimezone = resolveClinicTimeZone(
		appLogic?.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedRole =
		visibility?.role ?? extractCachedStaffRole(getCachedActiveStaffUser()) ?? undefined;
	const canView = canRoleViewAuditJournal({
		role: resolvedRole,
		clinicMode: visibility?.clinicMode,
		isSoloDoctor: visibility?.isSoloDoctor,
	});

	const [logs, setLogs] = useState<AuditEvent[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [entityType, setEntityType] = useState("");
	const [actionFilter, setActionFilter] = useState("");
	const [discountMinPercent, setDiscountMinPercent] = useState<number | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [expandedId, setExpandedId] = useState<string | null>(null);

	const load = useCallback(async () => {
		if (!canView) return;
		setError(null);
		setLoading(true);
		try {
			const params = new URLSearchParams();
			params.set("limit", "50");
			const trimmedType = entityType.trim();
			if (trimmedType) params.set("entityType", trimmedType);
			const trimmedAction = actionFilter.trim();
			if (trimmedAction) params.set("action", trimmedAction);
			if (discountMinPercent !== null) {
				params.set("discountMinPercent", String(discountMinPercent));
			}

			let response: Response;
			try {
				const headers =
					typeof readHeadersFnRef.current === "function"
						? readHeadersFnRef.current()
						: {};
				response = await fetch(`/api/audit/logs?${params.toString()}`, {
					headers,
				});
			} catch {
				setLogs(null);
				setError(
					"Сервер клиники не отвечает. Проверьте, что программа запущена и есть сеть.",
				);
				return;
			}

			const rawBody: unknown = await response.json();
			const unwrapped = unwrapApiEnvelope(rawBody);
			if (!response.ok) {
				setLogs(null);
				setError(
					loadFailureText(
						response.status,
						readServerMessage(unwrapped) ??
							extractErrorMessageFromPayload(
								rawBody,
								"Ошибка загрузки журнала",
								response.status,
							),
					),
				);
				return;
			}

			const rawLogs =
				isPlainRecord(unwrapped) && Array.isArray(unwrapped.logs)
					? unwrapped.logs
					: Array.isArray(unwrapped)
						? unwrapped
						: [];
			setLogs(rawLogs.filter(isAuditEventRecord));
		} catch (err: unknown) {
			setLogs(null);
			showToast(
				actionFailureToast("Чтение журнала аудита", getErrorStatus(err)),
				"error",
			);
			setError("Не удалось прочитать журнал аудита.");
		} finally {
			setLoading(false);
		}
	}, [actionFilter, canView, discountMinPercent, entityType]);

	useEffect(() => {
		if (!canView) return;
		void load();
	}, [canView, load]);

	const filteredLogs = useMemo(() => {
		if (!logs) return null;
		const needle = searchQuery.trim().toLowerCase();
		if (!needle) return logs;
		return logs.filter((event) => {
			const haystack = [
				humanizeAction(event.action),
				humanizeEntityType(event.entityType),
				resolveActorLabel(event),
				event.actorRole ? humanizeAuditRole(event.actorRole) : "",
				event.ipAddress ?? "",
				event.reason ?? "",
			]
				.join(" ")
				.toLowerCase();
			return haystack.includes(needle);
		});
	}, [logs, searchQuery]);

	const handleDownloadAuditReport = useCallback(() => {
		const rows = filteredLogs ?? [];
		if (rows.length === 0) {
			showToast("Нет записей журнала для сохранения отчёта", "warning");
			return;
		}
		const lines: string[] = [
			"# Журнал аудита клиники",
			"",
			`Сформирован: ${formatInClinicTz(new Date(), clinicTimezone, "DD.MM.YYYY HH:mm")}`,
			`Записей в выборке: ${rows.length}`,
			"",
			"| Время | Событие | Раздел | Инициатор | Роль | IP | Детали |",
			"|---|---|---|---|---|---|---|",
		];
		for (const ev of rows) {
			const cols = [
				formatMoment(ev.createdAt, clinicTimezone),
				humanizeAction(ev.action),
				humanizeEntityType(ev.entityType),
				resolveActorLabel(ev),
				humanizeAuditRole(ev.actorRole),
				ev.ipAddress ?? "—",
				(ev.reason ?? "—").replace(/\|/g, "\\|"),
			];
			lines.push(`| ${cols.join(" | ")} |`);
		}
		const content = lines.join("\n");
		const fileName = `dente-audit-report-${getClinicTodayYmd(clinicTimezone)}.md`;
		if (typeof window !== "undefined" && typeof document !== "undefined") {
			const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
			const url = URL.createObjectURL(blob);
			try {
				const link = document.createElement("a");
				link.href = url;
				link.download = fileName;
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
			} finally {
				URL.revokeObjectURL(url);
			}
		}
		showToast(`Отчёт сохранён: ${fileName}`, "success");
	}, [clinicTimezone, filteredLogs]);

	if (!canView) {
		return null;
	}

	const count = filteredLogs?.length ?? 0;
	const highDiscountActive = discountMinPercent !== null && discountMinPercent >= 50;

	const renderAuditRow = (event: AuditEvent) => {
		const isExpanded = expandedId === event.id;
		const hasDiff = Boolean(event.oldState || event.newState);
		const isHighDiscount =
			typeof event.discountPercent === "number" && event.discountPercent >= 50;

		return (
			<li
				key={event.id}
				className="rounded-xl bg-[var(--paper-soft)]/70 px-3.5 py-2.5 flex flex-col gap-1.5 min-w-0"
				data-testid="audit-logs-row"
				data-entity-type={event.entityType}
				data-action={event.action}
			>
				<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-2 min-w-0">
					<div className="min-w-0 flex-1 space-y-0.5">
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-sm font-medium text-[var(--ink)] break-words">
								{humanizeAction(event.action)}
							</span>
							{typeof event.amountKopecks === "number" ||
							(typeof event.amountKopecks === "string" && /^-?\d+$/.test(event.amountKopecks)) ? (
								<span className="dente-money text-xs font-semibold text-[var(--primary-text)]">
									{formatEventAmount(event.amountKopecks)}
								</span>
							) : null}
							{typeof event.discountPercent === "number" ? (
								<span
									className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${
										isHighDiscount
											? "text-[var(--bad-fg)] bg-[var(--bad-bg)] border-[var(--bad-line)]"
											: "text-[var(--primary-text)] bg-[var(--teal-surface)] border-[var(--teal-border)]"
									}`}
								>
									Скидка {event.discountPercent}%
								</span>
							) : null}
						</div>
						<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
							<span>
								{humanizeEntityType(event.entityType)} · {resolveActorLabel(event)}
							</span>
							{event.actorRole ? (
								<span>{humanizeAuditRole(event.actorRole)}</span>
							) : null}
							{event.ipAddress ? (
								<span className="font-mono break-all">IP: {event.ipAddress}</span>
							) : null}
						</div>
						{event.reason ? (
							<p className="m-0 text-xs text-[var(--ink)] break-words leading-relaxed">
								{event.reason}
							</p>
						) : null}
					</div>
					<div className="flex items-center gap-2 shrink-0">
						<span className="text-xs text-[var(--ink-muted)] whitespace-nowrap">
							{formatMoment(event.createdAt, clinicTimezone)}
						</span>
						{hasDiff ? (
							<DenteButton
								variant="ghost"
								size="sm"
								type="button"
								onClick={() =>
									setExpandedId((prev) => (prev === event.id ? null : event.id))
								}
								aria-expanded={isExpanded}
								aria-label={isExpanded ? "Свернуть изменения" : "Показать изменения"}
								className="h-7 min-h-0 w-7 max-md:h-11 max-md:min-h-[44px] max-md:w-11 px-0"
							>
								{isExpanded ? (
									<ChevronDown className="w-4 h-4 shrink-0" />
								) : (
									<ChevronRight className="w-4 h-4 shrink-0" />
								)}
							</DenteButton>
						) : null}
					</div>
				</div>
				{isExpanded && hasDiff ? (
					<div
						className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2 text-xs font-mono space-y-1 break-all"
						data-testid={`audit-logs-diff-${event.id}`}
					>
						{event.oldState ? (
							<div className="text-[var(--ink)]">
								<span className="font-semibold text-[var(--bad-fg)]">
									Было:{" "}
								</span>
								<span>{formatStateSummary(event.oldState)}</span>
							</div>
						) : null}
						{event.newState ? (
							<div className="text-[var(--ink)]">
								<span className="font-semibold text-[var(--primary-text)]">
									Стало:{" "}
								</span>
								<span>{formatStateSummary(event.newState)}</span>
							</div>
						) : null}
					</div>
				) : null}
			</li>
		);
	};

	return (
		<section
			className="panel ops-panel audit-logs-live-panel"
			data-testid="audit-logs-panel"
			aria-label="Журнал аудита — полная лента"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 mb-2">
				<div className="flex items-center gap-2 min-w-0">
					<h2 className="m-0 text-base font-semibold text-[var(--ink)]">
						Журнал аудита
					</h2>
					{filteredLogs !== null ? (
						<DenteBadge
							tone={count > 0 ? "accent" : "neutral"}
							data-testid="audit-logs-count"
						>
							{count}
						</DenteBadge>
					) : null}
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => void load()}
					disabled={loading}
					data-testid="audit-logs-refresh"
					aria-busy={loading || undefined}
					className="max-md:min-h-[44px]"
					leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
				>
					{loading ? "Обновляю" : "Обновить"}
				</DenteButton>
			</div>

			<p
				className="text-xs text-[var(--ink-muted)] m-0 mb-3 leading-snug"
				role="note"
				data-testid="audit-logs-immutable-notice"
			>
				Неизменяемая лента событий клиники: удаление и правка записей запрещены на уровне сервера.
			</p>

			<div className="mb-3 space-y-2">
				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-2.5 items-end">
					<DenteSelect
						id="audit-logs-entity-type"
						testId="audit-logs-entity-type"
						label="Раздел"
						options={AUDIT_ENTITY_FILTER_OPTIONS}
						value={entityType}
						onChange={setEntityType}
						disabled={loading}
					/>
					<DenteSelect
						id="audit-logs-action-filter"
						testId="audit-logs-action-filter"
						label="Событие"
						options={AUDIT_ACTION_FILTER_OPTIONS}
						value={actionFilter}
						onChange={setActionFilter}
						disabled={loading}
					/>
					<DenteInput
						id="audit-logs-search"
						label="Поиск"
						type="text"
						value={searchQuery}
						onChange={(event) => setSearchQuery(event.target.value)}
						placeholder="ФИО, роль или событие"
						data-testid="audit-logs-search"
					/>
					<div className="flex items-center min-w-0">
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							className="w-full lg:w-auto max-md:min-h-[44px] whitespace-nowrap"
							onClick={handleDownloadAuditReport}
							data-testid="audit-logs-export"
							leftIcon={<FileText className="w-4 h-4 shrink-0" />}
						>
							Скачать отчёт
						</DenteButton>
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={() =>
							setDiscountMinPercent(highDiscountActive ? null : 50)
						}
						aria-pressed={highDiscountActive}
						data-testid="audit-logs-discount-50-chip"
						className={`rounded-full max-md:min-h-[44px] px-3 whitespace-nowrap ${
							highDiscountActive
								? "border-[var(--bad-line)] bg-[var(--bad-bg)] text-[var(--bad-fg)]"
								: ""
						}`}
					>
						Скидка от 50%
					</DenteButton>
				</div>
			</div>

			{error ? (
				<div
					className="ops-notice ops-notice--error"
					role="alert"
					data-testid="audit-logs-error"
				>
					<p>{error}</p>
					<p>
						Список ниже мог устареть. Если вход не протух, нажмите «Обновить»
						или перезайдите в программу под сотрудником с правами
						администратора.
					</p>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						onClick={() => void load()}
						disabled={loading}
						className="max-md:min-h-[44px]"
					>
						{loading ? "Обновляю" : "Повторить запрос"}
					</DenteButton>
				</div>
			) : null}

			{filteredLogs === null && !error ? (
				<div
					className="ops-skeleton"
					aria-hidden="true"
					data-testid="audit-logs-skeleton"
				>
					<span className="ops-skeleton__line" />
					<span className="ops-skeleton__line" />
					<span className="ops-skeleton__line" />
				</div>
			) : null}

			{filteredLogs !== null && filteredLogs.length === 0 && !error ? (
				<article className="ops-empty" data-testid="audit-logs-empty">
					<p>
						По выбранным фильтрам записей нет. Снимите фильтры или дождитесь
						первого клинического действия в клинике — подписание приёма, выдача
						документа и другие операции появятся здесь.
					</p>
				</article>
			) : null}

			{filteredLogs !== null && filteredLogs.length > 0 ? (
				filteredLogs.length > 35 ? (
					<DenteVirtualList
						as="ul"
						items={filteredLogs}
						itemHeightPx={152}
						containerHeightPx={540}
						getItemKey={(event) => event.id}
						listClassName="space-y-2 m-0 p-0 list-none"
						dataTestId="audit-logs-list"
						renderItem={renderAuditRow}
					/>
				) : (
					<ul
						className="space-y-2 m-0 p-0 list-none"
						data-testid="audit-logs-list"
					>
						{filteredLogs.map(renderAuditRow)}
					</ul>
				)
			) : null}
		</section>
	);
};

export default AuditLogsPanel;
