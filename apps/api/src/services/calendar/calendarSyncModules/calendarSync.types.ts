import type { TenantDb } from "../../../db/client.js";
import type { IntegrationConnectionStatus } from "../../../routes/integrations/integrationAuthHealth.js";
import type { CaldavAuthConfig, CaldavClient, CaldavTransportOptions } from "../caldavClient.js";
import type { CalendarPhiDisclosureMode } from "../icalGenerator.js";

export type CaldavProviderKind = "google_caldav" | "apple_icloud" | "yandex_caldav" | "generic_caldav";

export interface CalendarTxRunner {
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface DoctorCaldavPublicConfig {
	readonly provider: CaldavProviderKind;
	readonly calendarUrl: string;
	readonly username: string;
	readonly zeroPhiMode: boolean;
	readonly disclosureMode: CalendarPhiDisclosureMode;
	readonly syncEnabled: boolean;
	readonly syncToken?: string | undefined;
	readonly etagMap: Readonly<Record<string, string>>;
	readonly tokenVersion: number;
	readonly tokenExpiresAt?: string | null | undefined;
	readonly connectionStatus: IntegrationConnectionStatus;
	readonly needsReauth: boolean;
	readonly statusMessageRu: string;
}

export interface CalendarSyncServiceDeps {
	readonly transport?: CaldavTransportOptions | undefined;
	readonly resolveCredential?:
		| ((organizationId: string, doctorUserId: string) => Promise<string | undefined>)
		| undefined;
	readonly createCaldavClient?:
		| ((params: {
				readonly organizationId: string;
				readonly calendarUrl: string;
				readonly auth: CaldavAuthConfig;
				readonly transport?: CaldavTransportOptions | undefined;
		  }) => CaldavClient)
		| undefined;
}

export interface SaveCaldavConfigInput {
	readonly organizationId: string;
	readonly doctorUserId: string;
	readonly actorUserId: string;
	readonly provider: CaldavProviderKind;
	readonly calendarUrl: string;
	readonly username?: string | undefined;
	readonly passwordOrToken?: string | undefined;
	readonly tokenExpiresAt?: string | null | undefined;
	readonly zeroPhiMode?: boolean | undefined;
	readonly syncEnabled?: boolean | undefined;
}

export interface OutboundCaldavSyncResult {
	readonly pushedCount: number;
	readonly skippedCount: number;
	readonly conflictCount: number;
	readonly ctag?: string | undefined;
	readonly syncToken?: string | undefined;
	readonly zeroPhiMode: boolean;
}

export interface InboundCaldavSyncResult {
	readonly fetchedCount: number;
	readonly blockedSlotsCreated: number;
	readonly conflictsDetected: number;
	readonly conflictAppointmentIds: readonly string[];
	readonly nextSyncToken?: string | undefined;
}

export interface CalendarFeedTokenPayload {
	readonly doctorId: string;
	readonly organizationId: string;
	readonly v: number;
	readonly exp: number;
	readonly zeroPhi: boolean;
}

export interface LoadedDoctorCaldavContext {
	readonly config: DoctorCaldavPublicConfig;
	readonly credential: string | undefined;
	readonly clinicTimezone: string;
	readonly clinicName: string;
	readonly doctorName: string;
}

export interface CalendarAppointmentRow {
	readonly id: string;
	readonly startsAt: Date;
	readonly endsAt: Date;
	readonly status: string;
	readonly reason: string | null;
	readonly updatedAt: Date;
	readonly chairName: string | null;
	readonly patientFullName: string | null;
}

export interface ClinicAppointmentWindow {
	readonly id: string;
	readonly startsAt: Date;
	readonly endsAt: Date;
	readonly status: string;
}
