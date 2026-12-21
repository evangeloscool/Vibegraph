//! Content-aware fill with multi-scale PatchMatch (Barnes et al., SIGGRAPH 2009), and the mask
//! growing, shrinking and feathering it needs.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};

const DIST_INF: f32 = 1e14;

fn dt_1d(f: &[f32], d: &mut [f32], v: &mut [usize], z: &mut [f32]) {
    let n = f.len();
    if n == 0 {
        return;
    }
    let mut k = 0usize;
    v[0] = 0;
    z[0] = f32::NEG_INFINITY;
    z[1] = f32::INFINITY;
    for q in 1..n {
        let fq = f[q];
        loop {
            let vk = v[k];
            let s = ((fq + (q * q) as f32) - (f[vk] + (vk * vk) as f32)) / (2.0 * (q as f32 - vk as f32));
            if s <= z[k] {
                if k == 0 {
                    z[0] = f32::NEG_INFINITY;
                    break;
                }
                k -= 1;
            } else {
                k += 1;
                v[k] = q;
                z[k] = s;
                z[k + 1] = f32::INFINITY;
                break;
            }
        }
    }
    k = 0;
    for q in 0..n {
        while z[k + 1] < q as f32 {
            k += 1;
        }
        let dx = q as f32 - v[k] as f32;
        d[q] = dx * dx + f[v[k]];
    }
}

fn distance_to_true(mask: &[bool], w: usize, h: usize) -> Vec<f32> {
    let mut grid: Vec<f32> = mask.iter().map(|&m| if m { 0.0 } else { DIST_INF }).collect();
    let max_dim = w.max(h);
    let mut f = vec![0.0f32; max_dim];
    let mut d = vec![0.0f32; max_dim];
    let mut v = vec![0usize; max_dim];
    let mut z = vec![0.0f32; max_dim + 1];

    for x in 0..w {
        for y in 0..h {
            f[y] = grid[y * w + x];
        }
        dt_1d(&f[..h], &mut d[..h], &mut v[..h], &mut z[..=h]);
        for y in 0..h {
            grid[y * w + x] = d[y];
        }
    }
    for y in 0..h {
        let row = y * w;
        f[..w].copy_from_slice(&grid[row..row + w]);
        dt_1d(&f[..w], &mut d[..w], &mut v[..w], &mut z[..=w]);
        for x in 0..w {
            grid[row + x] = d[x].sqrt();
        }
    }
    grid
}

/// Separable Gaussian blur of a scalar 0..1 mask (truncated at ceil(3*sigma), clamped edges).
pub fn gaussian_feather(src: &[f32], w: usize, h: usize, radius: f32) -> Vec<f32> {
    if radius <= 0.15 || w == 0 || h == 0 {
        return src.to_vec();
    }
    let sigma = radius.clamp(0.2, 64.0);
    let r = (sigma * 3.0).ceil() as usize;
    let mut kernel = vec![0.0f32; r * 2 + 1];
    let mut sum = 0.0f32;
    let inv2s2 = 1.0 / (2.0 * sigma * sigma);
    for i in 0..=r {
        let val = (-(i as f32 * i as f32) * inv2s2).exp();
        kernel[r + i] = val;
        kernel[r - i] = val;
    }
    for &k in &kernel {
        sum += k;
    }
    for k in &mut kernel {
        *k /= sum;
    }

    let mut tmp = vec![0.0f32; w * h];
    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let mut acc = 0.0f32;
            for (ki, &kv) in kernel.iter().enumerate() {
                let sx = (x as isize + ki as isize - r as isize).clamp(0, w as isize - 1) as usize;
                acc += src[row + sx] * kv;
            }
            tmp[row + x] = acc;
        }
    }

    let mut out = vec![0.0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut acc = 0.0f32;
            for (ki, &kv) in kernel.iter().enumerate() {
                let sy = (y as isize + ki as isize - r as isize).clamp(0, h as isize - 1) as usize;
                acc += tmp[sy * w + x] * kv;
            }
            out[y * w + x] = acc.clamp(0.0, 1.0);
        }
    }
    out
}

/// Applies exact Euclidean grow/shrink (`expand_px`), optional `invert`, and Gaussian `feather_px`.
pub fn refine_alpha_mask(alpha: &[u8], w: usize, h: usize, expand_px: f32, feather_px: f32, invert: bool) -> Vec<u8> {
    let n = w * h;
    if n == 0 || alpha.len() < n {
        return Vec::new();
    }

    let mut mask: Vec<f32> = alpha[..n].iter().map(|&a| a as f32 / 255.0).collect();

    if expand_px.abs() >= 0.25 {
        let fg: Vec<bool> = mask.iter().map(|&v| v >= 0.5).collect();
        let bg: Vec<bool> = fg.iter().map(|&v| !v).collect();
        let any_fg = fg.iter().any(|&v| v);
        let any_bg = bg.iter().any(|&v| v);
        if any_fg && any_bg {
            let d_out = distance_to_true(&fg, w, h); // distance outside FG
            let d_in = distance_to_true(&bg, w, h); // distance inside FG
            for i in 0..n {
                // Zero-contour lies midway between boundary FG (d_in=1) and BG (d_out=1)
                let sd = if fg[i] { d_in[i] - 0.5 } else { -(d_out[i] - 0.5) };
                // Shift edge by expand_px with smooth 1px anti-aliased ramp
                let shifted = sd + expand_px;
                mask[i] = (shifted + 0.5).clamp(0.0, 1.0);
            }
        }
    }

    if invert {
        for v in &mut mask {
            *v = 1.0 - *v;
        }
    }

    if feather_px >= 0.25 {
        mask = gaussian_feather(&mask, w, h, feather_px);
    }

    mask.into_iter()
        .map(|v| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8)
        .collect()
}

// =========================================================================
// Multi-Scale PatchMatch Content-Aware Inpainting (Barnes et al. 2009; Wexler et al. 2007)
// =========================================================================

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }
    #[inline]
    fn next_u32(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        (x >> 32) as u32
    }
    #[inline]
    fn range(&mut self, lo: i32, hi: i32) -> i32 {
        if hi <= lo {
            return lo;
        }
        let span = (hi - lo + 1) as u32;
        lo + (self.next_u32() % span) as i32
    }
}

fn downsample_rgb_mask(rgb: &[f32], hole: &[bool], w: usize, h: usize) -> (Vec<f32>, Vec<bool>, usize, usize) {
    let cw = (w / 2).max(1);
    let ch = (h / 2).max(1);
    let mut crgb = vec![0.0f32; cw * ch * 3];
    let mut chole = vec![false; cw * ch];

    for cy in 0..ch {
        for cx in 0..cw {
            let mut sum = [0.0f32; 3];
            let mut valid_cnt = 0.0f32;
            let mut total_cnt = 0.0f32;
            let mut hole_cnt = 0usize;
            let mut all_sum = [0.0f32; 3];

            for dy in 0..2 {
                let y = (cy * 2 + dy).min(h - 1);
                for dx in 0..2 {
                    let x = (cx * 2 + dx).min(w - 1);
                    let i = y * w + x;
                    let p = i * 3;
                    all_sum[0] += rgb[p];
                    all_sum[1] += rgb[p + 1];
                    all_sum[2] += rgb[p + 2];
                    total_cnt += 1.0;
                    if hole[i] {
                        hole_cnt += 1;
                    } else {
                        sum[0] += rgb[p];
                        sum[1] += rgb[p + 1];
                        sum[2] += rgb[p + 2];
                        valid_cnt += 1.0;
                    }
                }
            }
            let ci = cy * cw + cx;
            // Mark coarse pixel as hole if >=2 subpixels are holes
            chole[ci] = hole_cnt >= 2 || valid_cnt == 0.0;
            let dst = ci * 3;
            if valid_cnt > 0.0 {
                crgb[dst] = sum[0] / valid_cnt;
                crgb[dst + 1] = sum[1] / valid_cnt;
                crgb[dst + 2] = sum[2] / valid_cnt;
            } else {
                crgb[dst] = all_sum[0] / total_cnt;
                crgb[dst + 1] = all_sum[1] / total_cnt;
                crgb[dst + 2] = all_sum[2] / total_cnt;
            }
        }
    }
    (crgb, chole, cw, ch)
}

/// Smooth harmonic initialization of hole pixels from surrounding valid boundary colors.
fn diffuse_init(rgb: &mut [f32], hole: &[bool], w: usize, h: usize) {
    let n = w * h;
    let mut filled: Vec<bool> = hole.iter().map(|&is_h| !is_h).collect();
    let mut next_rgb = rgb.to_vec();
    let mut next_filled = filled.clone();

    let max_passes = (w.max(h)).min(160);
    for _ in 0..max_passes {
        let mut remaining = 0usize;
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                if filled[i] {
                    continue;
                }
                let mut s = [0.0f32; 3];
                let mut cnt = 0.0f32;
                for (dx, dy) in [
                    (-1isize, 0),
                    (1, 0),
                    (0, -1),
                    (0, 1),
                    (-1, -1),
                    (1, -1),
                    (-1, 1),
                    (1, 1),
                ] {
                    let nx = x as isize + dx;
                    let ny = y as isize + dy;
                    if nx >= 0 && ny >= 0 && nx < w as isize && ny < h as isize {
                        let j = ny as usize * w + nx as usize;
                        if filled[j] {
                            let wt = if dx != 0 && dy != 0 { 0.7 } else { 1.0 };
                            s[0] += rgb[j * 3] * wt;
                            s[1] += rgb[j * 3 + 1] * wt;
                            s[2] += rgb[j * 3 + 2] * wt;
                            cnt += wt;
                        }
                    }
                }
                if cnt > 0.0 {
                    next_rgb[i * 3] = s[0] / cnt;
                    next_rgb[i * 3 + 1] = s[1] / cnt;
                    next_rgb[i * 3 + 2] = s[2] / cnt;
                    next_filled[i] = true;
                } else {
                    remaining += 1;
                }
            }
        }
        rgb.copy_from_slice(&next_rgb);
        filled.copy_from_slice(&next_filled);
        if remaining == 0 {
            break;
        }
    }

    // 10 smoothing Jacobi passes inside the hole so the first guess has no hard edges
    for _ in 0..10 {
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                if !hole[i] {
                    continue;
                }
                let mut s = [0.0f32; 3];
                let mut cnt = 0.0f32;
                for (dx, dy) in [(-1isize, 0), (1, 0), (0, -1), (0, 1)] {
                    let nx = x as isize + dx;
                    let ny = y as isize + dy;
                    if nx >= 0 && ny >= 0 && nx < w as isize && ny < h as isize {
                        let j = ny as usize * w + nx as usize;
                        s[0] += rgb[j * 3];
                        s[1] += rgb[j * 3 + 1];
                        s[2] += rgb[j * 3 + 2];
                        cnt += 1.0;
                    }
                }
                if cnt > 0.0 {
                    next_rgb[i * 3] = s[0] / cnt;
                    next_rgb[i * 3 + 1] = s[1] / cnt;
                    next_rgb[i * 3 + 2] = s[2] / cnt;
                }
            }
        }
        for i in 0..n {
            if hole[i] {
                rgb[i * 3] = next_rgb[i * 3];
                rgb[i * 3 + 1] = next_rgb[i * 3 + 1];
                rgb[i * 3 + 2] = next_rgb[i * 3 + 2];
            }
        }
    }
}

fn solve_level_patchmatch(
    rgb: &mut [f32],
    hole: &[bool],
    w: usize,
    h: usize,
    r: i32,
    em_iters: usize,
    pm_iters: usize,
) {
    let ru = r as usize;
    if w < 2 * ru + 3 || h < 2 * ru + 3 {
        return;
    }

    // Bounding box of hole pixels
    let (mut hx0, mut hy0, mut hx1, mut hy1) = (w, h, 0usize, 0usize);
    let mut hole_count = 0usize;
    for y in 0..h {
        for x in 0..w {
            if hole[y * w + x] {
                hole_count += 1;
                hx0 = hx0.min(x);
                hy0 = hy0.min(y);
                hx1 = hx1.max(x);
                hy1 = hy1.max(y);
            }
        }
    }
    if hole_count == 0 {
        return;
    }

    // Valid source patch centers: entire (2r+1)x(2r+1) patch is strictly outside the hole
    let mut valid = vec![false; w * h];
    let mut valid_list: Vec<(i32, i32)> = Vec::new();
    for y in ru..(h - ru) {
        for x in ru..(w - ru) {
            let mut ok = true;
            'chk: for dy in -r..=r {
                let row = (y as i32 + dy) as usize * w;
                for dx in -r..=r {
                    if hole[row + (x as i32 + dx) as usize] {
                        ok = false;
                        break 'chk;
                    }
                }
            }
            if ok {
                valid[y * w + x] = true;
                valid_list.push((x as i32, y as i32));
            }
        }
    }
    if valid_list.is_empty() {
        return;
    }

    // Target box: hole bounds grown by patch radius r
    let tx0 = hx0.saturating_sub(ru).max(ru);
    let ty0 = hy0.saturating_sub(ru).max(ru);
    let tx1 = (hx1 + ru).min(w - 1 - ru);
    let ty1 = (hy1 + ru).min(h - 1 - ru);
    if tx1 < tx0 || ty1 < ty0 {
        return;
    }
    let tw = tx1 - tx0 + 1;
    let th = ty1 - ty0 + 1;

    // Identify target centers whose patch overlaps at least one hole pixel
    let mut is_target = vec![false; tw * th];
    for ty in 0..th {
        let y = ty0 + ty;
        for tx in 0..tw {
            let x = tx0 + tx;
            let mut touches = false;
            'ov: for dy in -r..=r {
                let row = (y as i32 + dy) as usize * w;
                for dx in -r..=r {
                    if hole[row + (x as i32 + dx) as usize] {
                        touches = true;
                        break 'ov;
                    }
                }
            }
            is_target[ty * tw + tx] = touches;
        }
    }

    let mut rng = Rng::new((w as u64) * 7919 + (h as u64) * 104729 + 31);
    let mut nnf = vec![(0i32, 0i32); tw * th];
    let mut cost = vec![f32::INFINITY; tw * th];

    // Prefer nearby valid sources when initializing so local texture & color match quickly
    let max_rad = (w.max(h) as i32).max(16);
    for ty in 0..th {
        let y = (ty0 + ty) as i32;
        for tx in 0..tw {
            let k = ty * tw + tx;
            if !is_target[k] {
                continue;
            }
            let x = (tx0 + tx) as i32;
            let mut picked = valid_list[(rng.next_u32() as usize) % valid_list.len()];
            // Try a few local draws near the target first
            let local_r = ((hx1 - hx0).max(hy1 - hy0) as i32 + 24).min(max_rad);
            for _ in 0..8 {
                let sx = rng.range((x - local_r).max(r), (x + local_r).min(w as i32 - 1 - r));
                let sy = rng.range((y - local_r).max(r), (y + local_r).min(h as i32 - 1 - r));
                if valid[sy as usize * w + sx as usize] {
                    picked = (sx, sy);
                    break;
                }
            }
            nnf[k] = picked;
        }
    }

    let patch_dist = |rgb: &[f32], tx: i32, ty: i32, sx: i32, sy: i32, cutoff: f32| -> f32 {
        let mut sum = 0.0f32;
        for dy in -r..=r {
            let trow = (ty + dy) as usize * w;
            let srow = (sy + dy) as usize * w;
            for dx in -r..=r {
                let ti = (trow + (tx + dx) as usize) * 3;
                let si = (srow + (sx + dx) as usize) * 3;
                let dr = rgb[ti] - rgb[si];
                let dg = rgb[ti + 1] - rgb[si + 1];
                let db = rgb[ti + 2] - rgb[si + 2];
                // Perceptually weighted RGB distance
                sum += 0.30 * dr * dr + 0.59 * dg * dg + 0.11 * db * db;
            }
            if sum > cutoff {
                return f32::INFINITY;
            }
        }
        sum
    };

    for _em in 0..em_iters {
        // Recompute current costs against updated rgb
        for ty in 0..th {
            let y = (ty0 + ty) as i32;
            for tx in 0..tw {
                let k = ty * tw + tx;
                if !is_target[k] {
                    continue;
                }
                let (sx, sy) = nnf[k];
                cost[k] = patch_dist(rgb, (tx0 + tx) as i32, y, sx, sy, f32::INFINITY);
            }
        }

        // Alternating forward / backward PatchMatch propagation + random search
        for pm in 0..pm_iters {
            let rev = pm % 2 == 1;
            let y_range: Vec<usize> = if rev {
                (0..th).rev().collect()
            } else {
                (0..th).collect()
            };
            let x_range: Vec<usize> = if rev {
                (0..tw).rev().collect()
            } else {
                (0..tw).collect()
            };
            let step: i32 = if rev { 1 } else { -1 };

            for &ty in &y_range {
                let y = (ty0 + ty) as i32;
                for &tx in &x_range {
                    let k = ty * tw + tx;
                    if !is_target[k] {
                        continue;
                    }
                    let x = (tx0 + tx) as i32;
                    let mut best = nnf[k];
                    let mut best_c = cost[k];

                    // Horizontal neighbor propagation
                    let ntx = tx as i32 + step;
                    if ntx >= 0 && ntx < tw as i32 {
                        let nk = ty * tw + ntx as usize;
                        if is_target[nk] {
                            let cand = (nnf[nk].0 - step, nnf[nk].1);
                            if cand.0 >= r
                                && cand.1 >= r
                                && cand.0 < w as i32 - r
                                && cand.1 < h as i32 - r
                                && valid[cand.1 as usize * w + cand.0 as usize]
                            {
                                let c = patch_dist(rgb, x, y, cand.0, cand.1, best_c);
                                if c < best_c {
                                    best = cand;
                                    best_c = c;
                                }
                            }
                        }
                    }

                    // Vertical neighbor propagation
                    let nty = ty as i32 + step;
                    if nty >= 0 && nty < th as i32 {
                        let nk = nty as usize * tw + tx;
                        if is_target[nk] {
                            let cand = (nnf[nk].0, nnf[nk].1 - step);
                            if cand.0 >= r
                                && cand.1 >= r
                                && cand.0 < w as i32 - r
                                && cand.1 < h as i32 - r
                                && valid[cand.1 as usize * w + cand.0 as usize]
                            {
                                let c = patch_dist(rgb, x, y, cand.0, cand.1, best_c);
                                if c < best_c {
                                    best = cand;
                                    best_c = c;
                                }
                            }
                        }
                    }

                    // Exponentially shrinking random search around current best
                    let mut rad = max_rad;
                    while rad >= 1 {
                        let sx = rng.range((best.0 - rad).max(r), (best.0 + rad).min(w as i32 - 1 - r));
                        let sy = rng.range((best.1 - rad).max(r), (best.1 + rad).min(h as i32 - 1 - r));
                        if valid[sy as usize * w + sx as usize] {
                            let c = patch_dist(rgb, x, y, sx, sy, best_c);
                            if c < best_c {
                                best = (sx, sy);
                                best_c = c;
                            }
                        }
                        rad /= 2;
                    }

                    nnf[k] = best;
                    cost[k] = best_c;
                }
            }
        }

        // Weighted patch voting into hole pixels (EM M-step)
        let mut acc = vec![0.0f32; w * h * 3];
        let mut wsum = vec![0.0f32; w * h];

        // Compute median-ish scale for exponential similarity weights
        let mut sum_c = 0.0f32;
        let mut cnt_c = 0.0f32;
        for k in 0..(tw * th) {
            if is_target[k] && cost[k].is_finite() {
                sum_c += cost[k];
                cnt_c += 1.0;
            }
        }
        let inv_scale = 1.0 / ((sum_c / cnt_c.max(1.0)).max(1e-4) * 0.75);

        for ty in 0..th {
            let y = (ty0 + ty) as i32;
            for tx in 0..tw {
                let k = ty * tw + tx;
                if !is_target[k] || !cost[k].is_finite() {
                    continue;
                }
                let x = (tx0 + tx) as i32;
                let (sx, sy) = nnf[k];
                let wt = (-cost[k] * inv_scale).exp().max(1e-4);

                for dy in -r..=r {
                    let py = (y + dy) as usize;
                    let qy = (sy + dy) as usize;
                    for dx in -r..=r {
                        let px = (x + dx) as usize;
                        let pi = py * w + px;
                        if !hole[pi] {
                            continue;
                        }
                        let qi = (qy * w + (sx + dx) as usize) * 3;
                        acc[pi * 3] += rgb[qi] * wt;
                        acc[pi * 3 + 1] += rgb[qi + 1] * wt;
                        acc[pi * 3 + 2] += rgb[qi + 2] * wt;
                        wsum[pi] += wt;
                    }
                }
            }
        }

        for i in 0..(w * h) {
            if hole[i] && wsum[i] > 0.0 {
                rgb[i * 3] = acc[i * 3] / wsum[i];
                rgb[i * 3 + 1] = acc[i * 3 + 1] / wsum[i];
                rgb[i * 3 + 2] = acc[i * 3 + 2] / wsum[i];
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InpaintRequest {
    pub rgb_base64: String,
    pub mask_base64: String,
    pub width: usize,
    pub height: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InpaintResponse {
    pub rgb_base64: String,
    pub width: usize,
    pub height: usize,
}

/// Runs multi-scale PatchMatch content-aware removal over `mask > 127` pixels.
/// Returns a fresh `w * h * 3` RGB buffer with the masked object filled in.
pub fn inpaint_patchmatch(rgb_bytes: &[u8], mask_bytes: &[u8], w: usize, h: usize) -> Result<Vec<u8>, String> {
    let n = w * h;
    if w < 16 || h < 16 || rgb_bytes.len() < n * 3 || mask_bytes.len() < n {
        return Err("Invalid image or mask dimensions for inpainting".into());
    }

    let orig_rgb: Vec<f32> = rgb_bytes[..n * 3].iter().map(|&b| b as f32 / 255.0).collect();
    // Dilate hole by 2px so edge halo pixels around the object are cleanly replaced too
    let grown_mask = refine_alpha_mask(mask_bytes, w, h, 2.0, 0.0, false);
    let hole0: Vec<bool> = grown_mask.iter().map(|&a| a >= 128).collect();
    if !hole0.iter().any(|&v| v) {
        return Ok(rgb_bytes[..n * 3].to_vec());
    }

    // Build coarse-to-fine pyramid (up to 4 levels, stopping when short edge < 64)
    let mut levels: Vec<(Vec<f32>, Vec<bool>, usize, usize)> = Vec::new();
    levels.push((orig_rgb.clone(), hole0, w, h));
    while levels.len() < 4 {
        let (ref prgb, ref phole, pw, ph) = *levels.last().unwrap();
        if pw.min(ph) < 96 {
            break;
        }
        let next = downsample_rgb_mask(prgb, phole, pw, ph);
        if !next.1.iter().any(|&v| v) {
            break;
        }
        levels.push(next);
    }

    // Initialize coarsest level via harmonic boundary diffusion
    {
        let last = levels.last_mut().unwrap();
        diffuse_init(&mut last.0, &last.1, last.2, last.3);
        solve_level_patchmatch(&mut last.0, &last.1, last.2, last.3, 3, 4, 4);
    }

    // Propagate coarse-to-fine and refine with PatchMatch at every level
    for lvl in (0..levels.len() - 1).rev() {
        let (cw, ch) = (levels[lvl + 1].2, levels[lvl + 1].3);
        let crgb = levels[lvl + 1].0.clone();
        let (ref mut frgb, ref fhole, fw, fh) = levels[lvl];

        // Bilinearly upsample coarse fill into fine hole pixels
        for y in 0..fh {
            let fy = ((y as f32 + 0.5) * (ch as f32 / fh as f32) - 0.5).clamp(0.0, (ch - 1) as f32);
            let y0 = fy.floor() as usize;
            let y1 = (y0 + 1).min(ch - 1);
            let wy = fy - y0 as f32;
            for x in 0..fw {
                let i = y * fw + x;
                if !fhole[i] {
                    continue;
                }
                let fx = ((x as f32 + 0.5) * (cw as f32 / fw as f32) - 0.5).clamp(0.0, (cw - 1) as f32);
                let x0 = fx.floor() as usize;
                let x1 = (x0 + 1).min(cw - 1);
                let wx = fx - x0 as f32;

                let p00 = (y0 * cw + x0) * 3;
                let p10 = (y0 * cw + x1) * 3;
                let p01 = (y1 * cw + x0) * 3;
                let p11 = (y1 * cw + x1) * 3;
                for c in 0..3 {
                    let top = crgb[p00 + c] * (1.0 - wx) + crgb[p10 + c] * wx;
                    let bot = crgb[p01 + c] * (1.0 - wx) + crgb[p11 + c] * wx;
                    frgb[i * 3 + c] = top * (1.0 - wy) + bot * wy;
                }
            }
        }

        let em_iters = if lvl == 0 { 2 } else { 3 };
        let pm_iters = if lvl == 0 { 3 } else { 4 };
        solve_level_patchmatch(frgb, fhole, fw, fh, 3, em_iters, pm_iters);
    }

    // Soft feathered boundary blend with original pixels outside the mask
    let soft_mask = refine_alpha_mask(&grown_mask, w, h, 0.0, 2.0, false);
    let final_rgb = &levels[0].0;
    let mut out = vec![0u8; n * 3];
    for i in 0..n {
        let a = (soft_mask[i] as f32 / 255.0).clamp(0.0, 1.0);
        for c in 0..3 {
            let v = final_rgb[i * 3 + c] * a + orig_rgb[i * 3 + c] * (1.0 - a);
            out[i * 3 + c] = (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn inpaint_content_aware(req: InpaintRequest) -> Result<InpaintResponse, String> {
    let rgb_bytes = BASE64
        .decode(&req.rgb_base64)
        .map_err(|e| format!("Invalid RGB base64: {}", e))?;
    let mask_bytes = BASE64
        .decode(&req.mask_base64)
        .map_err(|e| format!("Invalid mask base64: {}", e))?;
    let w = req.width;
    let h = req.height;

    let filled = tokio::task::spawn_blocking(move || inpaint_patchmatch(&rgb_bytes, &mask_bytes, w, h))
        .await
        .map_err(|e| format!("Inpaint task failed: {}", e))??;

    Ok(InpaintResponse {
        rgb_base64: BASE64.encode(&filled),
        width: w,
        height: h,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refine_mask_expand_contract_invert_feather() {
        let (w, h) = (40, 40);
        let mut mask = vec![0u8; w * h];
        for y in 15..25 {
            for x in 15..25 {
                mask[y * w + x] = 255;
            }
        }
        let orig_cnt = mask.iter().filter(|&&a| a >= 128).count();
        assert_eq!(orig_cnt, 100);

        let grown = refine_alpha_mask(&mask, w, h, 3.0, 0.0, false);
        let grown_cnt = grown.iter().filter(|&&a| a >= 128).count();
        assert!(grown_cnt > 220, "grown_cnt={}", grown_cnt);

        let shrunk = refine_alpha_mask(&mask, w, h, -2.0, 0.0, false);
        let shrunk_cnt = shrunk.iter().filter(|&&a| a >= 128).count();
        assert!(shrunk_cnt > 16 && shrunk_cnt < 55, "shrunk_cnt={}", shrunk_cnt);

        let inv = refine_alpha_mask(&mask, w, h, 0.0, 0.0, true);
        let inv_cnt = inv.iter().filter(|&&a| a >= 128).count();
        assert_eq!(inv_cnt, w * h - orig_cnt);

        let feathered = refine_alpha_mask(&mask, w, h, 0.0, 3.0, false);
        let mid_tones = feathered.iter().filter(|&&a| a > 10 && a < 245).count();
        assert!(mid_tones > 80, "expected smooth feather ramp, got {}", mid_tones);
    }

    #[test]
    fn patchmatch_removes_red_spot_on_gradient_cleanly() {
        let (w, h) = (96, 96);
        let mut rgb = vec![0u8; w * h * 3];
        let mut mask = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let p = (y * w + x) * 3;
                let sky_r = (60 + y / 2) as u8;
                let sky_g = (130 + y / 3) as u8;
                let sky_b = 220u8;
                if (40..56).contains(&x) && (40..56).contains(&y) {
                    rgb[p] = 240;
                    rgb[p + 1] = 20;
                    rgb[p + 2] = 20;
                    mask[y * w + x] = 255;
                } else {
                    rgb[p] = sky_r;
                    rgb[p + 1] = sky_g;
                    rgb[p + 2] = sky_b;
                }
            }
        }

        let filled = inpaint_patchmatch(&rgb, &mask, w, h).expect("inpaint");
        let mut err_sum = 0.0f64;
        let mut cnt = 0.0f64;
        for y in 40..56 {
            for x in 40..56 {
                let p = (y * w + x) * 3;
                let sky_r = (60 + y / 2) as f64;
                let sky_g = (130 + y / 3) as f64;
                let sky_b = 220.0;
                err_sum += (filled[p] as f64 - sky_r).abs()
                    + (filled[p + 1] as f64 - sky_g).abs()
                    + (filled[p + 2] as f64 - sky_b).abs();
                cnt += 3.0;
            }
        }
        let mae = err_sum / cnt;
        assert!(mae < 12.0, "expected clean sky fill MAE < 12, got {:.2}", mae);
    }
}
