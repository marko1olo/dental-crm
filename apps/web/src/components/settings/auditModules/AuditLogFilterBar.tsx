/**
 * apps/web/src/components/settings/auditModules/AuditLogFilterBar.tsx
 *
 * Event filtering bar and pure filter/normalization functions for the Staff Action & Security Audit Journal:
 * - Filter by employee (actor)
 * - Filter by operation type (visit deletion, discount, DB export, receipt refund, etc.)
 * - Filter by category & text search query
 */

import React, { useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { isPlainRecord } from "../../../utils/typeGuards";
import { staffRoleLabels } from "../../../workspaceUiLabels";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";

export interface StaffAuditRow {
	id: string;
	timestamp: string;
	actionType: string;
	actorName: string;
	actorRole: string;
	entityType: string;
	entityId?: string | null;
	ipAddress?: string | null;
	reason?: string | null;
	amountKopecks?: number | string | null;
	discountPercent?: number | null;
	oldState?: Record<string, unknown> | null;
	newState?: Record<string, unknown> | null;
}

export function humanizeAuditRole(role: string | null | undefined): string {
	if (!role) return "Сотрудник";
	const normalized = role.trim().toLowerCase();
	if (!normalized || normalized === "staff") return "Сотрудник";
	const entry = Object.entries(staffRoleLabels).find(
		([key]) => key.toLowerCase() === normalized,
	);
	if (entry) return entry[1];
	if (normalized === "cashier") return "Кассир";
	if (normalized === "receptionist") return "Регистратор";
	if (normalized === "director") return "Владелец";
	if (normalized === "system") return "Система";
	return role;
}

export interface ActionLabelMeta {
	label: string;
	badgeClass: string;
	bgClass: string;
	textClass: string;
}

const TEAL_BADGE = {
	badgeClass: "text-[var(--primary-text)] bg-[var(--teal-surface)]",
	bgClass: "bg-[var(--teal-surface)]",
	textClass: "text-[var(--primary-text)]",
};

const AMBER_BADGE = {
	badgeClass: "text-[var(--warn-fg)] bg-[var(--warn-bg)]",
	bgClass: "bg-[var(--warn-bg)]",
	textClass: "text-[var(--warn-fg)]",
};

const ROSE_BADGE = {
	badgeClass: "text-[var(--bad-fg)] bg-[var(--bad-bg)]",
	bgClass: "bg-[var(--bad-bg)]",
	textClass: "text-[var(--bad-fg)]",
};

const NEUTRAL_BADGE = {
	badgeClass: "text-[var(--ink-2)] bg-[var(--paper-soft)]",
	bgClass: "bg-[var(--paper-soft)]",
	textClass: "text-[var(--ink-2)]",
};

export const ACTION_LABELS: Record<string, ActionLabelMeta> = {
	emr_open: { label: "Открытие карты пациента", ...TEAL_BADGE },
	diagnosis_change: { label: "Изменение диагноза", ...TEAL_BADGE },
	service_add: { label: "Добавление услуги", ...TEAL_BADGE },
	service_remove: { label: "Удаление услуги", ...AMBER_BADGE },
	discount_apply: { label: "Ручная скидка", ...AMBER_BADGE },
	payment_receive: { label: "Приём оплаты", ...TEAL_BADGE },
	payment_refund: { label: "Возврат чека", ...ROSE_BADGE },
	appointment_cancel: { label: "Отмена приёма", ...ROSE_BADGE },
	appointment_create: { label: "Запись на приём", ...TEAL_BADGE },
	appointment_reschedule: { label: "Перенос приёма", ...AMBER_BADGE },
	appointment_delete: { label: "Удаление визита", ...ROSE_BADGE },
	document_print: { label: "Печать документа", ...NEUTRAL_BADGE },
	document_export: { label: "Экспорт базы", ...AMBER_BADGE },
	price_edit: { label: "Правка прейскуранта", ...AMBER_BADGE },
	salary_rate_change: { label: "Изменение ставки ЗП", ...ROSE_BADGE },
	STAFF_COMMISSION_UPDATED: { label: "Изменение ставки ЗП", ...ROSE_BADGE },
	auth_login: { label: "Вход сотрудника", ...NEUTRAL_BADGE },
	auth_logout: { label: "Выход сотрудника", ...NEUTRAL_BADGE },
	diary_revision: { label: "Правка дневника", ...TEAL_BADGE },
	"config_bundle.apply": { label: "Клонирование и обновление настроек", ...TEAL_BADGE },
	CONFIG_BUNDLE_APPLY: { label: "Клонирование и обновление настроек", ...TEAL_BADGE },
	view_patient_list: { label: "Открыт список пациентов", ...TEAL_BADGE },
	VIEW_PATIENT_LIST: { label: "Открыт список пациентов", ...TEAL_BADGE },
	view_patient_card: { label: "Открытие карты пациента", ...TEAL_BADGE },
	VIEW_PATIENT_CARD: { label: "Открытие карты пациента", ...TEAL_BADGE },
	view_emr_card: { label: "Открытие медкарты", ...TEAL_BADGE },
	VIEW_EMR_CARD: { label: "Открытие медкарты", ...TEAL_BADGE },
	export_patients: { label: "Выгрузка базы пациентов", ...AMBER_BADGE },
	EXPORT_PATIENTS: { label: "Выгрузка базы пациентов", ...AMBER_BADGE },
	export_patients_csv: { label: "Выгрузка базы пациентов", ...AMBER_BADGE },
	EXPORT_PATIENTS_CSV: { label: "Выгрузка базы пациентов", ...AMBER_BADGE },
	patient_create: { label: "Создание карты пациента", ...TEAL_BADGE },
	patient_update: { label: "Изменение карты пациента", ...TEAL_BADGE },
	patient_delete: { label: "Удаление карты пациента", ...ROSE_BADGE },
};

const RAW_ENUM_ACTION_RE = /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/;

export function resolveAuditActionMeta(actionType: string): ActionLabelMeta {
	const direct = ACTION_LABELS[actionType];
	if (direct) return direct;
	const lower = ACTION_LABELS[actionType.toLowerCase()];
	if (lower) return lower;
	const upper = ACTION_LABELS[actionType.toUpperCase()];
	if (upper) return upper;
	return {
		label: RAW_ENUM_ACTION_RE.test(actionType) ? "Запись журнала" : actionType,
		...NEUTRAL_BADGE,
	};
}

export const AUDIT_CATEGORY_FILTERS = [
	{ key: "all", label: "Все" },
	{ key: "clinical", label: "Клиника" },
	{ key: "financial", label: "Финансы" },
	{ key: "schedule", label: "Визиты" },
	{ key: "security", label: "Доступ" },
] as const;

export const CRITICAL_OPERATION_FILTERS = [
	{ key: "all", label: "Все операции" },
	{ key: "discount_apply", label: "Ручная скидка" },
	{ key: "payment_refund", label: "Возврат чека" },
	{ key: "appointment_cancel", label: "Отмена приёма" },
	{ key: "appointment_reschedule", label: "Перенос приёма" },
	{ key: "appointment_delete", label: "Удаление визита" },
	{ key: "salary_rate_change", label: "Изменение ставки ЗП" },
	{ key: "price_edit", label: "Правка прайса" },
	{ key: "document_export", label: "Экспорт базы" },
] as const;

export const AUDIT_ENTITY_TYPE_FILTERS = [
	{ key: "all", label: "Все разделы" },
	{ key: "appointment", label: "Приёмы" },
	{ key: "payment", label: "Оплаты" },
	{ key: "payroll", label: "Зарплата и ставки" },
	{ key: "visit", label: "Визиты" },
	{ key: "patient", label: "Пациенты" },
	{ key: "document", label: "Документы" },
	{ key: "config_bundle", label: "Конфигурация" },
	{ key: "user", label: "Сотрудники" },
] as const;

function readAuditAmountKopecks(value: unknown): number | string | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return value.trim();
	return null;
}

function readFiniteNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeAuditRow(
	raw: Record<string, unknown>,
	fallbackIndex = 0,
): StaffAuditRow {
	const details = isPlainRecord(raw.details)
		? raw.details
		: isPlainRecord(raw.meta)
			? raw.meta
			: {};
	const actionType = String(raw.actionType || raw.action || raw.eventType || "custom_action");
	const timestamp = String(
		raw.createdAt || raw.clientTimestamp || raw.timestamp || "",
	);
	const actorName = String(
		raw.actorName || raw.actorLogin || raw.actorFullName || "Сотрудник клиники",
	);
	const actorRole = String(raw.actorRole || "staff");
	const entityType = String(raw.entityType || "clinical");
	const entityId = raw.entityId ? String(raw.entityId) : null;
	const id =
		typeof raw.id === "string" && raw.id.trim().length > 0
			? raw.id.trim()
			: `audit-${actionType}-${entityType}-${entityId ?? "none"}-${timestamp || "na"}-${fallbackIndex}`;
	const ipAddress =
		typeof raw.ipAddress === "string"
			? raw.ipAddress
			: typeof details.ipAddress === "string"
				? details.ipAddress
				: null;
	const reason =
		typeof raw.reason === "string"
			? raw.reason
			: typeof details.reason === "string"
				? details.reason
				: null;
	const oldState = isPlainRecord(raw.oldState)
		? raw.oldState
		: isPlainRecord(details.oldState)
			? details.oldState
			: null;
	const newState = isPlainRecord(raw.newState)
		? raw.newState
		: isPlainRecord(details.newState)
			? details.newState
			: null;
	const amountKopecks =
		readAuditAmountKopecks(raw.amountKopecks) ??
		readAuditAmountKopecks(details.amountKopecks) ??
		readAuditAmountKopecks(newState?.amountKopecks);
	const discountPercent =
		readFiniteNumber(raw.discountPercent) ??
		readFiniteNumber(details.discountPercent) ??
		readFiniteNumber(newState?.discountPercent);

	return {
		id,
		timestamp,
		actionType,
		actorName,
		actorRole,
		entityType,
		entityId,
		ipAddress,
		reason,
		amountKopecks,
		discountPercent,
		oldState,
		newState,
	};
}

export interface AuditLogFilterCriteria {
	searchQuery: string;
	actionCategory: string;
	operationFilter?: string;
	entityTypeFilter?: string;
	actorFilter?: string;
	discountMinPercent?: number | null | undefined;
}

export function filterStaffAuditRows(
	rows: StaffAuditRow[],
	criteria: AuditLogFilterCriteria,
): StaffAuditRow[] {
	const {
		searchQuery,
		actionCategory,
		operationFilter = "all",
		entityTypeFilter = "all",
		actorFilter = "all",
		discountMinPercent = null,
	} = criteria;

	return rows.filter((row) => {
		if (actionCategory !== "all") {
			if (
				actionCategory === "clinical" &&
				![
					"emr_open",
					"diagnosis_change",
					"service_add",
					"service_remove",
					"diary_revision",
				].includes(row.actionType)
			) {
				return false;
			}
			if (
				actionCategory === "financial" &&
				![
					"payment_receive",
					"payment_refund",
					"discount_apply",
					"price_edit",
					"salary_rate_change",
					"STAFF_COMMISSION_UPDATED",
				].includes(row.actionType)
			) {
				return false;
			}
			if (
				actionCategory === "schedule" &&
				![
					"appointment_cancel",
					"appointment_create",
					"appointment_reschedule",
					"appointment_delete",
				].includes(row.actionType)
			) {
				return false;
			}
			if (
				actionCategory === "security" &&
				![
					"auth_login",
					"auth_logout",
					"document_export",
					"config_bundle.apply",
					"CONFIG_BUNDLE_APPLY",
				].includes(row.actionType)
			) {
				return false;
			}
		}

		if (operationFilter !== "all" && row.actionType !== operationFilter) {
			return false;
		}

		if (entityTypeFilter !== "all" && row.entityType !== entityTypeFilter) {
			return false;
		}

		if (actorFilter !== "all" && row.actorName !== actorFilter) {
			return false;
		}

		if (discountMinPercent !== null && discountMinPercent !== undefined) {
			if (
				row.discountPercent === null ||
				row.discountPercent === undefined ||
				row.discountPercent < discountMinPercent
			) {
				return false;
			}
		}

		if (searchQuery.trim()) {
			const query = searchQuery.toLowerCase().trim();
			const actorMatch = row.actorName.toLowerCase().includes(query);
			const reasonMatch = (row.reason || "").toLowerCase().includes(query);
			const actionMatch = (ACTION_LABELS[row.actionType]?.label || row.actionType)
				.toLowerCase()
				.includes(query);
			const roleMatch =
				row.actorRole.toLowerCase().includes(query) ||
				humanizeAuditRole(row.actorRole).toLowerCase().includes(query);
			const ipMatch = (row.ipAddress || "").toLowerCase().includes(query);
			if (!actorMatch && !reasonMatch && !actionMatch && !roleMatch && !ipMatch) {
				return false;
			}
		}

		return true;
	});
}

export interface AuditLogFilterBarProps {
	searchQuery: string;
	onSearchQueryChange: (val: string) => void;
	actionCategory: string;
	onActionCategoryChange: (val: string) => void;
	operationFilter: string;
	onOperationFilterChange: (val: string) => void;
	entityTypeFilter?: string | undefined;
	onEntityTypeFilterChange?: ((val: string) => void) | undefined;
	actorFilter: string;
	onActorFilterChange: (val: string) => void;
	discountMinPercent?: number | null | undefined;
	onDiscountMinPercentChange?: ((val: number | null) => void) | undefined;
	availableActors: string[];
}

export function AuditLogFilterBar({
	searchQuery,
	onSearchQueryChange,
	actionCategory,
	onActionCategoryChange,
	operationFilter,
	onOperationFilterChange,
	entityTypeFilter = "all",
	onEntityTypeFilterChange,
	actorFilter,
	onActorFilterChange,
	discountMinPercent = null,
	onDiscountMinPercentChange,
	availableActors,
}: AuditLogFilterBarProps) {
	const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
	const highDiscountActive = discountMinPercent !== null && discountMinPercent >= 50;
	const activeSelectCount =
		(operationFilter !== "all" ? 1 : 0) +
		(onEntityTypeFilterChange && entityTypeFilter !== "all" ? 1 : 0) +
		(actorFilter !== "all" ? 1 : 0);

	return (
		<div className="flex flex-col gap-2" data-testid="audit-log-filter-bar">
			{/* Desktop: compact single row for search + 3 selects; Mobile: search + collapsible "Фильтры" toggle */}
			<div className="flex flex-wrap lg:flex-nowrap items-center gap-2">
				<div className="relative flex-1 min-w-[180px] flex items-center">
					<Search
						size={14}
						className="pointer-events-none absolute left-3 text-[var(--ink-muted)]"
						aria-hidden="true"
					/>
					<DenteInput
						type="text"
						aria-label="Поиск по ФИО, причине или IP"
						value={searchQuery}
						onChange={(e) => onSearchQueryChange(e.target.value)}
						placeholder="ФИО, причина или IP"
						className={`w-full pl-8 ${searchQuery ? "pr-9" : "pr-3"}`}
					/>
					{searchQuery && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onSearchQueryChange("")}
							className="absolute right-0.5 w-7 h-7 max-md:w-11 max-md:h-11"
							aria-label="Очистить поиск"
							leftIcon={<X size={13} className="shrink-0" />}
						/>
					)}
				</div>

				<div className="lg:hidden shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setMobileFiltersOpen((prev) => !prev)}
						aria-expanded={mobileFiltersOpen}
						data-testid="audit-mobile-filters-toggle"
						className="min-h-[44px] h-11 px-3 whitespace-nowrap"
						leftIcon={<SlidersHorizontal className="w-4 h-4 shrink-0" />}
					>
						{activeSelectCount > 0 ? `Фильтры · ${activeSelectCount}` : "Фильтры"}
					</DenteButton>
				</div>

				<div
					className={`${
						mobileFiltersOpen ? "grid grid-cols-1 sm:grid-cols-2 w-full" : "hidden"
					} lg:grid ${
						onEntityTypeFilterChange && availableActors.length > 0
							? "lg:grid-cols-3 lg:w-[540px]"
							: "lg:grid-cols-2 lg:w-[360px]"
					} gap-2 lg:shrink-0`}
				>
					<DenteSelect
						value={operationFilter}
						onChange={onOperationFilterChange}
						ariaLabel="Фильтр по типу операции"
						testId="audit-operation-type-select"
						options={CRITICAL_OPERATION_FILTERS.map((op) => ({
							value: op.key,
							label: op.label,
						}))}
					/>

					{onEntityTypeFilterChange && (
						<DenteSelect
							value={entityTypeFilter}
							onChange={onEntityTypeFilterChange}
							ariaLabel="Фильтр по разделу"
							testId="audit-entity-type-select"
							options={AUDIT_ENTITY_TYPE_FILTERS.map((item) => ({
								value: item.key,
								label: item.label,
							}))}
						/>
					)}

					{availableActors.length > 0 && (
						<DenteSelect
							value={actorFilter}
							onChange={onActorFilterChange}
							ariaLabel="Фильтр по сотруднику"
							testId="audit-actor-select"
							options={[
								{ value: "all", label: "Все сотрудники" },
								...availableActors.map((actor) => ({
									value: actor,
									label: actor,
								})),
							]}
						/>
					)}
				</div>
			</div>

			<div
				className="flex flex-wrap sm:flex-nowrap items-center gap-1 max-w-full pb-0.5"
				data-testid="audit-category-tabs"
			>
				{AUDIT_CATEGORY_FILTERS.map((cat) => {
					const active = actionCategory === cat.key;
					return (
						<DenteButton
							key={cat.key}
							variant="ghost"
							size="sm"
							onClick={() => onActionCategoryChange(cat.key)}
							className={`rounded-full px-3 max-md:px-2 min-h-[32px] max-md:min-h-[44px] max-md:text-xs whitespace-nowrap shrink-0 ${
								active
									? "bg-[var(--paper-soft)] text-[var(--ink)] font-semibold"
									: "text-[var(--ink-muted)]"
							}`}
							data-active={active}
						>
							{cat.label}
						</DenteButton>
					);
				})}

				{onDiscountMinPercentChange && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() =>
							onDiscountMinPercentChange(highDiscountActive ? null : 50)
						}
						aria-pressed={highDiscountActive}
						data-active={highDiscountActive}
						data-testid="audit-discount-50-chip"
						className={`rounded-full min-h-[32px] max-md:min-h-[44px] px-3 max-md:px-2 max-md:text-xs whitespace-nowrap shrink-0 border-0 ${
							highDiscountActive
								? "bg-[var(--bad-bg)] font-semibold"
								: "bg-[var(--paper-soft)]"
						}`}
					>
						<span className={highDiscountActive ? "text-[var(--bad-fg)]" : "text-[var(--ink)]"}>
							Скидка ≥50%
						</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
}
