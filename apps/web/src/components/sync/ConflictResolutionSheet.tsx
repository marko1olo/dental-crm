/**
 * ConflictResolutionSheet.tsx — DENTE CRM Interactive 409 Conflict Resolution Sheet
 *
 * Интерактивная шторка/модальное окно разрешения конфликтов версий (409 Conflict):
 * - Дневники приёма поверх `calculate043ClinicalDiff` и `mergeClinical043DiariesNonDestructive`
 * - Слоты расписания поверх `calculateAppointmentConflictDiff` и `mergeAppointmentConflictRecords`
 * - 2-колоночный diff («Моя запись» vs «На сервере») с кнопками:
 *   «Оставить мою» / «Объединить оба текста» / «Принять сервер»
 * - Строго на UI Kit (`ResponsiveModalSurface`, `DenteButton`, `DenteCard`, `DenteBadge`, `DenteStatusBanner`)
 * - Полная персистенция решения в `conflictAuditTrail` внутри `dente_clinic_outbox_v1`
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, GitMerge, Server, UserCheck } from "lucide-react";
import type { FieldConflictDetail, SyncMutationEntityKind } from "@dental/shared";
import {
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type { Conflict409Error } from "../../lib/query/useClinicMutation";
import {
	calculate043ClinicalDiff,
	calculateAppointmentConflictDiff,
	type Clinical043DiaryRecord,
	type Clinical043SectionDiff,
	flushConflictAuditTrailPersistence,
	mergeAppointmentConflictRecords,
	mergeClinical043DiariesNonDestructive,
	recordConflictAudit,
} from "../../services/sync/conflictResolver";
import type { ConflictAuditRecord } from "../../services/sync/types";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteStatusBanner,
	ResponsiveModalSurface,
} from "../ui";

export type ConflictResolutionChoice = "keep_mine" | "merge_both" | "accept_server";

export type ConflictDomainKind =
	| "visit_diary"
	| "appointment"
	| "odontogram_state"
	| "patient"
	| "payment"
	| "generic";

export interface ConflictAppointmentSnapshot {
	readonly id?: string | undefined;
	readonly patientName?: string | null | undefined;
	readonly doctorName?: string | null | undefined;
	readonly chairName?: string | null | undefined;
	readonly serviceTitle?: string | null | undefined;
	readonly date?: string | null | undefined;
	readonly startTime?: string | null | undefined;
	readonly endTime?: string | null | undefined;
	readonly startsAt?: string | null | undefined;
	readonly endsAt?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly notes?: string | null | undefined;
	readonly updatedAt?: string | null | undefined;
	readonly authorName?: string | null | undefined;
	readonly [key: string]: unknown;
}

export interface ConflictResolutionPayload {
	readonly conflictId?: string | undefined;
	readonly mutationId?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly entityKind: ConflictDomainKind;
	readonly entityId: string;
	readonly patientName?: string | undefined;
	readonly entityTitle?: string | undefined;
	readonly localVersion: Clinical043DiaryRecord | ConflictAppointmentSnapshot | Record<string, unknown>;
	readonly serverVersion: Clinical043DiaryRecord | ConflictAppointmentSnapshot | Record<string, unknown>;
	readonly localUpdatedAt?: string | undefined;
	readonly serverUpdatedAt?: string | undefined;
	readonly localAuthorLabel?: string | undefined;
	readonly serverAuthorLabel?: string | undefined;
	readonly conflictMessage?: string | undefined;
}

export interface ConflictResolutionResult {
	readonly choice: ConflictResolutionChoice;
	readonly resolvedEntity: Record<string, unknown>;
	readonly auditRecords: readonly ConflictAuditRecord[];
}

export interface ConflictResolutionSheetProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly conflict: ConflictResolutionPayload | null;
	readonly onResolve: (result: ConflictResolutionResult) => void | Promise<void>;
	readonly isSubmitting?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

const GENERIC_FIELD_LABELS: Readonly<Record<string, string>> = {
	fullName: "ФИО пациента",
	phone: "Телефон",
	email: "Электронная почта",
	notes: "Примечание",
	comment: "Комментарий",
	status: "Статус",
	serviceTitle: "Услуга",
	complaints: "Жалобы",
	diagnosis: "Диагноз",
	treatment: "Лечение",
	recommendations: "Рекомендации",
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toRecordSnapshot(
	value: Clinical043DiaryRecord | ConflictAppointmentSnapshot | Record<string, unknown>,
): Record<string, unknown> {
	return { ...value };
}

function toDiarySnapshot(
	value: Clinical043DiaryRecord | ConflictAppointmentSnapshot | Record<string, unknown>,
): Clinical043DiaryRecord {
	const rec: Clinical043DiaryRecord = {};
	for (const [k, v] of Object.entries(value)) {
		rec[k] = v;
	}
	return rec;
}

export type ConflictFieldSide = "local" | "server";

const FREE_TEXT_MERGE_FIELDS = new Set([
	"notes",
	"comment",
	"complaints",
	"anamnesis",
	"objective",
	"diagnosis",
	"treatment",
	"recommendations",
]);

const PROTECTED_MERGE_METADATA_KEYS = new Set([
	"id",
	"organizationId",
	"organization_id",
	"createdAt",
	"updatedAt",
	"version",
	"entityVersion",
]);

function isEmptyMergeValue(value: unknown): boolean {
	if (value === undefined || value === null) return true;
	if (typeof value === "string") return value.trim().length === 0;
	return false;
}

/**
 * Deliberate non-destructive merge for generic/patient/payment/odontogram conflicts:
 * - starts strictly from `serverRecord` (never resurrecting deleted fields or silently overwriting server values)
 * - honors explicit per-field user picks (`fieldSelections`)
 * - fills missing server values with non-empty local values
 * - unions arrays without duplicates
 * - concatenates differing free-text note fields with clear source labels
 * - keeps server value on unchosen scalar conflicts so nothing is overwritten silently
 */
export function mergeGenericConflictRecords(
	localRecord: Record<string, unknown>,
	serverRecord: Record<string, unknown>,
	fieldSelections: Readonly<Record<string, ConflictFieldSide>> = {},
): Record<string, unknown> {
	const merged: Record<string, unknown> = { ...serverRecord };
	const allKeys = new Set<string>([
		...Object.keys(serverRecord),
		...Object.keys(localRecord),
	]);

	for (const key of allKeys) {
		if (PROTECTED_MERGE_METADATA_KEYS.has(key)) continue;
		const explicitSide = fieldSelections[key];
		const hasLocal = Object.prototype.hasOwnProperty.call(localRecord, key);
		const hasServer = Object.prototype.hasOwnProperty.call(serverRecord, key);
		const localVal = localRecord[key];
		const serverVal = serverRecord[key];

		if (explicitSide === "server") {
			if (hasServer) merged[key] = serverVal;
			else delete merged[key];
			continue;
		}
		if (explicitSide === "local") {
			if (hasLocal) merged[key] = localVal;
			else delete merged[key];
			continue;
		}

		if (isEmptyMergeValue(localVal)) {
			if (hasServer) merged[key] = serverVal;
			continue;
		}
		if (isEmptyMergeValue(serverVal)) {
			merged[key] = localVal;
			continue;
		}
		if (Array.isArray(localVal) && Array.isArray(serverVal)) {
			const seen = new Set<string>();
			const combined: unknown[] = [];
			for (const entry of [...serverVal, ...localVal]) {
				const sig = typeof entry === "object" && entry !== null ? JSON.stringify(entry) : `${typeof entry}:${String(entry)}`;
				if (!seen.has(sig)) {
					seen.add(sig);
					combined.push(entry);
				}
			}
			merged[key] = combined;
			continue;
		}
		if (
			FREE_TEXT_MERGE_FIELDS.has(key) &&
			typeof localVal === "string" &&
			typeof serverVal === "string"
		) {
			const localTrimmed = localVal.trim();
			const serverTrimmed = serverVal.trim();
			if (localTrimmed !== serverTrimmed) {
				merged[key] = `[Моя запись]: ${localTrimmed}\n\n[На сервере]: ${serverTrimmed}`;
			} else {
				merged[key] = serverTrimmed;
			}
			continue;
		}
		// Conflicting scalar fields keep server base by default unless the user explicitly picked "local".
		merged[key] = serverVal;
	}

	merged.updatedAt = new Date().toISOString();
	return merged;
}

export function resolveConflictEntity(params: {
	readonly entityKind: ConflictDomainKind;
	readonly choice: ConflictResolutionChoice;
	readonly localVersion: Record<string, unknown>;
	readonly serverVersion: Record<string, unknown>;
	readonly fieldSelections?: Readonly<Record<string, ConflictFieldSide>> | undefined;
}): Record<string, unknown> {
	const localRec = { ...params.localVersion };
	const serverRec = { ...params.serverVersion };

	if (params.choice === "keep_mine") {
		return {
			...localRec,
			...(serverRec.id !== undefined && localRec.id === undefined ? { id: serverRec.id } : {}),
			...(serverRec.organizationId !== undefined && localRec.organizationId === undefined
				? { organizationId: serverRec.organizationId }
				: {}),
			updatedAt: new Date().toISOString(),
		};
	}
	if (params.choice === "accept_server") {
		return { ...serverRec };
	}
	if (params.entityKind === "visit_diary") {
		const mergedDiary = mergeClinical043DiariesNonDestructive(
			toDiarySnapshot(localRec),
			toDiarySnapshot(serverRec),
		);
		return { ...mergedDiary };
	}
	if (params.entityKind === "appointment") {
		return mergeAppointmentConflictRecords(localRec, serverRec);
	}
	return mergeGenericConflictRecords(localRec, serverRec, params.fieldSelections);
}

export function formatConflictDateTime(iso?: string | null, clinicTimezone?: string | null): string {
	if (!iso) return "";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "";
	return formatInClinicTz(
		parsed.getTime(),
		resolveClinicTimeZone(clinicTimezone),
		"DD.MM.YYYY HH:mm",
	).replace(" ", " · ");
}

function calculateGenericDiff(
	localRecord: Record<string, unknown>,
	serverRecord: Record<string, unknown>,
): Clinical043SectionDiff[] {
	const diffs: Clinical043SectionDiff[] = [];
	const keys = new Set<string>([
		...Object.keys(GENERIC_FIELD_LABELS),
		...Object.keys(localRecord),
		...Object.keys(serverRecord),
	]);
	const ignoredKeys = new Set([
		"id",
		"organizationId",
		"organization_id",
		"patientId",
		"visitId",
		"doctorId",
		"chairId",
		"createdAt",
		"updatedAt",
		"authorName",
		"authorRole",
		"deviceId",
	]);

	for (const field of keys) {
		if (ignoredKeys.has(field)) continue;
		const localRaw = localRecord[field];
		const serverRaw = serverRecord[field];
		if (
			(localRaw !== null && typeof localRaw === "object" && !Array.isArray(localRaw)) ||
			(serverRaw !== null && typeof serverRaw === "object" && !Array.isArray(serverRaw))
		) {
			continue;
		}
		const localStr = Array.isArray(localRaw)
			? localRaw.join(", ")
			: localRaw !== null && localRaw !== undefined
				? String(localRaw).trim()
				: "";
		const serverStr = Array.isArray(serverRaw)
			? serverRaw.join(", ")
			: serverRaw !== null && serverRaw !== undefined
				? String(serverRaw).trim()
				: "";
		if (!localStr && !serverStr) continue;

		const isDifferent = localStr !== serverStr;
		diffs.push({
			field,
			labelRu: GENERIC_FIELD_LABELS[field] ?? field,
			doctorValue: localStr,
			cloudValue: serverStr,
			isDifferent,
			recommendedStrategy: !isDifferent
				? "identical"
				: localStr && serverStr
					? "merge"
					: localStr
						? "doctor"
						: "cloud",
		});
	}
	return diffs;
}

function resolveSheetTitle(kind: ConflictDomainKind, customTitle?: string): string {
	if (customTitle && customTitle.trim()) return customTitle.trim();
	switch (kind) {
		case "visit_diary":
			return "Сверка записи дневника приёма";
		case "appointment":
			return "Сверка записи в расписании";
		case "odontogram_state":
			return "Сверка зубной формулы";
		case "patient":
			return "Сверка карточки пациента";
		case "payment":
			return "Сверка оплаты";
		default:
			return "Сверка изменений";
	}
}

function mapDomainKindToAuditEntity(kind: ConflictDomainKind): SyncMutationEntityKind {
	if (kind === "generic") return "patient";
	return kind;
}

export function createConflictPayloadFrom409Error(
	error: Conflict409Error,
	context: {
		readonly entityKind: ConflictDomainKind;
		readonly entityId: string;
		readonly localVersion: Record<string, unknown>;
		readonly patientName?: string | undefined;
		readonly entityTitle?: string | undefined;
		readonly mutationId?: string | undefined;
		readonly localUpdatedAt?: string | undefined;
		readonly localAuthorLabel?: string | undefined;
		readonly serverAuthorLabel?: string | undefined;
	},
): ConflictResolutionPayload {
	const serverVersion = isPlainRecord(error.serverEntity)
		? error.serverEntity
		: {};
	return {
		mutationId: context.mutationId,
		entityKind: context.entityKind,
		entityId: context.entityId,
		patientName: context.patientName,
		entityTitle: context.entityTitle,
		localVersion: context.localVersion,
		serverVersion,
		localUpdatedAt: context.localUpdatedAt,
		serverUpdatedAt: error.serverUpdatedAt,
		localAuthorLabel: context.localAuthorLabel,
		serverAuthorLabel: context.serverAuthorLabel,
		conflictMessage: error.message,
	};
}

export const ConflictResolutionSheet: React.FC<ConflictResolutionSheetProps> = ({
	open,
	onClose,
	conflict,
	onResolve,
	isSubmitting = false,
	clinicTimezone,
}) => {
	const storeClinicTimezone = useAppStore(
		(state) => state.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const effectiveTimezone = clinicTimezone ?? storeClinicTimezone;
	const [showMatchingSections, setShowMatchingSections] = useState(false);
	const [localSubmitting, setLocalSubmitting] = useState(false);
	const [fieldChoices, setFieldChoices] = useState<Record<string, ConflictFieldSide>>({});

	useEffect(() => {
		if (!open) {
			setShowMatchingSections(false);
			setLocalSubmitting(false);
			setFieldChoices({});
			return;
		}
		setFieldChoices({});
	}, [open, conflict?.entityId, conflict?.conflictId]);

	const sections = useMemo<Clinical043SectionDiff[]>(() => {
		if (!conflict) return [];
		if (conflict.entityKind === "visit_diary") {
			return calculate043ClinicalDiff(
				toDiarySnapshot(conflict.localVersion),
				toDiarySnapshot(conflict.serverVersion),
			);
		}
		if (conflict.entityKind === "appointment") {
			return calculateAppointmentConflictDiff(
				toRecordSnapshot(conflict.localVersion),
				toRecordSnapshot(conflict.serverVersion),
			);
		}
		return calculateGenericDiff(
			toRecordSnapshot(conflict.localVersion),
			toRecordSnapshot(conflict.serverVersion),
		);
	}, [conflict]);

	const differentSections = useMemo(
		() => sections.filter((section) => section.isDifferent),
		[sections],
	);
	const matchingSections = useMemo(
		() => sections.filter((section) => !section.isDifferent && (section.doctorValue || section.cloudValue)),
		[sections],
	);
	const visibleSections = useMemo(
		() => (showMatchingSections ? [...differentSections, ...matchingSections] : differentSections),
		[showMatchingSections, differentSections, matchingSections],
	);

	const localTimeFormatted = formatConflictDateTime(
		conflict?.localUpdatedAt ??
			(typeof conflict?.localVersion.updatedAt === "string" ? conflict.localVersion.updatedAt : undefined),
		effectiveTimezone,
	);
	const serverTimeFormatted = formatConflictDateTime(
		conflict?.serverUpdatedAt ??
			(typeof conflict?.serverVersion.updatedAt === "string" ? conflict.serverVersion.updatedAt : undefined),
		effectiveTimezone,
	);

	const localColumnHeader = useMemo(() => {
		const author =
			conflict?.localAuthorLabel ??
			(typeof conflict?.localVersion.authorName === "string" ? conflict.localVersion.authorName : undefined);
		const parts = ["Моя запись", author, localTimeFormatted].filter(Boolean);
		return parts.join(" · ");
	}, [conflict?.localAuthorLabel, conflict?.localVersion.authorName, localTimeFormatted]);

	const serverColumnHeader = useMemo(() => {
		const author =
			conflict?.serverAuthorLabel ??
			(typeof conflict?.serverVersion.authorName === "string" ? conflict.serverVersion.authorName : undefined);
		const parts = ["На сервере", author, serverTimeFormatted].filter(Boolean);
		return parts.join(" · ");
	}, [conflict?.serverAuthorLabel, conflict?.serverVersion.authorName, serverTimeFormatted]);

	const handleChoice = useCallback(
		async (choice: ConflictResolutionChoice) => {
			if (!conflict || isSubmitting || localSubmitting) return;
			setLocalSubmitting(true);
			try {
				const localRec = toRecordSnapshot(conflict.localVersion);
				const serverRec = toRecordSnapshot(conflict.serverVersion);
				const resolvedEntity = resolveConflictEntity({
					entityKind: conflict.entityKind,
					choice,
					localVersion: localRec,
					serverVersion: serverRec,
					fieldSelections: fieldChoices,
				});

				const conflictDetails: FieldConflictDetail[] = (
					differentSections.length > 0 ? differentSections : sections.slice(0, 1)
				).map((diff) => {
					const explicitSide = choice === "merge_both" ? fieldChoices[diff.field] : undefined;
					const winner: FieldConflictDetail["winner"] =
						choice === "keep_mine" || explicitSide === "local"
							? "client"
							: choice === "accept_server" || explicitSide === "server"
								? "server"
								: conflict.entityKind !== "visit_diary" &&
									  conflict.entityKind !== "appointment" &&
									  !FREE_TEXT_MERGE_FIELDS.has(diff.field) &&
									  diff.doctorValue &&
									  diff.cloudValue
									? "server"
									: "merged";
					return {
						field: diff.field,
						clientValue: diff.doctorValue,
						serverValue: diff.cloudValue,
						resolvedValue: resolvedEntity[diff.field] ?? (choice === "accept_server" ? diff.cloudValue : diff.doctorValue),
						strategy: choice === "merge_both" ? "field_merge" : "lww",
						winner,
						reason:
							choice === "keep_mine"
								? "Врач выбрал локальную запись"
								: choice === "accept_server"
									? "Врач принял версию с сервера"
									: explicitSide === "local"
										? "Врач выбрал локальное значение поля"
										: explicitSide === "server"
											? "Врач выбрал значение поля с сервера"
											: winner === "server"
												? "Сохранено значение с сервера без тихой перезаписи"
												: "Объединены обе версии текста",
					};
				});

				const auditRecords = recordConflictAudit({
					entityKind: mapDomainKindToAuditEntity(conflict.entityKind),
					entityId: conflict.entityId,
					mutationId: conflict.mutationId ?? `manual-${conflict.entityId}-${Date.now()}`,
					...(conflict.organizationId !== undefined
						? { organizationId: conflict.organizationId }
						: {}),
					conflicts: conflictDetails,
				});
				await flushConflictAuditTrailPersistence();

				await onResolve({
					choice,
					resolvedEntity,
					auditRecords,
				});
			} catch (err: unknown) {
				clientLogger.warn("[ConflictResolutionSheet] Failed to apply conflict resolution", err);
				throw err;
			} finally {
				setLocalSubmitting(false);
			}
		},
		[conflict, isSubmitting, localSubmitting, differentSections, sections, onResolve, fieldChoices],
	);

	const busy = isSubmitting || localSubmitting;
	const patientLabel =
		conflict?.patientName ??
		(typeof conflict?.localVersion.patientName === "string"
			? conflict.localVersion.patientName
			: typeof conflict?.serverVersion.patientName === "string"
				? conflict.serverVersion.patientName
				: undefined);

	const title = conflict
		? resolveSheetTitle(conflict.entityKind, conflict.entityTitle)
		: "Сверка изменений";

	const subtitle = patientLabel
		? `Пациент: ${patientLabel}`
		: "Сравните оба варианта и выберите, что сохранить в медицинской базе";

	const bannerMessage =
		conflict?.conflictMessage?.trim() ||
		(conflict?.entityKind === "appointment"
			? "Выбранное время или детали приёма изменились на другом рабочем месте."
			: "Пока вы работали автономно, запись в карте приёма обновилась на сервере.");

	const footerContent = conflict ? (
		<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 w-full min-w-0">
			<DenteButton
				variant="ghost"
				size="md"
				onClick={onClose}
				className="max-md:w-full"
				data-testid="conflict-cancel-btn"
			>
				Отмена
			</DenteButton>

			<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<UserCheck />}
					disabled={busy}
					onClick={() => {
						void handleChoice("keep_mine");
					}}
					className="max-md:w-full"
					data-testid="conflict-keep-mine-btn"
				>
					Оставить мою
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<Server />}
					disabled={busy}
					onClick={() => {
						void handleChoice("accept_server");
					}}
					className="max-md:w-full"
					data-testid="conflict-accept-server-btn"
				>
					Принять сервер
				</DenteButton>

				<DenteButton
					variant="primary"
					size="md"
					leftIcon={<GitMerge />}
					loading={busy}
					onClick={() => {
						void handleChoice("merge_both");
					}}
					className="max-md:w-full"
					data-testid="conflict-merge-both-btn"
				>
					Объединить оба текста
				</DenteButton>
			</div>
		</div>
	) : undefined;

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={onClose}
			title={title}
			subtitle={subtitle}
			size="xl"
			mobilePresentation="bottom-sheet"
			testId="conflict-resolution-sheet"
			footer={footerContent}
		>
			{!conflict ? (
				<DenteEmptyState
					title="Нет активных расхождений"
					description="Все изменения уже согласованы с сервером клиники."
				/>
			) : (
				<div className="space-y-4 min-w-0">
					<DenteStatusBanner
						tone="warning"
						message={bannerMessage}
						detail={`Расхождений по разделам: ${differentSections.length}`}
					/>

					{/* 2-column desktop header legend */}
					<div className="hidden md:grid md:grid-cols-2 gap-3 px-1">
						<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5 min-w-0">
							<UserCheck className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
							<span className="break-words">{localColumnHeader}</span>
						</div>
						<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5 min-w-0">
							<Server className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" strokeWidth={1.75} />
							<span className="break-words">{serverColumnHeader}</span>
						</div>
					</div>

					{visibleSections.length === 0 ? (
						<DenteEmptyState
							icon={<Check className="w-10 h-10 text-[var(--ok-fg)]" strokeWidth={1.5} />}
							title="Содержимое полностью совпадает"
							description="Смысловых отличий между вашей записью и версией на сервере не найдено."
						/>
					) : (
						<div className="space-y-3 min-w-0">
							{visibleSections.map((diff) => (
								<DenteCard
									key={diff.field}
									padding="sm"
									title={diff.labelRu}
									headerActions={
										diff.isDifferent ? (
											<DenteBadge
												tone={
													diff.recommendedStrategy === "merge"
														? "accent"
														: diff.recommendedStrategy === "doctor"
															? "info"
															: "neutral"
												}
											>
												{diff.recommendedStrategy === "merge"
													? "Можно объединить"
													: diff.recommendedStrategy === "doctor"
														? "Приоритет врача"
														: "Новее на сервере"}
											</DenteBadge>
										) : (
											<DenteBadge tone="success">Совпадает</DenteBadge>
										)
									}
								>
									<div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
										<div
											className={[
												"rounded-lg border bg-[var(--paper-soft)] p-3 min-w-0 space-y-2",
												fieldChoices[diff.field] === "local"
													? "border-[var(--primary)]"
													: "border-[var(--line)]",
											].join(" ")}
										>
											<div className="text-xs font-medium text-[var(--ink-muted)] md:hidden">
												{localColumnHeader}
											</div>
											<div className="text-sm leading-relaxed text-[var(--ink)] whitespace-pre-wrap break-words">
												{diff.doctorValue || "Не заполнено"}
											</div>
											{diff.isDifferent &&
											conflict.entityKind !== "visit_diary" &&
											conflict.entityKind !== "appointment" ? (
												<DenteButton
													variant={fieldChoices[diff.field] === "local" ? "secondary" : "ghost"}
													size="md"
													onClick={() =>
														setFieldChoices((prev) => ({
															...prev,
															[diff.field]: "local",
														}))
													}
													data-testid={`conflict-field-local-${diff.field}`}
												>
													{fieldChoices[diff.field] === "local" ? "Выбрана моя" : "Выбрать мою"}
												</DenteButton>
											) : null}
										</div>

										<div
											className={[
												"rounded-lg border bg-[var(--paper-soft)] p-3 min-w-0 space-y-2",
												fieldChoices[diff.field] === "server"
													? "border-[var(--primary)]"
													: "border-[var(--line)]",
											].join(" ")}
										>
											<div className="text-xs font-medium text-[var(--ink-muted)] md:hidden">
												{serverColumnHeader}
											</div>
											<div className="text-sm leading-relaxed text-[var(--ink)] whitespace-pre-wrap break-words">
												{diff.cloudValue || "Не заполнено"}
											</div>
											{diff.isDifferent &&
											conflict.entityKind !== "visit_diary" &&
											conflict.entityKind !== "appointment" ? (
												<DenteButton
													variant={fieldChoices[diff.field] === "server" ? "secondary" : "ghost"}
													size="md"
													onClick={() =>
														setFieldChoices((prev) => ({
															...prev,
															[diff.field]: "server",
														}))
													}
													data-testid={`conflict-field-server-${diff.field}`}
												>
													{fieldChoices[diff.field] === "server" ? "Выбран сервер" : "Выбрать сервер"}
												</DenteButton>
											) : null}
										</div>
									</div>
								</DenteCard>
							))}
						</div>
					)}

					{matchingSections.length > 0 && (
						<div className="flex justify-start">
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => setShowMatchingSections((prev) => !prev)}
							>
								{showMatchingSections
									? "Скрыть совпадающие разделы"
									: `Показать совпадающие разделы (${matchingSections.length})`}
							</DenteButton>
						</div>
					)}
				</div>
			)}
		</ResponsiveModalSurface>
	);
};

export default ConflictResolutionSheet;
