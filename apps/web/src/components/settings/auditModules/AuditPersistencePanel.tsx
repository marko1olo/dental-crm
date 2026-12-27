/**
 * apps/web/src/components/settings/auditModules/AuditPersistencePanel.tsx
 *
 * Data persistence contour, browser continuity checks, local workstation bridges,
 * server backup state, and migration history panels for SettingsAuditTab.
 */

import type {
	ImportBatch,
	LocalBridgeReadinessResponse,
	LocalBridgeUsePlansResponse,
} from "@dental/shared";
import {
	Database,
	History,
	ShieldCheck,
	SlidersHorizontal,
} from "lucide-react";
import React from "react";
import { OfflineBackupVaultPanel } from "../OfflineBackupVaultPanel";
import { humanizeMigrationText } from "../SettingsViewHelpers";
import { DenteButton } from "../../ui";

export type BrowserContinuityCheck = { label: string; value: string; detail: string };
export type PersistenceBackupCheck = {
	fileName: string;
	savedAt: string;
	sizeBytes: number;
	fileHash: string | null;
	checksumVerified: boolean | null;
	readable: boolean;
	warning: string | null;
};
export type PersistenceIntegrityReport = {
	ok: boolean;
	checkedAt: string;
	stateFileHash: string | null;
	checksumVerified: boolean | null;
	stateCounts: Record<string, number>;
	backups: PersistenceBackupCheck[];
	warnings: string[];
	nextAction: string;
};

export type BrowserContinuityInfo = {
	checkedAt: string;
	warnings: string[];
	storagePersisted?: boolean;
} | null | undefined;

export type StatusValueHolder = { status?: string } | string | number | null | undefined;

export type AuditClinicSettings = { name?: string; [key: string]: unknown } | null | undefined;

export type PersistenceHealthInfo = {
	enabled?: boolean;
	exists?: boolean;
	savedAt?: string | null;
	checksum?: string | null;
	version?: string | number | null;
	backupCount?: number;
	maxBackupCount?: number;
	latestBackupAt?: string | null;
	filePath?: string | null;
} | null | undefined;

function localBridgeEndpointSummary(
	bridge: LocalBridgeReadinessResponse["bridges"][number],
): string {
	if (bridge.urlRedacted) return bridge.urlRedacted;
	if (bridge.setupSettingsCount)
		return `серверных настроек: ${bridge.setupSettingsCount}`;
	return "адрес локального модуля не задан";
}

export interface AuditPersistencePanelProps {
	browserCanRequestPersistentStorage?: boolean | undefined;
	browserContinuity?: BrowserContinuityInfo;
	browserContinuityChecks?: BrowserContinuityCheck[] | undefined;
	browserContinuityState?: string | undefined;
	browserContinuityValue?: StatusValueHolder;
	clinicSettings?: AuditClinicSettings;
	downloadPersistenceExport?: (() => void | Promise<void>) | undefined;
	formatDateTime?: ((iso: string | number | Date) => string) | undefined;
	formatTime?: ((iso: string | number | Date) => string) | undefined;
	hideVaultPanel?: boolean | undefined;
	isPersistenceExporting?: boolean | undefined;
	loadLocalBridgeUsePlans?: ((opts?: { readonly silent?: boolean | undefined }) => Promise<unknown> | void) | undefined;
	loadPersistenceHealth?: ((opts?: { readonly silent?: boolean | undefined }) => Promise<unknown> | void) | undefined;
	localBridgeReadiness?: LocalBridgeReadinessResponse | null | undefined;
	localBridgeStatusLabels?: Record<string, string> | undefined;
	localBridgeStatusState?: string | undefined;
	localBridgeStatusValue?: StatusValueHolder;
	localBridgeUsePathLabels?: Record<string, string> | undefined;
	localBridgeUsePlans?: LocalBridgeUsePlansResponse | null | undefined;
	organizationId?: string | undefined;
	persistenceHealth?: PersistenceHealthInfo;
	persistenceIntegrity?: PersistenceIntegrityReport | null | undefined;
	refreshBrowserContinuity?: ((opts?: { readonly silent?: boolean | undefined }) => Promise<unknown> | void) | undefined;
	requestBrowserStoragePersistence?: (() => Promise<unknown> | void) | undefined;
	importBatches?: ImportBatch[] | undefined;
}

export function AuditPersistencePanel({
	browserCanRequestPersistentStorage = false,
	browserContinuity,
	browserContinuityChecks = [],
	browserContinuityState = "unknown",
	browserContinuityValue = "—",
	clinicSettings,
	downloadPersistenceExport = () => {},
	formatDateTime = (iso: string | number | Date) => String(iso),
	formatTime = (iso: string | number | Date) => String(iso),
	hideVaultPanel = false,
	isPersistenceExporting = false,
	loadLocalBridgeUsePlans = async () => {},
	loadPersistenceHealth = async () => {},
	localBridgeReadiness = null,
	localBridgeStatusLabels = {},
	localBridgeStatusState = "unknown",
	localBridgeStatusValue = "—",
	localBridgeUsePathLabels = {},
	localBridgeUsePlans = null,
	organizationId,
	persistenceHealth,
	persistenceIntegrity = null,
	refreshBrowserContinuity = async () => {},
	requestBrowserStoragePersistence = async () => {},
	importBatches = [],
}: AuditPersistencePanelProps) {
	return (
		<>
			<div className="panel audit-panel persistence-panel" data-testid="persistence-panel">
				<div className="panel-heading">
					<h2>Сохранность данных</h2>
					<div className="persistence-actions">
						<DenteButton
							variant="secondary"
							className="secondary-button"
							onClick={() => {
								void loadPersistenceHealth({ silent: false });
							}}
						>
							Проверить
						</DenteButton>
						<DenteButton
							variant="secondary"
							className="secondary-button"
							onClick={downloadPersistenceExport}
							disabled={isPersistenceExporting}
							aria-busy={isPersistenceExporting || undefined}
						>
							{isPersistenceExporting
								? "Готовлю"
								: "Скачать резервную копию"}
						</DenteButton>
					</div>
				</div>
				<div className="ops-list">
					<article
						className={`ops-row browser-continuity-row safety-${browserContinuityState}`}
					>
						<ShieldCheck aria-hidden="true" />
						<div>
							<h3>Контур офлайн/онлайн</h3>
							<p>
								{browserContinuity
									? `Проверено ${formatTime(browserContinuity.checkedAt)} · ${browserContinuity.warnings.length ? browserContinuity.warnings.join(", ") : "локальный черновик и очередь доступны"}`
									: "Черновики, работа без сети и локальные очереди"}
							</p>
						</div>
						<span>
							{typeof browserContinuityValue === "object" && browserContinuityValue !== null
								? ("status" in browserContinuityValue ? browserContinuityValue.status : undefined) ?? "—"
								: String(browserContinuityValue ?? "—")}
						</span>
					</article>
					<section
						className="browser-continuity-grid"
						aria-label="Проверки сохранения в браузере"
					>
						{browserContinuityChecks.map((check) => (
							<article key={check.label}>
								<span>{check.label}</span>
								<strong>{check.value}</strong>
								<p>{check.detail}</p>
							</article>
						))}
					</section>
					<div className="persistence-actions persistence-inline-actions">
						<DenteButton
							variant="secondary"
							className="secondary-button"
							onClick={() =>
								void refreshBrowserContinuity({ silent: false })
							}
						>
							Проверить устройство
						</DenteButton>
						<DenteButton
							variant="secondary"
							className="secondary-button disabled:opacity-75 disabled:text-[var(--ink-muted)]"
							onClick={() => void requestBrowserStoragePersistence()}
							disabled={
								!browserCanRequestPersistentStorage ||
								browserContinuity?.storagePersisted === true
							}
							title={
								browserContinuity?.storagePersisted === true
									? "Постоянное хранилище уже включено"
									: !browserCanRequestPersistentStorage
										? "Недоступно в этом браузере или демо"
										: undefined
							}
						>
							Постоянное хранилище
						</DenteButton>
						{browserContinuity?.storagePersisted === true ? (
							<span className="self-center text-xs text-[var(--ok-fg)]">
								Уже включено
							</span>
						) : !browserCanRequestPersistentStorage ? (
							<span className="self-center text-xs text-[var(--ink-muted)]">
								Недоступно в этом браузере или демо
							</span>
						) : null}
					</div>
					<article
						className={`ops-row local-bridge-summary safety-${localBridgeStatusState}`}
					>
						<SlidersHorizontal aria-hidden="true" />
						<div>
							<h3>Локальные модули ПК</h3>
							<p>
								{localBridgeReadiness
									? `${humanizeMigrationText(localBridgeReadiness.nextAction)} · Проверено ${formatTime(localBridgeReadiness.generatedAt)}`
									: "Диктовка, снимки КЛКТ, распознавание файлов и внешний просмотр"}
							</p>
						</div>
						<span>
							{typeof localBridgeStatusValue === "object" && localBridgeStatusValue !== null
								? ("status" in localBridgeStatusValue ? localBridgeStatusValue.status : undefined) ?? "—"
								: String(localBridgeStatusValue ?? "—")}
						</span>
					</article>
					<section
						className="local-bridge-grid"
						aria-label="Готовность локальных модулей рабочей станции"
					>
						{(localBridgeReadiness?.bridges ?? []).map((bridge) => (
							<article
								className={`bridge-${bridge.status}`}
								key={bridge.kind}
							>
								<div>
									<strong>{humanizeMigrationText(bridge.title)}</strong>
									<span>{localBridgeStatusLabels[bridge.status]}</span>
								</div>
								<p>
									{humanizeMigrationText(bridge.role)} ·{" "}
									{humanizeMigrationText(bridge.workload)}
								</p>
								<small>{localBridgeEndpointSummary(bridge)}</small>
								<small>
									{humanizeMigrationText(bridge.privacyBoundary)}
								</small>
								<small>
									{bridge.latencyMs !== null
										? `${bridge.latencyMs} мс`
										: humanizeMigrationText(bridge.nextAction)}
								</small>
								{bridge.warnings.map((warning) => (
									<em key={warning}>{humanizeMigrationText(warning)}</em>
								))}
							</article>
						))}
						{!localBridgeReadiness ? (
							<article className="bridge-planned">
								<div>
									<strong>Предпроверка модулей</strong>
									<span>Проверка</span>
								</div>
								<p>
									Проверка запустится по кнопке ниже.
								</p>
							</article>
						) : null}
					</section>
					<div className="persistence-actions persistence-inline-actions">
						<DenteButton
							variant="secondary"
							className="secondary-button"
							onClick={() =>
								void loadLocalBridgeUsePlans({ silent: false })
							}
						>
							Проверить модули
						</DenteButton>
					</div>
					{localBridgeUsePlans ? (
						<section
							className="local-bridge-plan-grid"
							aria-label="Планы использования локальных модулей"
						>
							{localBridgeUsePlans.plans.map((plan) => (
								<article
									className={`plan-${plan.primaryPath}`}
									key={plan.scenario}
								>
									<div>
										<strong>{plan.title}</strong>
										<span>
											{localBridgeUsePathLabels[plan.primaryPath]}
										</span>
									</div>
									<p>{humanizeMigrationText(plan.nextAction)}</p>
									<small>
										{plan.doctorBlocking
											? "блокирует врача"
											: "только предупреждение"}{" "}
										· {Math.round(plan.confidence * 100)}%
									</small>
									<small>
										{plan.steps
											.slice(0, 2)
											.map((step) => humanizeMigrationText(step.title))
											.join(" → ")}
									</small>
									{plan.warnings.slice(0, 1).map((warning) => (
										<em key={warning}>{humanizeMigrationText(warning)}</em>
									))}
								</article>
							))}
						</section>
					) : null}
					{persistenceHealth ? (
						<>
							<article className="ops-row">
								<ShieldCheck aria-hidden="true" />
								<div>
									<h3>
										{persistenceHealth.enabled && persistenceHealth.exists
											? "Серверное состояние найдено"
											: "Серверное состояние не найдено"}
									</h3>
									<p>
										{persistenceHealth.savedAt
											? `Последняя запись ${formatDateTime(persistenceHealth.savedAt)}`
											: "Файл состояния еще не создан"}{" "}
										·{" "}
										{persistenceHealth.checksum
											? "контрольная сумма есть"
											: "контрольная сумма появится после следующей записи"}
									</p>
								</div>
								<span>
									{persistenceHealth.version
										? `v${persistenceHealth.version}`
										: "нет"}
								</span>
							</article>
							<article className="ops-row">
								<Database aria-hidden="true" />
								<div>
									<h3>Резервные копии</h3>
									<p>
										{persistenceHealth.backupCount} из{" "}
										{persistenceHealth.maxBackupCount} ·{" "}
										{persistenceHealth.latestBackupAt
											? `последняя ${formatDateTime(persistenceHealth.latestBackupAt)}`
											: "после следующей записи"}
									</p>
								</div>
								<span>
									{persistenceHealth.backupCount ? "есть" : "пусто"}
								</span>
							</article>
							{persistenceIntegrity ? (
								<>
									<article className="ops-row">
										<ShieldCheck aria-hidden="true" />
										<div>
											<h3>
												{persistenceIntegrity.ok
													? "Проверка резервной копии прошла"
													: "Нужна проверка резервной копии"}
											</h3>
											<p>
												{persistenceIntegrity.nextAction} ·{" "}
												{persistenceIntegrity.checksumVerified ===
												false
													? "контрольная сумма не совпала"
													: "контрольная сумма совпала"}
											</p>
										</div>
										<span>
											{formatDateTime(persistenceIntegrity.checkedAt)}
										</span>
									</article>
									<section
										className="backup-check-grid"
										aria-label="Последние резервные копии"
									>
										{persistenceIntegrity.backups
											.slice(0, 6)
											.map((backup) => (
												<span key={backup.fileName}>
													{backup.readable &&
													backup.checksumVerified !== false
														? "проверено"
														: "проверить"}{" "}
													· {Math.round(backup.sizeBytes / 1024)} КБ ·{" "}
													{backup.fileName}
												</span>
											))}
									</section>
								</>
							) : null}
							<article className="ops-row">
								<History aria-hidden="true" />
								<div>
									<h3>Локальный файл прототипа</h3>
									<p>{persistenceHealth.filePath || "путь недоступен"}</p>
								</div>
								<span>без фоновой подготовки</span>
							</article>
						</>
					) : (
						<article className="ops-empty">
							<ShieldCheck aria-hidden="true" />
							<p>
								Статус сохранности загрузится при открытии аудита или по
								кнопке проверки.
							</p>
						</article>
					)}
					{!hideVaultPanel ? (
						<OfflineBackupVaultPanel
							organizationId={organizationId}
							clinicName={clinicSettings?.name}
						/>
					) : null}
				</div>
			</div>

			<div className="panel import-history-panel" data-testid="import-history-panel">
				<div className="panel-heading">
					<h2>История миграций</h2>
					<span className="status-pill status-arrived">
						{importBatches.length}
					</span>
				</div>
				<div className="ops-list">
					{importBatches.length ? (
						importBatches.map((batch) => (
							<article className="ops-row" key={batch.id}>
								<Database aria-hidden="true" />
								<div>
									<h3>{batch.sourceName}</h3>
									<p>
										{batch.importedRows} записано · {batch.skippedRows}{" "}
										пропущено · {formatDateTime(batch.createdAt)}
									</p>
								</div>
								<span>
									{batch.status === "completed"
										? "готово"
										: "есть пропуски"}
								</span>
							</article>
						))
					) : (
						<article className="ops-empty">
							<Database aria-hidden="true" />
							<p>
								После первого импорта здесь будет журнал загруженных строк, дублей и
								пропусков.
							</p>
						</article>
					)}
				</div>
			</div>
		</>
	);
}
