import { isValidOdontogramToothNumber, parseStrictInteger } from "@dental/shared";
import { AlertCircle, Camera, Loader2, Plus, QrCode, RefreshCw, Save } from "lucide-react";
import React from "react";
import type { ClinicalPhotoAttachment } from "../../../lib/clinicalProtocols";
import { DiagnosticsPhotoCard } from "./DiagnosticsStudyCard";
import type { PhotoStageType } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";

export interface DiagnosticsPhotoSectionProps {
	isVisible: boolean;
	photoAttachments: ClinicalPhotoAttachment[];
	selectedToothForPhoto: number | null;
	setSelectedToothForPhoto: (tooth: number | null) => void;
	selectedPhotoType: PhotoStageType;
	setSelectedPhotoType: (type: PhotoStageType) => void;
	photoComment: string;
	setPhotoComment: (comment: string) => void;
	onAddPhoto: () => void;
	onRemovePhoto: (id: string) => void;
	onOpenPhotoProtocol: () => void;
	onOpenLanQr?: () => void;
	onSavePhotoProtocol?: (() => void) | undefined;
	isSavingPhotoProtocol?: boolean | undefined;
	photoProtocolError?: string | null | undefined;
	onRetryLoadPhotoProtocol?: (() => void) | undefined;
	canPersistVisitPhotoProtocol?: boolean | undefined;
}

export function DiagnosticsPhotoSection({
	isVisible,
	photoAttachments,
	selectedToothForPhoto,
	setSelectedToothForPhoto,
	selectedPhotoType,
	setSelectedPhotoType,
	photoComment,
	setPhotoComment,
	onAddPhoto,
	onRemovePhoto,
	onOpenPhotoProtocol,
	onOpenLanQr,
	onSavePhotoProtocol,
	isSavingPhotoProtocol = false,
	photoProtocolError = null,
	onRetryLoadPhotoProtocol,
	canPersistVisitPhotoProtocol = false,
}: DiagnosticsPhotoSectionProps) {
	return (
		<div className={isVisible ? "flex flex-col gap-3" : "hidden"}>
			<div
				data-testid="visit-photo-protocol-card"
				className="p-3.5 sm:p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] hover:border-[var(--teal-border)] flex flex-col gap-3 shadow-2xs transition-all"
			>
				<div className="flex items-center justify-between gap-3 flex-wrap">
					<div className="flex items-center gap-3">
						<div className="w-9 h-9 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] text-[var(--teal-text)] flex items-center justify-center shrink-0 shadow-2xs">
							<Camera size={18} />
						</div>
						<div>
							<div className="flex items-center gap-2 flex-wrap">
								<strong className="text-xs sm:text-sm font-bold text-[var(--ink)]">
									Дентальный фотопротокол («До / После»)
								</strong>
								<span className="text-[10px] font-semibold text-[var(--muted)] bg-[var(--paper)] px-1.5 py-0.5 rounded border border-[var(--line-subtle)]">
									Фотоприложения
								</span>
							</div>
							<p className="text-xs text-[var(--muted)] m-0 mt-0.5 leading-snug">
								Клиническая макросъемка, контроль препарирования, привязка к зубной формуле (11–48) и ведомость приложений к медицинской карте
							</p>
						</div>
					</div>

					<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
						{canPersistVisitPhotoProtocol && onSavePhotoProtocol && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onSavePhotoProtocol}
								disabled={isSavingPhotoProtocol}
								data-testid="btn-save-visit-photo-protocol"
								title="Сохранить фотопротокол в карту приёма"
								leftIcon={
									isSavingPhotoProtocol ? (
										<Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
									) : (
										<Save className="w-3.5 h-3.5 shrink-0" />
									)
								}
							>
								<span>Сохранить протокол</span>
							</DenteButton>
						)}

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (typeof window !== "undefined") {
									emitClinicEvent("ui:open-lan-qr");
								}
								onOpenLanQr?.();
							}}
							data-testid="btn-visit-photo-lan-qr"
							className="diag-btn-teal"
							title="Снять фото с телефона по Wi-Fi (LAN QR)"
							leftIcon={<QrCode className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Снять фото с телефона по Wi-Fi</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenPhotoProtocol}
							data-testid="open-visit-photo-protocol-modal-btn"
							title="Сетка фотопротокола (12 слотов)"
							leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Сетка протокола (12 слотов)</span>
						</DenteButton>
					</div>
				</div>

				{photoProtocolError && (
					<div
						role="alert"
						data-testid="visit-photo-protocol-error"
						className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-line)] text-xs text-[var(--bad-fg)]"
					>
						<span className="min-w-0 flex-1 flex items-center gap-1.5">
							<AlertCircle className="w-4 h-4 text-current shrink-0" />
							<span>{photoProtocolError}</span>
						</span>
						{onRetryLoadPhotoProtocol && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onRetryLoadPhotoProtocol}
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Повторить</span>
							</DenteButton>
						)}
					</div>
				)}

				{/* Quick-Attach Form */}
				<div className="pt-2.5 border-t border-[var(--line-subtle)] flex flex-wrap items-center gap-2">
					<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] font-medium">
						<span>Зуб:</span>
						<DenteSelect
							id="photo-tooth-select"
							ariaLabel="Зуб для фото"
							value={selectedToothForPhoto !== null ? String(selectedToothForPhoto) : "0"}
							options={[
								{ value: "0", label: "Общий вид" },
								...[18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map((t) => ({
									value: String(t),
									label: `Зуб ${t}`,
								})),
							]}
							onChange={(val) => {
								const parsed = parseStrictInteger(val);
								setSelectedToothForPhoto(parsed !== null && isValidOdontogramToothNumber(parsed) ? parsed : null);
							}}
							className="min-w-[120px]"
						/>
					</div>

					<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] font-medium">
						<span>Этап:</span>
						<DenteSelect
							id="photo-stage-select"
							ariaLabel="Этап лечения для фото"
							value={selectedPhotoType}
							options={[
								{ value: "before", label: "До лечения" },
								{ value: "process", label: "В процессе (коффердам/преп)" },
								{ value: "after", label: "После лечения (контроль)" },
								{ value: "intraoral_macro", label: "Внутриротовой макро" },
								{ value: "face_portrait", label: "Портрет лица" },
							]}
							onChange={(val) => {
								if (
									val === "before" ||
									val === "process" ||
									val === "after" ||
									val === "intraoral_macro" ||
									val === "face_portrait"
								) {
									setSelectedPhotoType(val);
								}
							}}
							className="min-w-[170px]"
						/>
					</div>

					<div className="flex-1 min-w-[200px]">
						<DenteInput
							id="photo-comment-input"
							type="text"
							placeholder="Клинический комментарий (цвет, анатомическая моделировка)"
							value={photoComment}
							onChange={(e) => setPhotoComment(e.target.value)}
							className="text-xs font-medium"
						/>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onAddPhoto}
						data-testid="btn-attach-visit-photo"
						className="diag-btn-teal"
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Привязать</span>
					</DenteButton>
				</div>

				{/* List of Attached Photos or Quiet State */}
				{photoAttachments.length > 0 ? (
					<div className="pt-2 border-t border-[var(--line-subtle)] space-y-2">
						<div className="text-[11px] font-bold text-[var(--muted)]">
							Прикрепленные снимки фотопротокола ({photoAttachments.length}):
						</div>
						<div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 pt-1">
							{photoAttachments.map((photo) => (
								<DiagnosticsPhotoCard
									key={photo.id}
									photo={photo}
									variant="attached-list"
									onOpenProtocol={onOpenPhotoProtocol}
									onRemovePhoto={onRemovePhoto}
								/>
							))}
						</div>
					</div>
				) : (
					<div className="pt-2 border-t border-[var(--line-subtle)] text-[11px] text-[var(--muted)] flex items-center justify-between">
						<span>Снимки не прикреплены. Заполните форму выше для быстрой привязки к зубу или откройте сетку на 12 слотов.</span>
					</div>
				)}
			</div>
		</div>
	);
}
