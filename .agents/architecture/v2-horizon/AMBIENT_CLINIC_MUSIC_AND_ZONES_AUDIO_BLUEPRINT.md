# 🎵 ФОНОВАЯ МУЗЫКА КЛИНИКИ И УМНОЕ АУДИО ПО ЗОНАМ (`AMBIENT CLINIC MUSIC`, `MA-1..MA-3`)

> **⚠️ Частично устарел (`2027-01-01`, `HEAD = 0d63a15986`, `B449` `c2bdaaacda`):** по решению 2FP удалены **`14` мёртвых файлов** `ambientMusic*` / `treatmentPlanCopilot*` (включая `ambientMusicRoutes.ts` и `ambientAudioEngine.ts`); в `apps/api/src` и `apps/web/src` **`0` совпадений по `ambientMusic`**. Живой `ambientAudioDuckingBus` сохранён для приглушения сигнала холла. Реализация `MA-1..MA-3` ниже — историческая спецификация до отдельного возврата в работу.
>
> **Статус документа:** Мастер-чертёж аудио-подсистемы клиники (`MA-1..MA-3`, **архивный горизонт v3**, слот `DDL 0374` резерв; проверено `2026-12-30`, `HEAD = 1c6a43eca6`).
> **Идея Создателя (`07.12.2026`):** Встроить приятную фоновую музыку для ресепшена, зоны ожидания (ТВ холла) и кабинетов — на базе **юридически чистой Royalty-Free / Google Lyria (AI) коллекции** + удобного импорта/подготовки локальных MP3 Создателя и клиник, с бесшовным управлением по зонам и без раздувания `.apk` и памяти слабых ПК (`4 ГБ ОЗУ / HDD`).
> **Статус `Lyria Realtime` (`2026-12-26`, решение владельца):** **Отложено / снято с активного приоритета** — генератор `Lyria` не строим, фокус роя на `Google Decisions API`, связке всех ключей и `cloud-relay`. Вернёмся только при явном запросе.
> **Связанные SSOT-документы:**
> - [00_MASTER_EXECUTION_ORDER.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — линейный слот DDL **`0374 AMBIENT-MUSIC-01`** (`MA-3`, вместе с `H-19`; `0346` занят `H-54` ✅, все таблицы `FORCE RLS`);
> - [GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/GLOBAL_I18N_L10N_AND_MULTI_JURISDICTION_EXPANSION_BLUEPRINT.md) — нейтральные названия и адаптация под требования публичного исполнения разных стран (`РАО/ВОИС` в РФ, `GEMA/PRS/ASCAP` в ЕС/США);
> - [DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/_archive/DENTAL_HARDWARE_IMAGING_BRIDGES_AND_ZERO_IT_DEPLOYMENT_BLUEPRINT.md) — `workstation_profiles` (`lounge_display`, `second_monitor`) и `0`-IT локальное развёртывание (архив).

---

## §0. Факт-аудит кодовой базы (Что уже готово, а чего нет)

Проверка репозитория (`07.12.2026`) показала **0** аудиофайлов (`.mp3/.ogg/.opus/.wav/.m4a`), но **5 готовых инженерных опор**:

| Узел системы | Живой файл в репозитории (`[ФАЙЛ:СТРОКА]`) | Что уже работает | Что нужно построить в `MA-1..MA-3` |
|---|---|---|---|
| **ТВ-табло зоны ожидания (`lounge_display`)** | [WaitingLoungeSignage.tsx](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/lounge/WaitingLoungeSignage.tsx#L21-L58), [LoungeHeader.tsx](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/lounge/LoungeHeader.tsx#L60-L69) | Уже есть тумблер `isSoundEnabled` / `onToggleSound` (иконка динамика) и полноэкранное табло очереди с фоновым арт-движком `AuthArtBackground`. | Подключить фоновый аудиопоток клиники, авто-дакинг (`-14 dB`) при вызове пациента, кнопку быстрого старта звука при блокировке Autoplay браузером. |
| **Звуковой сигнал вызова пациента** | [loungeChimeAudio.ts](file:///C:/Clinic_MVP/dental-crm/apps/web/src/components/lounge/loungeChimeAudio.ts#L19-L56) | Синтезатор звонка `D5 -> A5` на `Web Audio API` с безопасным закрытием `AudioContext`. | Встроить событие `chime_started` / `chime_ended` в единый мастер-микшер `AmbientAudioEngine`, чтобы музыка плавно приглушалась под сигнал вызова, а не перекрикивала его. |
| **Реестр станций и ролей ПК** | [workstationsRoutes.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/settingsV2/workstationsRoutes.ts#L26-L34) | `workstation_profiles` уже различает `nodeRole`: `server_host`, `client_workstation`, `kiosk`, `lounge_display`, `second_monitor`. | Добавить аудио-зону станции (`audioZone`: `lounge | reception | cabinet_1..N | off`), мастер-громкость, локальную блокировку и WS-пульт управления. |
| **Доставка медиа без раздувания `.apk`** | [publicAtmosphereRoutes.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/publicAtmosphereRoutes.ts#L28-L45) | Проверенный паттерн раздачи ассетов из `apps/api/data/*` с Zod-валидацией, защитой от path traversal, `ETag/304` и `Cache-Control`. | Симметричный `ambientMusicRoutes.ts` (`defineStreamRoute` с `HTTP 206 Byte-Range` + `fs.createReadStream` — `0` байт в `.apk` и `0 readFileSync` в RAM). |
| **Голосовая диктовка врача & Телефония** | `apps/web/src/services/voice/`, [websocketBroker.ts](file:///C:/Clinic_MVP/dental-crm/apps/api/src/services/websocketBroker.ts) | Единый голосовой ввод врача (`useUnifiedDictation`) и реальный WS-брокер событий клиники. | **Обязательный прерывающий хук:** активный микрофон диктовки → мгновенная пауза/приглушение музыки на этой станции; входящий звонок телефонии → дакинг ресепшена `-18 dB`. |

---

## §1. Архитектура аудио-зон и клинический здравый смысл (Анти-какофония)

Обычный плеер в браузере врача неприменим — в реальной стоматологии звук живёт по **4 разным зонам с разным поведением**:

| Зона клиники | Назначение | Жёсткие триггеры автоматики (Zero Friction) | Пульт управления |
|---|---|---|---|
| **1. Холл и зона ожидания (`lounge_display`)** | Уменьшает тревожность пациентов перед приёмом, маскирует звук бормашин из-за двери. | **Вызов пациента на табло (`playCallingChime`):** плавное приглушение музыки (`-14 dB` за `250 мс`) → звучит сигнал вызова → возврат музыки (`+14 dB` за `800 мс`). **Ночной стоп:** автоматически выключается вне рабочих часов клиники (`clinics.workingHoursJson` в `clinicTimezone`). | С самого экрана табло (локально) **И** удалённо с ПК ресепшена / главврача по WS. |
| **2. Ресепшен (`reception`)** | Приятный фон при встрече пациентов и оформлении смет. | **Входящий / исходящий звонок IP-телефонии:** событие звонка автоматически опускает громкость на `-18 dB` (или до `10%`), чтобы администратор чётко слышал пациента по телефону; по завершении звонка громкость мягко восстанавливается. | Локальный мини-контрол в шапке/футере сайдбара + общий пульт. |
| **3. Кабинет врача (`cabinet` / `second_monitor`)** | Релакс во время длительных процедур (имплантация, гигиена, ортопедия, детский приём). | **Инвариант `Mic-Lock` (КРИТИЧНО!):** нажатие кнопки микрофона в дневнике / ИИ-ассистенте / `Ctrl+K` **мгновенно глушит/ставит на паузу** фоновую музыку на этом ПК (`-30 dB` / `pause`), чтобы фоновый трек не забивал STT/Gemini и не портил расшифровку. После остановки микрофона — плавный `fade-in`. | Врач может включить/выключить у себя одним нажатием, а при желании поставить галочку «Не перебивать с ресепшена». |
| **4. Детский режим / Спецсценарии (`mood_override`)** | Мягкий, тёплый, негромкий эмбиент или спокойная инструментальная музыка перед детским приёмом. | Переключение настроения по расписанию дня (`08:00–12:00` Бодрое утро → `12:00–17:00` Спокойный фокус/Джаз → `17:00–21:00` Мягкий вечерний лаунж) либо ручной выбор плейлиста с пульта. | 1 нажатие в мини-пульте («Вечерний лаунж» / «Детский»). |

---

## §2. Лицензионная чистота, источники треков и конвейер подготовки аудио

### 2.1. Бизнес-мина: авторские права в клинике (`РАО/ВОИС`, `GEMA/PRS/ASCAP`)
Во многих странах (включая РФ, СНГ и ЕС) фоновое проигрывание коммерческих поп-треков в коммерческом помещении (ресепшен/холл) без договора с авторскими обществами грозит клинике крупными штрафами. Поэтому встроенный каталог DENTE разделяется строго на **два чётких контура**:

1. **Встроенный юридически чистый каталог DENTE (`Royalty-Free / Google Lyria AI`):**
   - **Источник 1 — Генерация через Google Gemini Music (`Lyria` / `gemini-api` CLI):**
     * Тематические бесшовные треки (без вокала! вокал мешает речи администратора и раздражает при повторе), сгенерированные по тщательному звуковому брифу для стоматологии (`BPM 70–105`, мягкое пианино, тёплый lo-fi, акустический лаунж, атмосферный эмбиент, лёгкая босса-нова без резкой перкуссии).
   - **Источник 2 — Очищенные Royalty-Free / CC0 / авторские треки Создателя:**
     * Отобранные MP3/WAV с подтверждёнными правами на коммерческое воспроизведение.
   - Каждый встроенный трек обязан иметь запись в **`apps/api/data/ambient-music-packs/manifest.json`** с полями: `id`, `title`, `mood` (`morning_light | calm_focus | lounge_jazz | ambient_spa | pediatric_soft`), `bpm`, `durationSec`, `lufs`, `licenseKind` (`"google_lyria_commercial_free" | "cc0" | "proprietary_cleared"`), `sha256`, `opusFile`, `m4aFile`.
2. **Пользовательская библиотека клиники (`Clinic Custom Folder / MP3 Upload`):**
   - Владелец/администратор клиники может загрузить собственные MP3/M4A/OGG файлы (через Настройки в вебе или локально скопировать в папку `MediaVault` на главном ПК в Electron) в отдельный плейлист **«Своя музыка клиники»**.
   - На экране загрузки отображается спокойное информационное пояснение: для собственных аудиофайлов ответственность за права публичного воспроизведения несёт сама клиника (без блокирующих диалогов и запретов!).

### 2.2. Конвейер подготовки и пережатия (`scripts/ingest-ambient-music.mjs` + Google Lyria)
По образцу `scripts/ingest-auth-art.mjs` (`V3-F9`) создаётся детерминированный CLI-конвейер сборки и нормализации аудио из любой локальной папки с MP3/WAV (например, из `Downloads` Создателя или папки вывода `gemini-api` Lyria):

1. **Запрет тяжёлых WAV/несжатых MP3 в git:**
   - Исходные 3-минутные треки (MP3 `320 kbps` / WAV `30–50 МБ`) перекодируются локально через `ffmpeg`:
     * **Основной кодек:** `Opus 80 kbps VBR` (`.ogg` / `.opus` контейнер — кристально чистое звучание для эмбиента и джаза, вес ~**`1.3–1.8 МБ` за 2.5-минутный трек**!);
     * **Резерв для iOS/Safari WebView:** `AAC-LC 96 kbps` (`.m4a`, для 100% воспроизведения на любых iPad/iPhone/старых браузерах).
2. **Нормализация громкости (`EBU R128 / -18.0 LUFS`):**
   - Прогоняется `ffmpeg -af loudnorm=I=-18:TP=-1.5:LRA=9`, чтобы **все треки звучали одинаково мягко и ровно** — никакой случайный громкий MP3 не оглушит ресепшен при переключении!
3. **Удаление пустых хвостов и проверка бесшовности (`silenceremove`):**
   - Автоматическая подрезка тишины на старте/финише (`> -55 dB`), проверка длительности (`>= 30с` и `<= 600с`), просчёт `SHA-256` и запись в `manifest.json`.
4. **Бюджет веса и политика Git:**
   - Стартовый пакет из `12–16` треков в `Opus` занимает **`~20–25 МБ`** (либо хранится в `apps/api/data/ambient-music-packs/` для десктоп-сборки / S3 CDN для облака — **0 байт** внутри `apps/web/public/` и Android `.apk`!).

---

## §3. Двухуровневая потоковая доставка (`HTTP 206` + `CacheStorage`, `0` проблем на 4 ГБ / HDD)

1. **Серверные маршруты (`apps/api/src/routes/ambientMusicRoutes.ts`, `routeFactories` — строго вне PG TX!):**
   - `GET /api/ambient-music/library` (`defineTenantQuery`, `READ ONLY`): возвращает объединённый каталог встроенных треков из `manifest.json` + кастомных треков `organizationId` из `ambient_music_tracks`, доступных плейлистов и настроек аудио-зоны станции.
   - `GET /api/ambient-music/stream/:trackId` (`defineStreamRoute`):
     * Проверяет `trackId` (либо whitelist из `manifest.json` без path traversal, либо запись `ambient_music_tracks` своей `organizationId`);
     * Поддерживает заголовок **`Range: bytes=...`** (`206 Partial Content`, `Accept-Ranges: bytes`, `ETag`, `Cache-Control: public, max-age=31536000, immutable`) и стримит строго через `fs.createReadStream(path, { start, end, highWaterMark: 64 * 1024 })` — **0 `readFileSync` и 0 утечки RAM на сервере**!
   - `POST /api/ambient-music/tracks` (`defineStreamRoute` multipart + короткая `runWriteTx` после проверки и `SHA-256` + `Idempotency-Key` UUIDv7): загрузка собственных MP3/M4A/OGG клиники (`<= 25 МБ` на файл, проверка magic bytes `ID3`/`FF FB`/`OggS`/`ftyp`, не доверяя расширению!).
   - `POST /api/ambient-music/zone-command` (`defineTenantMutation` + `onTenantTxCommit`): изменение состояния зоны (`play | pause | next | volume | playlistId | schedule`) с немедленным WebSocket-событием `wsBroker.emitToOrg(orgId, "ambient_music:zone_state", payload)` на целевую станцию (`targetWorkstationId` или `all_lounge`).
2. **Офлайн-кэш клиента (`CacheStorage dente-ambient-audio-v1` + защита ОЗУ):**
   - На `lounge_display` и подключённых ПК кэшируется **только текущий и следующий трек** (LRU лимит `<= 80 МБ`, на `.low-spec-mode` или при `navigator.connection.saveData === true` кэшируется максимум 1 активный трек или отключается предзагрузка!).
   - В Electron `.exe` на главном ПК музыка играет локально прямо с диска даже при полном обрыве интернета.

---

## §4. Клиентский аудио-движок `AmbientAudioEngine` (Web Audio API)

Отдельный singleton-движок `apps/web/src/services/audio/ambientAudioEngine.ts` (вне дерева React-перерендеров, с подпиской состояния через `useSyncExternalStore`):

```
[Deck A: HTMLAudioElement / MediaElementSource] ──► [Gain A (fade)] ──┐
                                                                        ├──► [DynamicsCompressor (-14dB limiter)] ──► [MasterGain * DuckingGain] ──► [AudioContext.destination]
[Deck B: HTMLAudioElement / MediaElementSource] ──► [Gain B (fade)] ──┘
                                                                        ▲
[loungeChimeAudio / TTS] ──► triggerDucking("chime", -14dB, 2500ms) ────┘
[Telephony Incoming]     ──► triggerDucking("call",  -18dB, untilHangup)
[Dictation Mic Active]   ──► triggerMuteLock("dictation", true) -> instant pause / fade-out 120ms
```

**Ключевые технические гарантии:**
1. **Crossfade `3.0 сек` без щелчков:** за `3.5 сек` до `ended` трека на Deck A движок заранее буферизирует следующий трек на Deck B и делает плавный S-curve crossfade через `gain.linearRampToValueAtTime` / `exponentialRampToValueAtTime`.
2. **Anti-Leak Lifecycle:** если музыка на паузе > 60 секунд или полностью выключена, `AudioContext` переводится в `suspend()` / `close()` и `HTMLAudioElement.src` очищается (`revokeObjectURL` если использовался blob) — `0` висящих аудиодекодеров в фоне.
3. **Browser Autoplay Policy Gracefully Handled:** если браузер заблокировал `audioCtx.resume()` / `audio.play()` без клика пользователя (`NotAllowedError`), движок **не падает и не спамит красными ошибками**, а ставит статус `awaiting_user_gesture` и в шапке табло / мини-плеера показывает спокойную заметную кнопку *«Включить музыку»*; в Electron `main.cjs` для окна `lounge_display` сразу задаётся политика разрешения воспроизведения после рестарта от сбоя питания.
4. **Плавная защита от скачков громкости:** `DynamicsCompressorNode` с мягким порогом (`threshold: -14`, `ratio: 3:1`) сглаживает случайные пики в загруженных клиникой сторонних MP3.

---

## §5. Схема PostgreSQL 18 (`DDL 0374 AMBIENT-MUSIC-01`, ранее `0346`; `FORCE RLS`) и Настройки

```sql
-- Слот 0374_ambient_music_and_zones.sql (ранее 0346, занят H-54; см. 00_MASTER §1.2)
CREATE TABLE IF NOT EXISTS ambient_music_playlists (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  mood_code VARCHAR(32) NOT NULL DEFAULT 'calm_focus', -- 'morning_light' | 'calm_focus' | 'lounge_jazz' | 'ambient_spa' | 'pediatric_soft' | 'custom'
  is_system_builtin BOOLEAN NOT NULL DEFAULT false,
  shuffle_enabled BOOLEAN NOT NULL DEFAULT true,
  crossfade_ms INTEGER NOT NULL DEFAULT 3000 CHECK (crossfade_ms >= 0 AND crossfade_ms <= 8000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ambient_music_tracks (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  playlist_id UUID REFERENCES ambient_music_playlists(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  artist_label TEXT NOT NULL DEFAULT 'DENTE Ambient',
  source_kind VARCHAR(32) NOT NULL DEFAULT 'clinic_custom'
    CHECK (source_kind IN ('builtin_royalty_free', 'builtin_lyria_ai', 'clinic_custom')),
  license_note TEXT,
  storage_key TEXT NOT NULL,
  mime_type VARCHAR(64) NOT NULL,
  duration_sec INTEGER NOT NULL CHECK (duration_sec > 0),
  sha256_hex CHAR(64) NOT NULL,
  lufs_integrated REAL NOT NULL DEFAULT -18.0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workstation_audio_zone_configs (
  id UUID PRIMARY KEY DEFAULT uuidv7(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workstation_id UUID NOT NULL REFERENCES workstation_profiles(id) ON DELETE CASCADE,
  zone_role VARCHAR(32) NOT NULL DEFAULT 'off'
    CHECK (zone_role IN ('off', 'lounge', 'reception', 'cabinet', 'custom')),
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  active_playlist_id UUID REFERENCES ambient_music_playlists(id) ON DELETE SET NULL,
  volume_pct SMALLINT NOT NULL DEFAULT 35 CHECK (volume_pct >= 0 AND volume_pct <= 100),
  duck_on_lounge_chime BOOLEAN NOT NULL DEFAULT true,
  duck_on_phone_call BOOLEAN NOT NULL DEFAULT true,
  pause_on_dictation_mic BOOLEAN NOT NULL DEFAULT true,
  allow_remote_control BOOLEAN NOT NULL DEFAULT true,
  schedule_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ "start": "09:00", "end": "13:00", "playlistId": "..." }]
  quiet_outside_working_hours BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, workstation_id)
);

-- Все 3 таблицы строго с ENABLE + FORCE ROW LEVEL SECURITY + dente_rls_tester + idx на organization_id!
```

**Ключи в `SETTINGS_REGISTRY` (`packages/shared/src/settings/`):**
- `audio.ambient.enabled` (`boolean`, scope: `clinic | workstation`, default: `false` — выключено, пока админ/врач не включит, `0px` навязчивого звука!)
- `audio.ambient.default_lounge_volume` (`0..100`, default: `40`)
- `audio.ambient.pause_on_dictation` (`boolean`, default: `true` — не отключаемый по умолчанию щит диктовки)
- `audio.ambient.duck_on_call` (`boolean`, default: `true`)
- `audio.ambient.quiet_after_hours` (`boolean`, default: `true`)

---

## §6. UI/UX Интеграция (0 лишнего шума на приёме, Mobile HIG + 8zg)

1. **Правило `0px` шума при выключенном звуке:**
   - Если в клинике/на станции фоновая музыка не активирована (`is_enabled = false`), на экране врача и в таблицах нет ни плеера, ни эквалайзеров — настройка живёт спокойно в **Настройки → Оборудование и этот ПК → Музыка и звуковые зоны** (плюс быстрый вход для администратора/холла).
2. **Компактный пульт в шапке / футере сайдбара (когда включено или у роли `admin`/`owner`/`senior_admin`/`solo_doctor`):**
   - Маленькая кнопка с иконкой ноты / анимацией тихой волны (только 1 кнопка в `TopBar` или футере сайдбара), открывающая Popover через `createPortal` (без матрёшки модалок!):
     * Переключатель целевой зоны: `Этот ПК` / `Холл (ТВ)` / `Ресепшен` / `Кабинеты`;
     * Play / Pause, Следующий трек, Ползунок громкости (`0–100%`), Выбор плейлиста (`Утро`, `Спокойный фокус`, `Лаунж`, `Детский`, `Своя музыка`).
     * На мобильных (`<= 768px`) — `BottomSheetSurface` с тач-кнопками `>= 44x44px`.
3. **Zero UI Dev-Jargon (`8zg`):**
   - Никаких `Web Audio`, `LUFS`, `Opus`, `HTTP 206`, `CacheStorage`, `Lyria`, `GainNode` в интерфейсе персонала!
   - Только человеческие подписи: «Музыка в холле и кабинетах», «Приглушать при звонке», «Пауза во время голосовой диктовки», «Загрузить свои треки (MP3 / M4A)».

---

## §7. Поэтапная дорожная карта (`MA-1 → MA-3`) и критерии приёмки (DoD)

| Этап | Скоуп | Что делаем | Машинный DoD |
|---|---|---|---|
| **`MA-1` (`🟡 CORE DONE`, без `DDL 0374` / upload)** | `drizzle 0374`, `ambientMusicRoutes.ts`, `ambientMusicLibraryService.ts`, `scripts/ingest-ambient-music.mjs`, `packages/shared/src/audio/` | **Сделано в `Horizon-MA`:** встроен в `routeRegistrar.ts`, `GET /api/public/ambient-music/manifest.json` (`ETag/304`), `GET /api/ambient-music/library`, `GET /api/ambient-music/stream/:trackId` (`HTTP 206 Byte-Range`, `createReadStream`, path-traversal block), CLI-конвейер `-18 LUFS` `ffmpeg` + `ambientMusicContracts.ts`. **Остаток на `MA-3`:** `DDL 0346` (`FORCE RLS`), `POST /tracks` (custom MP3 + magic bytes), `POST /zone-command` (`wsBroker`). | `3/3 ambientMusicRoutes` + `ingest-ambient-music` PASS; финал `DDL 0346` — на проверке волны `MA-3`. |
| **`MA-2` (`🟡 ENGINE DONE`, без `useUnifiedDictation`)** | `apps/web/src/services/audio/`, `useUnifiedDictation`, `WaitingLoungeSignage.tsx`, `loungeChimeAudio.ts` | **Сделано в `Horizon-MA`:** двухдековый Web Audio движок (`AmbientAudioEngine` с 3с crossfade, `Autoplay awaiting_user_gesture`, `.low-spec-mode` RAM guard, ночной стоп по `clinicTimezone`), `ambientAudioDuckingBus`, встройка `playCallingChime` в `loungeChimeAudio.ts`. **Остаток на `MA-3`:** прямое подключение `setMicMuteLock` внутри `useUnifiedDictation` и `WaitingLoungeSignage.tsx`. | `10/10` (`ambientAudioEngine6G` + `waitingLoungeSignageModules`) PASS. |
| **`MA-3` (`⏳ OPEN`: `DDL 0374` + Upload MP3 + `useUnifiedDictation` + Settings/TopBar/Lounge UI)** | `drizzle 0374`, `routes/ambientMusicRoutes.ts`, `Settings -> Hardware/Audio`, `TopBar/Sidebar` мини-пульт, `WaitingLoungeSignage`, `useUnifiedDictation` | Добить `DDL 0346` (`FORCE RLS`), загрузку MP3 с прогрессом и списком треков, `zone-command` по WS, связку с `useUnifiedDictation` (`Mic-Lock`), Popover/BottomSheet пульт в `AppShell` и живое обновление `WaitingLoungeSignage`. | `check:migration-drift = 0`, PG18 + Playwright **4-State PNG (`1440x900` & `390x844` Light/Dark)** + Double Blind Critic `ACCEPT` + `check:{ui-purity,buttons,css-tokens,react-hooks}` = `PASS` + `0` роста размера `.apk`. |

---

## §8. Чеклист анти-граблей для будущих исполнителей

1. **НИКОГДА не класть 100 МБ MP3/WAV в `apps/web/public/`** — раздует Android `.apk` и сломает бюджет `<= 10 МБ` (`F6`). Только `apps/api/data/` + HTTP `Range 206` + `CacheStorage` LRU!
2. **НИКОГДА не оставлять музыку играть во время диктовки врача (`useUnifiedDictation`)** на той же станции — голос врача забьётся фоновым треком и ухудшит распознавание.
3. **НИКОГДА не использовать `fs.readFileSync` в стриминге музыки** — только `fs.createReadStream` с `start/end` вне PG-транзакции (`defineStreamRoute`).
4. **НИКОГДА не забывать про `Autoplay Policy` браузера** — не выбрасывать необработанных rejection на `play()`, а переходить в состояние `awaiting_user_gesture` с тихой кнопкой включения.
5. **НИКОГДА не смешивать юридически чистый встроенный каталог и сторонние файлы клиники** — для встроенного обязательны `license_manifest.json` и `-18 LUFS` нормализация, а сторонние MP3 маркируются как `clinic_custom`.
