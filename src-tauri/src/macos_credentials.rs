//! macOS-only XPC store. The signed service is pinned independently of app versions.
use std::ffi::{CStr, CString};
extern "C" {
    fn kv_credentials_request(
        operation: *const std::ffi::c_char,
        account: *const std::ffi::c_char,
        input: *const u8,
        input_length: usize,
        output: *mut u8,
        capacity: usize,
        output_length: *mut usize,
        error: *mut std::ffi::c_char,
        error_capacity: usize,
    ) -> i32;
}
pub fn request(operation: &str, account: &str, data: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let operation = CString::new(operation).map_err(|_| "認証操作が不正です")?;
    let account = CString::new(account).map_err(|_| "認証先が不正です")?;
    let mut output = zeroize::Zeroizing::new([0u8; 64]);
    let mut length = 0;
    let mut error = [0i8; 1024];
    let status = unsafe {
        kv_credentials_request(
            operation.as_ptr(),
            account.as_ptr(),
            data.as_ptr(),
            data.len(),
            output.as_mut_ptr(),
            output.len(),
            &mut length,
            error.as_mut_ptr(),
            error.len(),
        )
    };
    match status {
        0 => Ok(Some(output[..length].to_vec())),
        -25300 => Ok(None),
        _ => {
            let message = unsafe { CStr::from_ptr(error.as_ptr()) }.to_string_lossy();
            if message.is_empty() {
                Err(format!(
                    "認証部品のキーチェーン操作に失敗しました (OSStatus {status})"
                ))
            } else {
                Err(message.into_owned())
            }
        }
    }
}
