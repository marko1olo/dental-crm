/**
 * apps/web/src/components/settings/migration/MigrationMappingPanel.tsx
 *
 * Панель сопоставления колонок источника с полями карточки пациента.
 * Показывает проекцию переноса, качество данных, предупреждения и кнопку сухого прогона.
 *
 * Mandate 8b: Строго <= 800 строк.
 * Mandate 8d: Ноль мультяшных эмодзи.
 */

import { DenteBadge, DenteButton, DenteVirtualTable } from "../../ui";
import {
	DECISION_TITLES,
	formatBytes,
	type MapResponse,
	TARGET_FIELD_TITLES,
	type UploadResponse,
} from "./migrationTypes";

export function MigrationMappingPanel(props: {
	upload: UploadResponse;
	mapping: MapResponse | null;
	busy: boolean;
	allowLlm: boolean;
	onAllowLlmChange: (value: boolean) => void;
	onDryRun: () => void;
	onLiveRun: () => void;
	onRestart: () => void;
}) {
	const { upload, mapping } = props;
	const blockers =
		(mapping?.qualityFindings ?? []).filter(
			(item) => item?.severity === "blocker",
		) ?? [];

	return (
		<div className="mw-panel">
			<div className="mw-source-card">
				<div className="mw-source-main">
					<span className="mw-source-name">{upload?.fileName}</span>
					<span className="mw-source-meta">
						{formatBytes(upload?.byteSize ?? 0)} ·{" "}
						{(upload?.source?.kind ?? "").toUpperCase()} · кодировка{" "}
						{upload?.source?.detectedEncoding}
						{(upload?.source?.encodingConfidence ?? 0) < 0.8 && (
							<em className="mw-uncertain">
								{" "}
								(определена неуверенно — проверьте ФИО ниже)
							</em>
						)}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={props.onRestart}
				>
					Другой файл
				</DenteButton>
			</div>

			{upload?.previousRunWithSameFile != null && (
				<div className="mw-alert mw-alert-info">
					Этот файл уже загружался{" "}
					{new Date(upload.previousRunWithSameFile.uploadedAt).toLocaleString(
						"ru-RU",
					)}
					. Повторный перенос не создаст дублей: уже перенесённые записи будут
					обновлены.
				</div>
			)}

			{props.busy && mapping === null && (
				<div className="mw-loading">Определяем колонки…</div>
			)}

			{mapping !== null && (
				<>
					<div className="mw-projection">
						<div className="mw-proj-item mw-proj-ok">
							<span className="mw-proj-value">
								{mapping?.projectedReady ?? 0}
							</span>
							<span className="mw-proj-label">перенесётся</span>
						</div>
						<div className="mw-proj-item mw-proj-warn">
							<span className="mw-proj-value">
								{mapping?.projectedQuarantine ?? 0}
							</span>
							<span className="mw-proj-label">в карантин</span>
						</div>
						<div className="mw-proj-item">
							<span className="mw-proj-value">
								{(mapping?.mapping?.columns ?? []).length}
							</span>
							<span className="mw-proj-label">колонок сопоставлено</span>
						</div>
						{(mapping?.llm?.calls ?? 0) > 0 && (
							<div className="mw-proj-item">
								<span className="mw-proj-value">
									{mapping?.llm?.rejectedSuggestions ?? 0}
								</span>
								<span className="mw-proj-label">ответов модели отклонено</span>
							</div>
						)}
					</div>

					<DenteVirtualTable
						rows={mapping?.mapping?.columns ?? []}
						getRowKey={(column) => column.sourceColumn}
						rowHeightPx={46}
						containerHeightPx={340}
						ariaLabel="Соответствие колонок"
						columns={[
							{
								key: "sourceColumn",
								header: "Колонка источника",
								render: (column) => <span className="font-mono text-xs font-medium">{column.sourceColumn}</span>,
							},
							{
								key: "targetField",
								header: "Поле карточки",
								render: (column) => (
									<span className="font-medium">{TARGET_FIELD_TITLES[column.targetField] ?? column.targetField}</span>
								),
							},
							{
								key: "decision",
								header: "Решение",
								render: (column) => (
									<div className="inline-flex items-center gap-2" title={column.rationale}>
										<DenteBadge
											tone={
												column.decidedBy === "deterministic" ||
												column.decidedBy === "vendor_profile"
													? "success"
													: "info"
											}
										>
											{DECISION_TITLES[column.decidedBy] ?? column.decidedBy}
										</DenteBadge>
										<span className="font-mono text-xs text-[var(--muted)]">
											{Math.round((column.confidence ?? 0) * 100)}%
										</span>
									</div>
								),
							},
							{
								key: "sampleValues",
								header: "Форма значений",
								render: (column) => (
									<span className="font-mono text-xs text-[var(--muted)]">
										{(column.sampleValues ?? []).join("  ")}
									</span>
								),
							},
						]}
						renderMobileCard={(column) => (
							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-1 text-xs">
								<div className="flex items-center justify-between gap-2">
									<span className="font-mono font-semibold">{column.sourceColumn}</span>
									<DenteBadge tone="info">{Math.round((column.confidence ?? 0) * 100)}%</DenteBadge>
								</div>
								<div className="text-[var(--ink)]">{TARGET_FIELD_TITLES[column.targetField] ?? column.targetField}</div>
								<div className="text-[var(--muted)] font-mono truncate">{(column.sampleValues ?? []).join("  ")}</div>
							</div>
						)}
					/>

					{(mapping?.mapping?.unmappedColumns ?? []).length > 0 && (
						<div className="mw-alert mw-alert-warn">
							Не сопоставлены:{" "}
							{(mapping?.mapping?.unmappedColumns ?? []).join(", ")}. Их
							содержимое сохранится в исходном виде, но в поля карточки не
							запишется.
						</div>
					)}

					{(mapping?.qualityFindings ?? []).length > 0 && (
						<details className="mw-findings" open={blockers.length > 0}>
							<summary>
								Замечания к источнику: {(mapping?.qualityFindings ?? []).length}
								{blockers.length > 0 && (
									<span className="mw-findings-bad">
										{" "}
										· {blockers.length} блокирующих
									</span>
								)}
							</summary>
							<ul>
								{(mapping?.qualityFindings ?? [])
									.slice(0, 20)
									.map((finding) => (
										<li
											key={`finding-${finding.severity}-${finding.message}`}
											className={`mw-finding mw-finding-${finding.severity}`}
										>
											{finding.message}
											{(finding.affectedRows ?? 0) > 0 && (
												<span className="mw-finding-rows">
													{" "}
													— строк: {finding.affectedRows}
												</span>
											)}
										</li>
									))}
							</ul>
						</details>
					)}

					<div className="mw-actions">
						<DenteButton
							type="button"
							variant="primary"
							onClick={props.onDryRun}
							disabled={props.busy}
						>
							Сухой прогон
						</DenteButton>
						<span className="mw-actions-note">
							Сухой прогон проверяет всё до последней строки и ничего не
							записывает. Запись станет доступна после него.
						</span>
					</div>
				</>
			)}
		</div>
	);
}
