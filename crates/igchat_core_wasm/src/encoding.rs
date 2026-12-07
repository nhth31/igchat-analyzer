use std::borrow::Cow;

#[inline(always)]
fn has_mojibake_candidate(input: &str) -> bool {
    // Mojibake sequence starts with a Latin-1 character in range 0xC2..=0xF4
    // In UTF-8, characters U+00C2..=U+00F4 are encoded as 2 bytes:
    // First byte is 0xC3, second byte is in 0x82..=0xB4
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    while i + 1 < len {
        if bytes[i] == 0xC3 && (0x82..=0xB4).contains(&bytes[i + 1]) {
            return true;
        }
        i += 1;
    }
    false
}

pub fn fix_encoding_cow<'a>(input: &'a str) -> Cow<'a, str> {
    if input.is_empty() {
        return Cow::Borrowed("");
    }

    // Fast path: if there is no Latin-1 character in 0xC2..=0xF4,
    // the string cannot contain any mojibake UTF-8 serialized byte sequence!
    if !has_mojibake_candidate(input) {
        return Cow::Borrowed(input);
    }

    // Slow path: scan and decode directly into String without Vec<char>
    let mut result = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();

    while let Some(c) = chars.next() {
        let code = c as u32;

        // 2-byte sequence: C2..=DF followed by 80..=BF
        if (0xC2..=0xDF).contains(&code) {
            if let Some(&next_c) = chars.peek() {
                let c2 = next_c as u32;
                if (0x80..=0xBF).contains(&c2) {
                    let bytes = [code as u8, c2 as u8];
                    if let Ok(decoded) = std::str::from_utf8(&bytes) {
                        result.push_str(decoded);
                        chars.next(); // consume peeked char
                        continue;
                    }
                }
            }
        }

        // 3-byte sequence:
        // E0 followed by A0..=BF, 80..=BF
        // E1..=EC | EE..=EF followed by 80..=BF, 80..=BF
        // ED followed by 80..=9F, 80..=BF
        if (0xE0..=0xEF).contains(&code) {
            let mut clone_iter = chars.clone();
            if let (Some(next1), Some(next2)) = (clone_iter.next(), clone_iter.next()) {
                let c2 = next1 as u32;
                let c3 = next2 as u32;
                let valid = match code {
                    0xE0 => (0xA0..=0xBF).contains(&c2) && (0x80..=0xBF).contains(&c3),
                    0xE1..=0xEC | 0xEE..=0xEF => (0x80..=0xBF).contains(&c2) && (0x80..=0xBF).contains(&c3),
                    0xED => (0x80..=0x9F).contains(&c2) && (0x80..=0xBF).contains(&c3),
                    _ => false,
                };
                if valid {
                    let bytes = [code as u8, c2 as u8, c3 as u8];
                    if let Ok(decoded) = std::str::from_utf8(&bytes) {
                        result.push_str(decoded);
                        chars.next();
                        chars.next();
                        continue;
                    }
                }
            }
        }

        // 4-byte sequence:
        // F0 followed by 90..=BF, 80..=BF, 80..=BF
        // F1..=F3 followed by 80..=BF, 80..=BF, 80..=BF
        // F4 followed by 80..=8F, 80..=BF, 80..=BF
        if (0xF0..=0xF4).contains(&code) {
            let mut clone_iter = chars.clone();
            if let (Some(next1), Some(next2), Some(next3)) = (clone_iter.next(), clone_iter.next(), clone_iter.next()) {
                let c2 = next1 as u32;
                let c3 = next2 as u32;
                let c4 = next3 as u32;
                let valid = match code {
                    0xF0 => (0x90..=0xBF).contains(&c2) && (0x80..=0xBF).contains(&c3) && (0x80..=0xBF).contains(&c4),
                    0xF1..=0xF3 => (0x80..=0xBF).contains(&c2) && (0x80..=0xBF).contains(&c3) && (0x80..=0xBF).contains(&c4),
                    0xF4 => (0x80..=0x8F).contains(&c2) && (0x80..=0xBF).contains(&c3) && (0x80..=0xBF).contains(&c4),
                    _ => false,
                };
                if valid {
                    let bytes = [code as u8, c2 as u8, c3 as u8, c4 as u8];
                    if let Ok(decoded) = std::str::from_utf8(&bytes) {
                        result.push_str(decoded);
                        chars.next();
                        chars.next();
                        chars.next();
                        continue;
                    }
                }
            }
        }

        result.push(c);
    }

    Cow::Owned(result)
}

pub fn fix_encoding(input: &str) -> String {
    fix_encoding_cow(input).into_owned()
}

pub fn fix_encoding_batch(inputs: Vec<String>) -> Vec<String> {
    inputs.into_iter().map(|s| fix_encoding(&s)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fix_encoding() {
        assert_eq!(
            fix_encoding("Ä\u{0090}Æ°á»\u{009d}ng chÃ¢n trá»\u{009d}i"),
            "Đường chân trời"
        );
        assert_eq!(
            fix_encoding("Đường chân trời — café 😊"),
            "Đường chân trời — café 😊"
        );
        assert_eq!(
            fix_encoding("Ä\u{0090}Æ°á»\u{009d}ng chÃ¢n trá»\u{009d}i 😊"),
            "Đường chân trời 😊"
        );
    }
}
