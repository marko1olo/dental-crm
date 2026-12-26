/**
 * apps/web/src/components/settings/auditModules/AuditLogEventsTable.tsx
 *
 * Immutable audit events table with before/after diff comparison, IP address,
 * timestamp, and the 152-FZ cryptographic security contours panel.
 */

import React from "react";
import type { AuditEvent } from "@dental/shared";
import {
	ChevronDown,
	ChevronRight,
	Eye,
	FileText,
	LogOut,
	ShieldCheck,
	Upload,
	UserCheck,
} from "lucide-react";
import {
	formatAuditAmountDisplay,
	formatAuditDiffEntries,
	formatAuditEntityType,
	formatAuditPercent,
	formatAuditReasonForUi,
} from "./auditDisplayFormatters";
import {
	ACTION_LABELS,
	humanizeAuditRole,
	type StaffAuditRow,
} from "./AuditLogFilterBar";
import { DenteButton } from "../../ui";

export interface AuditLogEventsTableProps {
	rows: StaffAuditRow[];
	expandedRowId: string | null;
	onToggleExpand: (rowId: string) => void;
	formatDateTimeRu: (iso: string) => string;
	clinicTimezone?: string | null | undefined;
}

export function AuditLogEventsTable({
	rows,
	expandedRowId,
	onToggleExpand,
	formatDateTimeRu,
	clinicTimezone,
}: AuditLogEventsTableProps) {
	return (
			<div
				data-testid="audit-log-events-table"
				className="rounded-xl bg-[var(--paper)] overflow-hidden"
			>
			{rows.length === 0 ? (
				<div className="px-4 py-8 text-center text-[var(--ink-muted)]">
					<ShieldCheck
						size={28}
						className="mx-auto mb-2 opacity-60"
						aria-hidden="true"
					/>
					<div className="text-sm font-semibold text-[var(--ink)]">
						По выбранным фильтрам событий нет
					</div>
					<div className="text-xs mt-1">
						Снимите фильтры или дождитесь действий персонала — скидки, возвраты, отмены и правки ставок появятся здесь автоматически.
					</div>
				</div>
			) : (
				<div className="flex flex-col divide-y divide-[var(--line)]">
					{rows.slice(0, 100).map((row) => {
						const actionMeta = ACTION_LABELS[row.actionType] ?? {
							label: row.actionType,
							badgeClass: "text-[var(--ink)] bg-[var(--paper-soft)]",
							bgClass: "bg-[var(--paper-soft)]",
							textClass: "text-[var(--ink)]",
						};
						const isExpanded = expandedRowId === row.id;
						const isHighDiscount =
							row.discountPercent !== null &&
							row.discountPercent !== undefined &&
							row.discountPercent >= 50;
						const formattedAmount = formatAuditAmountDisplay(
							row.amountKopecks,
							row.actionType,
						);
						const cleanReason = formatAuditReasonForUi(row.reason);
						const oldDiffEntries = formatAuditDiffEntries(row.oldState, clinicTimezone);
						const newDiffEntries = formatAuditDiffEntries(row.newState, clinicTimezone);
						const hasExpandableDetails =
							oldDiffEntries.length > 0 ||
							newDiffEntries.length > 0 ||
							Boolean(cleanReason);

						return (
							<article
								key={row.id}
								data-testid="audit-log-event-row"
								data-action-type={row.actionType}
								className="px-3.5 py-2.5 max-md:px-2 max-md:py-1.5 flex flex-col gap-1.5 max-md:gap-0.5 min-w-0"
							>
								<div className="flex items-start justify-between gap-2 min-w-0">
									<div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 flex-1">
										<span
											className={`text-[11px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${actionMeta.bgClass}`}
										>
											<span className={actionMeta.textClass}>{actionMeta.label}</span>
										</span>
										<span className="text-xs font-semibold text-[var(--ink)] break-words">
											{row.actorName}
										</span>
										<span className="text-[11px] text-[var(--ink-muted)]">
											{humanizeAuditRole(row.actorRole)}
										</span>
										{row.ipAddress && (
											<span className="text-[11px] text-[var(--ink-muted)] font-mono break-all">
												IP: {row.ipAddress}
											</span>
										)}
										{formattedAmount && (
											<span className="dente-money text-xs font-semibold whitespace-nowrap">
												<span
													data-testid={`audit-amount-${row.id}`}
													data-tone={formattedAmount.isNegativeTone ? "negative" : "positive"}
													className={
														formattedAmount.isNegativeTone
															? "text-[var(--bad-fg)]"
															: "text-[var(--primary-text)]"
													}
												>
													{formattedAmount.text}
												</span>
											</span>
										)}
										{row.discountPercent !== null &&
											row.discountPercent !== undefined && (
												<span
													className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-md whitespace-nowrap ${
														isHighDiscount
															? "bg-[var(--bad-bg)]"
															: "bg-[var(--teal-surface)]"
													}`}
												>
													<span
														className={
															isHighDiscount
																? "text-[var(--bad-fg)]"
																: "text-[var(--primary-text)]"
														}
													>
														Скидка {formatAuditPercent(row.discountPercent)}
													</span>
												</span>
											)}
									</div>

									<div className="flex items-center gap-1.5 shrink-0">
										<span className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap hidden sm:inline">
											{formatDateTimeRu(row.timestamp)}
										</span>
										{hasExpandableDetails && (
											<DenteButton
												variant="ghost"
												size="sm"
												onClick={() => onToggleExpand(row.id)}
												className="w-8 h-8 max-md:w-11 max-md:h-11 shrink-0 text-[var(--ink-muted)]"
												aria-label={
													isExpanded ? "Свернуть детали" : "Развернуть детали"
												}
												aria-expanded={isExpanded}
												data-testid={`audit-row-toggle-${row.id}`}
												leftIcon={
													isExpanded ? (
														<ChevronDown className="w-4 h-4 shrink-0" />
													) : (
														<ChevronRight className="w-4 h-4 shrink-0" />
													)
												}
											/>
										)}
									</div>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
									{cleanReason ? (
										<div className="text-xs text-[var(--ink)] break-words min-w-0">
											{cleanReason}
										</div>
									) : (
										<span className="text-xs text-[var(--ink-muted)]">
											{formatAuditEntityType(row.entityType)}
										</span>
									)}
									<span className="text-[11px] text-[var(--ink-muted)] whitespace-nowrap sm:hidden">
										{formatDateTimeRu(row.timestamp)}
									</span>
								</div>

								{isExpanded && (
									<div
										data-testid={`audit-row-diff-${row.id}`}
										className="mt-1 px-3 py-2 rounded-lg bg-[var(--paper-soft)] text-xs flex flex-col gap-1 min-w-0 break-words"
									>
										{oldDiffEntries.length > 0 && (
											<div className="text-[var(--ink)]">
												<span className="font-semibold">
													<span className="text-[var(--bad-fg)]">Было: </span>
												</span>
												<span>
													{oldDiffEntries
														.map((e) => `${e.label} ${e.value}`)
														.join(" · ")}
												</span>
											</div>
										)}
										{newDiffEntries.length > 0 && (
											<div className="text-[var(--ink)]">
												<span className="font-semibold">
													<span className="text-[var(--primary-text)]">Стало: </span>
												</span>
												<span>
													{newDiffEntries
														.map((e) => `${e.label} ${e.value}`)
														.join(" · ")}
												</span>
											</div>
										)}
										<div className="text-[var(--ink-muted)] text-[11px]">
											Объект: {formatAuditEntityType(row.entityType)}
										</div>
									</div>
								)}
							</article>
						);
					})}
					{rows.length > 100 && (
						<div className="px-3 py-2 text-xs text-[var(--ink-muted)] bg-[var(--paper-soft)]">
							Показаны последние 100 записей из {rows.length}. Уточните фильтры, чтобы сузить выборку.
						</div>
					)}
				</div>
			)}
		</div>
	);
}

export interface SecurityAudit152FzPanelProps {
	auditEvents: AuditEvent[];
	formatDateTime?: ((iso: string | number | Date) => string) | undefined;
	onOpenAuditTrailModal: () => void;
}

export function SecurityAudit152FzPanel({
	auditEvents,
	formatDateTime = (iso: string | number | Date) => String(iso),
	onOpenAuditTrailModal,
}: SecurityAudit152FzPanelProps) {
	return (
		<div className="panel audit-panel" data-testid="152fz-audit-panel">
			<div className="panel-heading flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
				<div className="min-w-0 sm:flex-1">
					<h2>Аудит действий и журнал безопасности</h2>
					<p className="text-xs text-[var(--muted)] m-0 mt-0.5">
						Журнал доступа и безопасности: входы сотрудников, просмотры карт, выгрузки и завершение сессий.
					</p>
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						multiline={true}
						className="secondary-button gap-1.5 shrink-0"
						onClick={onOpenAuditTrailModal}
						data-testid="open-152fz-audit-modal-btn"
						leftIcon={<FileText size={16} className="shrink-0" aria-hidden="true" />}
					>
						<span>Журнал безопасности данных</span>
					</DenteButton>
					<ShieldCheck aria-hidden="true" className="shrink-0" />
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 p-3 bg-[var(--paper-soft)] rounded-xl my-2 text-xs">
				<div className="flex flex-col gap-1 p-2.5 rounded-lg bg-[var(--paper)]">
					<div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
						<UserCheck size={14} className="shrink-0 text-[var(--primary)]" />
						<span>Авторизации</span>
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 leading-normal">
						Фиксация входов, IP-адресов и попыток подбора паролей.
					</p>
				</div>

				<div className="flex flex-col gap-1 p-2.5 rounded-lg bg-[var(--paper)]">
					<div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
						<Eye size={14} className="shrink-0 text-[var(--primary)]" />
						<span>Медкарты (ЭМК)</span>
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 leading-normal">
						Учёт каждого открытия медкарты (соблюдение врачебной тайны).
					</p>
				</div>

				<div className="flex flex-col gap-1 p-2.5 rounded-lg bg-[var(--paper)]">
					<div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
						<Upload size={14} className="shrink-0 text-[var(--primary)]" />
						<span>Выгрузка ПДн</span>
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 leading-normal">
						Контроль экспорта базы пациентов и просмотра неэкранированных ПДн.
					</p>
				</div>

				<div className="flex flex-col gap-1 p-2.5 rounded-lg bg-[var(--paper)]">
					<div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
						<LogOut size={14} className="shrink-0 text-[var(--primary)]" />
						<span>Отзыв сессий</span>
					</div>
					<p className="text-[11px] text-[var(--muted)] m-0 leading-normal">
						Сброс параллельных сессий и блокировка уволенных сотрудников.
					</p>
				</div>
			</div>

			<div className="ops-list">
				{auditEvents.length > 0 ? (
					auditEvents.map((event) => (
						<article className="ops-row" key={event.id}>
							<ShieldCheck aria-hidden="true" />
							<div>
								<h3>
									{event.action === "config_bundle.apply" ||
									event.action === "CONFIG_BUNDLE_APPLY"
										? "Клонирование и обновление настроек"
										: event.reason
											? "Системное событие"
											: "Запись аудита"}
								</h3>
								<p>
									{event.reason ?? "Служебная запись без публичного описания"}
								</p>
							</div>
							<span>{formatDateTime(event.createdAt)}</span>
						</article>
					))
				) : (
					<article className="ops-empty">
						<ShieldCheck aria-hidden="true" />
						<p>
							Журнал криптографического аудита безопасности активен. Все обращения к медицинским картам,
							авторизации и выгрузки фиксируются цепочкой SHA-256. Нажмите «Журнал безопасности данных» для полного отчёта.
						</p>
					</article>
				)}
			</div>
		</div>
	);
}
