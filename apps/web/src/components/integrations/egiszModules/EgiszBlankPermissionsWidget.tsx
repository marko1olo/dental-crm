import { generateUuidV7 } from "@dental/shared";
import { AlertTriangle, FileText, History, Info, RefreshCcw, ShieldCheck, ShieldOff } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { auth } from "../../../AppConstants";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { createCombinedAbortSignal } from "../../../lib/query/combinedAbortSignal";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { classifyFailedHttpStatus, type EgiszEndpointOutcome, resolveEgiszCatalogState } from "../egiszAvailability";
import { EgiszAuditLogDrawer } from "./EgiszAuditLogDrawer";
import { EgiszRolePermissionsTable } from "./EgiszRolePermissionsTable";
import { EgiszSyncStatusBadge } from "./EgiszSyncStatusBadge";
import { cleanBlankLabel, type EgiszPermissionItem, readBlankPermissions, TONE_STYLES } from "./egiszWidgetTypes";

export const EgiszBlankPermissionsWidget: React.FC = () => {
	const [outcome, setOutcome] = useState<EgiszEndpointOutcome<readonly EgiszPermissionItem[]> | null>(null);
	const [updatingId, setUpdatingId] = useState<string | null>(null);
	const [isAuditDrawerOpen, setIsAuditDrawerOpen] = useState(false);
	const clinicTimezone = useEffectiveClinicTimezone();

	const load = useCallback(async (signal?: AbortSignal) => {
		setOutcome(null);
		const { signal: effectiveSignal, cleanup } = createCombinedAbortSignal(signal, 8000);

		try {
			const res = await fetch("/api/integrations/egisz-blank-permissions", {
				headers: auth.denteClinicalReadHeaders(),
				signal: effectiveSignal,
			});
			if (signal?.aborted) return;
			if (!res.ok) {
				clientLogger.warn("[EgiszBlankPermissionsWidget] Failed to load blank permissions", { status: res.status });
				setOutcome(classifyFailedHttpStatus(res.status));
				return;
			}
			const payload: unknown = await res.json();
			if (signal?.aborted) return;
			setOutcome(readBlankPermissions(unwrapApiEnvelope(payload)));
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[EgiszBlankPermissionsWidget] Network error loading blank permissions", err);
			setOutcome({ kind: "network" });
		} finally {
			cleanup();
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void load(controller.signal);
		return () => controller.abort();
	}, [load]);

	const togglePermission = useCallback(
		async (item: EgiszPermissionItem, patch: { isExportAllowed?: boolean; patientOptOutRespect?: boolean }) => {
			if (updatingId === item.id) return;
			setUpdatingId(item.id);
			try {
				const res = await fetch(`/api/integrations/egisz-blank-permissions/${encodeURIComponent(item.id)}`, {
					method: "PATCH",
					headers: auth.denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify(patch),
				});
				if (!res.ok) {
					clientLogger.warn("[EgiszBlankPermissionsWidget] Failed to save blank permission", {
						id: item.id,
						status: res.status,
					});
					showToast("Не удалось сохранить правило выгрузки бланка ЕГИСЗ", "error");
					return;
				}
				const rawUpdated: unknown = unwrapApiEnvelope(await res.json());
				if (!isPlainRecord(rawUpdated)) {
					clientLogger.warn("[EgiszBlankPermissionsWidget] Unexpected non-object PATCH response", { id: item.id });
					showToast("Сервер вернул неожиданный ответ при сохранении правила ЕГИСЗ", "error");
					return;
				}
				const nextFormCode = typeof rawUpdated.formCode === "string" ? rawUpdated.formCode : item.formCode;
				const nextFieldName = typeof rawUpdated.fieldName === "string" ? rawUpdated.fieldName : item.fieldName;
				const nextExportAllowed = typeof rawUpdated.isExportAllowed === "boolean" ? rawUpdated.isExportAllowed : item.isExportAllowed;
				const nextOptOut = typeof rawUpdated.patientOptOutRespect === "boolean" ? rawUpdated.patientOptOutRespect : item.patientOptOutRespect;
				const cleaned = cleanBlankLabel(nextFormCode, nextFieldName);
				setOutcome((prev) => {
					if (!prev || prev.kind !== "ok") return prev;
					return {
						kind: "ok",
						data: prev.data.map((r) =>
							r.id === item.id
								? {
										...r,
										formCode: cleaned.title,
										fieldName: cleaned.subtitle,
										isExportAllowed: nextExportAllowed,
										patientOptOutRespect: nextOptOut,
									}
								: r,
						),
					};
				});
				showToast(`Правило для «${item.formCode}» сохранено в базе данных`, "success");
			} catch (err: unknown) {
				clientLogger.warn("[EgiszBlankPermissionsWidget] Network error saving blank permission", err);
				showToast("Сетевая ошибка при сохранении правила ЕГИСЗ", "error");
			} finally {
				setUpdatingId(null);
			}
		},
		[updatingId],
	);

	const state = resolveEgiszCatalogState(outcome);
	const tone = TONE_STYLES[state.tone];
	const rows = outcome && outcome.kind === "ok" ? outcome.data : [];
	const isLoading = state.kind === "loading";

	const StateIcon = state.kind === "ready" ? ShieldCheck : state.kind === "unavailable" ? ShieldOff : state.tone === "danger" || state.tone === "warning" ? AlertTriangle : isLoading ? RefreshCcw : Info;

	return (
		<div
			data-testid="egisz-blank-permissions-widget"
			data-egisz-catalog-state={state.kind}
			className="rounded-xl p-4 border"
			style={{ borderColor: "var(--line)", background: "var(--surface)", color: "var(--ink)" }}
		>
			{/* Верхний заголовок и панель действий */}
			<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, paddingBottom: 10, marginBottom: 10, borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
				<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
					<FileText size={18} style={{ color: "var(--primary-text)", flexShrink: 0 }} aria-hidden="true" />
					<h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>
						Права доступа к бланкам РЭМД ЕГИСЗ
					</h3>
				</div>
				<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
					<EgiszSyncStatusBadge statusKind={state.kind === "ready" ? "ready" : "not_configured"} />
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsAuditDrawerOpen(true)}
						title="Открыть журнал аудита и квитанций ЕГИСЗ"
						leftIcon={<History className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						Журнал выгрузки
					</DenteButton>
					{state.canRetryLoad && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (isLoading) {
									showToast("Проверка прав доступа уже выполняется…", "info");
									return;
								}
								void load();
							}}
							aria-busy={isLoading}
							leftIcon={
								<RefreshCcw
									className={`w-4 h-4 shrink-0 ${isLoading ? "animate-spin" : ""}`}
									aria-hidden="true"
								/>
							}
						>
							Проверить
						</DenteButton>
					)}
				</div>
			</div>

			{/* Состояние справочника */}
			<div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
				<StateIcon size={17} className={`shrink-0 mt-0.5 ${tone.icon} ${isLoading ? "animate-spin" : ""}`} style={{ color: "var(--primary-text)" }} aria-hidden="true" />
				<div style={{ minWidth: 0 }}>
					<p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>{state.headline}</p>
					<p style={{ margin: "2px 0 0 0", fontSize: 11, color: "var(--muted)" }}>{state.detail}</p>
				</div>
			</div>

			{/* Таблица прав выгрузки бланков */}
			<EgiszRolePermissionsTable items={rows} updatingId={updatingId} onTogglePermission={togglePermission} />

			{/* Шторка аудита квитанций ЕГИСЗ */}
			<EgiszAuditLogDrawer
				isOpen={isAuditDrawerOpen}
				onClose={() => setIsAuditDrawerOpen(false)}
				clinicTimezone={clinicTimezone}
			/>
		</div>
	);
};
