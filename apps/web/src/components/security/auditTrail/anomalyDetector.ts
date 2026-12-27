/**
 * anomalyDetector.ts — Layer 2: Детектор аномалий и нарушений безопасности 152-ФЗ и требований ФСТЭК.
 * Выявляет: ночной доступ к ПДн (22:00-07:00), массовый экспорт (>50 записей), burst-обращения и нарушения цепочки хэшей.
 */

import {
	AUDIT_EVENT_METADATA,
	type AuditTrailEntry,
	type AuditAnomalyReport,
	type AnomalyDetectionOptions,
} from './types';
import { verifyAuditChain } from './tamperProofHashChain';

export type { AnomalyDetectionOptions };

/**
 * Анализирует записи аудита на наличие нарушений информационной безопасности и аномалий доступа.
 */
export function detectAuditAnomalies(
	entries: readonly AuditTrailEntry[],
	options: AnomalyDetectionOptions = {},
): readonly AuditAnomalyReport[] {
	const anomalies: AuditAnomalyReport[] = [];
	const nightStart = options.nightStartHour ?? 22;
	const nightEnd = options.nightEndHour ?? 7;
	const massThreshold = options.massExportThreshold ?? 50;
	const burstThreshold = options.burstRequestThreshold ?? 15;
	const burstWindowMs = (options.burstWindowSeconds ?? 60) * 1000;

	// 1. Проверка целостности цепочки записей
	const chainVerification = verifyAuditChain(entries);
	if (!chainVerification.isValid && chainVerification.brokenAtIndex !== undefined) {
		const brokenEntry = entries[chainVerification.brokenAtIndex];
		anomalies.push({
			id: `anomaly-tamper-${chainVerification.brokenAtIndex}`,
			code: 'CHAIN_TAMPERING',
			titleRu: 'Нарушена целостность журнала',
			descriptionRu: `Обнаружено расхождение на записи #${chainVerification.brokenAtIndex + 1}. ${chainVerification.reason ?? ''}`.trim(),
			severity: 'alert',
			detectedAt: new Date().toISOString(),
			relatedEntryIds: brokenEntry ? [brokenEntry.id] : [],
			...(brokenEntry?.actor.userId ? { actorUserId: brokenEntry.actor.userId } : {}),
			...(brokenEntry?.actor.fullName ? { actorFullName: brokenEntry.actor.fullName } : {}),
			recommendationRu: 'Проверьте доступ к рабочему месту и обратитесь к администратору.',
		});
	}

	// 2. Анализ отдельных событий (Ночной доступ, Массовый экспорт, Ошибки доступа)
	const userAccessTimestamps: Record<string, { time: number; entryId: string }[]> = {};

	for (const entry of entries) {
		const entryDate = new Date(entry.timestamp);
		const localHour = entryDate.getHours();

		// Аномалия 1: Просмотр медкарты или выгрузка во внерабочее время (с 22:00 до 07:00)
		const isSensitiveEvent =
			entry.eventType === 'view_patient_card' ||
			entry.eventType === 'export_patients_csv' ||
			entry.eventType === 'unmask_pii' ||
			entry.eventType === 'modify_bill';

		const isNightHours = localHour >= nightStart || localHour < nightEnd;

		if (isSensitiveEvent && isNightHours) {
			const isCardView = entry.eventType === 'view_patient_card';
			anomalies.push({
				id: `anomaly-night-${entry.id}`,
				code: 'NIGHT_HOURS_ACCESS',
				titleRu: isCardView ? 'Вход в карту ночью' : 'Ночной доступ',
				descriptionRu: isCardView
					? `${entry.actor.fullName} открыл медкарту приёма`
					: `${entry.actor.fullName}: ${AUDIT_EVENT_METADATA[entry.eventType].labelRu.toLowerCase()}`,
				severity: 'warning',
				detectedAt: entry.timestamp,
				relatedEntryIds: [entry.id],
				actorUserId: entry.actor.userId,
				actorFullName: entry.actor.fullName,
				recommendationRu: 'Уточните у сотрудника причину ночного входа.',
			});
		}

		// Аномалия 2: Массовая выгрузка базы пациентов (>= 50 записей)
		if (entry.eventType === 'export_patients_csv') {
			const count = entry.payload.exportRecordCount ?? 0;
			if (count >= massThreshold) {
				anomalies.push({
					id: `anomaly-export-${entry.id}`,
					code: 'MASS_PII_EXPORT',
					titleRu: 'Массовая выгрузка базы пациентов',
					descriptionRu: `${entry.actor.fullName} выгрузил список на ${count} строк (порог — ${massThreshold}).`,
					severity: 'critical',
					detectedAt: entry.timestamp,
					relatedEntryIds: [entry.id],
					actorUserId: entry.actor.userId,
					actorFullName: entry.actor.fullName,
					recommendationRu: 'Проверьте, была ли согласована выгрузка с руководителем.',
				});
			}
		}

		// Аномалия 3: Отказ в доступе (denied)
		if (entry.status === 'denied') {
			anomalies.push({
				id: `anomaly-denied-${entry.id}`,
				code: 'REPEATED_FAILED_ACCESS',
				titleRu: 'Попытка входа без нужных прав',
				descriptionRu: `${entry.actor.fullName} пытался выполнить действие без доступа: ${entry.payload.actionDescriptionRu}`,
				severity: 'warning',
				detectedAt: entry.timestamp,
				relatedEntryIds: [entry.id],
				actorUserId: entry.actor.userId,
				actorFullName: entry.actor.fullName,
				recommendationRu: 'Проверьте роль сотрудника и выданные права.',
			});
		}

		// Сбор истории для детектора всплесков (Burst)
		const userKey = entry.actor.userId;
		if (!userAccessTimestamps[userKey]) {
			userAccessTimestamps[userKey] = [];
		}
		userAccessTimestamps[userKey].push({ time: entryDate.getTime(), entryId: entry.id });
	}

	// 3. Анализ частых обращений подряд
	for (const [userId, events] of Object.entries(userAccessTimestamps)) {
		if (events.length < burstThreshold) continue;

		events.sort((a, b) => a.time - b.time);

		for (let i = 0; i <= events.length - burstThreshold; i++) {
			const start = events[i];
			const end = events[i + burstThreshold - 1];
			if (!start || !end) continue;
			if (end.time - start.time <= burstWindowMs) {
				const sampleEntry = entries.find((e) => e.id === start.entryId);
				const burstEntryIds = events.slice(i, i + burstThreshold).map((e) => e.entryId);
				anomalies.push({
					id: `anomaly-burst-${userId}-${start.time}`,
					code: 'HIGH_FREQUENCY_BURST',
					titleRu: 'Много обращений к картам подряд',
					descriptionRu: `${sampleEntry?.actor.fullName ?? 'Сотрудник'}: ${burstThreshold} обращений за ${Math.round((end.time - start.time) / 1000)} сек.`,
					severity: 'critical',
					detectedAt: new Date(end.time).toISOString(),
					relatedEntryIds: burstEntryIds,
					actorUserId: userId,
					...(sampleEntry?.actor.fullName ? { actorFullName: sampleEntry.actor.fullName } : {}),
					recommendationRu: 'Убедитесь, что сотрудник работает вручную, без сторонних программ.',
				});
				break;
			}
		}
	}

	return anomalies;
}
