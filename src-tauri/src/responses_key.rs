#[derive(Clone, Copy)]
#[repr(u8)]
pub(crate) enum Provider {
    OpenAI = 0,
    Gemini = 1,
}

impl Provider {
    pub(crate) fn sidecar_action(self) -> &'static str {
        match self {
            Self::OpenAI => "replaceResponsesCredential",
            Self::Gemini => "replaceGeminiCredential",
        }
    }
}

extern "C" {
    fn a2acraft_api_key_read(provider: u8, out: *mut u8, capacity: usize) -> usize;
    fn a2acraft_api_key_configure(provider: u8, japanese: u8) -> i32;
}

pub(crate) fn read(provider: Provider) -> Option<String> {
    let mut key = [0u8; 1024];
    // SAFETY: the native helper only writes at most the passed capacity.
    let length = unsafe { a2acraft_api_key_read(provider as u8, key.as_mut_ptr(), key.len()) };
    let value = key.get(..length).filter(|x| !x.is_empty())
        .and_then(|x| std::str::from_utf8(x).ok()).map(str::to_owned);
    key.fill(0);
    value
}

pub(crate) fn configure(provider: Provider, japanese: bool) -> Result<i32, String> {
    // SAFETY: the native helper checks the AppKit main thread before showing UI.
    match unsafe { a2acraft_api_key_configure(provider as u8, u8::from(japanese)) } {
        action @ 0..=2 => Ok(action),
        -2 => Err(if japanese { "A2ACraftのキーは既に保存されています。上書きしませんでした。" } else { "A2ACraft already has a saved key. It was not overwritten." }.into()),
        -3 => Err(if japanese { "craftのキーを読み込めませんでした。既存のキーは変更していません。" } else { "Could not read the saved craft key. No key was changed." }.into()),
        _ => Err(if japanese { "キーチェーンのキーを更新できませんでした。入力とキーチェーンの状態を確認してください。" } else { "Could not update the key. Check the entry and the state of Keychain." }.into()),
    }
}
