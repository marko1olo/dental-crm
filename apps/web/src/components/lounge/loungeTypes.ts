/**
 * loungeTypes.ts — Типы данных и демо-пресеты табло зоны ожидания
 */

export interface WaitingLoungeQueueItem {
	id: string;
	cabinetNumber: string;
	cabinetName?: string | undefined;
	doctorName: string;
	doctorRole?: string | undefined;
	ticketCode?: string | undefined;
	visitNumber?: string | number | undefined;
	patientName?: string | undefined;
	status: "calling" | "in_treatment" | "waiting";
	scheduledTime?: string | undefined;
}

export interface WaitingLoungeSignageProps {
	readonly clinicName?: string | undefined;
	readonly initialItems?: readonly WaitingLoungeQueueItem[] | undefined;
	readonly onExit?: (() => void) | undefined;
	readonly onClose?: (() => void) | undefined;
}

/** Реалистичные демонстрационные данные табло клиники (только для showcase, 152-ФЗ) */
export const DEFAULT_LOUNGE_QUEUE: WaitingLoungeQueueItem[] = [
	{
		id: "q-1",
		cabinetNumber: "Кабинет №1",
		cabinetName: "Терапия и эндодонтия",
		doctorName: "Зубов А. В.",
		doctorRole: "Врач-стоматолог-терапевт",
		ticketCode: "А-01",
		patientName: "И*** И. О.",
		status: "calling",
		scheduledTime: "18:30",
	},
	{
		id: "q-2",
		cabinetNumber: "Кабинет №2",
		cabinetName: "Хирургия и имплантация",
		doctorName: "Врач-хирург (демо)",
		doctorRole: "Стоматолог-хирург",
		ticketCode: "А-02",
		patientName: "П*** Е. С.",
		status: "in_treatment",
		scheduledTime: "18:15",
	},
	{
		id: "q-3",
		cabinetNumber: "Кабинет №3",
		cabinetName: "Ортодонтия и гнатология",
		doctorName: "Соколов М. Д.",
		doctorRole: "Врач-ортодонт",
		ticketCode: "А-03",
		patientName: "К*** А. М.",
		status: "waiting",
		scheduledTime: "18:45",
	},
	{
		id: "q-4",
		cabinetNumber: "Кабинет №4",
		cabinetName: "Детский приём и гигиена",
		doctorName: "Васильева Н. И.",
		doctorRole: "Детский стоматолог",
		ticketCode: "А-04",
		patientName: "М*** Т. П.",
		status: "waiting",
		scheduledTime: "19:00",
	},
];
