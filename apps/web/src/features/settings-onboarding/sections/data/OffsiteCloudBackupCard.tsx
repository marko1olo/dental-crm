/**
 * OffsiteCloudBackupCard.tsx — Отправка зашифрованной резервной копии клиники
 * в облачный сейф (`triggerOffsiteBackupPushApi`).
 *
 * Доступна владельцу и администратору клиники; строго 0px для врача (8n).
 * Использует только Secondary-кнопку, не конкурируя с Primary CTA экрана (8am).
 */

import React, { useEffect, useRef, useState } from "react";
import { CloudUpload } from "lucide-react";
import { DenteBadge } from "../../../../components/ui/DenteBadge";
import { DenteButton } from "../../../../components/ui/DenteButton";
import { DenteCard } from "../../../../components/ui/DenteCard";
import { DenteSelect } from "../../../../components/ui/DenteSelect";
import { DenteStatusBanner } from "../../../../components/ui/DenteStatusBanner";
import { showToast } from "../../../../components/GlobalToast";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { getCachedActiveStaffUser } from "../../../../services/offline/offlineStorage";
import { extractCachedStaffRole } from "../../../../native/workstation/workstationStandbyAndLeaseClient";
import {
	triggerOffsiteBackupPushApi,
	type OffsiteBackupPushResponse,
} from "../../../../services/settingsApi";
import { useSettingsStore } from "../../../../store/settingsStore";
import type { SettingsVisibilityContext } from "../../shell/types";

export interface OffsiteCloudBackupCardProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

type OffsitePushMode = "both" | "delta" | "snapshot";
type OffsiteBackupTier = "daily" | "weekly" | "monthly";

const BLOCKED_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"assistant",
	"nurse",
	"senior_nurse",
	"dental_technician",
	"lab_technician",
	"call_center_operator",
	"marketer",
	"registrar",
	"curator",
]);

function canTriggerOffsiteBackup(
	visibility: SettingsVisibilityContext | undefined,
	storeClinicMode: string | null | undefined,
): boolean {
	const isSolo =
		visibility?.isSoloDoctor === true ||
		visibility?.clinicMode === "solo_doctor" ||
		storeClinicMode === "solo_doctor";
	if (isSolo) return true;
	const rawRole = visibility?.role ?? extractCachedStaffRole(getCachedActiveStaffUser());
	const normalizedRole = (rawRole ?? "").trim().toLowerCase();
	if (!normalizedRole) return true;
	return !BLOCKED_ROLES.has(normalizedRole);
}

function formatByteSizeRu(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 Б";
	if (bytes < 1024) return `${Math.round(bytes)} Б`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function extractResultSummary(res: OffsiteBackupPushResponse): string {
	const parts: string[] = [];
	if (isPlainRecord(res.snapshot)) {
		const sizeBytes = res.snapshot.sizeBytes;
		if (typeof sizeBytes === "number" && Number.isFinite(sizeBytes) && sizeBytes > 0) {
			parts.push(`снимок ${formatByteSizeRu(sizeBytes)}`);
		}
		const filename = res.snapshot.filename;
		if (typeof filename === "string" && filename.trim()) {
			parts.push(filename.trim());
		}
	}
	if (isPlainRecord(res.delta)) {
		const uploadedRows = res.delta.uploadedRows ?? res.delta.rowsUploaded;
		if (typeof uploadedRows === "number" && Number.isFinite(uploadedRows)) {
			parts.push(`изменений: ${uploadedRows}`);
		}
	}
	return parts.length > 0 ? parts.join(" · ") : "Архив синхронизирован с облачным сейфом";
}

function formatTimeRu(date: Date, timezone?: string | null): string {
	try {
		return new Intl.DateTimeFormat("ru-RU", {
			hour: "2-digit",
			minute: "2-digit",
			day: "2-digit",
			month: "2-digit",
			...(timezone ? { timeZone: timezone } : {}),
		}).format(date);
	} catch {
		return new Intl.DateTimeFormat("ru-RU", {
			hour: "2-digit",
			minute: "2-digit",
			day: "2-digit",
			month: "2-digit",
		}).format(date);
	}
}

export const OffsiteCloudBackupCard: React.FC<OffsiteCloudBackupCardProps> = ({
	visibility,
	clinicTimezone,
}) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const canAccess = canTriggerOffsiteBackup(visibility, storeClinicMode);

	const [mode, setMode] = useState<OffsitePushMode>("both");
	const [backupType, setBackupType] = useState<OffsiteBackupTier>("daily");
	const [isPushing, setIsPushing] = useState(false);
	const [lastResult, setLastResult] = useState<{
		readonly response: OffsiteBackupPushResponse;
		readonly finishedAtLabel: string;
	} | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		return () => {
			abortRef.current?.abort();
		};
	}, []);

	if (!canAccess) {
		return null;
	}

	const handlePushToCloudVault = async () => {
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setIsPushing(true);
		setErrorMessage(null);
		try {
			const response = await triggerOffsiteBackupPushApi(
				{ mode, backupType },
				{ signal: controller.signal },
			);
			if (controller.signal.aborted) return;
			const finishedAtLabel = formatTimeRu(new Date(), clinicTimezone);
			setLastResult({ response, finishedAtLabel });
			if (response.status === "ok") {
				showToast("Копия отправлена в облачный сейф", "success");
			} else if (response.status === "not_configured") {
				showToast("Облачное хранилище ещё не подключено", "info");
			} else if (response.status === "deferred_offline") {
				showToast("Нет связи с облаком — отправка отложена", "warning");
			} else {
				setErrorMessage("Не удалось загрузить копию в облачный сейф. Проверьте подключение и повторите попытку.");
			}
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось отправить копию в облачный сейф. Локальные данные клиники не затронуты.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			if (!controller.signal.aborted) {
				setIsPushing(false);
			}
		}
	};

	const statusBadge = lastResult
		? lastResult.response.status === "ok"
			? { tone: "success" as const, label: `Отправлено · ${lastResult.finishedAtLabel}` }
			: lastResult.response.status === "not_configured"
				? { tone: "neutral" as const, label: "Хранилище не подключено" }
				: lastResult.response.status === "deferred_offline"
					? { tone: "warning" as const, label: "Отложено до связи" }
					: { tone: "danger" as const, label: "Ошибка загрузки" }
		: null;

	return (
		<DenteCard
			padding="md"
			title="Облачный сейф резервных копий"
			subtitle="Отправьте зашифрованный снимок базы и свежие изменения во внешнее хранилище клиники"
			icon={<CloudUpload className="w-4 h-4 shrink-0" />}
			badge={statusBadge ? <DenteBadge tone={statusBadge.tone}>{statusBadge.label}</DenteBadge> : undefined}
			data-testid="settings-offsite-cloud-backup-card"
		>
			<div className="space-y-3">
				{errorMessage ? (
					<DenteStatusBanner
						tone="warning"
						message={errorMessage}
						actionLabel="Повторить"
						onAction={() => void handlePushToCloudVault()}
					/>
				) : null}

				{lastResult && lastResult.response.status === "ok" ? (
					<div
						className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink)] flex flex-wrap items-center justify-between gap-2"
						data-testid="offsite-backup-push-result"
					>
						<span>{extractResultSummary(lastResult.response)}</span>
						<span className="font-mono text-[11px] text-[var(--ink-muted)]">
							{lastResult.finishedAtLabel}
						</span>
					</div>
				) : null}

				{lastResult && lastResult.response.status === "not_configured" ? (
					<DenteStatusBanner
						tone="info"
						message="Облачный сейф ещё не настроен. Укажите ключ хранилища в поле ниже, затем повторите отправку."
					/>
				) : null}

				{lastResult && lastResult.response.status === "deferred_offline" ? (
					<DenteStatusBanner
						tone="offline"
						message="Сейчас нет связи с облачным хранилищем. Копия осталась на диске и уйдёт при восстановлении сети."
						actionLabel="Повторить"
						onAction={() => void handlePushToCloudVault()}
					/>
				) : null}

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteSelect
						label="Что отправить"
						ariaLabel="Режим отправки в облачный сейф"
						testId="select-offsite-backup-mode"
						value={mode}
						onChange={(val) => {
							if (val === "both" || val === "delta" || val === "snapshot") setMode(val);
						}}
						options={[
							{ value: "both", label: "Полная копия и изменения" },
							{ value: "delta", label: "Только свежие изменения" },
							{ value: "snapshot", label: "Только полный снимок" },
						]}
					/>
					<DenteSelect
						label="Период хранения"
						ariaLabel="Категория хранения копии"
						testId="select-offsite-backup-tier"
						value={backupType}
						onChange={(val) => {
							if (val === "daily" || val === "weekly" || val === "monthly") setBackupType(val);
						}}
						options={[
							{ value: "daily", label: "Ежедневная копия" },
							{ value: "weekly", label: "Еженедельная копия" },
							{ value: "monthly", label: "Ежемесячный архив" },
						]}
					/>
				</div>

				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-[var(--line-subtle)]">
					<span className="text-xs text-[var(--ink-muted)]">
						Архив шифруется до отправки; локальные данные на диске не изменяются.
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						multiline
						loading={isPushing}
						onClick={() => void handlePushToCloudVault()}
						leftIcon={<CloudUpload className="w-4 h-4 shrink-0" />}
						data-testid="btn-trigger-offsite-backup-push"
						className="w-full sm:w-auto shrink-0 max-md:min-h-[44px] max-md:px-3 max-md:text-[13px] [&>span]:text-center"
					>
						Отправить копию в облачный сейф
					</DenteButton>
				</div>
			</div>
		</DenteCard>
	);
};
