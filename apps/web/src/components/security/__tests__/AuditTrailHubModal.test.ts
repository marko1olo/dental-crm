import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuditTrailHubModal } from '../AuditTrailHubModal';
import { getInitialAuditTrailDemoData } from '../auditTrail/tamperProofHashChain';
import {
	mapRawToAuditEntryParams,
	normalizeAuditDescriptionText,
	formatAuditTimeShort,
	truncateHash,
} from '../auditTrailHubModalModules/auditUtils';
import { dedupeRawAuditEvents } from '../auditTrailHubModalModules/useAuditTrailHubModalController';
import { groupAuditAnomalies } from '../auditTrailHubModalModules/AuditTrailAnomaliesBox';
import { formatEntityLabelForTable } from '../auditTrailHubModalModules/AuditTrailLogTable';
import { resolveAuditActionMeta } from '../../settings/auditModules/AuditLogFilterBar';
import {
	AUDIT_EVENT_TYPE_OPTIONS,
	AUDIT_SEVERITY_OPTIONS,
	AUDIT_STATUS_OPTIONS,
} from '../auditTrailHubModalModules/auditConstants';

describe('AuditTrailHubModal Decomposed Module Parity', () => {
	it('renders AuditTrailHubModal closed and open states with real cryptographic audit entries', () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(AuditTrailHubModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);
		assert.strictEqual(closedHtml, '');

		const entries = getInitialAuditTrailDemoData();
		const openHtml = renderToStaticMarkup(
			React.createElement(AuditTrailHubModal, {
				isOpen: true,
				onClose: () => {},
				initialEntries: entries,
			}),
		);
		assert.strictEqual(openHtml.includes('data-dente-modal-surface="true"'), true);
		assert.strictEqual(openHtml.includes('Журнал доступа к картам и счетам'), true);
		assert.strictEqual(openHtml.includes('Просмотры и изменения карт, счетов, выгрузок и согласий'), true);
		assert.strictEqual(openHtml.includes('Необычных входов'), true);
		assert.strictEqual(openHtml.includes('Необычные ('), true);
		assert.strictEqual(openHtml.includes('Скачать отчёт'), true);
		assert.strictEqual(openHtml.includes('Врач, пациент или действие'), true);
		assert.strictEqual(openHtml.includes('Все события'), true);
		assert.strictEqual(openHtml.includes('подлинны — подмен и удалений не было.'), true);
		assert.strictEqual(openHtml.includes('Код сверки:'), true);
		assert.strictEqual(openHtml.includes('Карта или раздел'), true);
		assert.strictEqual(openHtml.includes('Важность'), true);
		assert.strictEqual(openHtml.includes('Критичность'), false);
		assert.strictEqual(openHtml.includes('Объект доступа'), false);
		assert.strictEqual(openHtml.includes('Контрольная сумма'), false);
		assert.strictEqual(openHtml.includes('Криптографический реестр'), false);
		assert.strictEqual(openHtml.includes('Алертов безопасности'), false);
		assert.strictEqual(openHtml.includes('Безопасность персональных данных'), false);
		assert.strictEqual(openHtml.includes('Регламентом 152-ФЗ'), false);
		assert.strictEqual(openHtml.includes('Фильтровать только аномалии'), false);
		assert.strictEqual(openHtml.includes('data-testid="audit-metrics-grid"'), true);
		assert.strictEqual(openHtml.includes('grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'), true);
		assert.strictEqual(openHtml.includes('Смирнов А. В.'), true);
		assert.strictEqual(openHtml.includes('Калашников Дмитрий Михайлович'), true);
	});

	it('deduplicates overlapping audit events from logs + medical-access before chaining', () => {
		const rawEvents = [
			{ id: 'dup-1', action: 'VIEW_PATIENT_LIST', actorName: 'Д-р Воронов М. С.', actorRole: 'staff', createdAt: '2026-10-11T01:30:00.000Z', diagnosis: 'Реестр пациентов клиники (152-ФЗ)' },
			{ id: 'dup-1', action: 'VIEW_PATIENT_LIST', actorName: 'Д-р Воронов М. С.', actorRole: 'staff', createdAt: '2026-10-11T01:30:00.000Z', diagnosis: 'Реестр пациентов клиники (152-ФЗ)' },
			{ id: 'uniq-2', action: 'view_emr_card', actorName: 'Д-р Иванов', actorRole: 'doctor', createdAt: '2026-10-11T10:00:00.000Z' },
		];
		const unique = dedupeRawAuditEvents(rawEvents);
		assert.strictEqual(unique.length, 2);
		const first = unique[0];
		assert.ok(first);
		const mapped = mapRawToAuditEntryParams(first);
		assert.strictEqual(mapped.payload.actionDescriptionRu, 'Открыт список пациентов');
		assert.strictEqual(mapped.entity.entityName, 'Список пациентов');
		assert.strictEqual(normalizeAuditDescriptionText('Реестр пациентов клиники (152-ФЗ)'), 'Открыт список пациентов');
		assert.strictEqual(
			normalizeAuditDescriptionText(
				'Доступ к медицинской тайне (152-ФЗ): диагноз «Реестр пациентов клиники (152-ФЗ)», пациент —, сотрудник: Д-р Воронов М. С. (owner)',
			),
			'Открыт список пациентов · Д-р Воронов М. С. (Владелец)',
		);
	});

	it('groups repeated night anomalies by actor and date with time range without duplicate cards', () => {
		const grouped = groupAuditAnomalies([
			{
				id: 'a-1',
				code: 'NIGHT_HOURS_ACCESS',
				titleRu: 'Вход в карту ночью',
				descriptionRu: 'Д-р Воронов М. С. открыл медкарту приёма',
				severity: 'warning',
				detectedAt: '2026-10-11T00:25:00.000Z',
				relatedEntryIds: ['e-1'],
				actorUserId: 'u-1',
				actorFullName: 'Д-р Воронов М. С.',
				recommendationRu: 'Уточните у сотрудника причину ночного входа.',
			},
			{
				id: 'a-2',
				code: 'NIGHT_HOURS_ACCESS',
				titleRu: 'Вход в карту ночью',
				descriptionRu: 'Д-р Воронов М. С. открыл медкарту приёма',
				severity: 'warning',
				detectedAt: '2026-10-11T01:40:00.000Z',
				relatedEntryIds: ['e-2'],
				actorUserId: 'u-1',
				actorFullName: 'Д-р Воронов М. С.',
				recommendationRu: 'Уточните у сотрудника причину ночного входа.',
			},
		]);
		assert.strictEqual(grouped.length, 1);
		assert.strictEqual(grouped[0]?.count, 2);
		assert.strictEqual(grouped[0]?.items.length, 2);
		assert.ok(grouped[0]?.headlineRu.includes('Д-р Воронов М. С.'));
		assert.ok(grouped[0]?.headlineRu.includes('2 входа в карты ночью'));
		assert.ok(grouped[0]?.timeRangeLabel.includes('–'));
		assert.strictEqual(grouped[0]?.anomaly.descriptionRu.includes('(Сотрудник)'), false);
	});

	it('maps raw audit events accurately to 152-FZ parameters', () => {
		const rawCardEvent = {
			action: 'view_emr_card',
			actorName: 'Др. Иванов',
			userId: 'doc-1',
			createdAt: '2026-10-11T10:00:00.000Z',
		};
		const mapped = mapRawToAuditEntryParams(rawCardEvent);
		assert.strictEqual(mapped.eventType, 'view_patient_card');
		assert.strictEqual(mapped.eventCategory, 'patient_pii');
		assert.strictEqual(mapped.actor.fullName, 'Др. Иванов');
		assert.strictEqual(mapped.actor.userId, 'doc-1');
	});

	it('maps refund events to critical financial severity', () => {
		const rawRefund = {
			action: 'refund_cash',
			actorName: 'Кассир',
			createdAt: '2026-10-11T11:00:00.000Z',
		};
		const mapped = mapRawToAuditEntryParams(rawRefund);
		assert.strictEqual(mapped.eventType, 'delete_bill');
		assert.strictEqual(mapped.eventCategory, 'financial');
		assert.strictEqual(mapped.severity, 'critical');
	});

	it('formats timestamps and truncates cryptographic hashes cleanly', () => {
		const hash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
		const truncated = truncateHash(hash, 8, 4);
		assert.strictEqual(truncated, 'e3b0c442…b855');
		assert.strictEqual(truncated.includes('...'), false);
		assert.strictEqual(truncateHash('0123456789ab', 8, 4), '0123456789ab');
		assert.strictEqual(truncateHash(''), '');

		const formattedTime = formatAuditTimeShort('2026-10-11T12:30:00.000Z');
		assert.strictEqual(typeof formattedTime, 'string');
		assert.ok(formattedTime.length > 0);
	});

	it('provides comprehensive filter options for 152-FZ compliance', () => {
		assert.ok(AUDIT_EVENT_TYPE_OPTIONS.length >= 10);
		assert.ok(AUDIT_SEVERITY_OPTIONS.length >= 5);
		assert.ok(AUDIT_STATUS_OPTIONS.length >= 4);
	});

	it('hides raw UUIDs in table entity column and humanizes UPPER_SNAKE_CASE action enums', () => {
		const sample = getInitialAuditTrailDemoData()[0];
		assert.ok(sample);
		const withUuid = {
			...sample,
			entity: {
				entityType: 'patient' as const,
				entityId: '01a00000-0000-0000-0003-000000000005',
				entityName: '01a00000-0000-0000-0003-000000000005',
			},
		};
		assert.strictEqual(formatEntityLabelForTable(withUuid), 'Карта пациента');
		assert.strictEqual(
			formatEntityLabelForTable({
				...withUuid,
				entity: { ...withUuid.entity, patientNameMasked: 'Иванов И. И.' },
			}),
			'Карта пациента · Иванов И. И.',
		);
		assert.strictEqual(resolveAuditActionMeta('VIEW_PATIENT_LIST').label, 'Открыт список пациентов');
		assert.strictEqual(resolveAuditActionMeta('UNKNOWN_RAW_ACTION').label, 'Запись журнала');
	});
});
