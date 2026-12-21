//! Camera RAW photos (CR2/CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF, ...).

use image::DynamicImage;
use rawler::decoders::{Orientation, RawDecodeParams};
use rawler::rawsource::RawSource;

/// Decodes camera RAW bytes (sent as the raw IPC body). Response layout (little-endian):
///   "LRAW" | u32 png_len | u32 data_offset | u32 width | u32 height | PNG (8-bit) | pad | RGB u16 pixels
/// The PNG is what the editor opens; the 16-bit pixels feed the GPU colour pass for full precision.
/// rawler does the develop (demosaic, white balance, camera colour matrix, sRGB gamma) in
/// 32-bit float. A gentle tone curve and the camera orientation are applied on top.
#[tauri::command]
pub async fn decode_raw(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        _ => return Err("decode_raw expects the file bytes as the request body".into()),
    };
    let png = tokio::task::spawn_blocking(move || develop_raw(bytes))
        .await
        .map_err(|e| format!("RAW decode task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(png))
}

fn develop_raw(bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    let (png, w, h, hi) = develop_raw_parts(bytes)?;
    let data_offset = (20 + png.len() + 7) / 8 * 8;
    let mut out = Vec::with_capacity(data_offset + hi.len() * 2);
    out.extend_from_slice(b"LRAW");
    for v in [png.len() as u32, data_offset as u32, w, h] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&png);
    out.resize(data_offset, 0);
    for v in hi {
        out.extend_from_slice(&v.to_le_bytes());
    }
    Ok(out)
}

/// Returns (8-bit PNG, width, height, 16-bit RGB pixels), both oriented the same way.
fn develop_raw_parts(bytes: Vec<u8>) -> Result<(Vec<u8>, u32, u32, Vec<u16>), String> {
    use rawler::imgop::develop::{Intermediate, RawDevelop};

    let src = RawSource::new_from_slice(&bytes);
    let raw = rawler::decode(&src, &RawDecodeParams::default())
        .map_err(|e| format!("Unsupported or damaged RAW file: {e}"))?;
    let orientation = raw.orientation;
    let developed = RawDevelop::default()
        .develop_intermediate(&raw)
        .map_err(|e| format!("RAW develop failed: {e}"))?;

    let dim = developed.dim();
    let (w, h) = (dim.w as u32, dim.h as u32);
    // Gentle S-curve so the starting point looks like a camera JPEG rather than flat linear data
    let tone = |v: f32| -> u16 {
        let x = v.clamp(0.0, 1.0);
        let s = x * x * (3.0 - 2.0 * x);
        ((x * 0.72 + s * 0.28) * 65535.0 + 0.5) as u16
    };
    let mut rgb: Vec<u16> = Vec::with_capacity((w * h * 3) as usize);
    match developed {
        Intermediate::Monochrome(px) => {
            for v in px.data.iter() {
                let t = tone(*v);
                rgb.extend_from_slice(&[t, t, t]);
            }
        }
        Intermediate::ThreeColor(px) => {
            for p in px.data.iter() {
                rgb.extend_from_slice(&[tone(p[0]), tone(p[1]), tone(p[2])]);
            }
        }
        Intermediate::FourColor(px) => {
            for p in px.data.iter() {
                rgb.extend_from_slice(&[tone(p[0]), tone(p[1]), tone(p[2])]);
            }
        }
    }
    let img =
        image::ImageBuffer::<image::Rgb<u16>, _>::from_raw(w, h, rgb).ok_or("RAW image has an unexpected size")?;
    let img = DynamicImage::ImageRgb16(img);
    let img = upright(img, orientation);

    let (ow, oh) = (img.width(), img.height());
    let hi = img.to_rgb16().into_raw();
    let img = DynamicImage::ImageRgb8(img.to_rgb8());
    let mut out = Vec::new();
    let enc = image::codecs::png::PngEncoder::new_with_quality(
        &mut out,
        image::codecs::png::CompressionType::Fast,
        image::codecs::png::FilterType::Sub,
    );
    img.write_with_encoder(enc)
        .map_err(|e| format!("PNG encode failed: {e}"))?;
    Ok((out, ow, oh, hi))
}

/// Small JPEG thumbnail of a RAW file (raw IPC body), for the filmstrip. Uses the preview JPEG the
/// camera embedded in the file (milliseconds); only falls back to a full develop when there is none.
#[tauri::command]
pub async fn raw_thumbnail(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        _ => return Err("raw_thumbnail expects the file bytes as the request body".into()),
    };
    let jpg = tokio::task::spawn_blocking(move || raw_thumbnail_jpeg(bytes, 360))
        .await
        .map_err(|e| format!("RAW thumbnail task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(jpg))
}

fn raw_thumbnail_jpeg(bytes: Vec<u8>, size: u32) -> Result<Vec<u8>, String> {
    let src = RawSource::new_from_slice(&bytes);
    let params = RawDecodeParams::default();
    let decoder = rawler::get_decoder(&src).map_err(|e| format!("Unsupported RAW file: {e}"))?;
    let embedded = decoder
        .preview_image(&src, &params)
        .ok()
        .flatten()
        .or_else(|| decoder.thumbnail_image(&src, &params).ok().flatten());
    let img = match embedded {
        Some(img) => {
            let orientation = decoder
                .raw_metadata(&src, &params)
                .ok()
                .and_then(|m| m.exif.orientation)
                .map(Orientation::from_u16)
                .unwrap_or(Orientation::Normal);
            let img = img.thumbnail(size, size);
            upright(img, orientation)
        }
        None => {
            drop(decoder);
            let (png, ..) = develop_raw_parts(bytes.clone())?;
            image::load_from_memory(&png)
                .map_err(|e| e.to_string())?
                .thumbnail(size, size)
        }
    };
    let mut out = Vec::new();
    DynamicImage::ImageRgb8(img.to_rgb8())
        .write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82))
        .map_err(|e| format!("JPEG encode failed: {e}"))?;
    Ok(out)
}

/// Turns the picture the way the camera was held.
fn upright(img: DynamicImage, orientation: Orientation) -> DynamicImage {
    match orientation {
        Orientation::HorizontalFlip => img.fliph(),
        Orientation::Rotate180 => img.rotate180(),
        Orientation::VerticalFlip => img.flipv(),
        Orientation::Transpose => img.rotate90().fliph(),
        Orientation::Rotate90 => img.rotate90(),
        Orientation::Transverse => img.rotate270().fliph(),
        Orientation::Rotate270 => img.rotate270(),
        _ => img,
    }
}

#[cfg(test)]
mod tests {
    /// Develops every RAW file in $VIBEGRAPH_RAW_SAMPLES and writes `<name>.png` next to it.
    /// Run with: VIBEGRAPH_RAW_SAMPLES=path cargo test raw_samples -- --ignored --nocapture
    #[test]
    #[ignore]
    fn raw_samples() {
        let dir = std::env::var("VIBEGRAPH_RAW_SAMPLES").expect("set VIBEGRAPH_RAW_SAMPLES");
        let mut failures = 0;
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().map_or(true, |e| e == "png" || e == "jpg") {
                continue;
            }
            let bytes = std::fs::read(&path).unwrap();
            let t = std::time::Instant::now();
            match super::develop_raw_parts(bytes) {
                Ok((png, w, h, hi)) => {
                    assert_eq!(hi.len(), (w * h * 3) as usize);
                    let img = image::load_from_memory(&png).unwrap();
                    println!(
                        "OK   {:?}: {}x{} in {:?}",
                        path.file_name().unwrap(),
                        img.width(),
                        img.height(),
                        t.elapsed()
                    );
                    std::fs::write(path.with_extension("png"), png).unwrap();
                    img.thumbnail(480, 480).save(path.with_extension("thumb.png")).unwrap();
                    let t2 = std::time::Instant::now();
                    let th = super::raw_thumbnail_jpeg(std::fs::read(&path).unwrap(), 360).unwrap();
                    let ti = image::load_from_memory(&th).unwrap();
                    println!("     thumbnail {}x{} in {:?}", ti.width(), ti.height(), t2.elapsed());
                    std::fs::write(path.with_extension("strip.jpg"), th).unwrap();
                }
                Err(e) => {
                    failures += 1;
                    println!("FAIL {:?}: {e}", path.file_name().unwrap());
                }
            }
        }
        assert_eq!(failures, 0);
    }
}
