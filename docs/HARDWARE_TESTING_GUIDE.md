# MorBil POS — Real Hardware & Device Testing Guide

This guide covers verification and real-device setup for **barcode scanners**, **camera barcode scanning**, **label printing**, and **receipt printers** in **MorBil POS** (Windows Tauri 2 desktop app + local Node/Express runtime).

---

## 1. Prerequisites & Windows Build Verification

This codebase includes native Rust/Windows Win32 spooler and ESC/POS TCP integrations in `src-tauri/src/hardware/`. Because Windows Win32 APIs (`winspool.drv`, `gdi32`) only compile natively on Windows targets:

On a **Windows 10 / 11** workstation with Rust (`rustup` MSVC toolchain) and Node.js 22+ installed:

```bash
npm install
npm test
npm run lint
npm run build

# Verify native Rust / Windows Win32 hardware module compilation
cd src-tauri
cargo check
cargo test

# Run Tauri 2 Windows Desktop in development
cd ..
npx tauri dev

# Build signed/installable Windows MSI/NSIS bundle
npx tauri build
```

---

## 2. Barcode Scanner Setup & Physical Verification

### A. USB Wired, Bluetooth HID, and 2.4GHz Wireless HID Scanners
MorBil POS communicates with standard 1D (`EAN-13`, `EAN-8`, `UPC-A`, `UPC-E`, `Code 128`, `Code 39`) and 2D/QR HID keyboard-wedge scanners without vendor lock-in or camera permissions.

1. **Scanner Hardware Configuration:**
   - Ensure the scanner is paired in **HID Keyboard Mode** (USB plug-and-play, USB wireless dongle, or Bluetooth HID pairing in Windows Bluetooth settings).
   - Program the scanner's suffix/terminator to **Carriage Return (`Enter`)** or **Horizontal Tab (`Tab`)** using the scanner manufacturer's manual sheet.
2. **MorBil Settings (`Settings → Hardware & Devices → Section A`):**
   - Enable **USB / Bluetooth HID Keyboard-Wedge Scanners**.
   - Set **Scan Suffix Mode** to `Enter`, `Tab`, or `Enter or Tab`.
   - Default **Max Inter-Key Delay** is `65 ms` (increase to `95–120 ms` only for slower older Bluetooth scanners).
   - Use **Live HID & Format Scanner Test** right on the settings page to pull the trigger and verify the decoded string, detected symbology, and status.
3. **POS Checkout Verification:**
   - Open **POS Terminal** without clicking inside any input field and scan a registered `EAN-13`, `UPC-A`, `Code 128`, or variation barcode.
   - Verify the item is added automatically to the cart.
   - Scan the **same barcode a second time** after the duplicate cooldown window (~450ms) and verify quantity increments cleanly (`1 → 2`).
   - Focus the customer name or discount input and **type slowly on a normal keyboard**—confirm MorBil POS does **not** treat normal typing as barcode scans.
   - Scan an **unregistered barcode** and verify the clear **Unregistered Barcode Scanned** prompt appears, allowing an authorized user (`edit_records`) to link it directly to an existing product or variation.
4. **Offline Lookup Verification:**
   - Open POS Checkout once while connected so the catalog barcode index syncs locally.
   - Temporarily stop network connectivity and scan a barcode; verify lookup continues to resolve locally from the saved barcode index.
5. **Stock Receiving & Counting Verification (`Products & Inventory → Stock Control & Transfers`):**
   - Scan a registered product or variation barcode into **Stock Adjustment & Goods Receipt**.
   - Confirm product & variation auto-select; scan repeatedly to increment the received/counted quantity before posting.

---

## 3. Camera Barcode & QR Scanning

*Ordinary USB/Bluetooth HID scanners never ask for or require camera access.*

1. Open **POS Checkout** or **Inventory → Catalog & Pricing** and click **Camera Scan**.
2. Grant browser/WebView2 camera permission when prompted.
3. Test device switching when both a laptop webcam and external USB camera are connected.
4. Enable **Continuous scan** to scan multiple items in sequence without closing the modal.
5. Click **Close Camera** (or press `Esc`) and confirm the hardware camera LED turns off immediately (all `MediaStreamTrack` tracks stopped).
6. Deny camera permission in OS/browser settings and verify MorBil displays **Permission required** / **Unavailable** honestly (never falsely claiming **Connected**).

---

## 4. Barcode Generation, Multi-Barcode & Label Printing

1. In **Products & Inventory → Catalog & Pricing**:
   - Create/edit a product and use **EAN-13** or **Code 128** quick generators, or click the **Barcodes** row icon to manage multiple manufacturer/carton/variation barcodes per product.
   - Attempt to save an already-registered barcode in the same business and verify duplicate rejection (`409`).
   - Open **Barcodes CSV** to test non-destructive export and import (`sku,variant_sku,barcode,format,label`) and confirm existing product records and primary barcodes remain untouched.
   - Click **Batch Labels** or the row **Print Barcode Label** icon, select format (`Auto` / `Code 128` / `EAN-13` / `QR`) and copy quantities, and click **Print Labels** (prints `#morbil-printable-labels`).

---

## 5. Receipt Printers & Payment Safety

### A. Supported Connection Methods
| Connection Type | Recommended Setting in MorBil POS | Transport |
|---|---|---|
| USB Thermal Printer (installed Windows driver) | **Windows Spooler (Driver GDI)** or **Windows Raw ESC/POS** | `winspool.drv` / `gdi32` via Rust (`print_windows_document` / `print_raw_escpos`) |
| Bluetooth Thermal Printer (paired in Windows) | **Windows Spooler** (paired printer name) | Windows Print Spooler (`winspool.drv`) |
| Ethernet / LAN or Wi-Fi Thermal Printer | **Network ESC/POS (LAN / Wi-Fi TCP 9100)** | Raw TCP socket (`TcpStream` in Tauri Rust or `node:net` in Express) |
| A4 Office Printer / PDF Export | **System Print Dialog / A4 PDF** | Standard OS print sheet via `#morbil-printable-receipt` |

### B. Verification Checklist
1. Go to **Settings → Hardware & Devices → Section B (Receipt Printers)**:
   - Confirm **Installed Windows Printers** lists real OS-registered printers (no fake printers when none exist).
   - Select your default printer, set **58mm** or **80mm** width, optionally upload a business logo, and click **Save Hardware Settings**.
   - Restart the application and verify settings reload automatically.
   - Click **Print Test Receipt** and verify physical output shows aligned text, totals, cut command (`GS V`), and optional RJ11 cash drawer kick (`ESC p`).
2. **Checkout, Reprints, Refunds & Quotations:**
   - Enable **Auto-print receipt after confirmed payment** and complete a split payment sale (e.g. Cash + M-Pesa with reference code). Confirm the receipt prints automatically with business logo, branch info, cashier, line items, discounts, tax, payment references, change, and configured footer.
   - Open **POS → Receipts & Refunds**, reprint a receipt, and process a refund → click **Print Refund**.
   - Open **POS → Held Orders & Quotations** → click **Print** on a quotation (marked `QUOTATION / NOT PAID`).
3. **Payment & Print Failure Safety Verification:**
   - Verify pending or failed payments cannot be printed as `PAID` receipts (`verifySalePaymentsSafeForPaidReceipt` blocks printing and logs `failed`).
   - Intentionally disconnect/power off the thermal printer (or enter an unreachable LAN IP), complete a paid checkout, and confirm:
     1. The completed sale is **saved cleanly** and **not duplicated**.
     2. An amber **non-blocking print error banner** offers **Retry Print** and **Open Receipt Preview**.
     3. Turning the printer back on and clicking **Retry Print** prints the saved receipt successfully and records the attempt in `receipt_print_logs`.
