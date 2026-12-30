import {
	Activity,
	Calendar,
	Camera,
	CheckCircle2,
	FileEdit,
	FileText,
	FlaskConical,
	History,
	Radio,
	Receipt,
	ShieldCheck,
	X,
} from "lucide-react";
import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { OverlayLoadingFallback } from "../../app/orchestratorModules/OverlayLoadingFallback";
import { emitClinicEvent, onClinicEvent } from "../../lib/clinicEventBus";
import { getErrorStatus } from "../../lib/apiResponseHandler";
import { isDemoPatientId, isDemoShowcaseMode } from "../../lib/demoMode";
import {
	actionFailureToast,
	type PanelSubject,
	panelStateText,
} from "../../lib/panelStateText";
import {
	fetchToothConnectionsApi,
	fetchToothHistoryTimelineApi,
	type ToothConnectionsResponse,
} from "../../services/odontogramApiClient";
import { listPatientMedia, type StoredMediaItem } from "../../services/media/offlineMediaVault";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { PanelLoadFailure } from "../PanelLoadFailure";
import {
	DenteBadge,
	DenteButton,
	DenteMoney,
	DenteSegmented,
	type DenteSegmentedOption,
} from "../ui";
import {
	formatRuDateShort,
	matchesToothHistoryFilter,
	ToothConnectionsSummaryCards,
	type ToothHistoryFilter,
	ToothTimelineEventActions,
} from "./toothHistoryConnectionsCards";
import {
	mapToothTimelineDtoToEvent,
	type ToothHistoryEvent,
	type ToothHistoryEventKind,
	toothHistoryAuthorLabel,
} from "./toothHistoryEvents";
import { ToothStateAuditPanel } from "./ToothStateAuditPanel";

const DirectRvgCaptureModal = React.lazy(() =>
	import("../radiology/DirectRvgCaptureModal").then((m) => ({
		default: m.DirectRvgCaptureModal,
	})),
);

const DicomViewerModal = React.lazy(() =>
	import("../imaging/DicomViewerModal").then((m) => ({
		default: m.DicomViewerModal,
	})),
);

export interface ChronicleMediaItem extends StoredMediaItem {
	readonly encryptedPayloadRef?: string | undefined;
}

const HISTORY_SUBJECT: PanelSubject = {
	notLoadedTitle: "История зуба не прочитана",
	accusative: "историю зуба",
	emptyTitle: "По этому зубу записей пока нет",
	emptyHint:
		"Записи появятся сами: из дневника приёма, этапов плана лечения, счетов, нарядов лаборатории, снимков и смен статуса на схеме.",
	failureConsequence:
		"Не считайте, что с зубом ничего не делали: история не прочитана. Прежнее лечение, счета и снимки могут быть в карте — их просто не удалось загрузить.",
};

type HistoryLoadState =
	| { phase: "loading" }
	| { phase: "ready" }
	| { phase: "failed"; status: number | null };

interface SelectedScanViewerState {
	readonly studyId: string;
	readonly imageSrc: string;
	readonly title: string;
}

interface Props {
	patientId: string;
	toothNumber: number;
	onClose: () => void;
}

function renderEventIcon(kind: ToothHistoryEventKind | null): React.ReactNode {
	switch (kind) {
		case "diary":
			return <FileText className="w-4 h-4 shrink-0 text-[var(--ok-fg)]" />;
		case "plan":
			return <Calendar className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />;
		case "state_change":
			return <Activity className="w-4 h-4 shrink-0 text-[var(--warn-fg)]" />;
		case "treatment_procedure":
			return <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--ok-fg)]" />;
		case "diary_revision":
			return <FileEdit className="w-4 h-4 shrink-0 text-[var(--info-fg)]" />;
		case "radiology_scan":
			return <Camera className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />;
		case "invoice":
			return <Receipt className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />;
		case "lab_order":
			return <FlaskConical className="w-4 h-4 shrink-0 text-[var(--info-fg)]" />;
		case "warranty":
			return <ShieldCheck className="w-4 h-4 shrink-0 text-[var(--ok-fg)]" />;
		case "periodontogram":
			return <Activity className="w-4 h-4 shrink-0 text-[var(--info-fg)]" />;
		default:
			return <History className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />;
	}
}

function eventReferencesCurrentContext(
	detail: unknown,
	patientId: string,
	toothNumber: number,
): boolean {
	if (!detail || typeof detail !== "object") return true;
	const detailPatient = Reflect.get(detail, "patientId");
	if (typeof detailPatient === "string" && detailPatient.trim() && detailPatient !== patientId) {
		return false;
	}
	const detailTooth =
		Reflect.get(detail, "toothCode") ?? Reflect.get(detail, "toothNumber");
	if (
		(typeof detailTooth === "string" || typeof detailTooth === "number") &&
		String(detailTooth).trim() !== ""
	) {
		return String(detailTooth).trim() === String(toothNumber);
	}
	return true;
}

export function ToothHistoryChronicle({
	patientId,
	toothNumber,
	onClose,
}: Props) {
	const [connectionsData, setConnectionsData] = useState<ToothConnectionsResponse | null>(null);
	const [events, setEvents] = useState<ToothHistoryEvent[]>([]);
	const [toothMedia, setToothMedia] = useState<ChronicleMediaItem[]>([]);
	const [load, setLoad] = useState<HistoryLoadState>({ phase: "loading" });
	const [activeFilter, setActiveFilter] = useState<ToothHistoryFilter>("all");
	const [reloadToken, setReloadToken] = useState(0);
	const [hasMoreTimeline, setHasMoreTimeline] = useState(false);
	const [isLoadingOlder, setIsLoadingOlder] = useState(false);
	const [isDirectRvgOpen, setIsDirectRvgOpen] = useState(false);
	const [selectedViewerScan, setSelectedViewerScan] =
		useState<SelectedScanViewerState | null>(null);

	useEffect(() => {
		setHasMoreTimeline(false);
		setActiveFilter("all");
	}, [patientId, toothNumber]);

	useEffect(() => {
		let active = true;
		const controller = new AbortController();

		setEvents([]);
		setToothMedia([]);
		setConnectionsData(null);
		setLoad({ phase: "loading" });

		listPatientMedia(patientId, toothNumber)
			.then((vaultItems) => {
				if (!active) return;
				setToothMedia(vaultItems);
			})
			.catch((err) => {
				logger.error("[tooth history] Ошибка чтения локальных снимков зуба", err);
				if (active) setToothMedia([]);
			});

		const loadConnections = async () => {
			try {
				const response = await fetchToothConnectionsApi(patientId, toothNumber, {
					limit: 50,
					offset: 0,
					signal: controller.signal,
				});
				if (!active) return;
				const mappedEvents = response.events
					.map(mapToothTimelineDtoToEvent)
					.filter((evt): evt is ToothHistoryEvent => evt !== null);
				setConnectionsData(response);
				setEvents(mappedEvents);
				setHasMoreTimeline(response.pagination.hasMore);
				setLoad({ phase: "ready" });
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") {
					return;
				}
				const status = getErrorStatus(err);
				if (!isDemoShowcaseMode() && !isDemoPatientId(patientId)) {
					showToast(
						actionFailureToast("Ошибка загрузки истории зуба", status),
						"error",
					);
				}
				logger.error("[tooth history] Ошибка загрузки связей зуба", err);
				if (active) setLoad({ phase: "failed", status });
			}
		};

		void loadConnections();

		const refreshIfRelevant = (detail: unknown) => {
			if (eventReferencesCurrentContext(detail, patientId, toothNumber)) {
				setReloadToken((t) => t + 1);
			}
		};

		const unsubs = [
			onClinicEvent("odontogram:update", refreshIfRelevant),
			onClinicEvent("odontogram:scan-bound", refreshIfRelevant),
			onClinicEvent("invoice:settled", refreshIfRelevant),
			onClinicEvent("payment:completed", refreshIfRelevant),
			onClinicEvent("invoices:updated", refreshIfRelevant),
			onClinicEvent("labOrder:updated", refreshIfRelevant),
			onClinicEvent("lab:order-status-changed", refreshIfRelevant),
			onClinicEvent("lab:order-ready", refreshIfRelevant),
			onClinicEvent("lab:order-created", refreshIfRelevant),
			onClinicEvent("diary:saved", refreshIfRelevant),
		];

		return () => {
			active = false;
			controller.abort();
			for (const unsub of unsubs) {
				unsub();
			}
		};
	}, [patientId, toothNumber, reloadToken]);

	const handleLoadOlderTimeline = useCallback(async () => {
		if (isLoadingOlder) return;
		setIsLoadingOlder(true);
		try {
			const page = await fetchToothHistoryTimelineApi(patientId, toothNumber, {
				limit: 50,
				offset: events.length,
			});
			const mapped = page.events
				.map(mapToothTimelineDtoToEvent)
				.filter((evt): evt is ToothHistoryEvent => evt !== null);
			setEvents((prev) => [...prev, ...mapped]);
			setHasMoreTimeline(Boolean(page.hasMore));
		} catch (err: unknown) {
			logger.error("[tooth history] Ошибка подгрузки ранних записей зуба", err);
			const status = getErrorStatus(err);
			showToast(actionFailureToast("Не удалось загрузить ранние записи зуба", status), "error");
		} finally {
			setIsLoadingOlder(false);
		}
	}, [events.length, isLoadingOlder, patientId, toothNumber]);

	const handleOpenScan = useCallback(
		(studyId: string, previewUrl?: string | null) => {
			if (previewUrl) {
				setSelectedViewerScan({
					studyId,
					imageSrc: previewUrl,
					title: `Снимок зуба #${toothNumber}`,
				});
				return;
			}
			emitClinicEvent("clinical:open-radiology-viewer", {
				studyId,
				patientId,
				toothNumber,
			});
		},
		[patientId, toothNumber],
	);

	const handleOpenLatestScan = useCallback(() => {
		const latest = connectionsData?.connections.scans[0];
		if (!latest) return;
		handleOpenScan(latest.studyId, latest.previewUrl);
	}, [connectionsData, handleOpenScan]);

	const filterOptions = useMemo<readonly DenteSegmentedOption<ToothHistoryFilter>[]>(() => {
		const counts = {
			all: events.length,
			clinical: events.filter((e) => matchesToothHistoryFilter(e.kind, "clinical")).length,
			finance: events.filter((e) => matchesToothHistoryFilter(e.kind, "finance")).length,
			scans: events.filter((e) => matchesToothHistoryFilter(e.kind, "scans")).length,
			lab: events.filter((e) => matchesToothHistoryFilter(e.kind, "lab")).length,
			perio: events.filter((e) => matchesToothHistoryFilter(e.kind, "perio")).length,
		};
		return [
			{ value: "all", label: "Все", count: counts.all, testId: "tooth-filter-all" },
			{
				value: "clinical",
				label: "Лечение и дневник",
				shortLabel: "Лечение",
				count: counts.clinical,
				testId: "tooth-filter-clinical",
			},
			{
				value: "finance",
				label: "План и счета",
				shortLabel: "Счета",
				count: counts.finance,
				testId: "tooth-filter-finance",
			},
			{ value: "scans", label: "Снимки", count: counts.scans, testId: "tooth-filter-scans" },
			{ value: "lab", label: "ЗТЛ", count: counts.lab, testId: "tooth-filter-lab" },
			{ value: "perio", label: "Пародонт", count: counts.perio, testId: "tooth-filter-perio" },
		];
	}, [events]);

	const filteredEvents = useMemo(
		() => events.filter((evt) => matchesToothHistoryFilter(evt.kind, activeFilter)),
		[events, activeFilter],
	);

	return (
		<div className="tooth-history-panel" data-testid="tooth-history-chronicle">
			<div className="tooth-history-header">
				<div className="flex flex-wrap items-center gap-2.5 min-w-0">
					<History className="w-5 h-5 shrink-0 text-[var(--primary-text)]" />
					<h3 className="text-base font-semibold text-[var(--ink)] m-0">
						История зуба {toothNumber}
					</h3>
					{connectionsData?.toothState.stateRu ? (
						<DenteBadge tone="neutral">
							{connectionsData.toothState.stateRu}
						</DenteBadge>
					) : null}
					{connectionsData?.toothState.isExternalWork ? (
						<DenteBadge tone="info">Работа другого врача</DenteBadge>
					) : null}
				</div>
				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="btn-chronicle-direct-rvg"
						onClick={() => setIsDirectRvgOpen(true)}
						title={`Сделать снимок RVG датчиком для зуба #${toothNumber}`}
						leftIcon={<Radio className="w-4 h-4 shrink-0 text-current" />}
					>
						Снимок RVG (#{toothNumber})
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						title="Закрыть историю"
						aria-label="Закрыть историю"
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>
			</div>

			{connectionsData && load.phase === "ready" ? (
				<ToothConnectionsSummaryCards
					data={connectionsData}
					localVaultMediaCount={toothMedia.length}
					onSelectFilter={setActiveFilter}
					onOpenLatestScan={handleOpenLatestScan}
				/>
			) : null}

			<ToothStateAuditPanel
				patientId={patientId}
				toothNumber={toothNumber}
				currentState={connectionsData?.toothState.state}
				onStateSaved={() => setReloadToken((t) => t + 1)}
			/>

			{toothMedia.length > 0 ? (
				<section
					aria-label={`Локальные снимки зуба ${toothNumber}`}
					className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
				>
					<div className="flex items-center gap-2 mb-2.5">
						<Camera className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<h4 className="text-xs font-semibold text-[var(--ink)] m-0">
							Снимки с устройства ({toothMedia.length})
						</h4>
					</div>
					<div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
						{toothMedia.map((m) => (
							<div
								key={m.mediaId}
								className="rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--paper)] flex flex-col"
								data-testid={`tooth-media-card-${m.mediaId}`}
							>
								<img
									src={m.thumbnailWebpDataUrl}
									alt={`Снимок зуба ${toothNumber}`}
									className="w-full h-[110px] object-cover"
									loading="lazy"
									decoding="async"
								/>
								<div className="p-2 flex items-center justify-between gap-2 border-t border-[var(--line)]">
									<div className="min-w-0">
										<div className="text-xs font-medium text-[var(--ink)] truncate">
											{m.photoType === "intraoral_photo"
												? "Внутриротовое фото"
												: m.photoType === "periapical_xray"
													? "Прицельный снимок"
													: m.photoType === "computed_tomography_slice"
														? "КЛКТ срез"
														: m.photoType === "panoramic_xray"
															? "ОПТГ панорама"
															: "Снимок"}
										</div>
										<div className="text-xs text-[var(--ink-muted)]">
											{m.syncStatus === "synced" ? "Синхронизировано" : "В очереди отправки"}
										</div>
									</div>
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() =>
											setSelectedViewerScan({
												studyId: m.mediaId,
												imageSrc:
													m.thumbnailWebpDataUrl ||
													m.encryptedPayloadRef ||
													m.remoteUrl ||
													"",
												title: `Снимок зуба #${toothNumber}`,
											})
										}
									>
										Открыть
									</DenteButton>
								</div>
							</div>
						))}
					</div>
				</section>
			) : null}

			{events.length > 0 && load.phase === "ready" ? (
				<DenteSegmented
					options={filterOptions}
					value={activeFilter}
					onChange={setActiveFilter}
					size="sm"
					mobileLayout="grid2"
					ariaLabel="Фильтры хронологии зуба"
				/>
			) : null}

			<div className="space-y-3">
				{load.phase === "loading" ? (
					<div className="py-8 flex flex-col items-center justify-center gap-2 text-sm text-[var(--ink-muted)]">
						<span>{panelStateText(HISTORY_SUBJECT, { phase: "loading" }).title}</span>
					</div>
				) : load.phase === "failed" ? (
					<PanelLoadFailure
						subject={HISTORY_SUBJECT}
						status={load.status}
						onRetry={() => setReloadToken((token) => token + 1)}
					/>
				) : filteredEvents.length === 0 ? (
					<div className="py-6 px-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-center space-y-1">
						<div className="text-sm font-medium text-[var(--ink)]">
							{events.length === 0
								? panelStateText(HISTORY_SUBJECT, { phase: "empty" }).title
								: "В выбранной категории событий нет"}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{events.length === 0
								? panelStateText(HISTORY_SUBJECT, { phase: "empty" }).hint
								: "Переключите фильтр на «Все», чтобы увидеть полную историю зуба."}
						</div>
					</div>
				) : (
					<div className="tooth-history-timeline">
						{filteredEvents.map((evt, idx) => (
							<div
								key={`evt-${evt.kind ?? "unknown"}-${evt.dateIso ?? "nodate"}-${idx}`}
								className="tooth-history-event-card"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--ink-muted)]">
										{renderEventIcon(evt.kind)}
										<span>{formatRuDateShort(evt.dateIso)}</span>
									</div>
									<div className="flex items-center gap-2">
										{evt.statusLabel ? (
											<DenteBadge tone="neutral">{evt.statusLabel}</DenteBadge>
										) : null}
										{typeof evt.amountKopecks === "number" && evt.amountKopecks > 0 ? (
											<DenteMoney kopecks={evt.amountKopecks} size="xs" />
										) : null}
									</div>
								</div>
								<div className="text-sm text-[var(--ink)] leading-snug">
									{evt.description ?? "Описание не заполнено"}
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{toothHistoryAuthorLabel(evt.author)}
								</div>
								<ToothTimelineEventActions
									links={evt.links}
									patientId={patientId}
									toothNumber={toothNumber}
									previewUrl={evt.previewUrl}
									onOpenScan={handleOpenScan}
								/>
							</div>
						))}
						{hasMoreTimeline ? (
							<div className="pt-1 flex justify-center">
								<DenteButton
									variant="secondary"
									size="sm"
									loading={isLoadingOlder}
									onClick={() => void handleLoadOlderTimeline()}
									data-testid="btn-tooth-history-load-more"
								>
									Показать ранние записи
								</DenteButton>
							</div>
						) : null}
					</div>
				)}
			</div>

			{isDirectRvgOpen ? (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие визиографа…" />}>
					<DirectRvgCaptureModal
						isOpen={isDirectRvgOpen}
						onClose={() => setIsDirectRvgOpen(false)}
						selectedTeeth={[toothNumber]}
						onCaptureComplete={() => {
							setIsDirectRvgOpen(false);
							setReloadToken((t) => t + 1);
						}}
					/>
				</Suspense>
			) : null}

			{selectedViewerScan ? (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие снимка…" />}>
					<DicomViewerModal
						key={`${patientId}_${selectedViewerScan.studyId || toothNumber}`}
						isOpen={Boolean(selectedViewerScan)}
						onClose={() => setSelectedViewerScan(null)}
						patientId={patientId}
						studyId={selectedViewerScan.studyId}
						imageSrc={selectedViewerScan.imageSrc}
						toothFdiCode={String(toothNumber)}
						title={selectedViewerScan.title}
					/>
				</Suspense>
			) : null}
		</div>
	);
}
