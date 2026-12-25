import React, { useCallback, useEffect, useState } from "react";
import { History, RefreshCw, ShieldCheck } from "lucide-react";
import { DenteBadge, DenteButton } from "../../../components/ui";
import { fetchDiaryRevisions } from "../medlegalApi";
import { formatRuDateTime, isUuidString } from "../medlegalCopyHelpers";
import type { DiaryRevisionItem } from "../medlegalSchemas";

export interface DiaryRevisionHistoryPanelProps {
	readonly diaryId: string;
}

export const DiaryRevisionHistoryPanel: React.FC<DiaryRevisionHistoryPanelProps> = ({
	diaryId,
}) => {
	const [expanded, setExpanded] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [revisions, setRevisions] = useState<DiaryRevisionItem[] | null>(null);

	const loadRevisions = useCallback(async (signal?: AbortSignal) => {
		if (!isUuidString(diaryId)) return;
		setLoading(true);
		setError(null);
		try {
			const rows = await fetchDiaryRevisions(diaryId, signal);
			if (!signal?.aborted) {
				setRevisions(rows);
			}
		} catch (err) {
			if (signal?.aborted) return;
			setError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить журнал изменений дневника.",
			);
		} finally {
			if (!signal?.aborted) {
				setLoading(false);
			}
		}
	}, [diaryId]);

	const activeRequestRef = React.useRef<AbortController | null>(null);
	const prevDiaryIdRef = React.useRef<string>(diaryId);

	useEffect(() => {
		if (prevDiaryIdRef.current !== diaryId) {
			prevDiaryIdRef.current = diaryId;
			activeRequestRef.current?.abort();
			activeRequestRef.current = null;
			setRevisions(null);
			setError(null);
			setLoading(false);
		}
	}, [diaryId]);

	useEffect(() => {
		if (!expanded || revisions !== null || loading || error) {
			return;
		}
		activeRequestRef.current?.abort();
		const controller = new AbortController();
		activeRequestRef.current = controller;
		void loadRevisions(controller.signal);
		return () => {
			controller.abort();
			if (activeRequestRef.current === controller) {
				activeRequestRef.current = null;
			}
		};
	}, [expanded, revisions, loading, error, loadRevisions]);

	const handleManualReload = () => {
		activeRequestRef.current?.abort();
		const controller = new AbortController();
		activeRequestRef.current = controller;
		void loadRevisions(controller.signal);
	};

	if (!isUuidString(diaryId)) {
		return null;
	}

	return (
		<div className="mt-2 border-t border-[var(--line)] pt-2">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					leftIcon={<History className="w-3.5 h-3.5" />}
					onClick={() => setExpanded((prev) => !prev)}
				>
					{expanded ? "Скрыть историю изменений" : "История изменений"}
				</DenteButton>
				{expanded ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
						loading={loading}
						onClick={() => handleManualReload()}
					>
						Обновить
					</DenteButton>
				) : null}
			</div>

			{expanded ? (
				<div className="mt-2 space-y-2">
					{loading && !revisions ? (
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Загрузка журнала изменений…
						</p>
					) : error ? (
						<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]">
							<span>{error}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => handleManualReload()}
							>
								Повторить
							</DenteButton>
						</div>
					) : revisions && revisions.length === 0 ? (
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							После первичной фиксации запись дневника не изменялась.
						</p>
					) : revisions ? (
						<ul className="m-0 p-0 list-none space-y-1.5">
							{revisions.map((rev) => (
								<li
									key={rev.id}
									className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]/60 px-3 py-2 text-xs space-y-1"
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="font-semibold text-[var(--ink)]">
											Версия {rev.previousVersion} · {formatRuDateTime(rev.revisedAt)}
										</span>
										<DenteBadge
											tone={rev.previousCryptoSignaturePkcs7 ? "success" : "neutral"}
											icon={<ShieldCheck className="w-3 h-3" />}
										>
											{rev.previousCryptoSignaturePkcs7
												? "Подписана врачом"
												: "Контрольный снимок"}
										</DenteBadge>
									</div>
									<p className="m-0 text-[var(--ink-2)]">
										Причина правки: {rev.revisionReason}
									</p>
									<div className="flex flex-wrap items-center gap-3 text-[var(--ink-muted)]">
										{rev.revisedByFullName ? (
											<span>Автор: {rev.revisedByFullName}</span>
										) : null}
										{rev.revisionChainHash ? (
											<span className="font-mono" title={rev.revisionChainHash}>
												Цепочка #{rev.revisionChainHash.slice(0, 8)}
											</span>
										) : null}
										{rev.previousCertSerial ? (
											<span className="font-mono">
												Сертификат {rev.previousCertSerial.slice(0, 10)}
											</span>
										) : null}
									</div>
								</li>
							))}
						</ul>
					) : null}
				</div>
			) : null}
		</div>
	);
};
