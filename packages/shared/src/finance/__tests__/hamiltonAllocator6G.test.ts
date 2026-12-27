import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	allocateAdvanceOffsetTag1215BigInt,
	allocateBigIntTenderMatrix,
	allocateDiscountBigInt,
	allocateHamiltonWeightsBigInt,
	allocatePartialPaymentBigInt,
	allocatePartialRefundBigInt,
	computeVatExtractionBigInt,
	getVatRateSpec,
	HAMILTON_VAT_SPECS,
	normalizeHamiltonVatRate,
	roundHalfUpBigIntExact,
	splitMixedVatReceiptBigInt,
	type CanonicalHamiltonVatRate,
	type MixedReceiptBigIntTenders,
	type MixedVatReceiptItemInput,
	type RefundableLineStateBigInt,
} from "../hamiltonAllocator.js";

/**
 * Deterministic xorshift64* PRNG in pure BigInt so all 10,000 carts are 100% reproducible
 * and span full 64-bit magnitudes including sums > Number.MAX_SAFE_INTEGER.
 */
function createDeterministicPrng(seed: bigint) {
	let state = seed === 0n ? 0x9e3779b97f4a7c15n : seed;
	const MASK64 = (1n << 64n) - 1n;
	return {
		nextU64(): bigint {
			state ^= (state >> 12n) & MASK64;
			state ^= (state << 25n) & MASK64;
			state ^= (state >> 27n) & MASK64;
			return (state * 0x2545f4914f6cdd1dn) & MASK64;
		},
		nextRange(min: bigint, maxInclusive: bigint): bigint {
			if (maxInclusive <= min) return min;
			const span = maxInclusive - min + 1n;
			return min + (this.nextU64() % span);
		},
		nextInt(min: number, maxInclusive: number): number {
			return Number(this.nextRange(BigInt(min), BigInt(maxInclusive)));
		},
	};
}

const ALL_VAT_RATES: readonly CanonicalHamiltonVatRate[] = [
	"none",
	"vat0",
	"vat5",
	"vat7",
	"vat5_105",
	"vat7_107",
	"vat10",
	"vat10_110",
	"vat12",
	"vat12_112",
	"vat20",
	"vat20_120",
	"vat22",
	"vat22_122",
];

function mustAt<T>(arr: readonly T[], index: number, label: string): T {
	const value = arr[index];
	assert.notEqual(value, undefined, `Missing element at ${label}[${index}]`);
	if (value === undefined) {
		throw new Error(`Missing element at ${label}[${index}]`);
	}
	return value;
}

function sumTenders(t: MixedReceiptBigIntTenders): bigint {
	return (
		t.cashKopecks +
		t.cardKopecks +
		t.sbpKopecks +
		t.advanceKopecks +
		t.creditKopecks
	);
}

describe("hamiltonAllocator 6G — pure BigInt FFD 1.2 + KZ VAT 12% mathematical invariants", () => {
	it("verifies statutory FFD 1.2 Tag 1199 codes (FNS Order ED-7-20/1038@) and KZ VAT 12%", () => {
		assert.equal(HAMILTON_VAT_SPECS.none.tag1199, 6);
		assert.equal(HAMILTON_VAT_SPECS.none.isArt149Exempt, true);
		assert.equal(HAMILTON_VAT_SPECS.vat0.tag1199, 5);
		assert.equal(HAMILTON_VAT_SPECS.vat5.tag1199, 7);
		assert.equal(HAMILTON_VAT_SPECS.vat7.tag1199, 8);
		assert.equal(HAMILTON_VAT_SPECS.vat5_105.tag1199, 9);
		assert.equal(HAMILTON_VAT_SPECS.vat7_107.tag1199, 10);
		assert.equal(HAMILTON_VAT_SPECS.vat10.tag1199, 2);
		assert.equal(HAMILTON_VAT_SPECS.vat10_110.tag1199, 4);
		assert.equal(HAMILTON_VAT_SPECS.vat20.tag1199, 1);
		assert.equal(HAMILTON_VAT_SPECS.vat20_120.tag1199, 3);
		assert.equal(HAMILTON_VAT_SPECS.vat22.tag1199, 11);
		assert.equal(HAMILTON_VAT_SPECS.vat22_122.tag1199, 12);
		assert.equal(HAMILTON_VAT_SPECS.vat12.jurisdiction, "KZ");
		assert.equal(HAMILTON_VAT_SPECS.vat12.tag1199, null);
		assert.equal(HAMILTON_VAT_SPECS.vat12.numerator, 12n);
		assert.equal(HAMILTON_VAT_SPECS.vat12.denominator, 112n);

		assert.equal(normalizeHamiltonVatRate("vat_none"), "none");
		assert.equal(normalizeHamiltonVatRate("vat_5"), "vat5");
		assert.equal(normalizeHamiltonVatRate("vat_7_107"), "vat7_107");
		assert.equal(normalizeHamiltonVatRate("vat_12"), "vat12");
		assert.equal(getVatRateSpec("vat_5").advanceRate, "vat5_105");
		assert.equal(getVatRateSpec("vat_7").advanceRate, "vat7_107");
		assert.equal(getVatRateSpec("vat_12").advanceRate, "vat12_112");
	});

	it("rejects prototype keys and unknown/non-string VAT rates without leaking Object.prototype", () => {
		const validCases: ReadonlyArray<readonly [string, CanonicalHamiltonVatRate]> = [
			["none", "none"],
			["vat_none", "none"],
			["vat0", "vat0"],
			["vat_0", "vat0"],
			["vat5", "vat5"],
			["vat_5", "vat5"],
			["vat7", "vat7"],
			["vat_7", "vat7"],
			["vat5_105", "vat5_105"],
			["vat_5_105", "vat5_105"],
			["vat7_107", "vat7_107"],
			["vat_7_107", "vat7_107"],
			["vat10", "vat10"],
			["vat_10", "vat10"],
			["vat10_110", "vat10_110"],
			["vat_10_110", "vat10_110"],
			["vat12", "vat12"],
			["vat_12", "vat12"],
			["vat12_112", "vat12_112"],
			["vat_12_112", "vat12_112"],
			["vat20", "vat20"],
			["vat_20", "vat20"],
			["vat20_120", "vat20_120"],
			["vat_20_120", "vat20_120"],
			["vat22", "vat22"],
			["vat_22", "vat22"],
			["vat22_122", "vat22_122"],
			["vat_22_122", "vat22_122"],
		];
		for (const [input, expected] of validCases) {
			assert.equal(Reflect.apply(normalizeHamiltonVatRate, undefined, [input]), expected);
		}

		const badKeys: readonly unknown[] = [
			"toString",
			"constructor",
			"__proto__",
			"hasOwnProperty",
			"valueOf",
			"",
			"vat99",
			null,
			undefined,
			123,
		];
		for (const bad of badKeys) {
			assert.equal(
				Reflect.apply(normalizeHamiltonVatRate, undefined, [bad]),
				undefined,
				`Expected undefined for untyped key ${String(bad)}`,
			);
			assert.throws(
				() => Reflect.apply(getVatRateSpec, undefined, [bad]),
				RangeError,
				`getVatRateSpec must reject ${String(bad)}`,
			);
			assert.throws(
				() => Reflect.apply(computeVatExtractionBigInt, undefined, [100_00n, bad]),
				RangeError,
				`computeVatExtractionBigInt must reject ${String(bad)}`,
			);
			assert.throws(
				() =>
					Reflect.apply(allocatePartialRefundBigInt, undefined, [
						[
							{
								lineId: "proto-check",
								vatRate: bad,
								paidTenders: {
									cashKopecks: 100n,
									cardKopecks: 0n,
									sbpKopecks: 0n,
									advanceKopecks: 0n,
									creditKopecks: 0n,
								},
								alreadyRefundedTenders: {
									cashKopecks: 0n,
									cardKopecks: 0n,
									sbpKopecks: 0n,
									advanceKopecks: 0n,
									creditKopecks: 0n,
								},
							},
						],
						50n,
					]),
				RangeError,
				`allocatePartialRefundBigInt must reject ${String(bad)}`,
			);
		}
	});

	it("handles canonical mixed clinic receipt: Art.149 implant + USN 5% brush + 20% irrigator + discount + Tag 1215 advance", () => {
		const res = splitMixedVatReceiptBigInt({
			items: [
				{
					lineId: "implant-1",
					name: "Имплантация дентальная (ст. 149 НК РФ)",
					unitPriceKopecks: 4_500_000n,
					quantity: 1n,
					vatRate: "none",
					allowCheckDiscount: true,
				},
				{
					lineId: "brush-1",
					name: "Щётка звуковая Curaprox",
					unitPriceKopecks: 149_000n,
					quantity: 1n,
					vatRate: "vat5",
					allowCheckDiscount: true,
				},
				{
					lineId: "irrigator-1",
					name: "Ирригатор стационарный",
					unitPriceKopecks: 599_000n,
					quantity: 1n,
					vatRate: "vat20",
					allowCheckDiscount: true,
				},
			],
			globalDiscountKopecks: 100_000n,
			tenders: {
				cashKopecks: 0n,
				cardKopecks: 4_148_000n,
				sbpKopecks: 0n,
				advanceKopecks: 1_000_000n,
				creditKopecks: 0n,
			},
		});

		const expectedNet = 4_500_000n + 149_000n + 599_000n - 100_000n;
		assert.equal(res.totalNetKopecks, expectedNet);
		assert.equal(res.ffd12Summary.tag10531_receiptTotalKopecks, expectedNet);
		assert.equal(res.ffd12Summary.tag1215_advanceOffsetKopecks, 1_000_000n);
		assert.equal(res.ffd12Summary.invariantDeltaKopecks, 0n);

		const medicalLine = res.lines.find((l) => l.sourceLineId === "implant-1");
		const brushLine = res.lines.find((l) => l.sourceLineId === "brush-1");
		const irrigatorLine = res.lines.find((l) => l.sourceLineId === "irrigator-1");
		assert.ok(medicalLine && brushLine && irrigatorLine);

		assert.equal(res.ffd12Summary.tag1105_withoutVatBaseKopecks, medicalLine.netKopecks);
		assert.equal(res.ffd12Summary.tag1183_withoutVatSumKopecks, medicalLine.netKopecks);
		assert.equal(medicalLine.vatAmountKopecks, 0n);

		const vat5Entry = res.ffd12Summary.tag1115_vatTotals.find((e) => e.vatRate === "vat5");
		const vat20Entry = res.ffd12Summary.tag1115_vatTotals.find((e) => e.vatRate === "vat20");
		assert.ok(vat5Entry && vat20Entry);
		assert.equal(vat5Entry.tag1199_vatRateCode, 7);
		assert.equal(vat5Entry.tag1119_taxableBaseKopecks, brushLine.netKopecks);
		assert.equal(vat5Entry.tag1120_vatAmountKopecks, brushLine.vatAmountKopecks);
		assert.equal(vat20Entry.tag1199_vatRateCode, 1);
		assert.equal(vat20Entry.tag1119_taxableBaseKopecks, irrigatorLine.netKopecks);
		assert.equal(vat20Entry.tag1120_vatAmountKopecks, irrigatorLine.vatAmountKopecks);
		assert.equal(
			res.ffd12Summary.totalVatKopecks,
			brushLine.vatAmountKopecks + irrigatorLine.vatAmountKopecks,
		);
	});

	it("preserves exact BigInt precision above Number.MAX_SAFE_INTEGER (up to 999_999_999_999_999_999n)", () => {
		const aboveMaxSafe = 9_007_199_254_740_999n;
		const hugeTotal = 999_999_999_999_999_999n;

		const split3 = allocateHamiltonWeightsBigInt(hugeTotal, [1n, 1n, 1n], {
			capToWeights: false,
		});
		assert.equal(
			mustAt(split3, 0, "split3") + mustAt(split3, 1, "split3") + mustAt(split3, 2, "split3"),
			hugeTotal,
		);

		const expectedGross =
			aboveMaxSafe * 3n + 123_456_789_012_345_677n * 2n + 99_999_999_999_999_997n * 5n;
		const expectedNet = expectedGross - 777_777_777_777_777n;
		const cashPart = 1_000_000_000_000_001n;
		const cardPart = 200_000_000_000_000_003n;
		const sbpPart = 300_000_000_000_000_005n;
		const advPart = expectedNet - cashPart - cardPart - sbpPart;

		const receipt = splitMixedVatReceiptBigInt({
			items: [
				{
					lineId: "mega-med",
					name: "Сетевой контракт клиники (ст. 149)",
					unitPriceKopecks: aboveMaxSafe,
					quantity: 3n,
					vatRate: "none",
				},
				{
					lineId: "mega-kz",
					name: "Оборудование филиала РК (НДС 12%)",
					unitPriceKopecks: 123_456_789_012_345_677n,
					quantity: 2n,
					vatRate: "vat12",
				},
				{
					lineId: "mega-usn7",
					name: "Расходники УСН 7%",
					unitPriceKopecks: 99_999_999_999_999_997n,
					quantity: 5n,
					vatRate: "vat7",
				},
			],
			globalDiscountKopecks: 777_777_777_777_777n,
			tenders: {
				cashKopecks: cashPart,
				cardKopecks: cardPart,
				sbpKopecks: sbpPart,
				advanceKopecks: advPart,
				creditKopecks: 0n,
			},
		});

		assert.equal(receipt.totalGrossKopecks, expectedGross);
		assert.equal(receipt.totalNetKopecks, expectedNet);
		assert.equal(receipt.ffd12Summary.tag10531_receiptTotalKopecks, expectedNet);
		assert.equal(receipt.ffd12Summary.invariantDeltaKopecks, 0n);

		let netSum = 0n;
		let advSum = 0n;
		for (const line of receipt.lines) {
			assert.equal(line.unitPriceKopecks * line.quantity, line.netKopecks);
			assert.equal(sumTenders(line.tenders), line.netKopecks);
			netSum += line.netKopecks;
			advSum += line.tenders.advanceKopecks;
		}
		assert.equal(netSum, expectedNet);
		assert.equal(advSum, advPart);

		const kzEntry = receipt.ffd12Summary.tag1115_vatTotals.find((e) => e.vatRate === "vat12");
		assert.ok(kzEntry);
		assert.equal(kzEntry.jurisdiction, "KZ");
		assert.equal(kzEntry.tag1199_vatRateCode, null);
		assert.ok(kzEntry.tag1120_vatAmountKopecks > 0n);
	});

	it("property-based 6G torture test: 10,000 random carts (1n..999_999_999_999n + >MAX_SAFE_INTEGER, mixed VAT, discounts, Tag 1215 advances, partial payments & chained refunds)", () => {
		const rng = createDeterministicPrng(0x20261210_54f2n);
		const CART_COUNT = 10_000;

		for (let cartIdx = 0; cartIdx < CART_COUNT; cartIdx += 1) {
			const itemCount = rng.nextInt(1, 7);
			const scaleRoll = cartIdx % 10;
			let maxPrice: bigint;
			if (scaleRoll < 2) {
				maxPrice = 99n;
			} else if (scaleRoll < 7) {
				maxPrice = 50_000_000n;
			} else if (scaleRoll < 9) {
				maxPrice = 999_999_999_999n;
			} else {
				maxPrice = 50_000_000_000_000_000n;
			}

			const items: MixedVatReceiptItemInput[] = [];
			let totalGross = 0n;
			let totalLineDisc = 0n;
			let eligibleForCheckDisc = 0n;

			for (let j = 0; j < itemCount; j += 1) {
				const unitPrice = rng.nextRange(1n, maxPrice);
				const qty = BigInt(rng.nextInt(1, 5));
				const gross = unitPrice * qty;
				const lineDiscount =
					rng.nextInt(0, 3) === 0 ? rng.nextRange(0n, gross / 3n) : 0n;
				const allowCheckDiscount = j === 0 ? true : rng.nextInt(0, 4) !== 0;
				const vatRate = mustAt(
					ALL_VAT_RATES,
					rng.nextInt(0, ALL_VAT_RATES.length - 1),
					"ALL_VAT_RATES",
				);

				totalGross += gross;
				totalLineDisc += lineDiscount;
				if (allowCheckDiscount) {
					eligibleForCheckDisc += gross - lineDiscount;
				}

				items.push({
					lineId: `c${cartIdx}-l${j}`,
					name: `Позиция ${j + 1}`,
					unitPriceKopecks: unitPrice,
					quantity: qty,
					lineDiscountKopecks: lineDiscount,
					allowCheckDiscount,
					vatRate,
				});
			}

			const globalDiscount =
				eligibleForCheckDisc > 0n && rng.nextInt(0, 1) === 1
					? rng.nextRange(0n, eligibleForCheckDisc)
					: 0n;
			const afterDiscounts = totalGross - totalLineDisc - globalDiscount;
			const loyaltyBonus =
				afterDiscounts > 0n && rng.nextInt(0, 2) === 0
					? rng.nextRange(0n, afterDiscounts / 4n)
					: 0n;
			const fullNet = afterDiscounts - loyaltyBonus;

			const usePartial = fullNet > 1n && rng.nextInt(0, 3) === 0;
			const targetTotalKop = usePartial ? rng.nextRange(1n, fullNet) : fullNet;

			const tWeights = [
				rng.nextRange(0n, 100n),
				rng.nextRange(0n, 100n),
				rng.nextRange(0n, 100n),
				rng.nextRange(0n, 100n),
				rng.nextRange(0n, 100n),
			];
			const tAlloc = allocateHamiltonWeightsBigInt(targetTotalKop, tWeights, {
				capToWeights: false,
			});
			const tenders: MixedReceiptBigIntTenders = {
				cashKopecks: mustAt(tAlloc, 0, "tAlloc"),
				cardKopecks: mustAt(tAlloc, 1, "tAlloc"),
				sbpKopecks: mustAt(tAlloc, 2, "tAlloc"),
				advanceKopecks: mustAt(tAlloc, 3, "tAlloc"),
				creditKopecks: mustAt(tAlloc, 4, "tAlloc"),
			};

			const result = splitMixedVatReceiptBigInt({
				items,
				globalDiscountKopecks: globalDiscount,
				loyaltyBonusKopecks: loyaltyBonus,
				...(usePartial ? { partialPaymentTargetKopecks: targetTotalKop } : {}),
				tenders,
			});

			let linesNetSum = 0n;
			let linesVatSum = 0n;
			let colCash = 0n;
			let colCard = 0n;
			let colSbp = 0n;
			let colAdv = 0n;
			let colCred = 0n;

			for (const line of result.lines) {
				assert.ok(line.netKopecks >= 0n);
				assert.ok(line.vatAmountKopecks >= 0n && line.vatAmountKopecks <= line.netKopecks);
				assert.equal(line.unitPriceKopecks * line.quantity, line.netKopecks);
				assert.equal(sumTenders(line.tenders), line.netKopecks);
				linesNetSum += line.netKopecks;
				linesVatSum += line.vatAmountKopecks;
				colCash += line.tenders.cashKopecks;
				colCard += line.tenders.cardKopecks;
				colSbp += line.tenders.sbpKopecks;
				colAdv += line.tenders.advanceKopecks;
				colCred += line.tenders.creditKopecks;
			}

			assert.equal(linesNetSum, targetTotalKop, `Cart ${cartIdx} net sum mismatch`);
			assert.equal(result.totalNetKopecks, targetTotalKop);
			assert.equal(result.ffd12Summary.tag10531_receiptTotalKopecks, targetTotalKop);
			assert.equal(result.ffd12Summary.invariantDeltaKopecks, 0n);

			assert.equal(colCash, tenders.cashKopecks);
			assert.equal(colCard, tenders.cardKopecks);
			assert.equal(colSbp, tenders.sbpKopecks);
			assert.equal(colAdv, tenders.advanceKopecks);
			assert.equal(colCred, tenders.creditKopecks);
			assert.equal(result.ffd12Summary.tag1215_advanceOffsetKopecks, tenders.advanceKopecks);

			const taxableSum = result.ffd12Summary.tag1115_vatTotals.reduce(
				(acc, e) => acc + e.tag1119_taxableBaseKopecks,
				0n,
			);
			const summaryVatSum = result.ffd12Summary.tag1115_vatTotals.reduce(
				(acc, e) => acc + e.tag1120_vatAmountKopecks,
				0n,
			);
			assert.equal(
				result.ffd12Summary.tag1105_withoutVatBaseKopecks +
					result.ffd12Summary.tag1104_vat0BaseKopecks +
					taxableSum,
				targetTotalKop,
			);
			assert.equal(
				result.ffd12Summary.tag1105_withoutVatBaseKopecks,
				result.ffd12Summary.tag1183_withoutVatSumKopecks,
			);
			assert.equal(summaryVatSum, linesVatSum);
			assert.equal(result.totalVatKopecks, linesVatSum);

			if (cartIdx % 10 === 0 && targetTotalKop > 0n) {
				let states: RefundableLineStateBigInt[] = result.lines.map((l) => ({
					lineId: l.lineId,
					vatRate: l.vatRate,
					paidTenders: l.tenders,
					alreadyRefundedTenders: {
						cashKopecks: 0n,
						cardKopecks: 0n,
						sbpKopecks: 0n,
						advanceKopecks: 0n,
						creditKopecks: 0n,
					},
				}));
				let leftToRefund = targetTotalKop;
				let cumulativeRefunded = 0n;

				for (let step = 0; step < 3 && leftToRefund > 0n; step += 1) {
					const stepAmount =
						step === 2 ? leftToRefund : rng.nextRange(1n, leftToRefund);
					const ref = allocatePartialRefundBigInt(states, stepAmount);
					assert.equal(ref.totalRefundKopecks, stepAmount);
					assert.equal(sumTenders(ref.totalRefundTenders), stepAmount);

					cumulativeRefunded += ref.totalRefundKopecks;
					leftToRefund -= stepAmount;

					states = states.map((st, idx) => {
						const rLine = mustAt(ref.lines, idx, "ref.lines");
						assert.ok(rLine.remainingAfterRefundTenders.cashKopecks >= 0n);
						assert.ok(rLine.remainingAfterRefundTenders.cardKopecks >= 0n);
						assert.ok(rLine.remainingAfterRefundTenders.sbpKopecks >= 0n);
						assert.ok(rLine.remainingAfterRefundTenders.advanceKopecks >= 0n);
						assert.ok(rLine.remainingAfterRefundTenders.creditKopecks >= 0n);
						return {
							lineId: st.lineId,
							vatRate: st.vatRate,
							paidTenders: st.paidTenders,
							alreadyRefundedTenders: {
								cashKopecks:
									st.alreadyRefundedTenders.cashKopecks +
									rLine.refundTenders.cashKopecks,
								cardKopecks:
									st.alreadyRefundedTenders.cardKopecks +
									rLine.refundTenders.cardKopecks,
								sbpKopecks:
									st.alreadyRefundedTenders.sbpKopecks +
									rLine.refundTenders.sbpKopecks,
								advanceKopecks:
									st.alreadyRefundedTenders.advanceKopecks +
									rLine.refundTenders.advanceKopecks,
								creditKopecks:
									st.alreadyRefundedTenders.creditKopecks +
									rLine.refundTenders.creditKopecks,
							},
						};
					});
				}
				assert.equal(cumulativeRefunded, targetTotalKop);
				for (const st of states) {
					assert.equal(st.alreadyRefundedTenders.cashKopecks, st.paidTenders.cashKopecks);
					assert.equal(st.alreadyRefundedTenders.cardKopecks, st.paidTenders.cardKopecks);
					assert.equal(st.alreadyRefundedTenders.sbpKopecks, st.paidTenders.sbpKopecks);
					assert.equal(
						st.alreadyRefundedTenders.advanceKopecks,
						st.paidTenders.advanceKopecks,
					);
					assert.equal(
						st.alreadyRefundedTenders.creditKopecks,
						st.paidTenders.creditKopecks,
					);
				}
			}
		}
	});

	it("validates standalone allocateDiscountBigInt, allocatePartialPaymentBigInt, allocateAdvanceOffsetTag1215BigInt, and negative boundary rejections", () => {
		const disc = allocateDiscountBigInt(
			[
				{ lineId: "a", grossKopecks: 100n, allowCheckDiscount: true },
				{ lineId: "b", grossKopecks: 100n, allowCheckDiscount: true },
				{ lineId: "c", grossKopecks: 100n, allowCheckDiscount: false },
			],
			101n,
		);
		assert.equal(mustAt(disc.lines, 0, "disc.lines").checkDiscountKopecks, 51n);
		assert.equal(mustAt(disc.lines, 1, "disc.lines").checkDiscountKopecks, 50n);
		assert.equal(mustAt(disc.lines, 2, "disc.lines").checkDiscountKopecks, 0n);
		assert.equal(disc.totalNetKopecks, 199n);

		const partial = allocatePartialPaymentBigInt(
			[
				{ lineId: "p1", netKopecks: 10_000n, vatRate: "none" },
				{ lineId: "p2", netKopecks: 10_000n, vatRate: "vat5" },
				{ lineId: "p3", netKopecks: 10_000n, vatRate: "vat7" },
			],
			10_000n,
		);
		assert.equal(partial.totalAllocatedKopecks, 10_000n);
		assert.equal(partial.totalRemainingKopecks, 20_000n);
		assert.equal(mustAt(partial.lines, 0, "partial.lines").allocatedPaymentKopecks, 3_334n);
		assert.equal(mustAt(partial.lines, 1, "partial.lines").allocatedPaymentKopecks, 3_333n);
		assert.equal(mustAt(partial.lines, 2, "partial.lines").allocatedPaymentKopecks, 3_333n);

		const adv = allocateAdvanceOffsetTag1215BigInt(
			[
				{ lineId: "m1", netKopecks: 20_000n, vatRate: "none" },
				{ lineId: "g1", netKopecks: 10_500n, vatRate: "vat5" },
				{ lineId: "g2", netKopecks: 10_700n, vatRate: "vat7" },
			],
			20_600n,
		);
		assert.equal(adv.tag1215_totalAdvanceOffsetKopecks, 20_600n);
		assert.equal(adv.totalPayableNowKopecks, 20_600n);
		assert.equal(mustAt(adv.lines, 0, "adv.lines").advanceVatRate, "none");
		assert.equal(mustAt(adv.lines, 0, "adv.lines").advanceVatKopecks, 0n);
		assert.equal(mustAt(adv.lines, 1, "adv.lines").advanceVatRate, "vat5_105");
		assert.equal(mustAt(adv.lines, 2, "adv.lines").advanceVatRate, "vat7_107");

		assert.equal(computeVatExtractionBigInt(100n, "vat5", "floor"), 4n);
		assert.equal(computeVatExtractionBigInt(100n, "vat5", "half_up"), 5n);
		assert.equal(roundHalfUpBigIntExact(-5n, 2n), -3n);
		assert.equal(roundHalfUpBigIntExact(5n, 2n), 3n);

		assert.throws(() => allocateHamiltonWeightsBigInt(-1n, [10n]), RangeError);
		assert.throws(() => allocateHamiltonWeightsBigInt(11n, [10n], { capToWeights: true }), RangeError);
		assert.throws(() => computeVatExtractionBigInt(-1n, "vat20"), RangeError);
		assert.throws(
			() =>
				allocateBigIntTenderMatrix([100n], {
					cashKopecks: 99n,
					cardKopecks: 0n,
					sbpKopecks: 0n,
					advanceKopecks: 0n,
					creditKopecks: 0n,
				}),
			RangeError,
		);
		assert.throws(
			() =>
				allocatePartialRefundBigInt(
					[
						{
							lineId: "x",
							vatRate: "none",
							paidTenders: {
								cashKopecks: 100n,
								cardKopecks: 0n,
								sbpKopecks: 0n,
								advanceKopecks: 0n,
								creditKopecks: 0n,
							},
							alreadyRefundedTenders: {
								cashKopecks: 80n,
								cardKopecks: 0n,
								sbpKopecks: 0n,
								advanceKopecks: 0n,
								creditKopecks: 0n,
							},
						},
					],
					21n,
				),
			RangeError,
		);
	});
});
