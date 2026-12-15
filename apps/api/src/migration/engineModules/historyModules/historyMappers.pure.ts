import type { MigrationEntityKind, MigrationRunSummary } from "@dental/shared";
import type { RollbackOutcome } from "../types.js";
import type {
	GroupedRollbackLinks,
	HistoryEntityLinkRow,
	MigrationRunRow,
	UnknownRollbackGroups,
} from "./historyTypes.js";

/** Преобразует строку `migration_runs` в сериализуемую сводку прогона. */
export function summaryFrom(run: MigrationRunRow): MigrationRunSummary {
	return {
		runId: run.id,
		sourceName: run.sourceName,
		sourceKind: run.sourceKind,
		vendorProfile: run.vendorProfile,
		status: run.status,
		dryRun: run.dryRun,
		sourceRows: run.sourceRows,
		stagedRows: run.stagedRows,
		loadedRows: run.loadedRows,
		updatedRows: run.updatedRows,
		duplicateRows: run.duplicateRows,
		quarantinedRows: run.quarantinedRows,
		skippedRows: run.skippedRows,
		llmCalls: run.llmCalls,
		llmRejectedSuggestions: run.llmRejectedSuggestions,
		startedAt: run.startedAt?.toISOString() ?? null,
		finishedAt: run.finishedAt?.toISOString() ?? null,
		errorMessage: run.errorMessage,
	};
}

/** Возвращает массив уникальных идентификаторов с сохранением порядка. */
export function uniqIds(arr: readonly string[] | undefined): string[] {
	return arr ? Array.from(new Set(arr)) : [];
}

/** Группирует ссылки прогона по виду сущности и префиксам расширенных сущностей `unknown`. */
export function groupLinksForRollback(
	links: readonly HistoryEntityLinkRow[],
): GroupedRollbackLinks {
	const byKind = new Map<MigrationEntityKind, string[]>();
	const unknownGroups: UnknownRollbackGroups = {
		imaging: [],
		inventory: [],
		invoice: [],
		familyGroup: [],
		clinic: [],
		other: [],
	};

	for (const link of links) {
		const group = byKind.get(link.entityKind) ?? [];
		group.push(link.targetEntityId);
		byKind.set(link.entityKind, group);
		if (link.entityKind === "unknown") {
			if (link.sourceEntityId.startsWith("imaging_study:")) {
				unknownGroups.imaging.push(link.targetEntityId);
			} else if (link.sourceEntityId.startsWith("inventory_item:")) {
				unknownGroups.inventory.push(link.targetEntityId);
			} else if (link.sourceEntityId.startsWith("invoice:")) {
				unknownGroups.invoice.push(link.targetEntityId);
			} else if (link.sourceEntityId.startsWith("family_group:")) {
				unknownGroups.familyGroup.push(link.targetEntityId);
			} else if (
				link.sourceEntityId.startsWith("clinic:") ||
				link.sourceEntityId.startsWith("branch:")
			) {
				unknownGroups.clinic.push(link.targetEntityId);
			} else {
				unknownGroups.other.push(link.targetEntityId);
			}
		}
	}

	return { byKind, unknownGroups };
}

/** Формирует текст причины в журнале аудита для завершённого отката. */
export function formatRollbackAuditReason(
	sourceName: string,
	outcomes: readonly RollbackOutcome[],
): string {
	return `Откат переноса из «${sourceName}»: ${outcomes
		.map(
			(outcome) =>
				`${outcome.entityKind} удалено ${outcome.deleted}, сохранено ${outcome.retained}`,
		)
		.join("; ")}.`;
}

/** Формирует итоговое сообщение пользователю по результатам отката прогона. */
export function formatRollbackResultMessage(
	outcomes: readonly RollbackOutcome[],
): string {
	const totalDeleted = outcomes.reduce(
		(sum, outcome) => sum + outcome.deleted,
		0,
	);
	const totalRetained = outcomes.reduce(
		(sum, outcome) => sum + outcome.retained,
		0,
	);
	return totalRetained === 0
		? `Откат выполнен: удалено ${totalDeleted} записей, созданных переносом. Исходные строки сохранены в стейджинге и доступны для повторной загрузки.`
		: `Откат выполнен частично: удалено ${totalDeleted} записей, сохранено ${totalRetained}, на которые уже сослались после переноса. Подробности по сущностям — в отчёте.`;
}
