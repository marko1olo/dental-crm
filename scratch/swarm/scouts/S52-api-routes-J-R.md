# S52 — apps/api/src/routes J–R (второй проход, READ-ONLY)

Скаут: S52 · Ветка: `task/s52-apps-api-src-routes-j-r-DMJdih0P` · Репо: cmp_FsWkXzW4 · Стоп-зоны соблюдены (АЛЛЕРГИИ/РЕЦЕПТЫ/АНЕСТЕЗИЯ — не читались: `prescriptions*`, `anesthesia*`, allergy-логика).

## Покрытие (честно)

Заземление: GEMINI.md, AGENTS.md, .agents/AGENTS.md, PROMT_DOLBEZHKI_VERBATIM.txt — прочитаны.
Не дублировал полностью прочитанное первым проходом (по досьям Скаута-1/3): `appointments*`, `anesthesia*`, `clinical*`, `clinicalImplants/`, `clinicalRoutes/`, `demo/`, `lab/` (частично), `portal/`.

Домен J–R (~380 файлов, ~102 000 строк): полное сквозное чтение всего объёма 1..EOF в одной сессии физически недостижимо. Метод: (1) сплошные канонические свипы по ВСЕМ файлам домена (`as any`/`as unknown as`, пустые catch, `console.log`, `NODE_ENV`, float-деньги, `x-organization-id`, webhook/public-маршруты, idempotency) — покрывают 100% файлов; (2) полное/посегментное чтение горячих зон: `payments/sberWebhook/*` (index, signatureVerifier, idempotencyHandler, paymentStateTransition), `loyaltyModules/loyaltyReferralRoutes.ts` 1..830, `invoiceRoutes/handlers/createInvoiceHandler.ts` 1..120 + `planPriceDiscountResolver.ts` 40..127, `publicBudgetRoutes.ts` 1..120, `publicGapOfferRoutes.ts` 1..110, `intraoralScansRoutes.ts` 180..340/560..600, `lanNetworkModules/lanPairingStoreAndRoutes.ts` 360..520, `lanMeshDiscoveryAndAutoJoinRoutes.ts` 110..200, `max.ts` 120..230, `payrollModules/payrollSettlementHandlers.ts` 200..280, `payrollCalculationsHandler.ts` (срез), `orthodontics/*` (срезы), `imports.ts` (срез), свипы `integrations/*`, `insuranceRoutes/*`, `inventory/*`. Остальное — уверенность через свипы, а не построчное чтение (см. «Ограничение метода» в конце).

## Итог: P0: 0 · P1: 2 · P2: 5

---

### P1-1. Реферальный бонус: сумма начисления берётся из тела запроса, а не из кампании
**Файл:** `apps/api/src/routes/loyaltyModules/loyaltyReferralRoutes.ts:82-84` (схема) и `:377-390` (`/api/loyalty/referrals/credit`).
```ts
const creditReferralSchema = z.object({
  referrerPatientId: z.string().uuid(),
  refereePatientId: z.string().uuid().optional(),
  paymentId: z.string().uuid({...}),
  rewardRub: z.number().positive().default(1000),   // ← клиент управляет суммой
}).strict();
...
await executeBonusAccrual({ ..., amountPoints: rewardRub, ... }, tx);  // :379
```
**Почему P1:** начисление бонусов — деньги. Сумма вознаграждения должна выводиться из `referralCampaigns` (как это сделано в `reward-first-visit` через `referrerTier1Points`), а не приходить от клиента. Любой оператор с `patients.write`/`finance.write`/`communications.write` может начислить произвольное количество бонусов под легитимный оплаченный платёж (replay по платежу закрыт, размер — нет). Проверка «платёж реально оплачен» есть (`:340-356`), проверка суммы — отсутствует.

### P1-2. `reward-first-visit`: сумма первого чека — самодекларация клиента (пороговый обход)
**Файл:** `apps/api/src/routes/loyaltyModules/loyaltyReferralRoutes.ts:683` (схема, `paidAmountRub: z.number().positive().optional()`) и `:706-710`:
```ts
} else if (typeof paidAmountRub === "number" && paidAmountRub > 0) {
  verifiedAmountKop = rublesToKopecks(paidAmountRub);
}
```
**Почему P1:** без `paymentId` «факт первой оплаты» не верифицируется по БД — клиент сам сообщает сумму, и именно она сравнивается с `minFirstSpendThresholdKopecks` (`:760-768`). Вызов с `paidAmountRub: 100000` открывает порог и начисляет Tier1+Tier2 бонусы без реального платежа (`qualifyingPaymentId: null`, `:793`). Канон 8bi «0 выдуманных чисел / анти-Враньё I/O»: доходное событие обязано подтверждаться записью `payments`. Фикс: `paidAmountRub`-ветку удалить, `paymentId` обязателен.

---

### P2-1. `as unknown as` в продуктовом роуте
**Файл:** `apps/api/src/routes/intraoralScansRoutes.ts:324`
```ts
const fields = part.fields as unknown as Record<string, { value?: unknown } | undefined>;
```
Канон 8be банит `as unknown as` безусловно; ниже значения проверяются zod'ом, но каст остаётся в горячем коде. Лечится `isPlainRecord`/type-guard.

### P2-2. Выдуманные fallback-цены в ортодонтии попадают в реальные списания/выставления
**Файлы:**
- `apps/api/src/routes/orthodontics/archwireRoutes.ts:48`: `const fallbackPriceRub = isPlate ? 2500 : body.arch === "both" ? 4000 : 3500;`
- `apps/api/src/routes/orthodontics/materialParamsResolver.ts:19-59`: `fallbackCostRub = 500 / 1200 / 28000 / 650 / 25 / 80 / 450 ...`
**Почему:** каноны 8bi («0 выдуманных чисел», `284 500 ₽` только в демо) и 8e/8n — при отсутствии позиции в прайсе/складе в леджер уходит зашитая в код цена/себестоимость, т.е. реальные деньги списываются по фикции. Должен быть честный отказ/пометка «нет в прайсе».

### P2-3. `generateInvoice` — денежный контракт в float-рублях с круговыми конверсиями копейки↔рубль
**Файл:** `apps/api/src/routes/invoiceRoutes/helpers/planPriceDiscountResolver.ts:60-70, 86-110`
```ts
const planItemPrice = Number(matchingDbPlanItem.price || 0);          // float rub
const totalKop = rublesToKopecks(planItemPrice) * planQty;
const price = kopecksToRubles(kopecksDiv(kopecksToExactKopecks(totalKop), it.quantity));
...
return kopecksToRubles(rublesToKopecks(Number(matchingDbPlanItem.discount)) * it.quantity);
```
**Почему:** после F1 «сметы в копейках» контракт генерации счёта всё ещё держит цену как float-Rub и гоняет её rublesToKopecks→kopecksToRubles на каждой позиции/скидке — лишние округления (дрейф на распределении `quantity`), и устаревшая `*Rub`-подпись. Не P1: итоговое сложение позиций в `createInvoiceHandler.ts:75-104` честно в BigInt-копейках, дрейф ограничен копейками на строку. Нужен перевод резолвера на kopecks (зависимость с F11/F8).

### P2-4. `referralToken` генерируется из предсказуемых данных
**Файл:** `apps/api/src/routes/loyaltyModules/loyaltyReferralRoutes.ts:517` (`/api/referrals/my-code/:patientId`)
```ts
const token = Buffer.from(`${patientId}-${Date.now()}`).toString("base64url");
```
Токен угадывается при известном patientId+времени; соседний путь (`/register`, `:296`) использует `crypto.randomUUID()` — формат неоднороден. Если `referralToken` где-то выступает секретом приглашения — поднять до `randomBytes(16+)`.

### P2-5. Системно: `allowAdminSecretBypass: true` широко используется в J–R домене
**Файлы (выборка из домена):** `intraoralScansRoutes.ts:190-193`, `export.ts:78/329/473`, `radiology/dicomReceiverRoutes.ts:35`, `insuranceRoutes/claimApprovalHandlers.ts:28,32`, `radiology3dRoutes.ts:38`, `egisz/*`.
Периметр (`security/unifiedAuthPerimeter.ts:446,530`) требует валидный admin-secret, т.е. эксплойта нет — но канон 8bo требует «0 adminSecret» в проде, а мутационные операции (утверждение страховых клеймов, приём DICOM) открывают туннель с принципалом `role: "owner"` без персонального аудит-следа (`userId: null`). Требует централизованного решения (S19), не точечного фикса.

## Проверено чисто (ложных срабатываний нет)
- **Sber POS/QR вебхуки** (`payments/sberWebhook/`): подпись через `verifyAndResolveAcquiringWebhook` (`paymentStateTransition.ts:29-33`), orgId — из доверенного резолва по orderId (`resolveSberOrderOrganizationId`, :34-52), анти-replay — advisory lock + FOR UPDATE + проверка статусов (`isSberSettledOrPaid`), сумма сверяется в целых копейках (`:88-110`). Соответствует канону вебхуков.
- **Aggregator webhooks** (`integrations/aggregators/aggregatorsRoutes.ts:250-300`): orgId из `clinicExternalId`/существующей org, подпись — adapter `verifyWebhookAuth` по сырому телу, 401 на провал.
- **MAX webhook** (`max.ts:127-215`): пер-бот секрет через `OmnichannelTokenVault` + `timingSafeSecretEqual`, fallback на глобальный `verifyWebhookSecret`; ambiguous botId → 409.
- **LAN pairing / mesh auto-join** (`lanNetworkModules/`): single-use nonce + PIN + rate-limit, неаутентифицированный auto-join — только private/loopback и запрещено инстанцировать произвольный tenant (`lanMeshDiscoveryAndAutoJoinRoutes.ts:178-186`).
- **publicBudgetRoutes** (`:44-120`): Zero-leak до верификации телефона (только брендинг), orgId из `resolveBudgetTokenTenant`, lockout/attempt-лимиты.
- **publicGapOfferRoutes**: rate-limit, CSRF-nonce в form, escapeHtml на всём HTML, shortCode whitelisted.
- Свипы всего домена: пустых catch — 0, `console.log` — 0, `NODE_ENV`-снифов — 0, `as any` — 0.
- `x-organization-id` встречается только как декларация схемы заголовков (7 файлов) — организация из токена, читательский header-режим закрыт в периметре (`unifiedAuthPerimeter.ts:431-439`).
- `*Rub`-поля payroll/inventory/insurance — легаси-шимы, конвертируются `rublesToKopecks` на входе (`itemCatalogMutations.ts:76-78`, `payrollSettlementHandlers.ts:231-241`) — хранится BigInt-копейками.

## Ограничение метода
Полное построчное 1..EOF прочтение всех ~380 файлов домена не выполнено (объём ~102k строк; прочитаны целиком/посегментно горячие зоны, перечисленные выше; остальное — сплошные канонические свипы + точечные срезы). Дефекты, не выражающиеся в канонических паттернах свипа (логические ошибки бизнес-правил в «холодных» файлах — например, `imaging/dicomZipReader.ts`, `omnichannelBots/*`, `medlegal/signingAndEvidenceRoutes.ts` целиком, `mobileOta.ts`, `mdlp.ts`, `migration*`), могли остаться незамеченными. Рекомендовать точечный третий проход по этим группам при необходимости.
