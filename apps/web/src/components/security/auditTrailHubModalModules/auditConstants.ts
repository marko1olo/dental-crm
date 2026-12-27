import type { AuditEventType, AuditSeverity, AuditStatus } from './types';

export interface SelectOption<T extends string> {
	readonly value: T;
	readonly label: string;
}

export const AUDIT_EVENT_TYPE_OPTIONS: readonly SelectOption<AuditEventType | 'all'>[] = [
	{ value: 'all', label: 'Все события' },
	{ value: 'view_patient_card', label: 'Просмотр медкарты' },
	{ value: 'modify_bill', label: 'Изменение счета или оплаты' },
	{ value: 'delete_appointment', label: 'Отмена или удаление приема' },
	{ value: 'export_patients_csv', label: 'Выгрузка базы пациентов' },
	{ value: 'sign_consent_pep', label: 'Согласие на планшете' },
	{ value: 'sign_consent_ukep', label: 'Подпись врача' },
	{ value: 'unmask_pii', label: 'Просмотр полных контактов' },
	{ value: 'login_attempt', label: 'Вход сотрудника' },
	{ value: 'role_permission_change', label: 'Смена прав и ролей' },
];

export const AUDIT_SEVERITY_OPTIONS: readonly SelectOption<AuditSeverity | 'all'>[] = [
	{ value: 'all', label: 'Важность' },
	{ value: 'info', label: 'Событие' },
	{ value: 'warning', label: 'Важно' },
	{ value: 'critical', label: 'Критично' },
	{ value: 'alert', label: 'Внимание' },
];

export const AUDIT_STATUS_OPTIONS: readonly SelectOption<AuditStatus | 'all'>[] = [
	{ value: 'all', label: 'Статус' },
	{ value: 'success', label: 'Успешно' },
	{ value: 'failure', label: 'Ошибка' },
	{ value: 'denied', label: 'Заблокировано' },
];
