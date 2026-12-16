import type { CollageFormatType } from '../photoProtocolMath';

// Канонический эскейпер — @dental/shared (F9: дубль снесён).
export { escapeHtml } from "@dental/shared";

export interface BeforeAfterCollagePayload {
	readonly clinicName: string;
	readonly patientName: string;
	readonly patientCardNumber: string;
	readonly doctorName: string;
	readonly beforeTitle: string;
	readonly afterTitle: string;
	readonly beforeImageUrl?: string | undefined;
	readonly afterImageUrl?: string | undefined;
	readonly beforeShade?: string | undefined;
	readonly afterShade?: string | undefined;
	readonly dateStr?: string | undefined;
	readonly format?: CollageFormatType;
}
