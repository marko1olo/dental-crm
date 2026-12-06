import { Activity, Calendar, Camera, CheckCircle2, FileEdit, FileText, History, Image, Radio, X } from "lucide-react";
import React, { useEffect, useState, Suspense } from "react";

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
import { getErrorStatus } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import {
	actionFailureToast,
	type PanelSubject,
	panelStateText,
} from "../../lib/panelStateText";
import { listPatientMedia, type StoredMediaItem } from "../../services/media/offlineMediaVault";
import { isDemoPatientId, isDemoShowcaseMode } from "../../lib/demoMode";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { PanelLoadFailure } from "../PanelLoadFailure";
import { DenteButton } from "../ui";
import { onClinicEvent } from "../../lib/clinicEventBus";
import {
	type ToothHistoryEvent,
	toothHistoryAuthorLabel,
	toothHistoryEventsFromResponseBody,
} from "./toothHistoryEvents";

export interface ChronicleMediaItem extends StoredMediaItem {
	readonly encryptedPayloadRef?: string | undefined;
}

/**
 * Что видит человек в трёх состояниях панели.
 *
 * Пустота обязана говорить, ОТКУДА здесь берутся записи: список формируется из
 * дневников приёма по этому зубу, позиций плана лечения и смен статуса
 * (apps/api/src/routes/toothHistory.ts). Без этого «История пуста» выглядит как
 * поломка программы.
 */
const HISTORY_SUBJECT: PanelSubject = {
	notLoadedTitle: "История зуба не прочитана",
	accusative: "историю зуба",
	emptyTitle: "По этому зубу записей пока нет",
	emptyHint:
		"Записи появятся сами: из дневника приёма с этим номером зуба, из позиций плана лечения на этот зуб и из смен его статуса на схеме.",
	failureConsequence:
		"Не считайте, что с зубом ничего не делали: история не прочитана. Прежнее лечение, план и смены статуса могут быть в карте — их просто не удалось загрузить.",
};

/** Как прочитана история: загрузка, отказ с кодом ответа, прочитано. */
type HistoryLoadState =
	| { phase: "loading" }
	| { phase: "ready" }
	/** `status` — код ответа сервера; null — до сервера не дошли вовсе. */
	| { phase: "failed"; status: number | null };

interface Props {
	patientId: string;
	toothNumber: number;
	onClose: () => void;
}

export function ToothHistoryChronicle({
	patientId,
	toothNumber,
	onClose,
}: Props) {
	const [events, setEvents] = useState<ToothHistoryEvent[]>([]);
	const [toothMedia, setToothMedia] = useState<ChronicleMediaItem[]>([]);
	const [load, setLoad] = useState<HistoryLoadState>({ phase: "loading" });
	/** Счётчик кнопки «Повторить»: меняется — запрос идёт заново. */
	const [reloadToken, setReloadToken] = useState(0);
	const [isDirectRvgOpen, setIsDirectRvgOpen] = useState(false);
	const [selectedViewerMedia, setSelectedViewerMedia] = useState<ChronicleMediaItem | null>(null);

	useEffect(() => {
		let active = true;
		/*
		 * БЫЛО: события прошлого зуба оставались в состоянии до успешного ответа
		 * по новому. При смене зуба или пациента (панель не размонтируется —
		 * OdontogramModule.tsx только меняет пропсы) под заголовком «История зуба
		 * 36» несколько секунд висели записи зуба 11, а если новый запрос падал,
		 * они висели там навсегда. Врач читал чужое лечение как лечение этого зуба.
		 */
		setEvents([]);
		setToothMedia([]);
		setLoad({ phase: "loading" });

		// 1. Загрузка медиа-снимков зуба: локальные из Offline Media Vault (серверные снимки приходят в хронике events)
		listPatientMedia(patientId, toothNumber)
			.then((vaultItems) => {
				if (!active) return;
				setToothMedia(vaultItems);
			})
			.catch((err) => {
				logger.error("[tooth history] Ошибка чтения снимков из offlineMediaVault", err);
				if (active) setToothMedia([]);
			});

		// 2. Загрузка хроники клинических событий
		const fetchHistory = async () => {
			let status: number | null = null;
			try {
				const res = await fetch(
					`/api/odontogram/tooth-history/${patientId}/${toothNumber}`,
					{
						headers: denteClinicalReadHeaders(),
					},
				);
				status = res.status;
				// Тело читается один раз строкой: на пустом теле res.json() бросает
				// исключение, а прежний код превращал и отказ, и испорченный ответ в
				// ту же пустую историю.
				const rawBody = await res.text();
				if (!res.ok) {
					// БЫЛО: `if (res.ok)` без ветки else — 403, 404 и 500 молча
					// оставляли пустой список, и панель печатала «История пуста».
					logger.error(`[tooth history] ${status} ${rawBody.slice(0, 300)}`);
					if (active) setLoad({ phase: "failed", status });
					return;
				}
				const parsed = toothHistoryEventsFromResponseBody(rawBody);
				if (!active) return;
				if (parsed === null) {
					// Успешный код и не тот ответ — это тоже непрочитанная история.
					logger.error(`[tooth history] ${status}: ответ не по контракту`);
					setLoad({ phase: "failed", status });
					return;
				}
				setEvents(parsed);
				setLoad({ phase: "ready" });
			} catch (e) {
				if (!isDemoShowcaseMode() && !isDemoPatientId(patientId)) {
					showToast(
						actionFailureToast(
							"Ошибка выполнения операции",
							getErrorStatus(e),
						),
						"error",
					);
				}
				logger.error("[tooth history] запрос не выполнен", e);
				// До сервера не дошли: кода ответа нет, и придумывать его нельзя.
				if (active) setLoad({ phase: "failed", status });
			}
		};
		void fetchHistory();

		const unsubScanBound = onClinicEvent("odontogram:scan-bound", (detail) => {
			if (!detail || typeof detail !== "object" || !("toothCode" in detail) || !detail.toothCode) return;
			if (String(detail.toothCode).trim() === String(toothNumber).trim()) {
				setReloadToken((t) => t + 1);
			}
		});

		return () => {
			active = false;
			unsubScanBound();
		};
	}, [patientId, toothNumber, reloadToken]);

	return (
		<div className="history-panel">
			<div className="history-header">
				<div className="history-title">
					<History className="w-5 h-5 text-indigo-500" />
					<h3>История зуба {toothNumber}</h3>
				</div>
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="btn-chronicle-direct-rvg"
						onClick={() => setIsDirectRvgOpen(true)}
						className="text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10 gap-1.5"
						title={`Сделать снимок RVG датчиком для зуба #${toothNumber}`}
						leftIcon={<Radio className="w-3.5 h-3.5 text-emerald-500" />}
					>
						<span>Снимок RVG (#{toothNumber})</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="history-close-btn w-8 h-8 p-0"
						title="Закрыть историю"
						aria-label="Закрыть историю"
					>
						<X className="w-5 h-5" />
					</DenteButton>
				</div>
			</div>

			<div className="history-body">
				{/* ── Офлайн-снимки зуба (WebP 200x200) из offlineMediaVault ── */}
				{toothMedia.length > 0 && (
					<section
						aria-label={`Снимки зуба ${toothNumber}`}
						className="tooth-media-section mb-4 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/80 backdrop-blur-xs"
					>
						<div className="flex items-center gap-2 mb-2">
							<Camera className="w-4 h-4 text-[var(--teal)] shrink-0" />
							<h4 className="text-xs font-semibold text-[var(--ink)]">
								Снимки зуба ({toothMedia.length})
							</h4>
						</div>
						<div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
							{toothMedia.map((m) => (
								<div
									key={m.mediaId}
									onClick={() => setSelectedViewerMedia(m)}
									className="group relative rounded-lg overflow-hidden border border-[var(--line)] bg-[var(--paper)] shadow-xs transition-transform hover:scale-[1.02] cursor-pointer hover:border-[var(--teal,#0d9488)]"
									title="Открыть снимок в RVG / DICOM просмотрщике"
									data-testid={`tooth-media-card-${m.mediaId}`}
								>
									<img
										src={m.thumbnailWebpDataUrl}
										alt={`Снимок зуба ${toothNumber} (${m.photoType})`}
										className="w-full h-[120px] object-cover"
										loading="lazy"
										decoding="async"
									/>
									<div className="p-1.5 text-[11px] bg-[var(--paper)]/95 border-t border-[var(--line)]">
										<div className="font-semibold text-[var(--ink)] truncate">
											{m.photoType === "intraoral_photo"
												? "Внутриротовое фото"
												: m.photoType === "periapical_xray"
													? "Прицельный снимок"
													: m.photoType === "computed_tomography_slice"
														? "КЛКТ срез"
														: m.photoType === "panoramic_xray"
															? "ОПТГ панорама"
															: "Медиафайл"}
										</div>
										<div className="flex items-center justify-between text-[10px] text-[var(--ink-muted)] mt-0.5">
											<span>
												{new Intl.DateTimeFormat("ru-RU", {
													day: "2-digit",
													month: "2-digit",
													hour: "2-digit",
													minute: "2-digit",
													timeZone: "Europe/Samara",
												}).format(new Date(m.capturedAt))}
											</span>
											<span
												className={`px-1 py-0.2 rounded text-[9px] font-medium ${
													m.syncStatus === "synced"
														? "bg-[var(--ok-bg,rgba(16,185,129,0.1))] text-[var(--ok-fg,#10b981)]"
														: "bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300"
												}`}
											>
												{m.syncStatus === "synced" ? "Синхронизировано" : "Локально (Vault)"}
											</span>
										</div>
									</div>
								</div>
							))}
						</div>
					</section>
				)}

				{load.phase === "loading" ? (
					<div className="history-loading">
						<div className="spinner" />
						{/* Крутящийся значок без слов не говорит, чего ждать. */}
						<div className="history-loading-text">
							{panelStateText(HISTORY_SUBJECT, { phase: "loading" }).title}
						</div>
					</div>
				) : load.phase === "failed" ? (
					/* Отказ чтения — отдельное состояние, а не «История пуста». */
					<PanelLoadFailure
						subject={HISTORY_SUBJECT}
						status={load.status}
						onRetry={() => setReloadToken((token) => token + 1)}
					/>
				) : events.length === 0 ? (
					<div className="history-empty">
						{/* Честная пустота: сервер ответил, записей действительно нет. */}
						<div className="history-empty-title">
							{panelStateText(HISTORY_SUBJECT, { phase: "empty" }).title}
						</div>
						<div className="history-empty-hint">
							{panelStateText(HISTORY_SUBJECT, { phase: "empty" }).hint}
						</div>
					</div>
				) : (
					<div className="history-timeline">
						{events
							.map((evt, idx) => ({
								evt,
								keyId: `evt-${evt.kind}-${evt.dateIso ?? "nodate"}-${evt.description ?? ""}-${idx}`,
							}))
							.map(({ evt, keyId }) => (
								<div key={keyId} className="timeline-item">
									<div className="timeline-icon">
										{evt.kind === "diary" ? (
											<FileText className="w-4 h-4 text-[var(--ok-fg,#10b981)]" />
										) : evt.kind === "plan" ? (
											<Calendar className="w-4 h-4 text-[var(--brand-500,#3b82f6)]" />
										) : evt.kind === "state_change" ? (
											<Activity className="w-4 h-4 text-amber-500" />
										) : evt.kind === "treatment_procedure" ? (
											<CheckCircle2 className="w-4 h-4 text-emerald-500" />
										) : evt.kind === "diary_revision" ? (
											<FileEdit className="w-4 h-4 text-indigo-500" />
										) : evt.kind === "radiology_scan" ? (
											<Camera className="w-4 h-4 text-teal-500" />
										) : (
											/* Вид события неизвестен. Значок смены статуса здесь стоял
										   как «иначе», то есть незнакомое событие выдавалось за
										   смену статуса зуба. Нейтральный значок ничего не
										   утверждает. */
											<History className="w-4 h-4 text-slate-400" />
										)}
									</div>
									<div className="timeline-content">
										<div className="timeline-date">
											{/* БЫЛО: new Date(evt.date).toLocaleDateString() — на
										    нечитаемой дате браузер печатал латиницей «Invalid
										    Date», а на дате без года читалось непонятно что.
										    Год полный: в карте важно, 2016-й это или 2026-й.
										    Часовой пояс тот же, что в AppHelpers.tsx, иначе одна
										    и та же запись показывала бы разные дни на разных
										    экранах. */}
											{evt.dateIso === null
												? "Дата не указана"
												: new Intl.DateTimeFormat("ru-RU", {
														day: "2-digit",
														month: "2-digit",
														year: "numeric",
														timeZone: "Europe/Samara",
													}).format(new Date(evt.dateIso))}
										</div>
										<div className="timeline-desc">
											{/* Описание на сервере — treatmentDescription || anamnesis,
										    и оба бывают пустыми. Пустая строка выглядела как
										    пропавшая запись. */}
											{evt.description ?? "Описание не заполнено"}
										</div>
										{/* БЫЛО: `Автор: {evt.authorId.substring(0, 8)}...` — ФИО врача
									    обрезалось до восьми знаков («Автор: Иванова ...»), слово
									    "System" печаталось латиницей, а «Не указан» превращалось
									    в обрубок «Не указа...». Кто лечил зуб — не мелочь, и
									    строка автора теперь есть у каждой записи, а не только
									    когда поле непустое. */}
										<div className="timeline-author">
											{toothHistoryAuthorLabel(evt.author)}
										</div>
									</div>
								</div>
							))}
					</div>
				)}
			</div>

			{isDirectRvgOpen && (
				<Suspense fallback={null}>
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
			)}

			{selectedViewerMedia && (
				<Suspense fallback={null}>
					<DicomViewerModal
						key={`${patientId}_${selectedViewerMedia.mediaId || toothNumber}`}
						isOpen={Boolean(selectedViewerMedia)}
						onClose={() => setSelectedViewerMedia(null)}
						patientId={patientId}
						studyId={selectedViewerMedia.mediaId}
						imageSrc={
							selectedViewerMedia.thumbnailWebpDataUrl ||
							selectedViewerMedia.encryptedPayloadRef ||
							selectedViewerMedia.remoteUrl ||
							""
						}
						toothFdiCode={String(toothNumber)}
						title={`Снимок зуба #${toothNumber}`}
					/>
				</Suspense>
			)}
		</div>
	);
}
