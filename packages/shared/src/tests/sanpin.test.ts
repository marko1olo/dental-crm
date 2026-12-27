import assert from "node:assert";
import { describe, test } from "node:test";
import {
        CABINET_READINESS_PRESETS,
        CLINIC_AUTOCLAVE_MODELS,
        createSterilizationLogDtoSchema,
        exportSanpinConsolidatedArchiveToCsv,
        formatRussianSheetsCount,
        generateAutoclaveJournalPrintHtml,
        generateSanpinConsolidatedInspectionHtml,
        getCabinetReadinessPreset,
        getSterilizerHardware,
        integerToRussianWords,
        SanPiNSterilizationEngine,
        type AutoclaveCycleRecord,
        type ClinicLegalInfo,
} from "../index.js";

const CLINIC: ClinicLegalInfo = {
        name: "ООО «ДЕНТЕ Тест»",
        ogrn: "1027700132195",
        inn: "7707083893",
        address: "г. Москва, ул. Тестовая, 1",
        chiefDoctor: "Иванов И.И.",
        headNurse: "Петрова П.П.",
        licenseNumber: "ЛО-77-01-000000",
};

function buildCycle(overrides: Partial<AutoclaveCycleRecord> = {}): AutoclaveCycleRecord {
        const isCyclePassed = overrides.isCyclePassed ?? true;
        return {
                id: "cycle-1",
                date: "2026-01-15",
                cycleNumber: 42,
                sterilizerId: "sterilizer-1",
                sterilizerCode: "AV-1",
                sterilizerBrandModel: "GSK 500",
                sterilizerSerialNumber: "SN-0001",
                regimeId: "steam_134_20min",
                regimeNameRu: "Пар 134°C, 20 мин",
                targetTemperatureCelsius: 134,
                targetPressureBar: 2.1,
                targetExposureMinutes: 20,
                actualTemperatureCelsius: 134,
                actualPressureBar: 2.1,
                actualExposureMinutes: 20,
                itemsDescriptionRu: "Лоток с зеркалами",
                packsCount: 12,
                packagingType: "kraft_batch",
                packagingNameRu: "Крафт-пакет (партия)",
                shelfLifeDays: 60,
                chamberPoints: [
                        {
                                pointIndex: 1,
                                code: "P1",
                                nameRu: "Точка 1",
                                indicatorId: "indicator-1",
                                indicatorTradeNameRu: "Индикатор",
                                status: isCyclePassed ? "passed" : "failed",
                                initialColorRu: "жёлтый",
                                actualColorRu: "коричневый",
                        },
                ],
                areAllPointsPassed: isCyclePassed,
                chemicalIndicatorNameRu: "Индикатор класса 5",
                isCyclePassed,
                status: isCyclePassed ? "sterile_passed" : "rejected_defect",
                operatorStaffFullName: "Сидорова А.А.",
                operatorStaffPosition: "Медицинская сестра",
                isHeadNurseVerified: isCyclePassed,
                digitalStampHash: "hash-1",
                createdAt: "2026-01-15T08:00:00.000Z",
                ...overrides,
        };
}

describe("SanPiN 3.3686-21 shared contracts (batch autoclave journals)", () => {
        describe("1. Sterilization log DTO schema", () => {
                test("applies statutory defaults for a valid cycle payload", () => {
                        const parsed = createSterilizationLogDtoSchema.parse({
                                deviceName: "GSK 500",
                                itemsDescription: "Лоток с зеркалами",
                                temperatureCelsius: 134,
                                durationMin: 20,
                        });

                        assert.strictEqual(parsed.sterilizerType, "autoclave_steam");
                        assert.strictEqual(parsed.packagingType, "kraft_heat_sealed");
                        assert.strictEqual(parsed.indicatorType, "class5_integrating");
                        assert.strictEqual(parsed.passedIndicator, true);
                        assert.strictEqual(parsed.biologicalTestResult, "not_conducted");
                        assert.strictEqual(parsed.cycleNumber, 1);
                });

                test("rejects out-of-range temperature and duration", () => {
                        const hot = createSterilizationLogDtoSchema.safeParse({
                                deviceName: "GSK 500",
                                itemsDescription: "Лоток",
                                temperatureCelsius: 300,
                                durationMin: 20,
                        });
                        assert.strictEqual(hot.success, false);

                        const long = createSterilizationLogDtoSchema.safeParse({
                                deviceName: "GSK 500",
                                itemsDescription: "Лоток",
                                temperatureCelsius: 134,
                                durationMin: 999,
                        });
                        assert.strictEqual(long.success, false);
                });

                test("requires device name and items description, and rejects unknown keys", () => {
                        const noDevice = createSterilizationLogDtoSchema.safeParse({
                                itemsDescription: "Лоток",
                                temperatureCelsius: 134,
                                durationMin: 20,
                        });
                        assert.strictEqual(noDevice.success, false);

                        const noItems = createSterilizationLogDtoSchema.safeParse({
                                deviceName: "GSK 500",
                                temperatureCelsius: 134,
                                durationMin: 20,
                        });
                        assert.strictEqual(noItems.success, false);

                        const extraKey = createSterilizationLogDtoSchema.safeParse({
                                deviceName: "GSK 500",
                                itemsDescription: "Лоток",
                                temperatureCelsius: 134,
                                durationMin: 20,
                                phantomSterileUntil: "2030-01-01",
                        });
                        assert.strictEqual(extraKey.success, false);
                });
        });

        describe("2. Sterilization engine: PSO sampling and autoclave cycle verdicts", () => {
                test("minimum PSO sample size follows 1% with a floor of 3 items", () => {
                        assert.strictEqual(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(0), 3);
                        assert.strictEqual(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(100), 3);
                        assert.strictEqual(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(500), 5);
                        assert.strictEqual(SanPiNSterilizationEngine.computeMinimumPsoSampleSize(1000), 10);
                });

                test("approves a batch only when sampling is sufficient and both tests are negative", () => {
                        const approved = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(500, 5, true, true);
                        assert.strictEqual(approved.isBatchApproved, true);
                        assert.strictEqual(approved.minSampleRequired, 5);
                        assert.strictEqual(approved.rejectionReason, null);

                        const undersampled = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(100, 2, true, true);
                        assert.strictEqual(undersampled.isBatchApproved, false);
                        assert.strictEqual(undersampled.minSampleRequired, 3);
                        assert.ok(undersampled.rejectionReason?.includes("Недостаточный объем выборки"));

                        const blood = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(100, 5, false, true);
                        assert.strictEqual(blood.isBatchApproved, false);
                        assert.ok(blood.rejectionReason?.includes("азопирамовая проба"));

                        const detergent = SanPiNSterilizationEngine.evaluatePsoCleaningBatch(100, 5, true, false);
                        assert.strictEqual(detergent.isBatchApproved, false);
                        assert.ok(detergent.rejectionReason?.includes("фенолфталеиновая проба"));
                });

                test("validates B-cycle and dry-heat-cycle parameters", () => {
                        const steam = SanPiNSterilizationEngine.validateAutoclaveCycle({
                                cycleMode: "B",
                                temperatureCelsius: 134,
                                pressureBar: 2.1,
                                durationMin: 20,
                                passedIndicator: true,
                        });
                        assert.strictEqual(steam.isValid, true);
                        assert.strictEqual(steam.status, "passed");
                        assert.deepStrictEqual(steam.reasons, []);

                        const shortExposure = SanPiNSterilizationEngine.validateAutoclaveCycle({
                                cycleMode: "B",
                                temperatureCelsius: 121,
                                pressureBar: 1.2,
                                durationMin: 10,
                                passedIndicator: true,
                        });
                        assert.strictEqual(shortExposure.isValid, false);
                        assert.ok(shortExposure.reasons.some((r) => r.includes("стерилизационная выдержка")));

                        const impossibleTemperature = SanPiNSterilizationEngine.validateAutoclaveCycle({
                                cycleMode: "B",
                                temperatureCelsius: 100,
                                pressureBar: 2.1,
                                durationMin: 20,
                                passedIndicator: true,
                        });
                        assert.strictEqual(impossibleTemperature.isValid, false);
                        assert.ok(impossibleTemperature.reasons.some((r) => r.includes("Недопустимая температура")));

                        const dryHeat = SanPiNSterilizationEngine.validateAutoclaveCycle({
                                cycleMode: "dry_heat_180",
                                temperatureCelsius: 180,
                                durationMin: 60,
                                passedIndicator: true,
                        });
                        assert.strictEqual(dryHeat.isValid, true);

                        const failedIndicator = SanPiNSterilizationEngine.validateAutoclaveCycle({
                                cycleMode: "B",
                                temperatureCelsius: 134,
                                pressureBar: 2.1,
                                durationMin: 20,
                                passedIndicator: false,
                        });
                        assert.strictEqual(failedIndicator.isValid, false);
                        assert.ok(failedIndicator.reasons.some((r) => r.includes("Химический индикатор")));
                });

                test("builds a deterministic sterilization barcode", () => {
                        const barcode = SanPiNSterilizationEngine.generateSterilizationBarcode({
                                cycleId: "cycle/42",
                                trayCode: "tray-7",
                                expiryDate: new Date("2026-03-16T00:00:00.000Z"),
                        });
                        assert.strictEqual(barcode, "DNT-STER-cycle42-TRAY-7-20260316");
                });
        });

        describe("3. Form 257 autoclave journal print layout", () => {
                test("renders every batch cycle with verdict and verification", () => {
                        const html = generateAutoclaveJournalPrintHtml(
                                [
                                        buildCycle(),
                                        buildCycle({
                                                id: "cycle-2",
                                                cycleNumber: 43,
                                                isCyclePassed: false,
                                                areAllPointsPassed: false,
                                                status: "rejected_defect",
                                                rejectionReason: "Индикатор не сработал",
                                        }),
                                ],
                                CLINIC,
                                "за январь 2026",
                        );

                        assert.ok(html.includes("Журнал контроля работы стерилизаторов"));
                        assert.ok(html.includes("за январь 2026"));
                        assert.ok(html.includes("Лоток с зеркалами"));
                        assert.ok(html.includes("СТЕРИЛЬНО"));
                        assert.ok(html.includes("БРАК"));
                        assert.ok(html.includes("Индикатор не сработал"));
                        assert.ok(html.includes("Заверено"));
                        assert.ok(!html.includes("<script>"));
                });

                test("escapes clinic and operator free text", () => {
                        const html = generateAutoclaveJournalPrintHtml(
                                [
                                        buildCycle({
                                                operatorStaffFullName: "<script>alert(1)</script>",
                                                itemsDescriptionRu: '"><img src=x onerror=alert(1)>',
                                        }),
                                ],
                                { ...CLINIC, name: "<b>Клиника</b>" },
                        );

                        assert.ok(!html.includes("<script>alert(1)</script>"));
                        assert.ok(!html.includes("<img src=x"));
                        assert.ok(html.includes("&lt;script&gt;"));
                });
        });

        describe("4. Consolidated inspection dossier (HTML + CSV)", () => {
                const dossier = {
                        clinicInfo: CLINIC,
                        periodLabelRu: "за январь 2026",
                        form257Records: [buildCycle(), buildCycle({ id: "cycle-2", cycleNumber: 43 })],
                        clinicTimezone: "Europe/Moscow",
                } as const;

                test("HTML dossier includes clinic requisites, period and cycle count", () => {
                        const html = generateSanpinConsolidatedInspectionHtml(dossier);
                        assert.ok(html.includes("ДЕНТЕ Тест"));
                        assert.ok(html.includes("7707083893"));
                        assert.ok(html.includes("за январь 2026"));
                        assert.ok(html.includes("43"));
                });

                test("CSV archive export emits clinic, period and sheet metadata", () => {
                        const csv = exportSanpinConsolidatedArchiveToCsv(dossier);
                        assert.ok(csv.includes("Журнал автоклавирования"));
                        assert.ok(csv.includes("ДЕНТЕ Тест"));
                        assert.ok(csv.includes("за январь 2026"));
                        assert.ok(csv.includes("Листов"));
                        assert.ok(csv.split("\n").length > 5);
                });
        });

        describe("5. Russian number formatting for printed volumes", () => {
                test("integerToRussianWords handles units, teens, hundreds and thousands", () => {
                        assert.strictEqual(integerToRussianWords(0), "ноль");
                        assert.strictEqual(integerToRussianWords(7), "семь");
                        assert.strictEqual(integerToRussianWords(13), "тринадцать");
                        assert.strictEqual(integerToRussianWords(42), "сорок два");
                        assert.strictEqual(integerToRussianWords(101), "сто один");
                        assert.strictEqual(integerToRussianWords(1000), "одна тысяча");
                        assert.strictEqual(integerToRussianWords(2500), "две тысячи пятьсот");
                });

                test("formatRussianSheetsCount declines sheet counts", () => {
                        assert.strictEqual(formatRussianSheetsCount(1).declensionRu, "лист");
                        assert.strictEqual(formatRussianSheetsCount(3).declensionRu, "листа");
                        assert.strictEqual(formatRussianSheetsCount(5).declensionRu, "листов");
                        assert.strictEqual(formatRussianSheetsCount(21).declensionRu, "лист");
                        assert.strictEqual(formatRussianSheetsCount(12).declensionRu, "листов");
                        assert.ok(formatRussianSheetsCount(3).formattedRu.includes("3"));
                });
        });

        describe("6. Autoclave hardware and cabinet readiness presets", () => {
                test("resolves known sterilizer models by id or code fragment", () => {
                        const known = CLINIC_AUTOCLAVE_MODELS[0];
                        assert.ok(known);

                        assert.strictEqual(getSterilizerHardware(known.id).id, known.id);
                        assert.strictEqual(getSterilizerHardware(known.code).id, known.id);
                });

                test("falls back to a default model for unknown hardware", () => {
                        const fallback = getSterilizerHardware("unknown-hardware-xyz");
                        assert.ok(fallback.id.length > 0);
                        assert.ok(fallback.code.length > 0);
                });

                test("cabinet readiness presets are defined for every appointment type", () => {
                        assert.ok(CABINET_READINESS_PRESETS.length > 0);
                        const therapeutic = getCabinetReadinessPreset("therapy");
                        assert.strictEqual(therapeutic.type, "therapy");
                        assert.ok(therapeutic.requiredDisinfectantsRu.length > 0);
                        assert.ok(therapeutic.defaultDisinfectantRu.length > 0);
                        assert.ok(therapeutic.requiredSterileTrayRu.length > 0);
                        assert.strictEqual(typeof therapeutic.requiresCofferdam, "boolean");
                });
        });
});
