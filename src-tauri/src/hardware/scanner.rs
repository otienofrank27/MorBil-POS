use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannerCapabilitiesInfo {
    pub hid_keyboard_wedge_supported: bool,
    pub serial_hid_notes: String,
    pub platform: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BarcodeValidationResult {
    pub valid: bool,
    pub normalized: String,
    pub detected_format: String,
    pub reason: Option<String>,
}

fn validate_ean_upc_check_digit(digits: &str) -> bool {
    let nums: Vec<u32> = digits.chars().filter_map(|c| c.to_digit(10)).collect();
    if nums.len() != digits.len() || nums.len() < 2 {
        return false;
    }
    let check = nums[nums.len() - 1];
    let payload = &nums[..nums.len() - 1];
    let mut sum = 0u32;
    for (idx, d) in payload.iter().rev().enumerate() {
        let weight = if idx % 2 == 0 { 3 } else { 1 };
        sum += d * weight;
    }
    let computed = (10 - (sum % 10)) % 10;
    computed == check
}

#[tauri::command]
pub fn list_scanner_capabilities() -> ScannerCapabilitiesInfo {
    ScannerCapabilitiesInfo {
        hid_keyboard_wedge_supported: true,
        serial_hid_notes:
            "USB wired, Bluetooth HID, and 2.4GHz wireless barcode scanners transmit into the MorBil POS keyboard-wedge input listener without extra drivers."
                .to_string(),
        platform: std::env::consts::OS,
    }
}

#[tauri::command]
pub fn validate_hardware_barcode(raw: String) -> BarcodeValidationResult {
    let normalized: String = raw
        .trim()
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect();

    if normalized.len() < 2 || normalized.len() > 128 {
        return BarcodeValidationResult {
            valid: false,
            normalized,
            detected_format: "UNKNOWN".to_string(),
            reason: Some("Barcode must be between 2 and 128 characters.".to_string()),
        };
    }

    if !normalized.chars().all(|c| ('!'..='~').contains(&c)) {
        return BarcodeValidationResult {
            valid: false,
            normalized,
            detected_format: "UNKNOWN".to_string(),
            reason: Some("Barcode contains unsupported control or non-ASCII characters.".to_string()),
        };
    }

    let is_digits = normalized.chars().all(|c| c.is_ascii_digit());
    let detected_format = if is_digits && normalized.len() == 13 && validate_ean_upc_check_digit(&normalized) {
        "EAN13"
    } else if is_digits && normalized.len() == 8 && validate_ean_upc_check_digit(&normalized) {
        "EAN8"
    } else if is_digits && normalized.len() == 12 && validate_ean_upc_check_digit(&normalized) {
        "UPCA"
    } else if is_digits && (normalized.len() == 6 || normalized.len() == 8) {
        "UPCE"
    } else if normalized
        .chars()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || matches!(c, '-' | '.' | '$' | '/' | '+' | '%'))
    {
        "CODE39"
    } else {
        "CODE128"
    };

    BarcodeValidationResult {
        valid: true,
        normalized,
        detected_format: detected_format.to_string(),
        reason: None,
    }
}
