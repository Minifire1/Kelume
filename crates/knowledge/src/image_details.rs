//! Takes the hidden details out of a picture before it is kept: where and
//! when a photo was taken, the camera, the author, comments, and anything
//! stuck on after the picture ends. Notes can be exported and printed, and a
//! photo's place should not go along unseen.
//!
//! The picture itself is copied byte for byte, never compressed again. What
//! is needed to show it right stays: its colors, its animation, and which way
//! up it goes. From the first part that cannot be read, the rest is kept as
//! it is, so a damaged picture shows no worse than before.

/// The orientation that means "as stored", which needs no note of its own.
const UPRIGHT: u8 = 1;

pub fn without_details(bytes: Vec<u8>, mime: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    let read = match mime {
        "image/jpeg" => jpeg(&bytes, &mut out),
        "image/png" => png(&bytes, &mut out),
        "image/gif" => gif(&bytes, &mut out),
        "image/webp" => webp(&bytes, &mut out),
        _ => Err(0),
    };
    if let Err(from) = read {
        out.extend_from_slice(&bytes[from..]);
    }
    if mime == "image/webp" {
        finish_webp(&mut out);
    }
    out
}

/// `Err` holds where the first unreadable part starts.
type Read = Result<(), usize>;

fn jpeg(b: &[u8], out: &mut Vec<u8>) -> Read {
    out.extend_from_slice(&b[..2]);
    let mut at = 2;
    loop {
        // Any number of FF bytes may come before a marker.
        let start = at;
        while b.get(at) == Some(&0xff) {
            at += 1;
        }
        let marker = *b.get(at).filter(|_| at > start).ok_or(start)?;
        at += 1;
        if marker == 0xd9 {
            out.extend_from_slice(&[0xff, 0xd9]);
            return Ok(());
        }
        let len = b.get(at..at + 2).map(|l| usize::from(u16::from_be_bytes([l[0], l[1]]))).ok_or(start)?;
        let data = b.get(at + 2..at + len).ok_or(start)?;
        let end = at + len;
        let keep = match marker {
            0xe0 | 0xee => true, // JFIF and Adobe: how colors are stored
            0xe2 => data.starts_with(b"ICC_PROFILE\0"),
            0xe1..=0xef | 0xfe => false,
            _ => true,
        };
        if keep {
            out.extend_from_slice(&[0xff, marker]);
            out.extend_from_slice(&b[at..end]);
        } else if let Some(turned) = data.strip_prefix(b"Exif\0\0").and_then(orientation) {
            let exif = [b"Exif\0\0".as_slice(), &orientation_only(turned)].concat();
            out.extend_from_slice(&[0xff, 0xe1]);
            out.extend_from_slice(&(exif.len() as u16 + 2).to_be_bytes());
            out.extend_from_slice(&exif);
        }
        at = end;
        if marker == 0xda {
            // The picture's data runs to the next real marker: FF 00 is an
            // FF in the data and D0 to D7 only mark places in it.
            while let Some(&byte) = b.get(at) {
                if byte == 0xff && !matches!(b.get(at + 1), Some(0x00 | 0xd0..=0xd7 | 0xff) | None) {
                    break;
                }
                at += 1;
            }
            out.extend_from_slice(&b[end..at]);
        }
    }
}

fn png(b: &[u8], out: &mut Vec<u8>) -> Read {
    out.extend_from_slice(&b[..8]);
    let mut at = 8;
    loop {
        let head = b.get(at..at + 8).ok_or(at)?;
        let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
        let kind = &head[4..];
        let chunk = b.get(at..at + 12 + len).ok_or(at)?;
        // A capital first letter marks a part the picture cannot do without.
        let keep = kind[0].is_ascii_uppercase()
            || matches!(
                kind,
                b"tRNS"
                    | b"cHRM"
                    | b"gAMA"
                    | b"iCCP"
                    | b"sBIT"
                    | b"sRGB"
                    | b"cICP"
                    | b"mDCV"
                    | b"cLLI"
                    | b"bKGD"
                    | b"hIST"
                    | b"pHYs"
                    | b"sPLT"
                    | b"acTL"
                    | b"fcTL"
                    | b"fdAT"
            );
        if keep {
            out.extend_from_slice(chunk);
        } else if kind == b"eXIf"
            && let Some(turned) = orientation(&chunk[8..8 + len])
        {
            let part = [b"eXIf".as_slice(), &orientation_only(turned)].concat();
            out.extend_from_slice(&(part.len() as u32 - 4).to_be_bytes());
            out.extend_from_slice(&part);
            out.extend_from_slice(&crc32(&part).to_be_bytes());
        }
        if kind == b"IEND" {
            return Ok(());
        }
        at += chunk.len();
    }
}

fn gif(b: &[u8], out: &mut Vec<u8>) -> Read {
    /// The bytes of the color table these flags announce.
    fn table(flags: u8) -> usize {
        if flags & 0x80 == 0 { 0 } else { 3 << ((flags & 7) + 1) }
    }
    /// Past the run of data blocks at `at`, each led by its length.
    fn past_blocks(b: &[u8], mut at: usize) -> Option<usize> {
        loop {
            let len = usize::from(*b.get(at)?);
            at += 1 + len;
            if len == 0 {
                return Some(at);
            }
        }
    }
    let mut at = 13 + table(*b.get(10).ok_or(0usize)?);
    out.extend_from_slice(b.get(..at).ok_or(0usize)?);
    loop {
        let (end, keep) = match *b.get(at).ok_or(at)? {
            0x3b => {
                out.push(0x3b);
                return Ok(());
            }
            0x21 => {
                let keep = match b.get(at + 1) {
                    Some(0xfe) => false, // a comment
                    // Of what programs add, only how often to repeat matters.
                    Some(0xff) => matches!(b.get(at + 3..at + 14), Some(b"NETSCAPE2.0" | b"ANIMEXTS1.0")),
                    _ => true,
                };
                (past_blocks(b, at + 2), keep)
            }
            0x2c => (b.get(at + 9).and_then(|flags| past_blocks(b, at + 11 + table(*flags))), true),
            _ => return Err(at),
        };
        let part = end.and_then(|end| b.get(at..end)).ok_or(at)?;
        if keep {
            out.extend_from_slice(part);
        }
        at += part.len();
    }
}

fn webp(b: &[u8], out: &mut Vec<u8>) -> Read {
    out.extend_from_slice(&b[..12]);
    let stated = 8 + u32::from_le_bytes([b[4], b[5], b[6], b[7]]) as usize;
    // What comes after the stated end is not part of the picture.
    let b = &b[..stated.clamp(12, b.len())];
    let mut at = 12;
    while at < b.len() {
        let head = b.get(at..at + 8).ok_or(at)?;
        let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
        let data = b.get(at + 8..at + 8 + len).ok_or(at)?;
        let end = (at + 8 + len + len % 2).min(b.len());
        match &head[..4] {
            b"VP8 " | b"VP8L" | b"VP8X" | b"ANIM" | b"ANMF" | b"ALPH" | b"ICCP" => out.extend_from_slice(&b[at..end]),
            b"EXIF" => {
                if let Some(turned) = orientation(data.strip_prefix(b"Exif\0\0").unwrap_or(data)) {
                    let exif = orientation_only(turned);
                    out.extend_from_slice(b"EXIF");
                    out.extend_from_slice(&(exif.len() as u32).to_le_bytes());
                    out.extend_from_slice(&exif);
                }
            }
            _ => {}
        }
        at = end;
    }
    Ok(())
}

/// Makes the file's own size and its list of parts fit what was kept.
fn finish_webp(out: &mut [u8]) {
    const HAS_EXIF: u8 = 0x08;
    const HAS_XMP: u8 = 0x04;
    let size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&size.to_le_bytes());
    if out.len() > 20 && &out[12..16] == b"VP8X" {
        let turned = out.windows(12).any(|w| w == b"EXIF\x1a\0\0\0MM\0*");
        out[20] &= !(HAS_XMP | if turned { 0 } else { HAS_EXIF });
    }
}

/// Which way up the picture goes, from its Exif data. `None` when upright or
/// not said.
fn orientation(tiff: &[u8]) -> Option<u8> {
    let little = match tiff.get(..4)? {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return None,
    };
    let short = |at: usize| {
        let b: [u8; 2] = tiff.get(at..at.checked_add(2)?)?.try_into().ok()?;
        Some(if little { u16::from_le_bytes(b) } else { u16::from_be_bytes(b) })
    };
    let long: [u8; 4] = tiff.get(4..8)?.try_into().ok()?;
    let list = if little { u32::from_le_bytes(long) } else { u32::from_be_bytes(long) } as usize;
    (0..usize::from(short(list)?))
        .map(|n| list + 2 + n * 12)
        .find(|at| short(*at) == Some(0x0112))
        .and_then(|at| short(at + 8))
        .and_then(|value| u8::try_from(value).ok())
        .filter(|value| (UPRIGHT + 1..=8).contains(value))
}

/// Exif data that says which way up the picture goes and nothing else.
fn orientation_only(value: u8) -> [u8; 26] {
    let mut tiff = *b"MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\0\0\0\0\0\0\0";
    tiff[19] = value;
    tiff
}

/// The checksum PNG puts after each part.
fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLACE: &[u8] = b"GPS 12.3456 N";

    /// Exif data (Intel byte order) with an orientation and a place.
    fn exif(turned: u8) -> Vec<u8> {
        let mut tiff = b"II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        tiff.extend_from_slice(&[turned, 0, 0, 0, 0, 0, 0, 0]);
        tiff.extend_from_slice(PLACE);
        tiff
    }

    fn holds(bytes: &[u8], part: &[u8]) -> bool {
        bytes.windows(part.len()).any(|w| w == part)
    }

    fn segment(marker: u8, data: &[u8]) -> Vec<u8> {
        [&[0xff, marker], (data.len() as u16 + 2).to_be_bytes().as_slice(), data].concat()
    }

    fn photo(turned: u8) -> Vec<u8> {
        [
            b"\xff\xd8".to_vec(),
            segment(0xe0, b"JFIF\0"),
            segment(0xe1, &[b"Exif\0\0".as_slice(), &exif(turned)].concat()),
            segment(0xe1, &[b"http://ns.adobe.com/xap/1.0/\0".as_slice(), PLACE].concat()),
            segment(0xe2, b"ICC_PROFILE\0\x01\x01colors"),
            segment(0xe2, &[b"MPF\0".as_slice(), PLACE].concat()),
            segment(0xed, PLACE),
            segment(0xfe, PLACE),
            segment(0xdb, b"table"),
            segment(0xda, b"scan"),
            b"one\xff\x00two\xff\xd0three".to_vec(),
            segment(0xda, b"scan"),
            b"four\xff\xd9".to_vec(),
            // A second, whole picture behind the first, as phones write.
            segment(0xe1, PLACE),
        ]
        .concat()
    }

    #[test]
    fn a_photo_loses_its_place_and_keeps_its_picture() {
        let clean = without_details(photo(1), "image/jpeg");
        let expected = [
            b"\xff\xd8".to_vec(),
            segment(0xe0, b"JFIF\0"),
            segment(0xe2, b"ICC_PROFILE\0\x01\x01colors"),
            segment(0xdb, b"table"),
            segment(0xda, b"scan"),
            b"one\xff\x00two\xff\xd0three".to_vec(),
            segment(0xda, b"scan"),
            b"four\xff\xd9".to_vec(),
        ]
        .concat();
        assert_eq!(clean, expected);
        assert_eq!(without_details(clean.clone(), "image/jpeg"), clean, "nothing is left to take out");
    }

    #[test]
    fn a_turned_photo_stays_turned() {
        let clean = without_details(photo(6), "image/jpeg");
        assert!(!holds(&clean, PLACE));
        let kept = segment(0xe1, &[b"Exif\0\0".as_slice(), &orientation_only(6)].concat());
        assert!(holds(&clean, &kept));
        assert_eq!(orientation(&orientation_only(6)), Some(6));
        assert_eq!(without_details(clean.clone(), "image/jpeg"), clean);
    }

    #[test]
    fn a_png_keeps_only_what_shows_it() {
        let chunk = |kind: &[u8], data: &[u8]| {
            let part = [kind, data].concat();
            [&(data.len() as u32).to_be_bytes(), part.as_slice(), &crc32(&part).to_be_bytes()].concat()
        };
        let png = |parts: &[Vec<u8>]| [b"\x89PNG\r\n\x1a\n".to_vec(), parts.concat()].concat();
        let end = chunk(b"IEND", b"");
        assert_eq!(end, b"\0\0\0\0IEND\xae\x42\x60\x82", "the checksum is PNG's own");
        let picture = [chunk(b"IHDR", b"size"), chunk(b"tRNS", b"clear"), chunk(b"IDAT", b"data"), end.clone()];
        let mut full = picture.to_vec();
        full.insert(1, chunk(b"tEXt", PLACE));
        full.insert(1, chunk(b"eXIf", &exif(1)));
        full.insert(1, chunk(b"tIME", PLACE));
        full.push(PLACE.to_vec());
        assert_eq!(without_details(png(&full), "image/png"), png(&picture));

        let turned = png(&[chunk(b"IHDR", b"size"), chunk(b"eXIf", &exif(8)), end.clone()]);
        let expected = png(&[chunk(b"IHDR", b"size"), chunk(b"eXIf", &orientation_only(8)), end]);
        assert_eq!(without_details(turned, "image/png"), expected);
    }

    #[test]
    fn a_gif_loses_comments_and_still_repeats() {
        let start = b"GIF89a\x01\0\x01\0\x80\0\0rgbRGB".to_vec();
        let repeat = b"\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0".to_vec();
        let frame = b"\x21\xf9\x04\0\0\0\0\0\x2c\0\0\0\0\x01\0\x01\0\0\x02\x02ab\0".to_vec();
        let comment = [b"\x21\xfe".as_slice(), &[PLACE.len() as u8], PLACE, b"\0"].concat();
        let xmp = [b"\x21\xff\x0bXMP DataXMP".as_slice(), &[PLACE.len() as u8], PLACE, b"\0"].concat();
        let full =
            [start.clone(), repeat.clone(), comment, xmp, frame.clone(), b"\x3b".to_vec(), PLACE.to_vec()].concat();
        assert_eq!(without_details(full, "image/gif"), [start, repeat, frame, b"\x3b".to_vec()].concat());
    }

    #[test]
    fn a_webp_keeps_only_what_shows_it() {
        let chunk = |kind: &[u8], data: &[u8]| {
            let pad = vec![0; data.len() % 2];
            [kind, &(data.len() as u32).to_le_bytes(), data, &pad].concat()
        };
        let webp = |parts: &[Vec<u8>]| {
            let parts = parts.concat();
            [b"RIFF", (parts.len() as u32 + 4).to_le_bytes().as_slice(), b"WEBP", &parts].concat()
        };
        let head = |flags: u8| chunk(b"VP8X", &[flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
        let picture = chunk(b"VP8 ", b"odd");
        let full = |turned| {
            [webp(&[head(0x2c), picture.clone(), chunk(b"EXIF", &exif(turned)), chunk(b"XMP ", PLACE)]), PLACE.to_vec()]
                .concat()
        };
        assert_eq!(without_details(full(1), "image/webp"), webp(&[head(0x20), picture.clone()]));
        let turned = webp(&[head(0x28), picture.clone(), chunk(b"EXIF", &orientation_only(6))]);
        assert_eq!(without_details(full(6), "image/webp"), turned);
    }

    #[test]
    fn a_damaged_picture_is_never_cut_short_or_a_crash() {
        let samples: [(&str, Vec<u8>); 4] = [
            ("image/jpeg", photo(6)),
            ("image/png", b"\x89PNG\r\n\x1a\n\0\0\0\0".to_vec()),
            ("image/gif", b"GIF89a\x01\0\x01\0\0\0\0\x2c\0\0\0\0\x01\0\x01\0\0\x02\x02ab\0\x3b".to_vec()),
            ("image/webp", b"RIFF\xff\xff\xff\xffWEBPVP8 \xff\xff\xff\xffabc".to_vec()),
        ];
        for (mime, whole) in &samples {
            for len in 0..=whole.len() {
                let cut = whole[..len].to_vec();
                if crate::image_mime(&cut) == Some(*mime) {
                    without_details(cut, mime);
                }
            }
        }
        assert_eq!(without_details(samples[1].1.clone(), "image/png"), samples[1].1);
        assert_eq!(
            without_details(b"\xff\xd8\xff\xe1\xff\xffabc".to_vec(), "image/jpeg"),
            b"\xff\xd8\xff\xe1\xff\xffabc"
        );
    }
}
