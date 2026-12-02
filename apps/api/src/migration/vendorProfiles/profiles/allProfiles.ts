import type { VendorProfile } from "../types.js";
import { D4W_PROFILE } from "./d4w.js";
import { DENTALPRO_PROFILE } from "./dentalpro.js";
import { dentrixProfile, opendentalProfile } from "./foreignVendors.js";
import { IDENT_PROFILE } from "./ident.js";
import { INFODENT_PROFILE } from "./infodent.js";
import { ISTOM_PROFILE, MEDIALOG_PROFILE } from "./istomAndMedialog.js";
import { KLINIKA_ONLINE_PROFILE, SQNS_PROFILE } from "./klinikaOnlineAndSqns.js";
import { ARCHIMED_PROFILE, MEDLOK_PROFILE } from "./medlokAndArchimed.js";
import { ONEC_PROFILE } from "./onec.js";
import { RENOVATIO_PROFILE } from "./renovatio.js";
import { STOMX_PROFILE } from "./stomx.js";
import { MACDENT_PROFILE, UNIVERSE_DENTA_PROFILE } from "./universeAndMacdent.js";
import { ALTEGIO_PROFILE, YCLIENTS_PROFILE } from "./yclientsAltegio.js";

/**
 * All 16 supported Russian/CIS dental CRM profiles + international compat profiles.
 * Ordered from most specific column/table signatures to broader schemas.
 */
export const VENDOR_PROFILES: VendorProfile[] = [
	IDENT_PROFILE,
	DENTALPRO_PROFILE,
	INFODENT_PROFILE,
	STOMX_PROFILE,
	ONEC_PROFILE,
	D4W_PROFILE,
	RENOVATIO_PROFILE,
	MEDLOK_PROFILE,
	ARCHIMED_PROFILE,
	ISTOM_PROFILE,
	MEDIALOG_PROFILE,
	KLINIKA_ONLINE_PROFILE,
	SQNS_PROFILE,
	UNIVERSE_DENTA_PROFILE,
	MACDENT_PROFILE,
	YCLIENTS_PROFILE,
	ALTEGIO_PROFILE,
	opendentalProfile,
	dentrixProfile,
];
