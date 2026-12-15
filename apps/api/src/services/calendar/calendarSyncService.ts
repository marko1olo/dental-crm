/**
 * calendarSyncService.ts — Bidirectional Google / Apple CalDAV & Zero-PHI ICS Sync Service Facade (W52 / H-26).
 *
 * Enforces:
 * - Zero-PHI mode by default (`zeroPhiMode: true`): 0 patient full names, phones, card numbers, or ICD-10 diagnoses
 * - Strict TX-Split (`runReadTx -> off-TX CalDAV HTTP -> runWriteTx`), never holding PG transactions across HTTP
 * - HMAC-SHA256 signed subscription feed tokens with version rotation & `crypto.timingSafeEqual`
 * - Inbound CalDAV busy blocks persisted into `schedule_time_reservations` without leaking external text
 */

export type {
	CaldavProviderKind,
	CalendarFeedTokenPayload,
	CalendarSyncServiceDeps,
	CalendarTxRunner,
	DoctorCaldavPublicConfig,
	InboundCaldavSyncResult,
	OutboundCaldavSyncResult,
	SaveCaldavConfigInput,
} from "./calendarSyncModules/calendarSync.types.js";

export {
	createSignedCalendarFeedToken,
	verifySignedCalendarFeedToken,
} from "./calendarSyncModules/calendarFeedToken.pure.js";

export {
	loadDoctorCaldavContextInTx,
	rotateDoctorCalendarFeedTokenInTx,
	saveDoctorCaldavConfigInTx,
} from "./calendarSyncModules/calendarConfigRepo.js";

export { generateDoctorZeroPhiFeedInTx } from "./calendarSyncModules/calendarAppointmentsRepo.js";

export {
	probeDoctorCaldavHealth,
	syncDoctorCaldavInbound,
	syncDoctorCaldavOutbound,
} from "./calendarSyncModules/calendarSyncOrchestrator.js";
