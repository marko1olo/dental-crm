# DENTE Dental CRM — локальная установка на Windows, macOS и Linux (стандарт 08V)

Единое руководство по установке, сетевым портам, профилям памяти и администрированию DENTE Dental CRM на трёх платформах: **Windows**, **macOS** и **Linux** (Ubuntu, Debian, Astra Linux, ALT Linux, RHEL).

## 1. Четыре режима работы (стандарт 08V)

Установщики всех трёх систем поддерживают одинаковые роли компьютера:

| Режим (`DENTE_NODE_ROLE`) | Кому подходит | Локальный PostgreSQL 18 | Сетевой вход |
| :--- | :--- | :---: | :--- |
| `solo_local` | Частный кабинет, 1 компьютер | Да (`127.0.0.1:5432`) | Локально (`127.0.0.1:4100`) |
| `server_host` | Главный компьютер клиники (2–15 кабинетов) | Да (`127.0.0.1:5432`) | LAN HTTPS (`https://dente.local:4443`) + 6-значный код |
| `client_workstation` | Кабинет врача или 2-й ресепшен | Нет (`0 МБ`) | Подключается к главному ПК по 6-значному коду |
| `cloud_saas` | Работа через облако DENTE | Нет (`0 МБ`) | `https://app.dentecrm.ru` (+ `dente-hw-agent` для ККТ/визиографа) |

## 2. Единая матрица сетевых портов (Windows / macOS / Linux)

| Порт | Протокол | Назначение | Область видимости |
| :--- | :---: | :--- | :--- |
| **4443** | TCP | Защищённый HTTPS и WebSocket шлюз клиники (`https://dente.local:4443`) | Только локальная сеть клиники (Private / RFC1918) |
| **4100** | TCP | Внутренний локальный сервер приложения на хосте | Строго `127.0.0.1` (закрыт снаружи) |
| **4101** | UDP | Автопоиск главного компьютера клиники | Только локальная сеть клиники |
| **5353** | UDP | Обнаружение `dente.local` (mDNS / Bonjour / Avahi) | Только локальная сеть клиники |
| **5432** | TCP | PostgreSQL 18 (основной порт) | Строго `127.0.0.1` (заблокирован снаружи) |
| **5438** | TCP | PostgreSQL 18 (автоматический резервный порт при конфликте с 1С / Docker) | Строго `127.0.0.1` (заблокирован снаружи) |
| **4190** | TCP | `dente-hw-agent` (ККТ, визиограф, принтеры рабочего места) | Строго `127.0.0.1` |

## 3. Профили памяти (работа на 4 ГБ ОЗУ)

Все три платформы подбирают настройки PostgreSQL 18 и Node.js под реальный объём ОЗУ компьютера:

| Профиль | ОЗУ ПК | PostgreSQL 18 | Пул подключений | Node.js heap |
| :--- | :--- | :--- | :---: | :--- |
| `potato` | до 4.5 ГБ | `shared_buffers=128MB`, `max_connections=15`, `work_mem=2MB` | `PG_POOL_MAX=5` | `--max-old-space-size=1024` (640 МБ в Electron) |
| `standard` | 4.5–10 ГБ | `shared_buffers=256MB`, `max_connections=25`, `work_mem=4MB` | `PG_POOL_MAX=8` | `--max-old-space-size=1024` |
| `pro` | от 10 ГБ | `shared_buffers=256MB`, `max_connections=25`, `effective_cache_size=2GB` | `PG_POOL_MAX=10` | `--max-old-space-size=1536` |

## 4. Сравнение путей и служб по ОС

| Компонент | Windows (`installer/windows/`) | macOS (`installer/macos/`) | Linux (`installer/linux/`) |
| :--- | :--- | :--- | :--- |
| **Конфигурация (`dente.env`)** | `C:\ProgramData\DenteCRM\dente.env` | `~/Library/Application Support/DenteCRM/dente.env` | `/etc/dente/dente.env` |
| **Локальный TLS (`lan-tls/`)** | `C:\ProgramData\DenteCRM\lan-tls\` | `~/Library/Application Support/DenteCRM/lan-tls/` | `/etc/dente/lan-tls/` |
| **Кластер PostgreSQL 18** | `C:\ProgramData\DenteCRM\pgdata` | `~/Library/Application Support/DenteCRM/data/pg18` | `/var/lib/dente/pg18` |
| **Журналы** | `C:\ProgramData\DenteCRM\logs\` | `~/Library/Logs/DenteCRM/` | `/var/log/dente/` + `journalctl` |
| **Фоновая служба** | Windows Service `DenteClinicServerSvc` (WinSW v3) | LaunchAgent `com.dente.crm.plist` (`launchd`) | `dente-crm.service` (`systemd`) |
| **Настройка сети** | `Setup-DenteLanNetwork.ps1` (Private + Firewall + Defender) | `setup-dente-network-macos.sh` (`socketfilterfw` + Bonjour) | `setup-dente-network-linux.sh` (`ufw`/`firewalld` + Avahi + CA) |
| **Десктопная сборка** | NSIS `.exe` + Portable (`x64`) | `.dmg` + `.zip` (`arm64`, `x64`, `hardenedRuntime`) | `AppImage` + `.deb` (`x64`, `arm64`) |

## 5. Пакеты по платформам

- **Windows:** подробное руководство в [installer/windows/README.md](windows/README.md).
  ```powershell
  powershell -ExecutionPolicy Bypass -File installer\windows\Setup-DenteLanNetwork.ps1
  ```
- **macOS:** подробное руководство в [installer/macos/README.md](macos/README.md).
  ```bash
  bash installer/macos/install-macos.sh --mode server_host
  ./installer/macos/manage-macos.sh status
  ```
- **Linux:** подробное руководство в [installer/linux/README.md](linux/README.md).
  ```bash
  sudo bash installer/linux/install-linux.sh --mode server_host
  sudo ./installer/linux/manage-linux.sh status
  ```

## 6. Единые гарантии безопасности и живучести

- **Восстановление после отключения света:** скрипты `db-preflight` на всех ОС проверяют `postmaster.pid`, безопасно удаляют зависшие блокировки и при занятом порте `5432` переводят PostgreSQL на `5438`.
- **Защита прав БД (`FORCE RLS`):** рабочая роль `dental` создаётся и проверяется со строгими флагами `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, а пароли не передаются в аргументах командной строки.
- **Локальный HTTPS без внешних утилит:** модуль `installer/shared/lan-tls-bootstrap.mjs` (и его Windows-версия `installer/windows/lan-tls-bootstrap.mjs`, копируемая standalone в `{app}\scripts` через `DenteSetup.iss:97`) создаёт локальный корневой сертификат клиники и автоматически переподписывает сертификат сервера при смене DHCP IP. Кодирование X.690 `derInt` и `serial > 0` проверено стресс-тестом `1000× X509` (`263b1bab8b`) и поведенческим тестом паритета `shared ↔ windows` в `installer/tests/crossOsInstallerParity08V.test.ts` (`c0522137a6`).
- **Сохранение данных при удалении:** деинсталляторы сохраняют базу пациентов на диске, а полное удаление выполняют только с явным флагом `--purge-data` после резервного копирования.
