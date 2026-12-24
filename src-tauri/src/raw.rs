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
    let lift = match &developed {
        Intermediate::Monochrome(px) => lift_to_preview(&src, px.data.iter().copied(), px.data.len()),
        Intermediate::ThreeColor(px) => {
            lift_to_preview(&src, px.data.iter().map(|p| luma(p[0], p[1], p[2])), px.data.len())
        }
        Intermediate::FourColor(px) => {
            lift_to_preview(&src, px.data.iter().map(|p| luma(p[0], p[1], p[2])), px.data.len())
        }
    };
    // One entry per 16-bit step: working it out for every pixel would take seconds
    let tones: Vec<u16> = (0..=65535)
        .map(|i| (starting_tone(i as f32 / 65535.0, lift) * 65535.0 + 0.5) as u16)
        .collect();
    let tone = |v: f32| tones[(v.clamp(0.0, 1.0) * 65535.0 + 0.5) as usize];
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

fn luma(r: f32, g: f32, b: f32) -> f32 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// The look a RAW photo opens with: brightened by `lift` (1 = as exposed) without burning out the
/// highlights, then a gentle S-curve, so it resembles a camera JPEG rather than flat linear data.
fn starting_tone(v: f32, lift: f32) -> f32 {
    let mut x = v.clamp(0.0, 1.0);
    if lift > 1.0 {
        let light = x.powf(2.2);
        x = (lift * light / (1.0 + (lift - 1.0) * light)).powf(1.0 / 2.2);
    }
    let s = x * x * (3.0 - 2.0 * x);
    x * 0.72 + s * 0.28
}

/// How much brighter the camera itself shows the photo. Cameras and phones often expose darker on
/// purpose and brighten the JPEG; the preview stored in the file says by how much. 1 when there is none.
fn lift_to_preview(src: &RawSource, developed: impl Iterator<Item = f32>, count: usize) -> f32 {
    let Some(preview) = camera_preview(src) else {
        return 1.0;
    };
    let shown = preview.thumbnail(400, 400).to_rgb8();
    let shown = shown
        .pixels()
        .map(|p| luma(p[0] as f32, p[1] as f32, p[2] as f32) / 255.0)
        .collect();
    let ours = developed.step_by((count / 160_000).max(1)).collect();
    matching_lift(steps_of_brightness(ours), steps_of_brightness(shown))
}

/// The brightness below which 10 %, 20 %, ... 90 % of the picture lies.
fn steps_of_brightness(mut v: Vec<f32>) -> Vec<f32> {
    v.retain(|x| x.is_finite());
    v.sort_by(f32::total_cmp);
    if v.is_empty() {
        return v;
    }
    (1..10).map(|i| v[(v.len() - 1) * i / 10]).collect()
}

/// The lift that brings `ours` closest to `shown`; a difference too small to see is left alone.
fn matching_lift(ours: Vec<f32>, shown: Vec<f32>) -> f32 {
    if ours.is_empty() || ours.len() != shown.len() {
        return 1.0;
    }
    let off = |lift: f32| -> f32 {
        let sum: f32 = ours
            .iter()
            .zip(&shown)
            .map(|(o, s)| (starting_tone(*o, lift) - s).abs())
            .sum();
        sum / ours.len() as f32
    };
    let as_exposed = off(1.0);
    let (best, left) = (0..=60)
        .map(|i| 1.0 + i as f32 * 0.1)
        .map(|lift| (lift, off(lift)))
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .unwrap_or((1.0, as_exposed));
    if as_exposed - left < 0.01 {
        1.0
    } else {
        best
    }
}

/// The picture the camera stored in the file, not turned upright yet.
fn camera_preview(src: &RawSource) -> Option<DynamicImage> {
    let params = RawDecodeParams::default();
    let decoder = rawler::get_decoder(src).ok()?;
    decoder
        .preview_image(src, &params)
        .ok()
        .flatten()
        .or_else(|| decoder.thumbnail_image(src, &params).ok().flatten())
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
    let img = match camera_preview(&src) {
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
    use super::{matching_lift, starting_tone, steps_of_brightness};

    fn scene() -> Vec<f32> {
        (0..1000).map(|i| (i as f32 / 999.0).powi(2) * 0.8).collect()
    }

    #[test]
    fn a_photo_the_camera_brightened_is_brightened_as_much() {
        let shown = scene().iter().map(|v| starting_tone(*v, 3.0)).collect();
        let lift = matching_lift(steps_of_brightness(scene()), steps_of_brightness(shown));
        assert!((lift - 3.0).abs() < 0.11, "{lift}");
    }

    #[test]
    fn a_photo_the_camera_shows_as_exposed_or_darker_stays() {
        let same = scene().iter().map(|v| starting_tone(*v, 1.0)).collect();
        assert_eq!(
            matching_lift(steps_of_brightness(scene()), steps_of_brightness(same)),
            1.0
        );
        let darker = scene().iter().map(|v| v * 0.5).collect();
        assert_eq!(
            matching_lift(steps_of_brightness(scene()), steps_of_brightness(darker)),
            1.0
        );
        assert_eq!(matching_lift(steps_of_brightness(scene()), vec![]), 1.0);
    }

    #[test]
    fn brightening_keeps_black_white_and_the_order_of_tones() {
        for lift in [1.0, 2.0, 7.0] {
            let tones: Vec<f32> = (0..=1000).map(|i| starting_tone(i as f32 / 1000.0, lift)).collect();
            assert!(tones[0] == 0.0 && (tones[1000] - 1.0).abs() < 1e-5);
            assert!(tones.windows(2).all(|t| t[1] >= t[0]));
        }
    }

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
