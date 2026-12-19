extern "C" {
    fn a2acraft_responses_key_read(out: *mut u8, capacity: usize) -> usize;
    fn a2acraft_responses_key_configure(japanese: u8) -> i32;
}

pub(crate) fn read() -> Option<String> {
    let mut key = [0u8; 1024];
    // SAFETY: the native helper only writes at most the passed capacity.
    let length = unsafe { a2acraft_responses_key_read(key.as_mut_ptr(), key.len()) };
    let value = key.get(..length).filter(|x| !x.is_empty())
        .and_then(|x| std::str::from_utf8(x).ok()).map(str::to_owned);
    key.fill(0);
    value
}

pub(crate) fn configure(japanese: bool) -> Result<i32, String> {
    // SAFETY: the native helper checks the AppKit main thread before showing UI.
    match unsafe { a2acraft_responses_key_configure(u8::from(japanese)) } {
        action @ 0..=2 => Ok(action),
        _ => Err("Could not update the Responses API key in Keychain.".into()),
    }
}
