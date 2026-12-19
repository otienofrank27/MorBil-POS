use serde::{Deserialize, Serialize};
use std::io::Write;
use std::net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::Mutex;
use std::time::Duration;

static SPOOL_MUTEX: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPrinterInfo {
    pub name: String,
    pub driver_name: String,
    pub port_name: String,
    pub status: String,
    pub is_default: bool,
    pub is_online: bool,
    pub is_shared: bool,
    pub connection_type: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterStatusReport {
    pub printer_name: String,
    pub status: String,
    pub is_online: bool,
    pub detail: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsDocumentPrintRequest {
    pub printer_name: String,
    pub document_title: String,
    pub lines: Vec<String>,
    pub paper_width: String,
    #[serde(default = "default_font_size")]
    pub font_size: String,
    pub copies: u32,
}

fn default_font_size() -> String {
    "normal".to_string()
}

fn infer_connection_type(port_name: &str, driver_name: &str) -> String {
    let port = port_name.to_lowercase();
    let driver = driver_name.to_lowercase();
    if port.contains("pdf")
        || port.contains("xps")
        || port.contains("nul:")
        || port.contains("portprompt")
        || driver.contains("pdf")
        || driver.contains("onenote")
        || driver.contains("fax")
    {
        return "virtual".to_string();
    }
    if port.contains("usb") {
        return "usb".to_string();
    }
    if port.contains("bth") || port.contains("bluetooth") {
        return "bluetooth".to_string();
    }
    if port.contains("wsd")
        || port.contains("tcp")
        || port.contains("ip_")
        || port.starts_with("\\\\")
    {
        return "network".to_string();
    }
    let first_seg = port.split(':').next().unwrap_or("");
    if first_seg.split('.').count() == 4
        && first_seg.split('.').all(|part| part.parse::<u8>().is_ok())
    {
        return "network".to_string();
    }
    "unknown".to_string()
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.len() % 4 != 0 {
        return Err("Invalid base64 payload length.".to_string());
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    let bytes = cleaned.as_bytes();
    let val = |b: u8| -> Result<u8, String> {
        match b {
            b'A'..=b'Z' => Ok(b - b'A'),
            b'a'..=b'z' => Ok(b - b'a' + 26),
            b'0'..=b'9' => Ok(b - b'0' + 52),
            b'+' => Ok(62),
            b'/' => Ok(63),
            _ => Err("Invalid base64 character.".to_string()),
        }
    };

    for chunk in bytes.chunks_exact(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let pad_c = chunk[2] == b'=';
        let pad_d = chunk[3] == b'=';
        let c = if pad_c { 0 } else { val(chunk[2])? };
        let d = if pad_d { 0 } else { val(chunk[3])? };

        out.push((a << 2) | (b >> 4));
        if !pad_c {
            out.push((b << 4) | (c >> 2));
        }
        if !pad_d {
            out.push((c << 6) | d);
        }
    }
    Ok(out)
}

#[cfg(windows)]
mod winspool_impl {
    use super::*;
    use std::ffi::c_void;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Graphics::Gdi::{
        CreateDCW, CreateFontW, DeleteDC, DeleteObject, SelectObject, TextOutW,
        CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_QUALITY,
        FF_MODERN, FIXED_PITCH, FW_NORMAL, OUT_DEFAULT_PRECIS, HDC,
    };
    use windows::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, EnumPrintersW, GetDefaultPrinterW,
        GetPrinterW, OpenPrinterW, StartDocPrinterW, StartPagePrinter, WritePrinter, DOC_INFO_1W,
        PRINTER_ATTRIBUTE_SHARED, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_2W,
        PRINTER_STATUS_ERROR, PRINTER_STATUS_OFFLINE, PRINTER_STATUS_PAPER_OUT,
        PRINTER_STATUS_PAUSED, PRINTER_STATUS_PRINTING, PRINTER_STATUS_WARMING_UP,
    };

    #[repr(C)]
    struct DocInfoW {
        cb_size: i32,
        document_name: PCWSTR,
        output: PCWSTR,
        data_type: PCWSTR,
        flags: u32,
    }

    #[link(name = "gdi32")]
    unsafe extern "system" {
        #[link_name = "StartDocW"]
        fn gdi_start_doc(hdc: HDC, info: *const DocInfoW) -> i32;

        #[link_name = "StartPage"]
        fn gdi_start_page(hdc: HDC) -> i32;

        #[link_name = "EndPage"]
        fn gdi_end_page(hdc: HDC) -> i32;
 
        #[link_name = "EndDoc"]
        fn gdi_end_doc(hdc: HDC) -> i32;
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn pcwstr_to_string(ptr: PWSTR) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while *ptr.0.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr.0, len))
    }

    fn map_status_flags(status: u32) -> (String, bool) {
        if (status & PRINTER_STATUS_OFFLINE) != 0 {
            return ("Offline".to_string(), false);
        }
        if (status & PRINTER_STATUS_PAPER_OUT) != 0 {
            return ("Paper Out".to_string(), false);
        }
        if (status & PRINTER_STATUS_ERROR) != 0 {
            return ("Error".to_string(), false);
        }
        if (status & PRINTER_STATUS_PAUSED) != 0 {
            return ("Paused".to_string(), false);
        }
        if (status & PRINTER_STATUS_PRINTING) != 0 {
            return ("Printing".to_string(), true);
        }
        if (status & PRINTER_STATUS_WARMING_UP) != 0 {
            return ("Warmup".to_string(), true);
        }
        ("Ready".to_string(), true)
    }

    fn get_default_printer_name() -> String {
        let mut size = 0u32;

        unsafe {
            let _ = GetDefaultPrinterW(PWSTR(std::ptr::null_mut()), &mut size);

            if size == 0 {
                return String::new();
            }

            let mut buf = vec![0u16; size as usize];

            if GetDefaultPrinterW(PWSTR(buf.as_mut_ptr()), &mut size).as_bool() {
                let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                String::from_utf16_lossy(&buf[..end])
            } else {
                String::new()
            }
        }
    }

    pub fn list_printers() -> Result<Vec<InstalledPrinterInfo>, String> {
        let default_name = get_default_printer_name();
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed = 0u32;
        let mut returned = 0u32;

        unsafe {
            let _ = EnumPrintersW(flags, PCWSTR::null(), 2, None, &mut needed, &mut returned);
            if needed == 0 {
                return Ok(Vec::new());
            }
            let mut buffer = vec![0u8; needed as usize];
            EnumPrintersW(
                flags,
                PCWSTR::null(),
                2,
                Some(&mut buffer),
                &mut needed,
                &mut returned,
            )
            .map_err(|e| format!("Failed to enumerate Windows printers: {e}"))?;

            let info_slice = std::slice::from_raw_parts(
                buffer.as_ptr() as *const PRINTER_INFO_2W,
                returned as usize,
            );

            let mut printers = Vec::with_capacity(info_slice.len());
            for info in info_slice {
                let name = pcwstr_to_string(info.pPrinterName);
                if name.trim().is_empty() {
                    continue;
                }
                let driver_name = pcwstr_to_string(info.pDriverName);
                let port_name = pcwstr_to_string(info.pPortName);
                let (status, is_online) = map_status_flags(info.Status);
                let is_default = !default_name.is_empty() && name.eq_ignore_ascii_case(&default_name);
                let is_shared = (info.Attributes & PRINTER_ATTRIBUTE_SHARED) != 0;
                let connection_type = infer_connection_type(&port_name, &driver_name);

                printers.push(InstalledPrinterInfo {
                    name,
                    driver_name,
                    port_name,
                    status,
                    is_default,
                    is_online,
                    is_shared,
                    connection_type,
                });
            }
            Ok(printers)
        }
    }

    pub fn printer_status(printer_name: &str) -> Result<PrinterStatusReport, String> {
        let wide_name = to_wide_null(printer_name);
        let mut handle = HANDLE::default();
        unsafe {
            OpenPrinterW(PCWSTR(wide_name.as_ptr()), &mut handle, None)
                .map_err(|e| format!("Printer '{printer_name}' could not be opened: {e}"))?;

            let mut needed = 0u32;
            let _ = GetPrinterW(handle, 2, None, &mut needed);
            if needed == 0 {
                let _ = ClosePrinter(handle);
                return Err(format!("Unable to query status for '{printer_name}'."));
            }
            let mut buffer = vec![0u8; needed as usize];
            let res = GetPrinterW(handle, 2, Some(&mut buffer), &mut needed);
            let _ = ClosePrinter(handle);
            res.map_err(|e| format!("GetPrinterW failed for '{printer_name}': {e}"))?;

            let info = &*(buffer.as_ptr() as *const PRINTER_INFO_2W);
            let (status, is_online) = map_status_flags(info.Status);
            let port_name = pcwstr_to_string(info.pPortName);
            Ok(PrinterStatusReport {
                printer_name: printer_name.to_string(),
                status: status.clone(),
                is_online,
                detail: format!("Windows Spooler status: {status} (Port: {port_name})"),
            })
        }
    }

    pub fn print_raw_bytes(printer_name: &str, payload: &[u8]) -> Result<(), String> {
        let _guard = SPOOL_MUTEX
            .lock()
            .map_err(|_| "Printer spool lock poisoned.".to_string())?;

        let wide_name = to_wide_null(printer_name);
        let mut doc_name = to_wide_null("MorBil POS Receipt");
        let mut data_type = to_wide_null("RAW");

        let mut handle = HANDLE::default();
        unsafe {
            OpenPrinterW(PCWSTR(wide_name.as_ptr()), &mut handle, None)
                .map_err(|e| format!("Could not open Windows printer '{printer_name}': {e}"))?;

            let mut doc_info = DOC_INFO_1W {
                pDocName: PWSTR(doc_name.as_mut_ptr()),
                pOutputFile: PWSTR::null(),
                pDatatype: PWSTR(data_type.as_mut_ptr()),
            };

            let job_id = StartDocPrinterW(handle, 1, &mut doc_info);
            if job_id == 0 {
                let _ = ClosePrinter(handle);
                return Err(format!("StartDocPrinterW failed for '{printer_name}'."));
            }

            if !StartPagePrinter(handle).as_bool() {
                let _ = EndDocPrinter(handle);
                let _ = ClosePrinter(handle);
                return Err(format!("StartPagePrinter failed for '{printer_name}'."));
            }

            let mut written = 0u32;
            let write_ok = WritePrinter(
                handle,
                payload.as_ptr() as *const c_void,
                payload.len() as u32,
                &mut written,
            )
            .as_bool();

            let _ = EndPagePrinter(handle);
            let _ = EndDocPrinter(handle);
            let _ = ClosePrinter(handle);

            if !write_ok || written == 0 {
                return Err(format!(
                    "Failed writing raw receipt bytes to '{printer_name}' (wrote {written} of {} bytes).",
                    payload.len()
                ));
            }
            Ok(())
        }
    }

    pub fn print_gdi_document(req: &WindowsDocumentPrintRequest) -> Result<(), String> {
        let _guard = SPOOL_MUTEX
            .lock()
            .map_err(|_| "Printer spool lock poisoned.".to_string())?;

        let wide_driver = to_wide_null("WINSPOOL");
        let wide_device = to_wide_null(&req.printer_name);
        let wide_title = to_wide_null(&req.document_title);
        let wide_font = to_wide_null("Consolas");

        let copies = req.copies.clamp(1, 5);
        for _ in 0..copies {
            unsafe {
                let hdc = CreateDCW(
                    PCWSTR(wide_driver.as_ptr()),
                    PCWSTR(wide_device.as_ptr()),
                    PCWSTR::null(),
                    None,
                );
                if hdc.is_invalid() {
                    return Err(format!(
                        "Could not open Windows print device context for '{}'.",
                        req.printer_name
                    ));
                }

                let doc_info = DocInfoW {
                    cb_size: std::mem::size_of::<DocInfoW>() as i32,
                    document_name: PCWSTR(wide_title.as_ptr()),
                    output: PCWSTR::null(),
                    data_type: PCWSTR::null(),
                    flags: 0,
                };

                if gdi_start_doc(hdc, &doc_info) <= 0 {
                    let _ = DeleteDC(hdc);
                    return Err(format!("Windows StartDocW failed for '{}'.", req.printer_name));
                }

                if gdi_start_page(hdc) <= 0 {
                    let _ = gdi_end_doc(hdc);
                    let _ = DeleteDC(hdc);
                    return Err(format!("Windows StartPage failed for '{}'.", req.printer_name));
                }

                let base_font_height = if req.paper_width == "58mm" {
                    24
                } else if req.paper_width == "80mm" {
                    26
                } else {
                    28
                };
                let font_height = match req.font_size.as_str() {
                    "small" => (base_font_height - 4).max(12),
                    "large" => base_font_height + 4,
                    _ => base_font_height,
                };
                let hfont = CreateFontW(
                    font_height,
                    0,
                    0,
                    0,
                    FW_NORMAL.0 as i32,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET.0 as u32,
                    OUT_DEFAULT_PRECIS.0 as u32,
                    CLIP_DEFAULT_PRECIS.0 as u32,
                    DEFAULT_QUALITY.0 as u32,
                    (FIXED_PITCH.0 | FF_MODERN.0) as u32,
                    PCWSTR(wide_font.as_ptr()),
                );
                let prev_font = if !hfont.is_invalid() {
                    Some(SelectObject(hdc, hfont))
                } else {
                    None
                };

                let mut y = 20i32;
                let line_step = font_height + 6;
                for line in &req.lines {
                    let wide_line: Vec<u16> = line.encode_utf16().collect();
                    let _ = TextOutW(hdc, 16, y, &wide_line);
                    y += line_step;
                }

                if let Some(old) = prev_font {
                    let _ = SelectObject(hdc, old);
                    let _ = DeleteObject(hfont);
                }

                let _ = gdi_end_page(hdc);
                let _ = gdi_end_doc(hdc);
                let _ = DeleteDC(hdc);
            }
        }
        Ok(())
    }
}

#[tauri::command]
pub fn list_installed_printers() -> Result<Vec<InstalledPrinterInfo>, String> {
    #[cfg(windows)]
    {
        winspool_impl::list_printers()
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn get_printer_status(printer_name: String) -> Result<PrinterStatusReport, String> {
    let trimmed = printer_name.trim();
    if trimmed.is_empty() {
        return Err("Printer name is required.".to_string());
    }
    #[cfg(windows)]
    {
        winspool_impl::printer_status(trimmed)
    }
    #[cfg(not(windows))]
    {
        Ok(PrinterStatusReport {
            printer_name: trimmed.to_string(),
            status: "Unavailable".to_string(),
            is_online: false,
            detail: "Windows Spooler status inspection is only available on Windows hosts."
                .to_string(),
        })
    }
}

#[tauri::command]
pub fn print_raw_escpos(
    printer_name: String,
    payload_base64: String,
    copies: Option<u32>,
) -> Result<(), String> {
    let trimmed = printer_name.trim();
    if trimmed.is_empty() {
        return Err("Target Windows printer name is required.".to_string());
    }
    let bytes = decode_base64(&payload_base64)?;
    if bytes.is_empty() || bytes.len() > 256 * 1024 {
        return Err("ESC/POS payload is empty or exceeds 256KB.".to_string());
    }
    let count = copies.unwrap_or(1).clamp(1, 5);

    #[cfg(windows)]
    {
        for _ in 0..count {
            winspool_impl::print_raw_bytes(trimmed, &bytes)?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (trimmed, bytes, count);
        Err("Windows raw spooler printing is only supported on Windows desktop builds.".to_string())
    }
}

#[tauri::command]
pub fn print_windows_document(request: WindowsDocumentPrintRequest) -> Result<(), String> {
    if request.printer_name.trim().is_empty() {
        return Err("Target Windows printer name is required.".to_string());
    }
    #[cfg(windows)]
    {
        winspool_impl::print_gdi_document(&request)
    }
    #[cfg(not(windows))]
    {
        let _ = request;
        Err("Windows driver document printing is only supported on Windows desktop builds.".to_string())
    }
}

fn is_unsafe_printer_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_unspecified() || v4.is_link_local() || v4.is_multicast() || v4.octets()[0] >= 240
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return mapped.is_unspecified()
                    || mapped.is_link_local()
                    || mapped.is_multicast()
                    || mapped.octets()[0] >= 240;
            }
            let first = v6.segments()[0];
            v6.is_unspecified() || v6.is_multicast() || (first & 0xffc0) == 0xfe80
        }
    }
}

#[tauri::command]
pub fn print_network_escpos(
    host: String,
    port: u16,
    payload_base64: String,
    copies: Option<u32>,
) -> Result<(), String> {
    let trimmed_host = host.trim();
    if trimmed_host.is_empty()
        || trimmed_host.len() > 128
        || !trimmed_host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
    {
        return Err("A valid LAN printer IP address or hostname is required.".to_string());
    }
    if !(9100..=9109).contains(&port) {
        return Err("LAN thermal printer port must be between 9100 and 9109.".to_string());
    }
    let bytes = decode_base64(&payload_base64)?;
    if bytes.is_empty() || bytes.len() > 256 * 1024 {
        return Err("ESC/POS payload is empty or exceeds 256KB.".to_string());
    }
    let count = copies.unwrap_or(1).clamp(1, 5);

    let _guard = SPOOL_MUTEX
        .lock()
        .map_err(|_| "Printer spool lock poisoned.".to_string())?;

    let addrs: Vec<SocketAddr> = format!("{trimmed_host}:{port}")
        .to_socket_addrs()
        .map_err(|e| format!("Failed resolving printer address {trimmed_host}:{port}: {e}"))?
        .collect();
    if addrs.is_empty() {
        return Err(format!("No socket address resolved for {trimmed_host}:{port}."));
    }
    for candidate in &addrs {
        if is_unsafe_printer_ip(candidate.ip()) {
            return Err(format!(
                "Refusing connection to restricted or link-local printer IP address ({}).",
                candidate.ip()
            ));
        }
    }
    let addr = addrs[0];

    for _ in 0..count {
        let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(4))
            .map_err(|e| format!("Failed to connect to printer {trimmed_host}:{port}: {e}"))?;
        let _ = stream.set_write_timeout(Some(Duration::from_secs(4)));
        stream
            .write_all(&bytes)
            .map_err(|e| format!("Failed sending ESC/POS data to {trimmed_host}:{port}: {e}"))?;
        let _ = stream.flush();
    }
    Ok(())
}
