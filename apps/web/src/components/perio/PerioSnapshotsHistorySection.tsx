/**
 * PerioSnapshotsHistorySection.tsx — Управление серверным черновиком и историей осмотров пародонтограммы v2.
 * Подключает 10 канонических маршрутов `perioApi.ts`:
 * draft (GET/POST), snapshots (GET list, GET by id), sites/teeth (PATCH batch & single), close (POST), delete (DELETE).
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	convertPerioDentitionToSepa,
	convertSepaDentitionToPerio,
	formatDateKeyInTimeZone,
	type PerioToothRecord,
	type PeriodontalPrognosis,
	type SepaFurcationGrade,
	type SepaSiteCode,
	type SepaToothValue,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	CheckCircle2,
	FileClock,
	FolderOpen,
	Plus,
	RefreshCw,
	Save,
	Trash2,
} from "lucide-react";
import {
	closePerioSnapshotApi,
	createPatientPerioDraftApi,
	deletePerioSnapshotApi,
	fetchPatientPerioDraftApi,
	fetchPatientPerioSnapshotsApi,
	fetchPerioSnapshotByIdApi,
	patchPerioSnapshotSingleSiteApi,
	patchPerioSnapshotSitesApi,
	patchPerioSnapshotTeethApi,
	patchPerioSnapshotToothApi,
	perioSiteCodeApiSchema,
	type PerioSiteCodeApi,
	type PerioSnapshotDto,
	type PerioToothDto,
} from "../../services/perioApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { DenteBadge, DenteButton } from "../ui";
import { normalizePerioDentition, type SiteKey } from "./perioCatalogData";

const SITE_KEY_TO_SEPA: Readonly<Record<SiteKey, PerioSiteCodeApi>> = {
	mesioBuccal: "MV",
	midBuccal: "V",
	distoBuccal: "DV",
	mesioLingual: "ML",
	midLingual: "L",
	distoLingual: "DL",
};

function toSepaPrognosis(value: string | null | undefined): PeriodontalPrognosis | null {
	if (value === "good" || value === "fair" || value === "poor" || value === "hopeless") {
		return value;
	}
	return null;
}

function toSepaFurcation(value: string | null | undefined): SepaFurcationGrade | null {
	if (value === "0" || value === "I" || value === "II" || value === "III") {
		return value;
	}
	return null;
}

function toSepaSiteCode(value: string): SepaSiteCode | null {
	switch (value) {
		case "MV":
		case "MB":
			return "MV";
		case "V":
		case "B":
			return "V";
		case "DV":
		case "DB":
			return "DV";
		case "ML":
		case "L":
		case "DL":
			return value;
		default:
			return null;
	}
}

function mapPerioToothDtoToSepa(dto: PerioToothDto): SepaToothValue {
	const sites: SepaToothValue["sites"] = [];
	if (Array.isArray(dto.sites)) {
		for (const site of dto.sites) {
			const siteCode = toSepaSiteCode(site.siteCode);
			if (!siteCode) continue;
			sites.push({
				siteCode,
				probingDepthMm: site.probingDepthMm ?? null,
				gingivalMarginMm: site.gingivalMarginMm ?? null,
				bleedingOnProbing: Boolean(site.bleedingOnProbing),
				plaque: Boolean(site.plaque),
				suppuration: Boolean(site.suppuration),
				calculus: Boolean(site.calculus),
			});
		}
	}
	return {
		toothNumber: dto.toothNumber,
		isPresent: dto.isPresent ?? true,
		isImplant: Boolean(dto.isImplant),
		mobility: dto.mobility ?? null,
		prognosis: toSepaPrognosis(dto.prognosis),
		furcationBuccal: toSepaFurcation(dto.furcationBuccal),
		furcationLingual: toSepaFurcation(dto.furcationLingual),
		keratinizedGingivaMm: dto.keratinizedGingivaMm ?? null,
		sites,
	};
}

function formatSnapshotDateRu(iso: string | undefined | null, clinicTimezone: string): string {
	if (!iso) return "Без даты";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "Без даты";
	const tz = isValidIanaTimeZone(clinicTimezone) ? clinicTimezone : DEFAULT_CLINIC_TIMEZONE;
	const ymd = formatDateKeyInTimeZone(parsed, tz);
	const [y, m, d] = ymd.split("-");
	return y && m && d ? `${d}.${m}.${y}` : ymd;
}

export interface PerioSnapshotsHistorySectionProps {
	readonly patientId: string;
	readonly teeth: readonly PerioToothRecord[];
	readonly selectedToothNum: number | null;
	readonly selectedSiteKey: SiteKey;
	readonly psrNotes?: string | undefined;
	readonly refreshToken?: number | undefined;
	readonly onLoadSnapshotTeeth: (teeth: PerioToothRecord[], label: string) => void;
	readonly onSnapshotsChanged?: (() => void) | undefined;
}

export const PerioSnapshotsHistorySection: React.FC<PerioSnapshotsHistorySectionProps> = ({
	patientId,
	teeth,
	selectedToothNum,
	selectedSiteKey,
	psrNotes,
	refreshToken = 0,
	onLoadSnapshotTeeth,
	onSnapshotsChanged,
}) => {
	const clinicTimezone = useAppStore(
		(s) =>
			s.clinicProfileDraft?.timezone ??
			s.dashboard?.clinicSettings?.profile?.timezone ??
			DEFAULT_CLINIC_TIMEZONE,
	);

	const [draft, setDraft] = useState<PerioSnapshotDto | null>(null);
	const [snapshots, setSnapshots] = useState<readonly PerioSnapshotDto[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [busyAction, setBusyAction] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

	const cleanPatientId = patientId.trim();
	const canFetchServer = cleanPatientId.length > 0 && cleanPatientId !== "demo-patient";

	const loadHistoryAndDraft = useCallback(async () => {
		if (!canFetchServer) return;
		setIsLoading(true);
		setLoadError(null);
		try {
			const [activeDraft, closedList] = await Promise.all([
				fetchPatientPerioDraftApi(cleanPatientId),
				fetchPatientPerioSnapshotsApi(cleanPatientId),
			]);
			setDraft(activeDraft);
			setSnapshots(closedList);
		} catch (err: unknown) {
			clientLogger.warn("[PerioSnapshotsHistorySection] Failed to load perio history", err);
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить историю осмотров. Повторите попытку.",
			);
		} finally {
			setIsLoading(false);
		}
	}, [canFetchServer, cleanPatientId]);

	useEffect(() => {
		void loadHistoryAndDraft();
	}, [loadHistoryAndDraft, refreshToken]);

	const runMutation = async (actionKey: string, task: () => Promise<void>) => {
		setBusyAction(actionKey);
		try {
			await task();
		} catch (err: unknown) {
			clientLogger.warn(`[PerioSnapshotsHistorySection] Action ${actionKey} failed`, err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось обновить черновик пародонтограммы. Попробуйте снова.",
				"error",
			);
		} finally {
			setBusyAction(null);
		}
	};

	const handleCreateDraft = () => {
		if (!canFetchServer) return;
		void runMutation("create_draft", async () => {
			const created = await createPatientPerioDraftApi(cleanPatientId);
			setDraft(created);
			setConfirmDeleteOpen(false);
			showToast("Черновик осмотра открыт на сервере", "success");
		});
	};

	const handleSyncActiveTooth = () => {
		if (!draft) return;
		if (selectedToothNum === null) {
			showToast("Выберите зуб на карте зондирования", "warning");
			return;
		}
		const tooth = teeth.find((t) => t.toothNumber === selectedToothNum);
		if (!tooth) return;
		const site = tooth[selectedSiteKey];
		const sepaCode = SITE_KEY_TO_SEPA[selectedSiteKey];
		const depth = site?.probingDepthMm ?? 2;
		const margin = site?.gingivalMarginMm ?? 0;

		void runMutation("sync_tooth", async () => {
			await patchPerioSnapshotToothApi(draft.id, tooth.toothNumber, {
				isPresent: !tooth.isMissing,
				isImplant: Boolean(tooth.isImplant),
				mobility: tooth.mobility ?? 0,
			});
			await patchPerioSnapshotSingleSiteApi(draft.id, tooth.toothNumber, sepaCode, {
				probingDepthMm: depth,
				gingivalMarginMm: margin,
				calMm: Math.max(0, depth + margin),
				bleedingOnProbing: Boolean(site?.bleedingOnProbing),
				plaque: Boolean(site?.plaque),
				suppuration: Boolean(site?.suppuration),
				calculus: Boolean(site?.calculus),
			});
			showToast(`Зуб ${tooth.toothNumber} и точка ${sepaCode} сохранены в черновик`, "success");
		});
	};

	const handleSyncFullDraft = () => {
		if (!draft) return;
		const sepaTeeth = convertPerioDentitionToSepa([...teeth]);
		const allSites: Array<{
			toothNumber: number;
			siteCode: PerioSiteCodeApi;
			probingDepthMm: number | null | undefined;
			gingivalMarginMm: number | null | undefined;
			calMm: number;
			bleedingOnProbing: boolean;
			plaque: boolean;
			calculus: boolean;
			suppuration: boolean;
		}> = [];
		const invalidSiteCodes: string[] = [];
		for (const t of sepaTeeth) {
			for (const s of t.sites || []) {
				const parsedCode = perioSiteCodeApiSchema.safeParse(s.siteCode);
				if (!parsedCode.success) {
					invalidSiteCodes.push(`${t.toothNumber}:${String(s.siteCode)}`);
					continue;
				}
				allSites.push({
					toothNumber: t.toothNumber,
					siteCode: parsedCode.data,
					probingDepthMm: s.probingDepthMm,
					gingivalMarginMm: s.gingivalMarginMm,
					calMm: Math.max(0, (s.probingDepthMm ?? 0) + (s.gingivalMarginMm ?? 0)),
					bleedingOnProbing: Boolean(s.bleedingOnProbing),
					plaque: Boolean(s.plaque),
					calculus: Boolean(s.calculus),
					suppuration: Boolean(s.suppuration),
				});
			}
		}
		if (invalidSiteCodes.length > 0) {
			clientLogger.warn("[PerioSnapshotsHistorySection] Invalid siteCode values blocked before draft sync", {
				invalidSiteCodes: invalidSiteCodes.slice(0, 6),
			});
			showToast(
				"Не удалось записать промеры: обнаружена неподдерживаемая точка зондирования.",
				"error",
			);
			return;
		}

		void runMutation("sync_all", async () => {
			await patchPerioSnapshotTeethApi(
				draft.id,
				sepaTeeth.map((t) => ({
					toothNumber: t.toothNumber,
					isPresent: t.isPresent,
					isImplant: t.isImplant,
					mobility: t.mobility,
					furcationBuccal:
						t.furcationBuccal === "0" ||
						t.furcationBuccal === "I" ||
						t.furcationBuccal === "II" ||
						t.furcationBuccal === "III"
							? t.furcationBuccal
							: null,
					furcationLingual:
						t.furcationLingual === "0" ||
						t.furcationLingual === "I" ||
						t.furcationLingual === "II" ||
						t.furcationLingual === "III"
							? t.furcationLingual
							: null,
				})),
			);
			await patchPerioSnapshotSitesApi(draft.id, allSites);
			showToast("Все промеры синхронизированы в серверный черновик", "success");
		});
	};

	const handleCloseDraftSnapshot = () => {
		if (!draft) return;
		void runMutation("close_draft", async () => {
			await closePerioSnapshotApi(draft.id, {
				...(psrNotes ? { notes: psrNotes } : {}),
			});
			setDraft(null);
			setConfirmDeleteOpen(false);
			showToast("Осмотр закрыт и добавлен в историю пациента", "success");
			await loadHistoryAndDraft();
			onSnapshotsChanged?.();
		});
	};

	const handleDeleteDraft = () => {
		if (!draft) return;
		void runMutation("delete_draft", async () => {
			await deletePerioSnapshotApi(draft.id);
			setDraft(null);
			setConfirmDeleteOpen(false);
			showToast("Черновик осмотра удалён", "info");
		});
	};

	const handleOpenSnapshot = (snapshot: PerioSnapshotDto) => {
		void runMutation(`open_${snapshot.id}`, async () => {
			const full = await fetchPerioSnapshotByIdApi(snapshot.id);
			if (Array.isArray(full.teeth) && full.teeth.length > 0) {
				const converted = convertSepaDentitionToPerio(full.teeth.map(mapPerioToothDtoToSepa));
				if (converted.length > 0) {
					const label = formatSnapshotDateRu(full.recordedAt ?? full.closedAt, clinicTimezone);
					onLoadSnapshotTeeth(normalizePerioDentition(converted), label);
					showToast(`Загружен осмотр от ${label}`, "info");
					return;
				}
			}
			showToast("В выбранном осмотре нет сохранённых промеров зубов", "warning");
		});
	};

	if (!canFetchServer) return null;

	return (
		<details
			data-testid="perio-snapshots-history-section"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2.5"
		>
			<summary className="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 list-none">
				<span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
					<FileClock className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Черновик и история осмотров</span>
				</span>
				<span className="inline-flex items-center gap-1.5">
					{draft ? (
						<DenteBadge tone="warning">Черновик открыт</DenteBadge>
					) : null}
					<DenteBadge tone="neutral">
						Осмотров: {snapshots.length}
					</DenteBadge>
				</span>
			</summary>

			<div className="pt-2.5 border-t border-[var(--line)] space-y-3">
				{loadError ? (
					<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)]">
						<span>{loadError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadHistoryAndDraft()}
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
						>
							Повторить
						</DenteButton>
					</div>
				) : null}

				{/* Секция серверного черновика */}
				<div className="rounded-lg bg-[var(--paper-soft)] p-2.5 space-y-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="text-xs text-[var(--ink)]">
							{draft ? (
								<span>
									Открыт черновик от{" "}
									<strong>{formatSnapshotDateRu(draft.recordedAt, clinicTimezone)}</strong>
								</span>
							) : (
								<span className="text-[var(--ink-muted)]">
									Активного черновика на сервере нет — можно начать поэтапное зондирование.
								</span>
							)}
						</div>
						{!draft ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busyAction === "create_draft"}
								onClick={handleCreateDraft}
								leftIcon={<Plus className="w-3.5 h-3.5" />}
								data-testid="perio-create-draft-btn"
							>
								Создать черновик
							</DenteButton>
						) : null}
					</div>

					{draft ? (
						<div className="flex flex-wrap items-center gap-1.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busyAction === "sync_tooth"}
								onClick={handleSyncActiveTooth}
								leftIcon={<Save className="w-3.5 h-3.5" />}
								data-testid="perio-sync-tooth-btn"
							>
								{selectedToothNum !== null ? `Сохранить зуб ${selectedToothNum}` : "Сохранить зуб"}
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busyAction === "sync_all"}
								onClick={handleSyncFullDraft}
								leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
								data-testid="perio-sync-all-draft-btn"
							>
								Записать все промеры
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={busyAction === "close_draft"}
								onClick={handleCloseDraftSnapshot}
								leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
								data-testid="perio-close-draft-btn"
							>
								Зафиксировать осмотр
							</DenteButton>
							{!confirmDeleteOpen ? (
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									onClick={() => setConfirmDeleteOpen(true)}
									leftIcon={<Trash2 className="w-3.5 h-3.5" />}
									data-testid="perio-delete-draft-btn"
								>
									Удалить черновик
								</DenteButton>
							) : (
								<div className="flex flex-wrap items-center gap-1.5">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setConfirmDeleteOpen(false)}
									>
										Отмена
									</DenteButton>
									<DenteButton
										type="button"
										variant="destructive"
										size="sm"
										loading={busyAction === "delete_draft"}
										onClick={handleDeleteDraft}
										data-testid="perio-confirm-delete-draft-btn"
									>
										Подтвердить удаление
									</DenteButton>
								</div>
							)}
						</div>
					) : null}
				</div>

				{/* Список закрытых осмотров */}
				{isLoading && snapshots.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)] py-2">
						Загружаем историю осмотров
					</div>
				) : snapshots.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)] py-1">
						Закрытых осмотров пока нет. Сохраните первый осмотр, чтобы сравнивать динамику по визитам.
					</div>
				) : (
					<div className="space-y-1.5">
						{snapshots.slice(0, 8).map((snap) => (
							<div
								key={snap.id}
								className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2 text-xs"
							>
								<div className="min-w-0">
									<div className="font-semibold text-[var(--ink)]">
										Осмотр от {formatSnapshotDateRu(snap.recordedAt ?? snap.closedAt, clinicTimezone)}
									</div>
									{snap.notes ? (
										<div className="text-[var(--ink-muted)] truncate max-w-md">
											{snap.notes}
										</div>
									) : null}
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={busyAction === `open_${snap.id}`}
									onClick={() => handleOpenSnapshot(snap)}
									leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
								>
									Открыть осмотр
								</DenteButton>
							</div>
						))}
					</div>
				)}
			</div>
		</details>
	);
};
