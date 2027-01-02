# Сетевая топология, инфраструктура и регламент доступа клиники (DENTE Network Topology)

> **ВАЖНО (P0 — ОБЯЗАТЕЛЬНАЯ РОТАЦИЯ УЧЁТНЫХ ДАННЫХ):**
> Предыдущая ревизия этого файла попала в историю Git с открытыми паролями, публичным IP VPS, email панели провайдера, именами хостов и локальными путями. Все реальные значения заменены на плейсхолдеры (`<...>`).
> **Необходимые действия владельца:**
> 1. Сменить все пароли локальных учётных записей Windows, пароль и Wi-Fi PSK роутера, а также пароль панели VPS-провайдера.
> 2. Перевыпустить пару SSH-ключей VPS и ключи пиров WireGuard/AmneziaWG; удалить старые открытые ключи с сервера.
> 3. Хранить реальные IP, логины, пароли и пути к ключам строго в менеджере паролей — не в репозитории и не в открытых `.txt`-файлах на рабочем столе.
> 4. При необходимости вычистить прежние коммиты из истории Git (по согласованию владельца).

> СТАТУС: Санитизированный шаблон топологии (без реальных секретов и адресов).
> ПОСЛЕДНЯЯ ПРАВКА: `2027-01-02` (`HEAD = 01cd9c9e81`, `DocsSync-Wave58`: `B587` `4b33af7955` ✅, `B590` `dadd75de89` ✅, `B592` `d3bd1bbd56` ✅, `B594` `bac0efe061` ✅, `B596` `01cd9c9e81` ✅ + `Audit55-RO`).
> - **✅ В `HEAD = 01cd9c9e81` (`Wave58`):** `B596` (`01cd9c9e81`) — `offsiteDeltaPushService.ts`, `deploy/README.md` (`/edge`); `B592` (`d3bd1bbd56`) — `rf-prod DENTE_BACKUP_MODE=off`/`Dockerfile`/`telegram-bot`/`Caddyfile`/`sealed-vps Caddyfile`/`backup-s3.sh`/`docker-compose.yml`, `DENTE_LOW_SPEC` в `resourceLeaseArbitrator.cjs`; `B590` (`dadd75de89`) — `lanMesh` flush lock; `B594` (`bac0efe061`) — `lanMesh peersCount`; `B587` (`4b33af7955`) — `sync/pull` требует `sync_replicate`.
> - **🔴 Открыто (`Audit55-RO` `ROT-AUDIT55-02/04/06/08`):** в `deploy/.env.example`/`deploy/rf-prod/` отсутствуют `8` fail-closed env (`DENTE_LAN_MESH_SECRET`, `DENTE_SYNC_REPLICATION_SECRET`, `CONTROL_PLANE_ORDER_TOKEN_SECRET`, `CONTROL_PLANE_IP_HASH_SALT`, `APP_PAYMENT_BASE_URL`, `CONTROL_PLANE_LEGAL_*`, `DENTE_LICENSE_PUBLIC_KEYS_JSON`/`_PEM`, `DENTE_MOBILE_COMPANION_SECRET`, `DENTE_PBX_BRIDGE_SECRET`); `installer/shared/service-bootstrap-core.mjs:374` пишет только `DENTE_LOW_SPEC_MODE`.
> - *Предыдущая правка (`Wave57`, `a075257be3`):*
> ПОСЛЕДНЯЯ ПРАВКА: `2027-01-02` (`HEAD = a075257be3`, `DocsSync-Wave57`: `B583` `a075257be3` ✅ + `Audit53-RO`).
> - **✅ В `HEAD = a075257be3` (`B583`):** закрыт M2M-обход `lanMeshSyncRoutes.ts` (`verifyClinicBridgeAccess` рядом с `lanAuthOptions`) и `workstationsRoutes.ts:78` (`requireStaffToken: true`; pre-PIN `:93`).
> - **🔴 Открыто (`Audit53-RO`, `B581..B592` в работе):** **[Critical P0]** `deploy/rf-prod/docker-compose.prod.yml:115-255` — **отсутствует `DENTE_BACKUP_MODE=off`** (при `read_only: true`, без `/backups` и `BACKUP_DATABASE_URL`) и `apps/api/Dockerfile:35-48` без `postgresql-client`/`curl`/`USER`; **[Critical P1]** `electron/src/resourceLeaseArbitrator.cjs:149` выставляет **`DENTE_LOW_SPEC_MODE: "1"`**, а API читает **`DENTE_LOW_SPEC`** (`hddPerformanceConfig.ts:87`, `daemonJobRegistry.ts:55`); **[Major P1]** `deploy/docker-compose.telegram-bot.yml:1,10-21` без **7 из 8 `REQUIRED_ENV`**, `version: "3.9"`, `curl` healthcheck; `deploy/**` без `DENTE_MOBILE_COMPANION_SECRET`, `DENTE_PBX_BRIDGE_SECRET`, `ADMIN_SETUP_KEY`, `DENTE_WARM_STANDBY_*`, `DENTE_BACKUP_MODE`, `DENTE_LOW_SPEC`, `DENTE_EMBED_FRAME_ANCESTORS` (не проброшен в `caddy`); **[Major P1]** `deploy/rf-prod/Caddyfile:693-745` (`demo.dentecrm.ru` → нет `dente-api-demo`, `502`); **[Major P2]** Caddyfile headers (`portal.dentecrm.ru`, `Caddyfile.telegram-bot`, `deploy/Caddyfile` `'unsafe-inline'`, `sealed-vps` без CSP, мёртвый `ab_should_set_cookie`), `deploy.sh`/`rf-prod/deploy.sh`/`backup-s3.sh` (`change_me`/`mktemp -d`/`umask 077`/`LASTSAVE`), `docker-compose.yml:74-76` (`0.0.0.0`), **`deploy/README.md:35,118,128` (`/ws/clinic` → `/edge`)**. **`[ПРОВЕРЕНО: ЧИСТО]` (`Audit53-RO`):** `init-runtime-role.sh`, публичный Caddy блокирует `/api/offsite-vault/ingest`.
> - **✅ Предыдущие сетевые и TLS-обновления `Wave43`:** `B423` (строгий allowlist `relay.dentecrm.ru`, порт `4050`/edge SSOT + `deploy/rf-prod/coredns/*`, `deploy/Caddyfile.telegram-bot`, pinned `wal-g v3.0.5` SHA-256); `B425` (`lanTlsAndDiscovery.cjs` X.509 `keyUsage`+`EKU`, строгие IPC-схемы + 64-hex CA fingerprint, `DENTE_LEASE_SIGNING_PUBLIC_KEY_PEM` в `electron/main.cjs` и `ipcHandlers.cjs`); `B432` (`GET /health?clinicId=<id>` с `clinicConnected`); **`B433` (`lanConnectionHelpers.ts` требует 64-hex `caFingerprintSha256` перед IPC `trustLanCaCertificate`, `?clinicId=` в `booking-server/relayClient.js:77`, валидация URL + redirect error в `autoBackupVaultRunner.cjs`)**.
> - **🔴 Открыто:** `apps/cloud-relay/src/server.ts:1566-1584,1605-1620` (`GET /api/control-plane/{checkout,partner}` без `isControlPlaneRateLimited`). *(Санитария утечки учётных данных из `2026-12-30` остаётся в силе — плейсхолдеры не заменять реальными адресами/паролями.)*
> **СВЯЗАННЫЕ ДОКУМЕНТЫ:** [`.agents/INDEX.md`](file:///C:/Clinic_MVP/dental-crm/.agents/INDEX.md) | [`.agents/ARCHITECTURE.md`](file:///C:/Clinic_MVP/dental-crm/.agents/ARCHITECTURE.md) | [`THE_HAMMER_MASTER_PROMPT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/THE_HAMMER_MASTER_PROMPT.md)

---

## 1. Схема сетевой инфраструктуры (шаблон)

Сеть клиники строится из локального сегмента Wi-Fi (`192.168.x.0/24`) за роутером и зашифрованного VPN-туннеля через облачный VPS (`<VPS_PUBLIC_IP>`), объединяющего две приватные подсети (`10.x.x.0/24`):
- **`10.x.x.0/24` (подсеть A)** — WireGuard (клинический ноутбук, станция ресепшен/визиографа, мобильные устройства).
- **`10.x.y.0/24` (подсеть B)** — AmneziaWG (основная рабочая станция / сервер разработки с обфускацией пакетов).

```mermaid
graph TD
    subgraph Cloud ["Облачный шлюз маршрутизации"]
        VPS["VPS <VPS_PUBLIC_IP> (Ubuntu 22.04)<br/>WireGuard (wg0: 10.x.x.1)<br/>AmneziaWG (awg0: 10.x.y.1)<br/>UFW Forwarding: 10.0.0.0/8 ACCEPT"]
    end

    subgraph LocalLAN ["Локальная сеть клиники 192.168.x.0/24"]
        Router["Wi-Fi роутер TP-Link Archer<br/>192.168.x.1<br/>SSID: <CLINIC_WIFI_5G> / <CLINIC_WIFI_2G>"]
        PC1["Станция разработки<br/>LAN: 192.168.x.10<br/>AmneziaWG: 10.x.y.5<br/>Доп. VPN: <OVERLAY_VPN_IP>"]
        PC2["Основной клинический ноутбук<br/>LAN: 192.168.x.11<br/>WireGuard: 10.x.x.4"]
        PC3["Станция ресепшен / визиографа<br/>LAN: 192.168.x.12<br/>WireGuard: 10.x.x.6"]
    end

    Router --- PC1
    Router --- PC2
    Router --- PC3

    PC1 <==> |"AmneziaWG 10.x.y.5"| VPS
    PC2 <==> |"WireGuard 10.x.x.4"| VPS
    PC3 <==> |"WireGuard 10.x.x.6"| VPS

    PC1 -.-> |"WinRM 5985 / SMB 445 через VPN"| PC2
    PC1 -.-> |"WinRM 5985 / SMB 445 через VPN"| PC3
```

---

## 2. Паспорт узлов (шаблон, реальные значения — в менеджере паролей)

### 1. Станция разработки / основной ПК (`<HOST_DEV>`)
- Профиль: Intel Core i7, 32 ГБ RAM, дискретный GPU 6 ГБ VRAM, NVMe SSD 1 ТБ.
- ОС: Windows 11 Pro 64-bit (`Hostname: <HOST_DEV>`).
- Сетевые адреса (пример):
  - Локальный Wi-Fi: `192.168.x.10`
  - AmneziaWG VPN: `10.x.y.5` (интерфейс `<AWG_IFACE_DEV>`)
  - Дополнительный оверлей-VPN (при использовании): `<OVERLAY_VPN_IP>`
- Учётная запись Windows:
  - Логин: `<WIN_ACCOUNT_DEV>`
  - Пароль: `<SET_IN_PASSWORD_MANAGER>`
- Службы управления:
  - WinRM (WS-Management): `Automatic`, порт `5985` (ограничить доступ firewall-правилом строго под доверенную VPN-подсеть, не открывать в публичный интернет).
  - Реестр для локальных учётных записей: `LocalAccountTokenFilterPolicy = 1` в `HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System` (включать только при закрытой VPN-сети).
- Локальные дистрибутивы рентген-ПО:
  - Путь: `C:\Users\<WIN_USER>\Desktop\<VATECH_DISTRIB_DIR>` (дистрибутивы EzDent-i, Ez3D-i, PostgreSQL для базы рентген-ПО, драйверы датчиков и утилиты калибровки).

---

### 2. Основной клинический ноутбук (`<HOST_CLINICAL>`)
- Профиль: Intel Core i7, 16 ГБ RAM, NVMe SSD.
- ОС: Windows 11 Pro 64-bit (`Hostname: <HOST_CLINICAL>`).
- Сетевые адреса (пример):
  - Локальный Wi-Fi: `192.168.x.11`
  - WireGuard VPN: `10.x.x.4` (интерфейс `<WG_IFACE_CLINICAL>`)
- Учётная запись Windows:
  - Логин: `<WIN_ACCOUNT_CLINICAL>`
  - Пароль: `<SET_IN_PASSWORD_MANAGER>`
- Службы управления и базы данных:
  - WinRM (WS-Management): `Running`, порт `5985` через VPN.
  - PostgreSQL (экземпляр стороннего рентген-ПО): `Running`.
  - Служба WireGuard (`<WG_SERVICE_CLINICAL>`): `Automatic`, автоперезапуск при сбое (задержка 3 000 мс).
  - Сторожевая задача в Task Scheduler (`<WG_WATCHDOG_TASK>`): проверяет шлюз `10.x.x.1` каждые 2 минуты.
  - Электропитание: схема «Сбалансированная», переход в сон при закрытии крышки (`LIDACTION = 1`).
- Ожидаемый доступ:
  - WinRM: удалённые команды от `<WIN_ACCOUNT_CLINICAL>`.
  - SMB: административная шара `\\10.x.x.4\c$` через VPN (монтирование на локальный диск по необходимости).

---

### 3. Станция ресепшен / визиографа (`<HOST_RECEPTION>`)
- Профиль: Intel Celeron, 2 ГБ RAM.
- ОС: Windows 8.1 Pro 64-bit (`Hostname: <HOST_RECEPTION>`).
- Сетевые адреса (пример):
  - Локальный Wi-Fi: `192.168.x.12`
  - WireGuard VPN: `10.x.x.6` (интерфейс `<WG_IFACE_RECEPTION>`)
- Учётная запись Windows:
  - Логин: `<WIN_ACCOUNT_RECEPTION>`
  - Пароль: `<SET_IN_PASSWORD_MANAGER>`
- Ожидаемые порты и шары (строго внутри LAN/VPN):
  - TCP `5985` (WinRM) — через `192.168.x.12` и `10.x.x.6`.
  - TCP `445` (SMB) — шара `\\192.168.x.12\c$` и `\\10.x.x.6\c$` (рекомендуется ограничить права доступа отдельной учётной записью вместо встроенного администратора).

---

### 4. Роутер клиники (Wi-Fi AP)
- Модель: TP-Link Archer (ориентировочно A5 / C50).
- Локальный IP: `192.168.x.1`
- Wi-Fi сети: `<CLINIC_WIFI_5G>` (5 GHz), `<CLINIC_WIFI_2G>` (2.4 GHz), ключи PSK — в `<SET_IN_PASSWORD_MANAGER>`.
- Панель управления: `http://192.168.x.1/`
  - Логин: `<ROUTER_USER>`
  - Пароль: `<ROUTER_PASS>` (задать уникальный стойкий пароль в менеджере паролей; штатные комбинации запрещены).

---

### 5. Облачный VPS-маршрутизатор
- Внешний IP: `<VPS_PUBLIC_IP>`
- ОС: Ubuntu 22.04 LTS
- SSH-доступ: порт `<SSH_PORT>`, пользователь `<SSH_USER>`, ключ `<SSH_KEY_PATH>` (рекомендуется отдельный не-root пользователь и запрет входа по паролю).
  ```powershell
  ssh -i <SSH_KEY_PATH> <SSH_USER>@<VPS_PUBLIC_IP>
  ```
- Панель облачного провайдера: логин `<PROVIDER_EMAIL>`, пароль и 2FA — `<SET_IN_PASSWORD_MANAGER>`.
- Сетевая конфигурация туннелей (пример):
  - `wg0`: `10.x.x.1/24` (WireGuard)
  - `awg0`: `10.x.y.1/24` (AmneziaWG)
  - В `/etc/ufw/before.rules` правило форвардинга между VPN-подсетями:
    `-A ufw-before-forward -s 10.0.0.0/8 -d 10.0.0.0/8 -j ACCEPT`
  - Сервис изоляции `wg-isolate.service` разрешает обмен только для доверенных пиров:
    `for peer_octet in <ALLOWED_PEER_OCTETS>; do iptables -A WG-ISOLATE -s 10.x.x.$peer_octet/32 -j RETURN; done`
  - Персистентное сохранение правил: `/etc/iptables/rules.v4` через `netfilter-persistent`.

---

## 3. Команды быстрого подключения (шаблон)

### Подключение сетевых дисков через WireGuard VPN
Перед выполнением подставьте логин и пароль из менеджера паролей (не сохраняйте пароль в истории команд или репозитории).
- Станция ресепшен (`10.x.x.6`):
  ```powershell
  net use Z: \\10.x.x.6\c$ /user:<WIN_ACCOUNT_RECEPTION> * /persistent:no
  ```
- Клинический ноутбук (`10.x.x.4`):
  ```powershell
  net use Y: \\10.x.x.4\c$ /user:<WIN_ACCOUNT_CLINICAL> * /persistent:no
  ```
*(Ключ `*` в `net use` запрашивает пароль интерактивно, чтобы он не осел в логах и истории PowerShell.)*

### Сводная телеметрия парка компьютеров
```powershell
powershell -ExecutionPolicy Bypass -File <NETWORK_MANAGER_SCRIPT_PATH> summary
```

### Интерактивная консоль WinRM
- Станция ресепшен (`10.x.x.6`):
  ```powershell
  powershell -ExecutionPolicy Bypass -File <NETWORK_MANAGER_SCRIPT_PATH> winrm-old
  ```
- Клинический ноутбук (`10.x.x.4`):
  ```powershell
  powershell -ExecutionPolicy Bypass -File <NETWORK_MANAGER_SCRIPT_PATH> winrm-dell
  ```

### Выполнение одной команды через WireGuard
```powershell
powershell -ExecutionPolicy Bypass -File <NETWORK_MANAGER_SCRIPT_PATH> cmd-dell "hostname; whoami"
powershell -ExecutionPolicy Bypass -File <NETWORK_MANAGER_SCRIPT_PATH> cmd-old "hostname; whoami"
```
