/**
 * LabExchangeCadRevisionsPanel.tsx — Компактное управление обменом и CAD-ревизиями ЗТЛ.
 *
 * Автосохранение выбранной лаборатории при смене значения;
 * поля комментария/причины доработки скрыты до нажатия «На доработку».
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, CheckCircle2, RotateCcw, Shield } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteFileDropzone,
	DenteInput,
	DenteSelect,
	DenteSkeleton,
	type DenteSelectOption,
} from "../ui/index.js";
import {
	fetchCadStreamObjectUrl,
	uploadScrubbedCadStream,
	useAssignLabOrderPartnerMutation,
	useCreateLabOrderRevisionMutation,
	useLabOrderRevisionsQuery,
	useLabPartnersQuery,
} from "./exchange/useLabExchangeApi.js";

const STAGE_LABELS: Record<string, string> = {
	initial: "Первичная модель",
	try_in: "В фрезеровке",
	correction: "На доработку",
	remake_warranty: "Переделка по гарантии",
};

const FAULT_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "none", label: "Рабочий этап" },
	{ value: "lab", label: "Лаборатория (коррекция)" },
	{ value: "clinic", label: "Клиника (повторный скан)" },
	{ value: "patient", label: "Изменение пожелания пациента" },
];

export interface LabExchangeCadRevisionsPanelProps {
	readonly orderId: string;
	readonly orderNumber?: string | undefined;
	readonly currentPartnerId?: string | null | undefined;
	readonly onPreviewCadObjectUrl: (objectUrl: string, fileName?: string) => void;
	readonly initialReworkOpen?: boolean | undefined;
	readonly revokePreviewUrlOnUnmount?: boolean | undefined;
}

export interface CadPreviewLifecycleRefs {
	mountedRef: { current: boolean };
	activePreviewUrlRef: { current: string | null };
	pendingAbortRef: { current: AbortController | null };
}

export async function loadCadPreviewWithLifecycle(params: {
	readonly orderId: string;
	readonly assetId?: string | undefined;
	readonly fileName?: string | null | undefined;
	readonly refs: CadPreviewLifecycleRefs;
	readonly fetchPreview: (input: {
		readonly orderId: string;
		readonly assetId?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	}) => Promise<{ readonly objectUrl: string; readonly sha256: string | null }>;
	readonly onPreviewCadObjectUrl: (objectUrl: string, fileName?: string) => void;
	readonly revokeObjectUrl?: ((url: string) => void) | undefined;
}): Promise<"loaded" | "aborted" | "unmounted"> {
	const revoke = params.revokeObjectUrl ?? ((url: string) => URL.revokeObjectURL(url));
	params.refs.pendingAbortRef.current?.abort();
	const controller = new AbortController();
	params.refs.pendingAbortRef.current = controller;

	try {
		const { objectUrl } = await params.fetchPreview({
			orderId: params.orderId,
			assetId: params.assetId,
			signal: controller.signal,
		});
		if (!params.refs.mountedRef.current || controller.signal.aborted) {
			revoke(objectUrl);
			return !params.refs.mountedRef.current ? "unmounted" : "aborted";
		}
		if (params.refs.activePreviewUrlRef.current && params.refs.activePreviewUrlRef.current !== objectUrl) {
			revoke(params.refs.activePreviewUrlRef.current);
		}
		params.refs.activePreviewUrlRef.current = objectUrl;
		params.onPreviewCadObjectUrl(objectUrl, params.fileName ?? undefined);
		return "loaded";
	} finally {
		if (params.refs.pendingAbortRef.current === controller) {
			params.refs.pendingAbortRef.current = null;
		}
	}
}

export async function assignLabPartnerSelection({
	orderId,
	nextPartnerId,
	currentPartnerId,
	assignPartner,
}: {
	readonly orderId: string;
	readonly nextPartnerId: string;
	readonly currentPartnerId?: string | null | undefined;
	readonly assignPartner: (input: { readonly orderId: string; readonly labPartnerId: string }) => Promise<unknown>;
}): Promise<boolean> {
	if (!nextPartnerId || nextPartnerId === currentPartnerId) return false;
	await assignPartner({ orderId, labPartnerId: nextPartnerId });
	return true;
}

export const LabExchangeCadRevisionsPanel: React.FC<
	LabExchangeCadRevisionsPanelProps
> = ({
	orderId,
	orderNumber,
	currentPartnerId,
	onPreviewCadObjectUrl,
	initialReworkOpen = false,
	revokePreviewUrlOnUnmount = true,
}) => {
	const mountedRef = useRef(true);
	const activePreviewUrlRef = useRef<string | null>(null);
	const pendingAbortRef = useRef<AbortController | null>(null);

	const partnersQuery = useLabPartnersQuery("active", true);
	const revisionsQuery = useLabOrderRevisionsQuery(orderId, Boolean(orderId));
	const assignPartnerMutation = useAssignLabOrderPartnerMutation();
	const createRevisionMutation = useCreateLabOrderRevisionMutation();

	const [selectedPartnerId, setSelectedPartnerId] = useState(currentPartnerId ?? "");
	const [isReworkOpen, setIsReworkOpen] = useState(initialReworkOpen);
	const [comment, setComment] = useState("");
	const [faultParty, setFaultParty] = useState<"none" | "lab" | "clinic" | "patient">("lab");
	const [isUploadingCad, setIsUploadingCad] = useState(false);
	const [isLoadingPreview, setIsLoadingPreview] = useState(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			pendingAbortRef.current?.abort();
			pendingAbortRef.current = null;
			if (revokePreviewUrlOnUnmount && activePreviewUrlRef.current) {
				URL.revokeObjectURL(activePreviewUrlRef.current);
				activePreviewUrlRef.current = null;
			}
		};
	}, [revokePreviewUrlOnUnmount]);

	const partners = partnersQuery.data?.partners ?? [];
	const partnerOptions: DenteSelectOption[] = useMemo(
		() =>
			partners.map((p) => ({
				value: p.id,
				label: p.anonymizePatientFio ? `${p.name} (без ФИО)` : p.name,
			})),
		[partners],
	);

	const effectivePartnerId = selectedPartnerId || currentPartnerId || partners[0]?.id || "";
	const revisions = revisionsQuery.data?.revisions ?? [];

	const handlePartnerChange = async (nextPartnerId: string) => {
		setSelectedPartnerId(nextPartnerId);
		if (!nextPartnerId || nextPartnerId === currentPartnerId) return;
		setErrorMessage(null);
		setStatusMessage(null);
		try {
			await assignLabPartnerSelection({
				orderId,
				nextPartnerId,
				currentPartnerId,
				assignPartner: (input) => assignPartnerMutation.mutateAsync(input),
			});
			setStatusMessage("Лаборатория сохранена");
		} catch (err: unknown) {
			setErrorMessage(err instanceof Error ? err.message : "Ошибка назначения лаборатории");
		}
	};

	const handleUploadCad = async (files: File[]) => {
		const file = files[0];
		if (!file) return;
		setErrorMessage(null);
		setStatusMessage(null);
		setIsUploadingCad(true);
		try {
			const res = await uploadScrubbedCadStream({
				orderId,
				file,
				stage: "initial",
				comment: comment.trim() || "Загружен обезличенный скан",
			});
			await revisionsQuery.refetch();
			setStatusMessage(
				res.wasScrubbed
					? `Скан ${file.name} обезличен и отправлен`
					: `Скан ${file.name} отправлен`,
			);
		} catch (err: unknown) {
			setErrorMessage(err instanceof Error ? err.message : "Не удалось загрузить 3D-модель");
		} finally {
			setIsUploadingCad(false);
		}
	};

	const handlePreviewCad = async (assetId?: string | undefined, fileName?: string | null) => {
		setErrorMessage(null);
		setIsLoadingPreview(true);
		try {
			await loadCadPreviewWithLifecycle({
				orderId,
				assetId,
				fileName,
				refs: { mountedRef, activePreviewUrlRef, pendingAbortRef },
				fetchPreview: fetchCadStreamObjectUrl,
				onPreviewCadObjectUrl,
			});
		} catch (err: unknown) {
			if (
				!mountedRef.current ||
				(err instanceof DOMException && err.name === "AbortError")
			) {
				return;
			}
			setErrorMessage(err instanceof Error ? err.message : "Не удалось открыть 3D-модель");
		} finally {
			if (mountedRef.current) {
				setIsLoadingPreview(false);
			}
		}
	};

	const handleStageRevision = async (
		stage: "try_in" | "correction",
		targetFault: "none" | "lab" | "clinic" | "patient",
	) => {
		setErrorMessage(null);
		setStatusMessage(null);
		try {
			await createRevisionMutation.mutateAsync({
				orderId,
				stage,
				faultParty: targetFault,
				comment:
					comment.trim() ||
					(stage === "try_in" ? "Одобрено в фрезеровку" : "Возвращено на доработку"),
			});
			setComment("");
			if (stage === "correction") {
				setIsReworkOpen(false);
			}
			setStatusMessage(
				stage === "try_in" ? "Отправлено в фрезеровку" : "Замечания отправлены в лабораторию",
			);
		} catch (err: unknown) {
			setErrorMessage(err instanceof Error ? err.message : "Не удалось обновить ревизию");
		}
	};

	return (
		<DenteCard
			className="p-3.5 space-y-3 bg-[var(--paper)] border border-[var(--line)]"
			data-testid="lab-exchange-cad-revisions-panel"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Shield className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<h4 className="text-sm font-semibold text-[var(--ink)] truncate">
						Обмен 3D и ревизии {orderNumber ? `(${orderNumber})` : ""}
					</h4>
				</div>
				<DenteBadge tone="success">ФИО и STL обезличены</DenteBadge>
			</div>

			{errorMessage && (
				<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
					{errorMessage}
				</div>
			)}

			{statusMessage && (
				<div className="p-2.5 rounded-lg bg-[var(--success-soft)] text-xs text-[var(--success)]">
					{statusMessage}
				</div>
			)}

			{/* Компактная строка управления без лишних подтверждений */}
			<div className="flex flex-wrap items-end gap-2">
				{partnerOptions.length > 0 && (
					<div className="flex-1 min-w-[200px]">
						<DenteSelect
							label="Лаборатория (сохраняется автоматически)"
							options={partnerOptions}
							value={effectivePartnerId}
							onChange={(val) => void handlePartnerChange(val)}
							testId="lab-exchange-partner-auto-select"
						/>
					</div>
				)}

				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={createRevisionMutation.isPending}
						className="border-[var(--primary)] text-[var(--primary-text)] font-semibold max-md:min-h-[44px]"
						leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
						onClick={() => void handleStageRevision("try_in", "none")}
						data-testid="btn-approve-milling"
					>
						В фрезеровку
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
						onClick={() => setIsReworkOpen((prev) => !prev)}
						data-testid="btn-toggle-rework-form"
						className="max-md:min-h-[44px]"
					>
						На доработку
					</DenteButton>
				</div>
			</div>

			<DenteFileDropzone
				accept=".stl,.ply,.obj"
				disabled={isUploadingCad}
				label={isUploadingCad ? "Обезличивание и отправка 3D-скана..." : "Загрузить обезличенный 3D-скан (.stl, .ply, .obj)"}
				selectLabel="3D-скан"
				testId="btn-upload-scrubbed-cad"
				onFilesSelected={(files) => void handleUploadCad(files)}
			/>

			{/* Скрытый по умолчанию блок причины доработки */}
			{isReworkOpen && (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5"
					data-testid="lab-rework-form"
				>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<DenteInput
							label="Комментарий технику"
							placeholder="Подкорректировать контактный пункт или край коронки"
							value={comment}
							onChange={(e) => setComment(e.target.value)}
						/>
						<DenteSelect
							label="Причина корректировки"
							options={FAULT_OPTIONS}
							value={faultParty}
							onChange={(v) => {
								if (v === "none" || v === "lab" || v === "clinic" || v === "patient") {
									setFaultParty(v);
								}
							}}
						/>
					</div>
					<div className="flex items-center justify-end gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setIsReworkOpen(false)}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={createRevisionMutation.isPending}
							onClick={() => void handleStageRevision("correction", faultParty)}
							data-testid="btn-return-rework"
							className="border-[var(--primary)] text-[var(--primary-text)]"
						>
							Отправить замечания
						</DenteButton>
					</div>
				</div>
			)}

			{/* Лента ревизий */}
			{revisionsQuery.isLoading ? (
				<DenteSkeleton variant="card" />
			) : revisions.length === 0 ? (
				<div className="text-xs text-[var(--ink-muted)] py-1">
					Ревизий и 3D-моделей по этому наряду пока нет
				</div>
			) : (
				<div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-xl overflow-hidden">
					{revisions.map((rev, idx) => (
						<div
							key={rev.id}
							className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--paper)]"
						>
							<div className="min-w-0 space-y-0.5">
								<div className="flex items-center gap-2">
									<span className="text-xs font-semibold text-[var(--ink)]">
										Ревизия #{rev.revisionNumber ?? idx + 1}
									</span>
									<DenteBadge
										tone={
											rev.stage === "try_in"
												? "success"
												: rev.stage === "correction" || rev.stage === "remake_warranty"
													? "warning"
													: "neutral"
										}
									>
										{STAGE_LABELS[rev.stage] ?? rev.stage}
									</DenteBadge>
								</div>
								{rev.comment && (
									<div className="text-xs text-[var(--ink-muted)]">{rev.comment}</div>
								)}
							</div>

							{rev.cadAssetId && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isLoadingPreview}
									leftIcon={<Box className="w-3.5 h-3.5" />}
									onClick={() =>
										void handlePreviewCad(rev.cadAssetId ?? undefined, rev.cadFileName)
									}
									data-testid={`btn-preview-cad-${rev.id}`}
								>
									Открыть 3D-модель
								</DenteButton>
							)}
						</div>
					))}
				</div>
			)}
		</DenteCard>
	);
};
