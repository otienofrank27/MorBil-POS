# MorBil POS

**MorBil POS** is a commercial Windows desktop Point of Sale and Business Management application built with **Tauri 2**, **Rust**, **React**, **TypeScript**, **Express**, and local **SQLite**.

## Core Features

- **Product Catalog & Inventory**: Add and edit products, product variants, SKUs, categories, primary and additional barcodes, batch/expiry tracking, opening stock, stock transfers, physical stock counts, and CSV import/export.
- **POS Checkout**: Fast barcode scanning (USB/Bluetooth HID, camera, and serial scanners), cart management, discounts, tax calculations, cash/M-Pesa/card/split payments, change calculation, held orders, and refunds/returns.
- **Receipts & Cash Drawer**: Thermal receipt printing (58mm/80mm ESC/POS over USB, Bluetooth, network, and Windows spooler), A4 invoice printing, and cash drawer kick commands.
- **Business Operations**: Multi-business and multi-branch management, customers & credit accounts, suppliers & purchase orders, expenses, staff roles/permissions, attendance, and vertical workflows (restaurant, hotel, pharmacy, salon, clinic, and more).
- **Accounting, Reports & Backups**: Sales, profit, COGS, tax, and branch reports with CSV export, chart of accounts, offline sync queue, and checksum-verified full business backup & restore.
- **Themes**: Light and dark interface modes with custom MorBil POS branding.

## Data Persistence & Security

- **Local SQLite Storage**: All products, stock movements, sales, customers, suppliers, accounting entries, and settings are stored locally in `data/morbil_pos.sqlite` using SQLite WAL mode with `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = FULL`, and automatic WAL checkpointing on shutdown.
- **Authentication & Role Access**: Passwords are salted and hashed with `scrypt`; session tokens are hashed with SHA-256 before storage; every business route validates user membership and role permissions, protecting owner accounts from unauthorized changes.
- **Local API Access**: The API binds only to `127.0.0.1`; remote access is not enabled. Authentication requests are rate-limited and desktop session credentials are kept in session storage.
- **Backup Integrity**: Exported backups exclude authentication credentials/sessions and include SHA-256 integrity verification on restore.
- **Secret Isolation**: Keep configuration secrets strictly in server-side environment variables (never in client code or version control; see `.env.example`).

## Windows Desktop Prerequisites

1. **Node.js 20+ (LTS)** and **npm**
2. **Rust** (`rustup` with `cargo` and `rustc`):
   ```powershell
   winget install Rustlang.Rustup
   ```
3. **Microsoft C++ Build Tools** (Desktop development with C++ workload) and **WebView2 Runtime** (pre-installed on Windows 10/11).
4. **Dependencies**:
   ```powershell
   npm install
   ```

## Environment Setup

Copy `.env.example` to `.env` when running locally and configure only the optional values you need (never commit `.env` or place secrets in client code):

- `PORT`: Local server port (defaults to `3000`).
- `HOST`: Bind address (defaults to `127.0.0.1`; keep this for desktop/local use).
- `MORBIL_DB_PATH`: Optional custom SQLite database file path (defaults to `data/morbil_pos.sqlite`).
- `MORBIL_BACKUP_DIR`: Optional directory for local pre-restore SQLite safety copies (defaults to `data/backups`).
- `SUPER_ADMIN_BOOTSTRAP_SECRET`: Server-side one-time key for provisioning the Platform Super Administrator.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`: SMTP settings for password recovery. When `SMTP_HOST` is set, delivery requires a valid `SMTP_FROM` and successful SMTP acceptance.
- `GEMINI_API_KEY` / `APP_URL`: Optional server-side integration variables.

## Remote deployment security

MorBil POS is designed to bind to loopback by default. Do not change `HOST` for a desktop installation. A remote deployment requires an operator-managed TLS reverse proxy and network controls; the application does not terminate TLS itself.

- Prefer binding MorBil POS to `127.0.0.1` and placing the reverse proxy on the same host. If a separate proxy requires a non-loopback bind, use a private interface, firewall the API port so only that proxy can connect, and never expose the port directly to the internet.
- Terminate HTTPS at the proxy, redirect HTTP to HTTPS, and configure current TLS versions/certificates there. The proxy must overwrite client-supplied forwarding headers rather than trusting arbitrary `X-Forwarded-*` values.
- Keep the app's default Express proxy trust disabled. Do not use forwarded IP/protocol values for security decisions unless the proxy address is explicitly trusted in a reviewed deployment configuration.
- Keep the API same-origin. Do not add wildcard CORS or wildcard trusted-origin rules; allow only the exact HTTPS origin needed by the deployment.
- Store bootstrap, SMTP, and any future payment-provider credentials in a server-side secret manager or protected environment file. Do not put credentials in the React bundle, terminal pairing tokens, logs, or source control. Rotate secrets after staff or deployment changes.
- Restrict access to the SQLite database, WAL files, and backup directory to the application service account; encrypt protected disks/backups according to the deployment's data-protection requirements and test restores offline.

Remote deployment is not considered production-ready until proxy trust, TLS termination, firewall policy, secret storage, and the actual host/origin configuration have been tested in that environment.

## Commands

- **Run local development server (port 3000):**
  ```powershell
  npm run dev
  ```
- **Run automated test suite:**
  ```powershell
  npm test
  ```
- **Type-check & build frontend:**
  ```powershell
  npm run lint
  npm run build
  ```
- **Run Tauri 2 Windows desktop app (development):**
  ```powershell
  npx tauri dev
  ```
- **Build Windows desktop installers (`.exe` / `.msi`):**
  ```powershell
  npx tauri build
  ```
