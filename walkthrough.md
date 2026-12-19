# Security Summary

**Reviewed Files**: 45
**Issues Resolved**: 7

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Outbound Network Printer Connection (SSRF) | `server/src/modules/hardwareRoutes.ts` | 268 | Network receipt printing accepted arbitrary hostnames/IPs—including cloud metadata (`169.254.0.0/16`), unspecified (`0.0.0.0`, `::`), IPv6 link-local (`fe80::/10`), multicast, and IPv4-mapped equivalents—without IP validation or pinned DNS resolution. | High | Fixed | Added `resolveSafePrinterAddress` and `isUnsafeNetworkPrinterIp` to validate literal and resolved IPs before opening TCP sockets, pinning the resolved address while preserving RFC1918 LAN and loopback (`127.0.0.1`) ESC/POS printers and returning HTTP `400` on blocked targets. |
| Outbound Network Printer Connection (Desktop Rust) | `src-tauri/src/hardware/printer.rs` | 503 | Tauri's native `print_network_escpos` command resolved `host:port` and connected without filtering unspecified, link-local, multicast, or IPv4-mapped restricted addresses. | High | Fixed | Added `is_unsafe_printer_ip` and checked every resolved `SocketAddr` candidate before opening a TCP stream to ports `9100–9109`. |
| Windows Raw Spooler Command Construction | `server/src/modules/hardwareRoutes.ts` | 394 | `sendWindowsRawEscpos` interpolated `printerName` and the temporary spool file path directly inside a PowerShell `-Command` string literal, leaving special characters or quotes unescaped. | Medium | Fixed | Replaced dynamic script interpolation with a static PowerShell script that reads `$env:MORBIL_PRINTER_NAME` and `$env:MORBIL_TMP_FILE` passed via `execFileAsync` environment variables. |
| Cross-Tenant Branch Scoping & Multi-Tenant Record Isolation | `server/src/modules/verticalRoutes.ts` | 336 | Several hospitality/pharmacy creation handlers accepted `branchId` without verifying ownership under `:businessId`, and several table/room/inventory queries omitted `business_id` predicates; `sync/queue`, `sync/push`, and `inventory/stock/{adjust,transfer}` had similar gaps. | High | Fixed | Added `branches WHERE id = ? AND business_id = ?` checks (and `table.branch_id === branchId` checks) across vertical, sync, and reporting endpoints, plus explicit `AND business_id = ?` predicates on branch inventory, table, room, batch, and folio updates. |
| Subprocess Environment Secret Leakage | `server/src/modules/hardwareRoutes.ts` | 461 | `sendWindowsRawEscpos` spread `...process.env` into the `powershell.exe` child process environment, exposing server environment variables (`MORBIL_SUPER_ADMIN_SECRET`, API keys, SMTP credentials) to the printer subprocess. | Medium | Fixed | Replaced `...process.env` with an explicit allowlist containing only standard Windows system path/temp variables alongside `MORBIL_PRINTER_NAME` and `MORBIL_TMP_FILE`. |
| Remote Password Recovery Code Disclosure | `server/src/modules/authRoutes.ts` | 425 | `POST /password-recovery/request` returned `localRecoveryCode` whenever SMTP was unconfigured in non-production mode without checking whether the request originated locally or through a forwarded proxy. | High | Fixed | Restricted `localRecoveryCode` responses to direct, non-forwarded loopback workstation callers (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`) in non-production mode when SMTP is unconfigured. |
| Role Privilege Escalation on Member Management | `server/src/modules/businessRoutes.ts` | 587 | Staff with `manage_employees` permission (such as Branch Managers) could assign the `business_owner` role, suspend an owner, or reset an owner's or super administrator's password within the business. | High | Fixed | Enforced owner/super-admin authorization across `POST /:businessId/members`, `PATCH /:businessId/members/:memberId`, and `POST /:businessId/members/:memberId/reset-password`, returning HTTP `403` for non-owners. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Authentication & Session Hashing | `server/src/modules/authRoutes.ts` | Password hashes use `crypto.scryptSync` with per-user salts and timing-safe checks; session tokens are hashed (`sha256Hex`) before storage and lookup. |
| Role-Based & Business Isolation | `server/src/middleware/authMiddleware.ts` | Every protected `/api/businesses/:businessId/*` route verifies the bearer session, active membership in `:businessId`, and explicit capability permissions (`view_records`, `create_records`, `manage_stock`, `process_refunds`, `change_business_settings`, etc.). |
| SQLite Disk Durability & Graceful Shutdown | `server/src/database/sqlite.ts`, `server.ts` | File-backed SQLite enables `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = FULL`, and `PRAGMA busy_timeout = 5000`; server shutdown runs `PRAGMA wal_checkpoint(TRUNCATE)` before closing. |
| SQL Query Safety | `server/src/modules/` | Database reads and writes use bound `?` parameters through `node:sqlite` prepared statements rather than string concatenation of user values. |
| Client Secret & Token Hygiene | `vite.config.ts`, `src/services/apiClient.ts` | Only `VITE_` and `TAURI_ENV_` variables are exposed to the client bundle; active session bearer tokens remain in memory (`inMemoryToken`) without unguarded global secret leakage. |
| Backup Integrity Verification | `server/src/modules/accountingReportsRoutes.ts` | Backup exports exclude `users`, `user_sessions`, and `password_reset_tokens`, sign normalized business records with a SHA-256 digest (`checksumSha256`), and verify `schemaVersion`, ownership, and checksums inside an `IMMEDIATE` transaction before restoring. |
| CSV Formula Neutralization | `server/src/modules/accountingReportsRoutes.ts` | Exported CSV cells escape quotes and prefix spreadsheet formula triggers (`=`, `+`, `-`, `@`, tab, CR) so spreadsheets cannot interpret exported values as formulas. |

---

## PoC Verification

### 1. Server-Side Request Forgery Prevention on Network Printer Endpoints

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Outbound TCP Target (SSRF) |
| Impact | High |
| Affected File | `server/src/modules/hardwareRoutes.ts:310`, `src-tauri/src/hardware/printer.rs:503` |
| Test Scenario | `POST /api/businesses/:businessId/hardware/print-escpos` with `targetType: "network"` and hosts `169.254.169.254`, `0.0.0.0`, `224.0.0.1`, `[fe80::1]`, and `::ffff:169.254.169.254` on port `9100`. |

#### How It Was Fixed
Both the Express hardware router and the Tauri Rust command validate literal IP addresses and all DNS-resolved IP candidates against restricted ranges (`0.0.0.0/8`, `169.254.0.0/16`, `224.0.0.0+`, `::`, `fe80::/10`, `ff00::/8`, and IPv4-mapped IPv6 equivalents) before initiating any outbound socket connection, while pinning the validated IP during `socket.connect` so DNS rebinding cannot bypass the check.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /:businessId/hardware/print-escpos` with authenticated `create_records` permission. | Input validated (`targetType`, port `9100–9109`, payload size). |
| 2 | `sendNetworkEscpos` invokes `resolveSafePrinterAddress` at `server/src/modules/hardwareRoutes.ts:310`. | `isUnsafeNetworkPrinterIp` evaluates literal or DNS-resolved address. |
| 3 | IP matches restricted range; throws `NetworkPrinterValidationError` and returns HTTP `400`. | **Handled Safely** (zero outbound TCP packet sent; verified in `tests/audit.regression.test.ts`). |

---

### 2. Windows Spooler PowerShell & Subprocess Environment Isolation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Shell Script Interpolation & Environment Variable Exposure |
| Impact | Medium |
| Affected File | `server/src/modules/hardwareRoutes.ts:394` |
| Test Scenario | Calling `sendWindowsRawEscpos` with a printer name containing quotes/subexpressions while server secrets exist in `process.env`. |

#### How It Was Fixed
Removed template string interpolation of `printerName` and `tmpFile` inside PowerShell `-Command`, reading `$env:MORBIL_PRINTER_NAME` and `$env:MORBIL_TMP_FILE` instead, and replaced `...process.env` with an explicit allowlist of minimal Windows OS environment variables.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `printerName` passes length validation and enters `sendWindowsRawEscpos`. | Raw ESC/POS payload is written to a generated temp file in `os.tmpdir()`. |
| 2 | `safeEnv` copies only `SystemRoot`, `WINDIR`, `ComSpec`, `PATH`, `TEMP`, `TMP`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, plus `MORBIL_PRINTER_NAME` and `MORBIL_TMP_FILE`. | Server secrets (`MORBIL_SUPER_ADMIN_SECRET`, API keys, DB config) are stripped before spawning `powershell.exe`. |
| 3 | `[MorbilRawPrint]::OpenPrinter($printerName, ...)` treats `$env:MORBIL_PRINTER_NAME` strictly as a literal string argument. | **Handled Safely** |

---

### 3. Cross-Tenant `branchId` Isolation on Sync & Vertical Operations

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Business Reference / Missing Ownership Check |
| Impact | High |
| Affected File | `server/src/modules/accountingReportsRoutes.ts:970`, `server/src/modules/verticalRoutes.ts:336` |
| Test Scenario | Authenticated owner of Business A submits `POST /sync/queue`, `POST /vertical/restaurant/reservations`, or `POST /vertical/hotel/rooms` supplying a `branchId` belonging to Business B. |

#### How It Was Fixed
Added explicit `SELECT id FROM branches WHERE id = ? AND business_id = ?` verification before inserting queued sync items, reservations, orders, hotel rooms, or pharmacy prescriptions, and added `AND business_id = ?` predicates on all branch inventory, batch, table, room, and folio mutations.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives for Business A with a token authorized for Business A, carrying Business B's `branchId`. | Middleware verifies membership in Business A only. |
| 2 | Handler queries `branches WHERE id = ? AND business_id = ?`. | Query returns `undefined` because `branchId` belongs to Business B. |
| 3 | Handler exits immediately with HTTP `404` before any database insert occurs. | **Handled Safely** (verified in `tests/audit.regression.test.ts`). |

---

### 4. Remote Recovery Secret Omission & Manager-to-Owner Privilege Boundaries

#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Recovery Code Disclosure & Role Escalation |
| Impact | High |
| Affected File | `server/src/modules/authRoutes.ts:425`, `server/src/modules/businessRoutes.ts:587` |
| Test Scenario | (A) Requesting password recovery with `X-Forwarded-For: 203.0.113.10`; (B) A `branch_manager` attempting to reset a `business_owner` password, suspend the owner, or assign `role_business_owner`. |

#### How It Was Fixed
`POST /password-recovery/request` inspects `X-Forwarded-For` and socket IP so `localRecoveryCode` is never returned to non-loopback or proxied requests. Member management endpoints check `callerIsOwnerOrAdmin` and return HTTP `403` whenever a non-owner attempts to assign `business_owner` or alter/reset an owner or super-admin account.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Proxied request hits `/api/auth/password-recovery/request` with `X-Forwarded-For: 203.0.113.10`. | `forwardedIp` is non-empty and `allowLocalRecoveryPreview` evaluates to `false`; response omits `localRecoveryCode`. |
| 2 | `branch_manager` calls `POST /members/:ownerId/reset-password`, `PATCH /members/:ownerId`, or `POST /members` with `role_business_owner`. | `callerIsOwnerOrAdmin` evaluates to `false` against `target_role_slug === 'business_owner'` / `role.slug === 'business_owner'`. |
| 3 | Endpoints reject all three escalation attempts with HTTP `403`. | **Handled Safely** (verified in `tests/audit.regression.test.ts`). |
