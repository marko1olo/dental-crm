/**
 * OfflineSyncGuardModal.tsx — DENTE CRM Unified Outbox & Sync Guard Modal
 *
 * Единое окно контроля автономной работы клиники поверх `dente_clinic_outbox_v1`:
 * - Живое состояние сети (Онлайн / Локальная сеть клиники / Автономный режим)
 * - Контроль ёмкости локального хранилища и сохранённых записей без опроса по таймеру
 * - Единая очередь отправки записей и журнал сверки конфликтов версий (409 Conflict)
 * - Переключение на `ConflictResolutionSheet` без наслоения модальных окон (Max Modal Depth = 1)
 * - Построено строго на примитивах `components/ui/`
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	CheckCircle2,
	Download,
	GitCompare,
	HardDrive,
	Layers,
	Radio,
	RefreshCw,
	ShieldCheck,
	Wifi,
	WifiOff,
} from "lucide-react";
import type { CrdtSyncSummary } from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import {
	formatInClinicTz,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	syncPushBatchRequestSchema,
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
} from "@dental/shared/sync/types";
import { useOfflineSync } from "../../hooks/useOfflineSync";
import {
	getOfflineQueueMetrics,
	getStorageEstimate,
	listCachedActiveSchedules,
	listCachedPatientCards,
	listOfflineDrafts,
	listQuarantinedOfflineMutations,
	resetOfflineMutationForRetry,
	type CachedActiveSchedule,
	type CachedPatientCard,
	type OfflineDraft,
	type OfflineMutation,
	type OfflineQueueMetrics,
	offlineSyncService,
	type StorageEstimateInfo,
} from "../../services/offline";
import {
	UNSCOPED_OFFLINE_ORG_SCOPE,
	resolveActiveOfflineOrgScope,
} from "../../lib/orgScope";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	getConflictAuditTrail,
	loadConflictAuditTrailFromIdb,
} from "../../services/sync/conflictResolver";
import type { ConflictAuditRecord } from "../../services/sync/types";
import {
	exportOfflineDraftsSnapshot,
	type PersistentStorageGuardStatus,
	requestPersistentStorageGuard,
} from "../../lib/omniPlatform/pwaServiceWorkerManager";
import { exportPatientOfflineBackupJson } from "../../pwa/patientOfflineStorage";
import { useAppStore } from "../../store/appStore";
import { useOfflineStore } from "../../store/offlineStore";
import { showToast } from "../GlobalToast";
import { DenteBadge, type DenteBadgeTone } from "../ui/DenteBadge";
import { DenteButton } from "../ui/DenteButton";
import { DenteCard } from "../ui/DenteCard";
import { DenteEmptyState } from "../ui/DenteEmptyState";
import { DenteSegmented, type DenteSegmentedOption } from "../ui/DenteSegmented";
import { DenteStatusBanner } from "../ui/DenteStatusBanner";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import {
	type ConflictDomainKind,
	type ConflictResolutionPayload,
	type ConflictResolutionResult,
	ConflictResolutionSheet,
} from "./ConflictResolutionSheet";
import {
	formatMutationReasonRu,
	OfflineMutationQueueViewer,
} from "./OfflineMutationQueueViewer";

export interface OfflineSyncGuardModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSyncComplete?: ((summary: CrdtSyncSummary) => void) | undefined;
	readonly customGatewayPushFn?:
		| ((batch: SyncPushBatchRequest) => Promise<SyncPushBatchResponse>)
		| undefined;
	readonly storageGuard?: PersistentStorageGuardStatus | null | undefined;
	readonly onExportItpDrafts?: (() => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly quarantinedItems?: readonly OfflineMutation[] | undefined;
}

type GuardTabValue = "overview" | "queue" | "quarantine" | "audit";

interface ActiveConflictState {
	readonly payload: ConflictResolutionPayload;
	readonly mutation: OfflineMutation | null;
}

export interface OfflineEmergencyBackupDump {
	readonly exportedAtIso: string;
	readonly storageSchema: "dente_clinic_outbox_v1";
	readonly organizationId: string;
	readonly metrics: OfflineQueueMetrics;
	readonly data: {
		readonly pendingMutations: readonly OfflineMutation[];
		readonly drafts: readonly OfflineDraft[];
		readonly schedules: readonly CachedActiveSchedule[];
		readonly patients: readonly CachedPatientCard[];
		readonly conflictAuditTrail: readonly ConflictAuditRecord[];
	};
}

export interface LoadEmergencyBackupDumpDeps {
	readonly listDrafts?: typeof listOfflineDrafts | undefined;
	readonly listSchedules?: typeof listCachedActiveSchedules | undefined;
	readonly listPatients?: typeof listCachedPatientCards | undefined;
	readonly loadAuditTrail?: typeof loadConflictAuditTrailFromIdb | undefined;
}

function hasExactOrganizationId(
	record: { readonly organizationId?: string | undefined },
	orgScope: string,
): boolean {
	const recOrg = typeof record.organizationId === "string" ? record.organizationId.trim() : "";
	return recOrg === orgScope;
}

/**
 * Loads emergency offline backup strictly scoped to the active clinic organization.
 * Fails closed if the active organization cannot be resolved.
 */
export async function loadEmergencyBackupDumpForOrg(params: {
	readonly organizationId?: string | null | undefined;
	readonly metrics: OfflineQueueMetrics;
	readonly pendingMutations: readonly OfflineMutation[];
	readonly deps?: LoadEmergencyBackupDumpDeps | undefined;
}): Promise<OfflineEmergencyBackupDump> {
	const orgScope = resolveActiveOfflineOrgScope(params.organizationId);
	if (!orgScope || orgScope === UNSCOPED_OFFLINE_ORG_SCOPE) {
		throw new Error("Не удалось определить активную клинику. Резервный слепок не выгружен.");
	}

	const listDraftsFn = params.deps?.listDrafts ?? listOfflineDrafts;
	const listSchedulesFn = params.deps?.listSchedules ?? listCachedActiveSchedules;
	const listPatientsFn = params.deps?.listPatients ?? listCachedPatientCards;
	const loadAuditTrailFn = params.deps?.loadAuditTrail ?? loadConflictAuditTrailFromIdb;

	const [drafts, schedules, patients, trail] = await Promise.all([
		listDraftsFn({ organizationId: orgScope }),
		listSchedulesFn(orgScope),
		listPatientsFn(orgScope),
		loadAuditTrailFn({ organizationId: orgScope }),
	]);

	const scopedMutations = params.pendingMutations.filter((mut) =>
		hasExactOrganizationId(mut, orgScope),
	);
	const scopedDrafts = drafts.filter((draft) => hasExactOrganizationId(draft, orgScope));
	const scopedSchedules = schedules.filter((schedule) =>
		hasExactOrganizationId(schedule, orgScope),
	);
	const scopedPatients = patients.filter((patient) =>
		hasExactOrganizationId(patient, orgScope),
	);
	const scopedAuditTrail = trail.filter((record) =>
		hasExactOrganizationId(record, orgScope),
	);

	return {
		exportedAtIso: new Date().toISOString(),
		storageSchema: "dente_clinic_outbox_v1",
		organizationId: orgScope,
		metrics: params.metrics,
		data: {
			pendingMutations: scopedMutations,
			drafts: scopedDrafts,
			schedules: scopedSchedules,
			patients: scopedPatients,
			conflictAuditTrail: scopedAuditTrail,
		},
	};
}

const DEFAULT_METRICS: OfflineQueueMetrics = {
	pendingCount: 0,
	syncingCount: 0,
	failedCount: 0,
	syncedCount: 0,
	quarantinedCount: 0,
	totalDrafts: 0,
};

const DEFAULT_STORAGE_ESTIMATE: StorageEstimateInfo = {
	usageBytes: 0,
	quotaBytes: 0,
	percentUsed: 0,
	freeBytes: 0,
	freeFormatted: "Недоступно",
	usageFormatted: "Недоступно",
	isWarning: false,
	isUnknown: true,
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringValue(
	record: Record<string, unknown> | null,
	keys: readonly string[],
): string | undefined {
	if (!record) return undefined;
	for (const key of keys) {
		const raw = record[key];
		if (typeof raw === "string" && raw.trim().length > 0) {
			return raw.trim();
		}
	}
	return undefined;
}

function mapEntityTypeToConflictDomain(entityType: string): ConflictDomainKind {
	switch (entityType) {
		case "visit_diary":
		case "RECORD_DIARY_DRAFT":
		case "DIARY_043_DRAFT":
			return "visit_diary";
		case "appointment":
		case "APPOINTMENT_BOOKING_DRAFT":
			return "appointment";
		case "odontogram":
		case "odontogram_state":
		case "ODONTOGRAM_STATUS":
			return "odontogram_state";
		case "patient":
		case "patient_card_043":
		case "PATIENT_DRAFT":
			return "patient";
		case "payment":
		case "CASH_RECEIPT_DRAFT":
		case "patient_invoice":
			return "payment";
		default:
			return "generic";
	}
}

function formatAuditDomainRu(entityKind: string): string {
	switch (mapEntityTypeToConflictDomain(entityKind)) {
		case "visit_diary":
			return "Дневник приёма";
		case "appointment":
			return "Запись на приём";
		case "odontogram_state":
			return "Зубная формула";
		case "patient":
			return "Карточка пациента";
		case "payment":
			return "Касса и счёт";
		default:
			break;
	}
	switch (entityKind) {
		case "patient_administrative_profile":
			return "Карточка пациента";
		case "patient_invoice":
			return "Касса и счёт";
		case "treatment_item":
		case "TREATMENT_PLAN_DRAFT":
			return "План лечения";
		case "visit":
		case "DOCUMENT_DRAFT":
		case "IMAGING_STUDY_DRAFT":
			return "Приём и карта";
		case "clinical_task":
		case "PRESCRIPTION_107_DRAFT":
			return "Назначение врача";
		default:
			return "Клиническая запись";
	}
}

function formatAuditFieldRu(field: string): string {
	switch (field) {
		case "complaints":
			return "Жалобы пациента";
		case "anamnesis":
			return "Анамнез";
		case "objective":
			return "Объективный осмотр";
		case "diagnosis":
			return "Клинический диагноз";
		case "icd10Code":
			return "Код МКБ-10";
		case "treatment":
			return "Проведённое лечение";
		case "recommendations":
			return "Рекомендации";
		case "startTime":
		case "startsAt":
			return "Время начала приёма";
		case "endTime":
			return "Время окончания приёма";
		case "date":
			return "Дата визита";
		case "doctorName":
			return "Лечащий врач";
		case "chairName":
			return "Кресло / кабинет";
		case "notes":
			return "Комментарий";
		default:
			return field;
	}
}

function formatAuditDateTimeRu(iso: string, clinicTimezone?: string | null): string {
	const parsed = Date.parse(iso);
	if (Number.isNaN(parsed)) return iso;
	return formatInClinicTz(
		parsed,
		resolveClinicTimeZone(clinicTimezone),
		"DD.MM.YYYY HH:mm",
	).replace(" ", " · ");
}

function formatAuditValuePreview(value: unknown): string {
	if (value === null || value === undefined) return "Пусто";
	if (typeof value === "string") return value.trim() || "Пусто";
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return "Обновлённые данные";
}

function isMutationConflict(mut: OfflineMutation): boolean {
	const err = mut.lastError?.toLowerCase() ?? "";
	if (err.includes("409") || err.includes("конфликт") || err.includes("conflict")) {
		return true;
	}
	if (isPlainRecord(mut.payload)) {
		return (
			isPlainRecord(mut.payload.serverEntity) ||
			isPlainRecord(mut.payload.serverVersion) ||
			mut.payload.conflictStatus === 409
		);
	}
	return false;
}

function buildConflictPayloadFromMutation(mut: OfflineMutation): ConflictResolutionPayload {
	const rawPayload = isPlainRecord(mut.payload) ? mut.payload : {};
	const localBody = isPlainRecord(rawPayload.body) ? rawPayload.body : rawPayload;
	const serverEntity = isPlainRecord(rawPayload.serverEntity)
		? rawPayload.serverEntity
		: isPlainRecord(rawPayload.serverVersion)
			? rawPayload.serverVersion
			: {};
	const summaryRecord = isPlainRecord(rawPayload.summaryForDoctor)
		? rawPayload.summaryForDoctor
		: null;

	const patientName =
		readStringValue(summaryRecord, ["patientName"]) ??
		readStringValue(localBody, ["patientName", "fullName", "patientFullName"]) ??
		readStringValue(serverEntity, ["patientName", "fullName", "patientFullName"]);

	const entityTitle =
		readStringValue(summaryRecord, ["title"]) ??
		readStringValue(localBody, ["serviceTitle", "title", "diagnosis"]);

	const serverUpdatedAt =
		readStringValue(rawPayload, ["serverUpdatedAt"]) ??
		readStringValue(serverEntity, ["updatedAt"]);

	return {
		mutationId: mut.mutationId,
		...(mut.organizationId !== undefined ? { organizationId: mut.organizationId } : {}),
		entityKind: mapEntityTypeToConflictDomain(mut.entityType),
		entityId: mut.entityId,
		...(patientName !== undefined ? { patientName } : {}),
		...(entityTitle !== undefined ? { entityTitle } : {}),
		localVersion: localBody,
		serverVersion: serverEntity,
		localUpdatedAt: mut.timestamp,
		...(serverUpdatedAt !== undefined ? { serverUpdatedAt } : {}),
		...(mut.lastError !== undefined ? { conflictMessage: mut.lastError } : {}),
	};
}

export const OfflineSyncGuardModal: React.FC<OfflineSyncGuardModalProps> = ({
	isOpen,
	onClose,
	onSyncComplete,
	customGatewayPushFn,
	storageGuard = null,
	onExportItpDrafts,
	clinicTimezone,
	quarantinedItems,
}) => {
	const {
		isOnline,
		isLan,
		pendingMutations,
		pendingMutationCount,
		isSyncing: isOutboxSyncing,
		syncNow: drainUnifiedOutbox,
		refresh: refreshPendingMutations,
	} = useOfflineSync({
		autoSyncOnReconnect: false,
		autoRefreshIntervalMs: 0,
	});

	const removeMutation = useOfflineStore((state) => state.removeMutation);
	const retryMutation = useOfflineStore((state) => state.retryMutation);
	const enqueue = useOfflineStore((state) => state.enqueue);
	const activeOrgId = useAppStore(
		(state) => state.dashboard?.clinicSettings?.profile?.organizationId ?? null,
	);
	const storeClinicTimezone = useAppStore(
		(state) => state.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);
	const effectiveClinicTimezone = clinicTimezone ?? storeClinicTimezone;

	const [activeTab, setActiveTab] = useState<GuardTabValue>("overview");
	const [isSyncing, setIsSyncing] = useState(false);
	const [metrics, setMetrics] = useState<OfflineQueueMetrics>(DEFAULT_METRICS);
	const [storageEstimate, setStorageEstimate] = useState<StorageEstimateInfo>(
		DEFAULT_STORAGE_ESTIMATE,
	);
	const [cachedSchedulesCount, setCachedSchedulesCount] = useState(0);
	const [cachedPatientsCount, setCachedPatientsCount] = useState(0);
	const [loadedQuarantined, setLoadedQuarantined] = useState<OfflineMutation[]>([]);
	const [auditRecords, setAuditRecords] = useState<ConflictAuditRecord[]>(() => {
		const initialOrg = resolveActiveOfflineOrgScope(activeOrgId);
		if (!initialOrg || initialOrg === UNSCOPED_OFFLINE_ORG_SCOPE) return [];
		return getConflictAuditTrail({ organizationId: initialOrg });
	});
	const [activeConflict, setActiveConflict] = useState<ActiveConflictState | null>(null);
	const [isResolvingConflict, setIsResolvingConflict] = useState(false);
	const [internalStorageGuard, setInternalStorageGuard] =
		useState<PersistentStorageGuardStatus | null>(null);

	const effectiveStorageGuard = storageGuard ?? internalStorageGuard;

	const refreshOverviewData = useCallback(async () => {
		try {
			const orgScope = resolveActiveOfflineOrgScope(activeOrgId);
			const hasResolvedOrg = Boolean(orgScope && orgScope !== UNSCOPED_OFFLINE_ORG_SCOPE);
			const [
				nextMetrics,
				nextStorage,
				nextSchedules,
				nextPatients,
				nextAudit,
				nextQuarantined,
			] = await Promise.all([
				getOfflineQueueMetrics(),
				getStorageEstimate(),
				hasResolvedOrg ? listCachedActiveSchedules(orgScope) : Promise.resolve([]),
				hasResolvedOrg ? listCachedPatientCards(orgScope) : Promise.resolve([]),
				hasResolvedOrg
					? loadConflictAuditTrailFromIdb({ organizationId: orgScope })
					: Promise.resolve([]),
				hasResolvedOrg
					? listQuarantinedOfflineMutations({ organizationId: orgScope })
					: Promise.resolve([]),
			]);
			setMetrics(nextMetrics);
			setStorageEstimate(nextStorage);
			setCachedSchedulesCount(
				hasResolvedOrg
					? nextSchedules.filter((item) => hasExactOrganizationId(item, orgScope)).length
					: 0,
			);
			setCachedPatientsCount(
				hasResolvedOrg
					? nextPatients.filter((item) => hasExactOrganizationId(item, orgScope)).length
					: 0,
			);
			setAuditRecords(
				hasResolvedOrg
					? nextAudit.filter((item) => hasExactOrganizationId(item, orgScope))
					: [],
			);
			setLoadedQuarantined(
				hasResolvedOrg
					? nextQuarantined.filter((item) => hasExactOrganizationId(item, orgScope))
					: [],
			);
		} catch (err: unknown) {
			clientLogger.warn("[OfflineSyncGuardModal] Failed to refresh unified outbox metrics", err, {
				module: "OfflineSync",
			});
		}
	}, [activeOrgId]);

	useEffect(() => {
		if (!isOpen) {
			setActiveConflict(null);
			return;
		}

		let cancelled = false;
		void refreshOverviewData();

		if (storageGuard === undefined && internalStorageGuard === null) {
			void requestPersistentStorageGuard()
				.then((status) => {
					if (!cancelled) setInternalStorageGuard(status);
				})
				.catch((err: unknown) => {
					clientLogger.warn("[OfflineSyncGuardModal] requestPersistentStorageGuard failed", err);
				});
		}

		const unsubscribe = offlineSyncService.subscribe((event) => {
			if (
				event.type === "complete" ||
				event.type === "conflict" ||
				event.type === "error"
			) {
				void refreshOverviewData();
				void refreshPendingMutations();
			}
		});

		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [
		internalStorageGuard,
		isOpen,
		refreshOverviewData,
		refreshPendingMutations,
		storageGuard,
	]);

	const quarantinedMutations = useMemo(
		() => quarantinedItems ?? loadedQuarantined,
		[quarantinedItems, loadedQuarantined],
	);
	const quarantinedCount = quarantinedMutations.length;

	const conflictedMutations = useMemo(
		() => [...pendingMutations, ...quarantinedMutations].filter(isMutationConflict),
		[pendingMutations, quarantinedMutations],
	);

	const handleRetryQuarantinedMutation = useCallback(
		async (mut: OfflineMutation) => {
			await resetOfflineMutationForRetry(mut.mutationId);
			await Promise.all([refreshOverviewData(), refreshPendingMutations()]);
			if (isOnline || isLan) {
				await drainUnifiedOutbox();
				await Promise.all([refreshOverviewData(), refreshPendingMutations()]);
				showToast("Запись возвращена в очередь и отправлена повторно", "info");
				return;
			}
			showToast("Запись возвращена в очередь — уйдёт при появлении связи", "info");
		},
		[drainUnifiedOutbox, isLan, isOnline, refreshOverviewData, refreshPendingMutations],
	);

	const handleDeleteQuarantinedMutation = useCallback(
		async (mut: OfflineMutation) => {
			await removeMutation(mut.mutationId);
			setLoadedQuarantined((prev) => prev.filter((item) => item.mutationId !== mut.mutationId));
			await Promise.all([refreshOverviewData(), refreshPendingMutations()]);
		},
		[refreshOverviewData, refreshPendingMutations, removeMutation],
	);

	const handleDownloadQuarantinedCopy = useCallback(
		(mut: OfflineMutation) => {
			try {
				const safeTz = resolveClinicTimeZone(effectiveClinicTimezone);
				const localDate = getClinicTodayYmd(safeTz);
				const copyPayload = {
					exportedAtIso: new Date().toISOString(),
					entityType: mut.entityType,
					savedAt: mut.timestamp,
					reason: formatMutationReasonRu(mut.lastError),
					payload: mut.payload,
				};
				const blob = new Blob([JSON.stringify(copyPayload, null, 2)], {
					type: "application/json",
				});
				const url = URL.createObjectURL(blob);
				const anchor = document.createElement("a");
				try {
					anchor.href = url;
					anchor.download = `dente-record-copy-${localDate}.json`;
					document.body.appendChild(anchor);
					anchor.click();
				} finally {
					if (anchor.parentNode) {
						document.body.removeChild(anchor);
					}
					URL.revokeObjectURL(url);
				}
				showToast("Копия записи сохранена на устройство", "success");
			} catch (err: unknown) {
				clientLogger.warn("[OfflineSyncGuardModal] Failed to export quarantined record copy", err);
				showToast("Не удалось скачать копию записи", "error");
			}
		},
		[effectiveClinicTimezone],
	);

	const handleOpenConflictForMutation = useCallback((mut: OfflineMutation) => {
		setActiveConflict({
			payload: buildConflictPayloadFromMutation(mut),
			mutation: mut,
		});
	}, []);

	const handleResolveActiveConflict = useCallback(
		async (result: ConflictResolutionResult) => {
			if (!activeConflict) return;
			setIsResolvingConflict(true);
			try {
				const mut = activeConflict.mutation;
				if (mut) {
					if (result.choice === "accept_server") {
						await removeMutation(mut.mutationId);
					} else if (result.choice === "merge_both") {
						const rawPayload = isPlainRecord(mut.payload) ? mut.payload : {};
						const updatedPayload = isPlainRecord(rawPayload.body)
							? {
									...rawPayload,
									body: result.resolvedEntity,
									serverEntity: undefined,
									serverVersion: undefined,
									conflictStatus: undefined,
								}
							: {
									...result.resolvedEntity,
									serverEntity: undefined,
									serverVersion: undefined,
								};
						await removeMutation(mut.mutationId);
						await enqueue({
							entityType: mut.entityType,
							entityId: mut.entityId,
							action: mut.action,
							...(mut.endpoint !== undefined ? { endpoint: mut.endpoint } : {}),
							payload: updatedPayload,
							...(mut.organizationId !== undefined
								? { organizationId: mut.organizationId }
								: {}),
						});
					} else {
						await retryMutation(mut.mutationId);
					}
				}

				await Promise.all([refreshOverviewData(), refreshPendingMutations()]);
				setActiveConflict(null);

				const successMessage =
					result.choice === "accept_server"
						? "Принята версия с сервера"
						: result.choice === "merge_both"
							? "Тексты объединены и поставлены в отправку"
							: "Оставлена запись врача для повторной отправки";
				showToast(successMessage, "success");
			} catch (err: unknown) {
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось применить выбранную версию";
				showToast(msg, "error");
			} finally {
				setIsResolvingConflict(false);
			}
		},
		[
			activeConflict,
			enqueue,
			refreshOverviewData,
			refreshPendingMutations,
			removeMutation,
			retryMutation,
		],
	);

	const handleManualSync = useCallback(async () => {
		if (isSyncing || isOutboxSyncing) return;
		if (!isOnline && !isLan && !customGatewayPushFn) {
			showToast("Нет подключения к сети клиники", "warning");
			return;
		}
		setIsSyncing(true);
		try {
			const fetchOverride: typeof fetch | undefined = customGatewayPushFn
				? async (_input, init) => {
						const rawBody: unknown =
							typeof init?.body === "string" ? JSON.parse(init.body) : {};
						const parsedBatch = syncPushBatchRequestSchema.safeParse(rawBody);
						const batchReq: SyncPushBatchRequest = parsedBatch.success
							? parsedBatch.data
							: {
									clientId: "clinic-web",
									syncBatchId: "manual",
									sentAt: new Date().toISOString(),
									mutations: [],
								};
						const gatewayRes = await customGatewayPushFn(batchReq);
						return new Response(JSON.stringify({ data: gatewayRes }), {
							status: 200,
							headers: { "Content-Type": "application/json" },
						});
					}
				: undefined;

			const result = await drainUnifiedOutbox(
				fetchOverride ? { fetchImpl: fetchOverride } : undefined,
			);
			await Promise.all([refreshOverviewData(), refreshPendingMutations()]);

			const totalSent = result.appliedCount + result.mergedCount;
			if (result.conflicts.length > 0) {
				showToast(
					`Обнаружены расхождения версий (${result.conflicts.length}). Откройте сверку.`,
					"warning",
				);
				setActiveTab("audit");
			} else if ((result.quarantinedCount ?? 0) > 0) {
				showToast(
					`Отложено записей для проверки: ${result.quarantinedCount}. Откройте вкладку «Карантин».`,
					"warning",
				);
				setActiveTab("quarantine");
			} else if (result.failedCount > 0 || result.rejectedCount > 0) {
				showToast(
					result.errors[0]?.error ||
						`Не удалось отправить записей: ${result.failedCount + result.rejectedCount}`,
					"warning",
				);
			} else {
				showToast(
					totalSent > 0
						? `Синхронизация завершена. Отправлено записей: ${totalSent}`
						: "Все данные актуальны и синхронизированы",
					"success",
				);
			}

			if (onSyncComplete) {
				onSyncComplete({
					pushedBatch: {
						processedCount: result.processedCount,
						appliedCount: result.appliedCount,
						duplicateCount: result.duplicateCount,
						mergedCount: result.mergedCount,
						rejectedCount: result.rejectedCount,
						conflicts: result.conflicts,
						errors: result.errors.map((e) => e.error),
					},
					syncedAtIso: new Date().toISOString(),
					success: result.failedCount === 0 && result.rejectedCount === 0,
				});
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Сбой сетевого подключения к серверу клиники";
			showToast(`Ошибка синхронизации: ${msg}`, "error");
		} finally {
			setIsSyncing(false);
		}
	}, [
		customGatewayPushFn,
		drainUnifiedOutbox,
		isLan,
		isOnline,
		isOutboxSyncing,
		isSyncing,
		onSyncComplete,
		refreshOverviewData,
		refreshPendingMutations,
	]);

	const handleExportEmergencyBackup = useCallback(async () => {
		try {
			const dump = await loadEmergencyBackupDumpForOrg({
				organizationId: activeOrgId,
				metrics,
				pendingMutations,
			});

			const blob = new Blob([JSON.stringify(dump, null, 2)], {
				type: "application/json",
			});
			const url = URL.createObjectURL(blob);
			const anchor = document.createElement("a");
			try {
				const clinicTimezone = resolveClinicTimeZone(
					useAppStore.getState().dashboard?.clinicSettings?.profile?.timezone,
				);
				const localDate = getClinicTodayYmd(clinicTimezone);
				anchor.href = url;
				anchor.download = `dente-offline-vault-${localDate}.json`;
				document.body.appendChild(anchor);
				anchor.click();
			} finally {
				if (anchor.parentNode) {
					document.body.removeChild(anchor);
				}
				URL.revokeObjectURL(url);
			}

			const queueLabel = formatPlural("ru-RU", dump.data.pendingMutations.length, {
				one: "{count} запись",
				few: "{count} записи",
				many: "{count} записей",
				other: "{count} записей",
			});
			const draftsLabel = formatPlural("ru-RU", dump.data.drafts.length, {
				one: "{count} черновик",
				few: "{count} черновика",
				many: "{count} черновиков",
				other: "{count} черновиков",
			});
			showToast(
				`Резервный слепок сохранён (${queueLabel} в очереди и ${draftsLabel})`,
				"success",
			);
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось сформировать резервный файл",
				"error",
			);
		}
	}, [activeOrgId, metrics, pendingMutations]);

	const connectionStatus = useMemo((): {
		readonly label: string;
		readonly tone: DenteBadgeTone;
		readonly icon: React.ReactNode;
	} => {
		if (isOnline) {
			return {
				label: "Подключение к серверу",
				tone: "success",
				icon: <Wifi className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />,
			};
		}
		if (isLan) {
			return {
				label: "Локальная сеть клиники",
				tone: "info",
				icon: <Radio className="w-4 h-4 text-[var(--info-fg)] shrink-0" />,
			};
		}
		return {
			label: "Автономный режим",
			tone: "warning",
			icon: <WifiOff className="w-4 h-4 text-[var(--warn-fg)] shrink-0" />,
		};
	}, [isLan, isOnline]);

	const vaultStatusBadge = useMemo((): {
		readonly label: string;
		readonly tone: DenteBadgeTone;
	} => {
		if (conflictedMutations.length > 0) {
			return { label: "Нужна сверка версий", tone: "warning" };
		}
		if (quarantinedCount > 0) {
			return { label: "Нужна проверка записей", tone: "danger" };
		}
		if (metrics.failedCount > 0 || storageEstimate.isWarning) {
			return { label: "Требует внимания", tone: "danger" };
		}
		if (pendingMutationCount > 0) {
			return { label: "Ожидает отправки", tone: "info" };
		}
		return { label: "Всё синхронизировано", tone: "success" };
	}, [
		conflictedMutations.length,
		metrics.failedCount,
		pendingMutationCount,
		quarantinedCount,
		storageEstimate.isWarning,
	]);

	const tabOptions: readonly DenteSegmentedOption<GuardTabValue>[] = useMemo(
		() => [
			{ value: "overview", label: "Сводка" },
			{ value: "queue", label: "Очередь", count: pendingMutationCount },
			{
				value: "quarantine",
				label: "Карантин",
				...(quarantinedCount > 0 ? { count: quarantinedCount } : {}),
			},
			{ value: "audit", label: "Сверка", count: auditRecords.length },
		],
		[auditRecords.length, pendingMutationCount, quarantinedCount],
	);

	const busySync = isSyncing || isOutboxSyncing;

	const footerContent = (
		<div className="flex items-center justify-end w-full min-w-0">
			<DenteButton
				variant="primary"
				size="md"
				loading={busySync}
				leftIcon={<RefreshCw />}
				onClick={() => {
					void handleManualSync();
				}}
				className="max-md:w-full"
				data-testid="force-sync-button"
			>
				Синхронизировать
			</DenteButton>
		</div>
	);

	return (
		<>
			<ResponsiveModalSurface
				open={isOpen && activeConflict === null}
				onClose={onClose}
				title="Синхронизация и хранилище"
				subtitle="Единая очередь автономной работы клиники"
				size="lg"
				mobilePresentation="bottom-sheet"
				testId="offline-sync-guard-modal"
				footer={footerContent}
			>
				<div className="space-y-3.5 min-w-0">
					{conflictedMutations.length > 0 && activeTab !== "queue" && activeTab !== "quarantine" ? (
						<DenteStatusBanner
							tone="warning"
							message={`Требуется сверка версий: ${conflictedMutations.length}`}
							detail="Запись была изменена параллельно на другом рабочем месте."
							actionLabel="Сверить сейчас"
							onAction={() => {
								const first = conflictedMutations[0];
								if (first) handleOpenConflictForMutation(first);
							}}
						/>
					) : quarantinedCount > 0 && activeTab === "overview" ? (
						<DenteStatusBanner
							tone="warning"
							message={`Отложено записей для проверки: ${quarantinedCount}`}
							detail="Сервер не смог принять эти операции автоматически — данные сохранены на устройстве."
							actionLabel="Открыть карантин"
							onAction={() => setActiveTab("quarantine")}
						/>
					) : null}

					<div className="overflow-x-auto pb-0.5">
						<DenteSegmented
							options={tabOptions}
							value={activeTab}
							onChange={setActiveTab}
							ariaLabel="Разделы синхронизации"
							fullWidth
						/>
					</div>

					{activeTab === "overview" ? (
						<div className="space-y-4 min-w-0">
							{effectiveStorageGuard?.isIosSafariItpRisk && effectiveStorageGuard.warningRu ? (
								<DenteStatusBanner
									tone="warning"
									message="В Safari черновики могут очиститься через 7 дней"
									detail={effectiveStorageGuard.warningRu}
									actionLabel="Сохранить черновики"
									onAction={() => {
										if (onExportItpDrafts) {
											onExportItpDrafts();
											return;
										}
										void Promise.all([
											Promise.resolve(exportOfflineDraftsSnapshot()),
											exportPatientOfflineBackupJson(),
										])
											.then(([snapshot, patientRaw]) => {
												const patientData: unknown = JSON.parse(patientRaw);
												const blob = new Blob(
													[JSON.stringify({ snapshot, patientData }, null, 2)],
													{ type: "application/json" },
												);
												const url = URL.createObjectURL(blob);
												try {
													const anchor = document.createElement("a");
													anchor.href = url;
													anchor.download = "dente-drafts-backup.json";
													document.body.appendChild(anchor);
													anchor.click();
													document.body.removeChild(anchor);
												} finally {
													URL.revokeObjectURL(url);
												}
												showToast("Резервный файл черновиков сохранён", "success");
											})
											.catch((err: unknown) => {
												clientLogger.warn("[OfflineSyncGuardModal] Draft backup export failed", err);
												showToast("Не удалось сохранить резервный файл черновиков", "error");
											});
									}}
									data-testid="ios-itp-warning-banner"
								/>
							) : null}
							<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
								<DenteCard
									padding="sm"
									title="Состояние подключения"
									headerActions={connectionStatus.icon}
								>
									<div className="space-y-1.5">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="text-sm font-medium text-[var(--ink)]">
												{connectionStatus.label}
											</span>
											<DenteBadge tone={vaultStatusBadge.tone} dot>
												{vaultStatusBadge.label}
											</DenteBadge>
										</div>
										<p className="text-xs text-[var(--ink-muted)]">
											{isOnline
												? "Записи автоматически отправляются на сервер клиники."
												: "Изменения надёжно сохраняются на этом устройстве до появления связи."}
										</p>
									</div>
								</DenteCard>

								<DenteCard
									padding="sm"
									title="Память на устройстве"
									headerActions={
										<HardDrive className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
									}
								>
									<div className="space-y-2">
										{storageEstimate.isUnknown ? (
											<p className="text-xs text-[var(--ink-muted)]">
												Свободное место: <strong className="font-medium text-[var(--ink)]">{storageEstimate.freeFormatted}</strong>.
												Браузер не передаёт объём хранилища в этом режиме.
											</p>
										) : (
											<>
												<div className="flex items-baseline justify-between gap-2">
													<span className="text-sm font-semibold text-[var(--ink)] font-mono tabular-nums">
														Свободно {storageEstimate.freeFormatted}
													</span>
													<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
														Занято {storageEstimate.usageFormatted}
													</span>
												</div>
												<div className="w-full h-2 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] overflow-hidden">
													<div
														className={
															storageEstimate.isWarning
																? "h-full bg-[var(--danger-fg)] transition-all"
																: "h-full bg-[var(--primary)] transition-all"
														}
														style={{
															width: `${Math.min(100, Math.max(0, storageEstimate.percentUsed))}%`,
														}}
													/>
												</div>
											</>
										)}
										<div className="pt-1 flex justify-end">
											<DenteButton
												variant="secondary"
												size="md"
												leftIcon={<Download />}
												onClick={() => {
													void handleExportEmergencyBackup();
												}}
												data-testid="export-backup-button"
											>
												Экспорт слепка
											</DenteButton>
										</div>
									</div>
								</DenteCard>
							</div>

							<div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
								<DenteCard padding="sm">
									<div className="text-xs text-[var(--ink-muted)]">В очереди отправки</div>
									<div className="mt-1 text-xl font-semibold text-[var(--ink)] font-mono tabular-nums">
										{pendingMutationCount}
									</div>
								</DenteCard>

								<DenteCard padding="sm">
									<div className="text-xs text-[var(--ink-muted)]">Черновики приёма</div>
									<div className="mt-1 text-xl font-semibold text-[var(--ink)] font-mono tabular-nums">
										{metrics.totalDrafts}
									</div>
								</DenteCard>

								<DenteCard padding="sm">
									<div className="text-xs text-[var(--ink-muted)]">Слоты расписания</div>
									<div className="mt-1 text-xl font-semibold text-[var(--ink)] font-mono tabular-nums">
										{cachedSchedulesCount}
									</div>
								</DenteCard>

								<DenteCard padding="sm">
									<div className="text-xs text-[var(--ink-muted)]">Карты пациентов</div>
									<div className="mt-1 text-xl font-semibold text-[var(--ink)] font-mono tabular-nums">
										{cachedPatientsCount}
									</div>
								</DenteCard>
							</div>

							<DenteCard
								padding="sm"
								title="Гарантии автономной работы клиники"
								headerActions={
									<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
								}
							>
								<ul className="space-y-1.5 text-xs text-[var(--ink-muted)] leading-relaxed">
									<li className="flex items-start gap-2">
										<CheckCircle2 className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0 mt-0.5" />
										<span>
											<strong className="text-[var(--ink)]">Сохранность приёма:</strong>{" "}
											записи, зубная формула и дневники остаются на устройстве даже при полном отключении интернета.
										</span>
									</li>
									<li className="flex items-start gap-2">
										<CheckCircle2 className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0 mt-0.5" />
										<span>
											<strong className="text-[var(--ink)]">Защита от дублей:</strong>{" "}
											каждая операция отправляется с уникальным ключом и не создаёт повторных счетов или визитов.
										</span>
									</li>
									<li className="flex items-start gap-2">
										<CheckCircle2 className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0 mt-0.5" />
										<span>
											<strong className="text-[var(--ink)]">Прозрачная сверка:</strong>{" "}
											при одновременной правке двумя сотрудниками система предложит объединить тексты без потери строк.
										</span>
									</li>
								</ul>
							</DenteCard>
						</div>
					) : null}

					{activeTab === "queue" ? (
						<OfflineMutationQueueViewer
							maxHeight="none"
							hideHeader
							headerActionVariant="secondary"
							clinicTimezone={effectiveClinicTimezone}
							onSyncAll={handleManualSync}
							onResolveConflict={handleOpenConflictForMutation}
						/>
					) : null}

					{activeTab === "quarantine" ? (
						<OfflineMutationQueueViewer
							items={quarantinedMutations}
							maxHeight="none"
							hideHeader
							headerActionVariant="secondary"
							clinicTimezone={effectiveClinicTimezone}
							emptyTitle="В карантине пусто"
							emptyDescription="Все записи проходят отправку. Сюда попадут операции, которые сервер не смог принять автоматически."
							onRetryMutation={handleRetryQuarantinedMutation}
							onDownloadMutationCopy={handleDownloadQuarantinedCopy}
							onDeleteMutation={handleDeleteQuarantinedMutation}
							onResolveConflict={handleOpenConflictForMutation}
						/>
					) : null}

					{activeTab === "audit" ? (
						<div className="space-y-3 min-w-0">
							{conflictedMutations.length > 0 ? (
								<div className="space-y-2">
									{conflictedMutations.map((mut) => (
										<DenteCard
											key={mut.mutationId}
											padding="sm"
											title={formatAuditDomainRu(mut.entityType)}
											subtitle={formatMutationReasonRu(mut.lastError)}
											headerActions={
												<DenteButton
													variant="secondary"
													size="md"
													leftIcon={<GitCompare />}
													onClick={() => handleOpenConflictForMutation(mut)}
												>
													Сверить версии
												</DenteButton>
											}
										>
											<p className="text-xs text-[var(--ink-muted)]">
												Выберите версию врача, версию сервера или объедините обе записи.
											</p>
										</DenteCard>
									))}
								</div>
							) : null}

							{auditRecords.length === 0 ? (
								<DenteEmptyState
									icon={<Layers className="w-10 h-10 text-[var(--ink-muted)]" />}
									title="Конфликтов версий не зафиксировано"
									description="Все синхронизированные изменения применялись без противоречий с сервером."
								/>
							) : (
								<div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-0.5">
									{auditRecords.map((rec) => (
										<DenteCard
											key={rec.conflictId}
											padding="sm"
											title={`${formatAuditDomainRu(rec.entityKind)} · ${formatAuditFieldRu(rec.field)}`}
											subtitle={formatAuditDateTimeRu(rec.resolvedAtIso, effectiveClinicTimezone)}
											headerActions={
												<DenteBadge
													tone={
														rec.winner === "merged"
															? "accent"
															: rec.winner === "client"
																? "info"
																: "neutral"
													}
												>
													{rec.winner === "merged"
														? "Объединено"
														: rec.winner === "client"
															? "Запись врача"
															: "Версия сервера"}
												</DenteBadge>
											}
										>
											<div className="text-xs text-[var(--ink-muted)] space-y-1">
												<div className="text-[var(--ink)] break-words">
													<strong className="font-medium">Итог:</strong>{" "}
													{formatAuditValuePreview(rec.resolvedValue)}
												</div>
												<div className="break-words">{rec.reason}</div>
											</div>
										</DenteCard>
									))}
								</div>
							)}
						</div>
					) : null}
				</div>
			</ResponsiveModalSurface>

			<ConflictResolutionSheet
				open={isOpen && activeConflict !== null}
				onClose={() => setActiveConflict(null)}
				conflict={activeConflict?.payload ?? null}
				onResolve={handleResolveActiveConflict}
				isSubmitting={isResolvingConflict}
				clinicTimezone={effectiveClinicTimezone}
			/>
		</>
	);
};

export default OfflineSyncGuardModal;
