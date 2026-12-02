/**
 * Канонический фасад профилей сторонних МИС/CRM (IDENT, DentalPRO, Инфодент, 1С, StomX, Open Dental, Dentrix).
 * Логика декомпозирована в директорию ./vendorProfiles/ в соответствии с /decomposer DAG Layering.
 */

export type {
	BundleSourceFingerprintInput,
	BundleVendorMatchResult,
	VendorFieldRule,
	VendorProfile,
	VendorProfileMatch,
} from "./vendorProfiles/index.js";

export {
	VENDOR_PROFILES,
	canonicalColumnName,
	detectEntityKind,
	matchBundleVendorProfile,
	matchVendorProfile,
	rulesForEntity,
} from "./vendorProfiles/index.js";
