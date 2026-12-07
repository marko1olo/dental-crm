import type { AuditEvent } from "@dental/shared";
import { FileText, RefreshCw } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { showToast } from "./components/GlobalToast";
import { DenteBadge, DenteButton, DenteVirtualList } from "./components/ui/index.js";
import { useAppLogicContext } from "./contexts/AppLogicContext";
import {
	extractErrorMessageFromPayload,
	getErrorStatus,
	isPlainRecord,
	unwrapApiEnvelope,
} from "./lib/apiResponseHandler";
import { actionFailureToast } from "./lib/panelStateText";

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
	{ value: "", label: "Все события" },
	{ value: "config_bundle", label: "Конфигурация" },
	{ value: "user", label: "Сотрудники" },
	{ value: "visit", label: "Приёмы" },
	{ value: "patient", label: "Пациенты" },
	{ value: "document", label: "Документы" },
	{ value: "invoice", label: "Оплаты" },
	{ value: "treatment_plan", label: "Планы лечения" },
];

function resolveActorLabel(event: AuditEvent): string {
	const name = typeof event.actorName === "string" ? event.actorName.trim() : "";
	if (name.length > 0) return name;
	return event.actorUserId ? "Сотрудник клиники" : "Система";
}

function formatMoment(iso: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return parsed.toLocaleString("ru-RU", {
		day: "numeric",
		month: "long",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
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
	};
	return map[action] ?? action;
}

function humanizeEntityType(entityType: string): string {
	const map: Record<string, string> = {
		config_bundle: "Конфигурация",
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
		return "Нет прав смотреть журнал аудита: доступ закрыт или истёк вход в программу.";
	}
	if (status === 404) return "Раздел журнала аудита не отвечает.";
	if (status >= 500) return "Сбой на сервере клиники: журнал аудита не собран.";
	return `Программа не смогла получить журнал аудита (ответ ${status}).`;
}

/**
 * Живая лента GET /api/audit/logs — полная org-trail с фильтрами.
 * Dashboard.auditEvents — урезанный срез; эта панель ходит в настоящий API.
 * Мутации журнала запрещены (152-ФЗ) — только чтение и обновление списка.
 */
export const AuditLogsPanel: React.FC = () => {
	const appLogic = useAppLogicContext();
	const auth = appLogic?.auth;

	const [logs, setLogs] = useState<AuditEvent[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [entityType, setEntityType] = useState("");
	const [searchQuery, setSearchQuery] = useState("");

	const load = useCallback(async () => {
		setError(null);
		setLoading(true);
		try {
			const params = new URLSearchParams();
			params.set("limit", "50");
			const trimmedType = entityType.trim();
			if (trimmedType) params.set("entityType", trimmedType);

			let response: Response;
			try {
				const headers =
					auth && typeof auth.denteClinicalReadHeaders === "function"
						? auth.denteClinicalReadHeaders()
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
	}, [auth, entityType]);

	useEffect(() => {
		void load();
	}, [load]);

	const filteredLogs = useMemo(() => {
		if (!logs) return null;
		const needle = searchQuery.trim().toLowerCase();
		if (!needle) return logs;
		return logs.filter((event) => {
			const haystack = [
				humanizeAction(event.action),
				humanizeEntityType(event.entityType),
				resolveActorLabel(event),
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
			`Сформирован: ${new Date().toLocaleString("ru-RU")}`,
			`Записей в выборке: ${rows.length}`,
			"",
			"| Время | Событие | Раздел | Инициатор | Детали |",
			"|---|---|---|---|---|",
		];
		for (const ev of rows) {
			const cols = [
				formatMoment(ev.createdAt),
				humanizeAction(ev.action),
				humanizeEntityType(ev.entityType),
				resolveActorLabel(ev),
				(ev.reason ?? "—").replace(/\|/g, "\\|"),
			];
			lines.push(`| ${cols.join(" | ")} |`);
		}
		const content = lines.join("\n");
		const fileName = `dente-audit-report-${new Date().toISOString().slice(0, 10)}.md`;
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
	}, [filteredLogs]);

	const count = filteredLogs?.length ?? 0;

	const renderAuditRow = (event: AuditEvent) => (
		<li
			key={event.id}
			className="rounded-xl bg-[var(--paper-soft)]/70 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1.5 sm:gap-2 min-w-0"
			data-testid="audit-logs-row"
			data-entity-type={event.entityType}
			data-action={event.action}
		>
			<div className="min-w-0 flex-1 space-y-0.5">
				<div className="text-sm font-medium text-[var(--ink)] break-words">
					{humanizeAction(event.action)}
				</div>
				<div className="text-xs text-[var(--ink-muted)]">
					{humanizeEntityType(event.entityType)} · {resolveActorLabel(event)}
				</div>
				{event.reason ? (
					<p className="m-0 text-xs text-[var(--ink)] break-words leading-relaxed">
						{event.reason}
					</p>
				) : null}
			</div>
			<span className="text-xs text-[var(--ink-muted)] shrink-0 whitespace-nowrap">
				{formatMoment(event.createdAt)}
			</span>
		</li>
	);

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
					leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
				>
					{loading ? "Загружаю…" : "Обновить"}
				</DenteButton>
			</div>

			<p
				className="text-xs text-[var(--ink-muted)] m-0 mb-3 leading-snug"
				role="note"
				data-testid="audit-logs-immutable-notice"
			>
				Неизменяемая лента событий клиники (152-ФЗ): удаление и правка записей
				запрещены на уровне сервера.
			</p>

			<div className="mb-3">
				<div className="grid grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2.5 items-end">
					<label
						className="flex flex-col gap-1 text-xs font-medium text-[var(--ink-muted)] min-w-0"
						htmlFor="audit-logs-entity-type"
					>
						<span>Раздел</span>
						<select
							id="audit-logs-entity-type"
							className="h-9 w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
							value={entityType}
							onChange={(event) => setEntityType(event.target.value)}
							data-testid="audit-logs-entity-type"
							disabled={loading}
						>
							{AUDIT_ENTITY_FILTER_OPTIONS.map((opt) => (
								<option key={opt.value || "all"} value={opt.value}>
									{opt.label}
								</option>
							))}
						</select>
					</label>
					<label
						className="flex flex-col gap-1 text-xs font-medium text-[var(--ink-muted)] min-w-0"
						htmlFor="audit-logs-search"
					>
						<span>Поиск</span>
						<input
							id="audit-logs-search"
							className="h-9 w-full min-w-0 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]/70"
							type="text"
							value={searchQuery}
							onChange={(event) => setSearchQuery(event.target.value)}
							placeholder="ФИО или событие"
							data-testid="audit-logs-search"
						/>
					</label>
					<div className="col-span-2 lg:col-span-1 flex items-center min-w-0">
						<DenteButton
							variant="primary"
							size="md"
							type="button"
							className="w-full lg:w-auto whitespace-nowrap"
							onClick={handleDownloadAuditReport}
							data-testid="audit-logs-export"
							leftIcon={<FileText className="w-4 h-4 shrink-0" />}
						>
							Скачать отчёт
						</DenteButton>
					</div>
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
					>
						{loading ? "Загружаю…" : "Повторить запрос"}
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
