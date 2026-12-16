import { z } from "zod";
import { sha256Hex } from "../sync/hashing.js";
import {
	type Kopecks,
	multiplyKopecks,
	toExactKopecks,
	kopecksSub,
} from "../money.js";

/**
 * 2FA Online Estimates & Financial Budgets Public Types & Contracts.
 * Implements the security cascade, rate-limiting and signature hashing
 * specified in ADR 0006 for DENTE Dental CRM.
 *
 * Контракт денег (Мандат 8b / Mandate 8s): все суммы публичной сметы —
 * целые копейки (`*_kopecks`), арифметика строго через money.ts.
 * Float-рубли (`*_rub`) удалены из контракта: они проходили через IEEE-754
 * и теряли копейки при `quantity * unit_price_rub`.
 */

export const publicAuthMethodSchema = z.enum(["phone_last4", "dob", "manual_code", "none"]);
export type PublicAuthMethod = z.infer<typeof publicAuthMethodSchema>;

export const publicRejectionReasonSchema = z.enum(["price", "time", "second_opinion", "other"]);
export type PublicRejectionReason = z.infer<typeof publicRejectionReasonSchema>;

export const publicEstimateStatusSchema = z.enum([
	"draft",
	"sent",
	"viewed",
	"accepted",
	"rejected",
	"expired",
	"cancelled",
	"invoiced",
	"paid",
]);
export type PublicEstimateStatus = z.infer<typeof publicEstimateStatusSchema>;

export interface PublicEstimateMeta {
	readonly requires_verification: boolean;
	readonly method: PublicAuthMethod;
	readonly locked: boolean;
	readonly expired: boolean;
	readonly already_decided: boolean;
	readonly decided_status: string | null;
	readonly clinic_name: string | null;
	readonly clinic_phone: string | null;
	readonly clinic_email: string | null;
	readonly clinic_address_line: string | null;
	readonly clinic_currency: string | null;
	readonly patient_first_name: string | null;
	readonly estimate_number: string | null;
	readonly estimate_total_kopecks: number | null;
	readonly valid_until: string | null;
}

export interface PublicEstimateItem {
	readonly id: string;
	readonly title: string;
	readonly tooth_number: number | string | null;
	readonly quantity: number;
	readonly unit_price_kopecks: Kopecks;
	readonly line_total_kopecks: Kopecks;
	readonly discount_kopecks: Kopecks;
	readonly net_line_total_kopecks: Kopecks;
	readonly category?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

export interface PublicEstimateDetail {
	readonly id: string;
	readonly estimate_number: string;
	readonly status: PublicEstimateStatus;
	readonly valid_from: string;
	readonly valid_until: string | null;
	readonly subtotal_kopecks: Kopecks;
	readonly total_discount_kopecks: Kopecks;
	readonly total_tax_kopecks: Kopecks;
	readonly total_kopecks: Kopecks;
	readonly patient_notes: string | null;
	readonly items: readonly PublicEstimateItem[];
	readonly tier_options?: readonly {
		readonly tierId: string;
		readonly title: string;
		readonly totalKopecks: Kopecks;
		readonly benefits: readonly string[];
	}[] | undefined;
}

export interface PublicEstimateSignature {
	readonly signed_by_name: string;
	readonly relationship_to_patient: string;
	readonly signature_method: "drawn" | "click_accept";
	readonly signature_png?: string | undefined;
	readonly signature_svg?: string | undefined;
	readonly ip_address?: string | undefined;
	readonly user_agent?: string | undefined;
	readonly signed_at_iso: string;
	readonly document_hash: string;
}

/**
 * Calculates net line total after discount, in integer kopecks.
 * Суммы и скидка — целые копейки (Kopecks); результат — целые копейки.
 */
export function calculateEstimateItemNet(item: {
	readonly quantity: number;
	readonly unit_price_kopecks: Kopecks;
	readonly discount_kopecks?: Kopecks | undefined;
}): Kopecks {
	const total = multiplyKopecks(item.unit_price_kopecks, Math.max(0, Math.trunc(item.quantity)));
	const discount = toExactKopecks(Math.max(0, item.discount_kopecks ?? 0));
	return toExactKopecks(Math.max(0, kopecksSub(total, discount)));
}

/**
 * Calculates full totals across estimate items, in integer kopecks.
 * Складываются только целые копейки — float-дрейф невозможен по построению.
 */
export function calculateEstimateTotals(items: readonly {
	readonly quantity: number;
	readonly unit_price_kopecks: Kopecks;
	readonly discount_kopecks?: Kopecks | undefined;
}[]): { subtotal: Kopecks; discount: Kopecks; total: Kopecks } {
	let subtotal = 0;
	let discount = 0;
	for (const item of items) {
		const gross = multiplyKopecks(item.unit_price_kopecks, Math.max(0, Math.trunc(item.quantity)));
		const itemDiscount = Math.max(0, item.discount_kopecks ?? 0);
		subtotal += gross;
		discount += itemDiscount;
	}
	const subtotalKopecks = toExactKopecks(subtotal);
	const discountKopecks = toExactKopecks(discount);
	const total = toExactKopecks(Math.max(0, kopecksSub(subtotalKopecks, discountKopecks)));
	return { subtotal: subtotalKopecks, discount: discountKopecks, total };
}

/**
 * Computes deterministic SHA-256 document hash for legal compliance and tamper detection.
 *
 * Канонический payload строится ИЗ ЦЕЛЫХ КОПЕЕК (строковое представление целого,
 * без `toFixed(2)`). Раньше хэш считался по float-рублям через `toFixed(2)`, и
 * дробные суммы теряли/переносили копейки при округлении — подмена до копейки
 * не меняла подпись.
 *
 * ⚠️ BREAKING (миграция): старые подписи по float-хэшу инвалидируются.
 * Обратно совместимой схемы нет: float-payload нельзя воспроизвести
 * детерминированно (представление IEEE-754 зависит от пути вычисления).
 * Сметы, подписанные до этого коммита, подлежат повторному подписанию
 * через повторную отправку публичной ссылки пациенту; старые документы
 * остаются только как архив (PDF), а не как подписанный контракт.
 */
export function computeEstimateDocumentHash(
	estimate: {
		readonly id: string;
		readonly estimate_number: string;
		readonly total_kopecks: Kopecks;
		readonly items: readonly { readonly id: string; readonly net_line_total_kopecks: Kopecks }[];
	},
	signature: {
		readonly signed_by_name: string;
		readonly signed_at_iso: string;
		readonly signature_png?: string | undefined;
	},
): string {
	const canonicalPayload = [
		estimate.id,
		estimate.estimate_number,
		String(estimate.total_kopecks),
		estimate.items.map((i) => `${i.id}:${String(i.net_line_total_kopecks)}`).join(","),
		signature.signed_by_name.trim().toLowerCase(),
		signature.signed_at_iso,
		signature.signature_png || "CLICK_ACCEPT",
	].join("|");

	return sha256Hex(canonicalPayload);
}
