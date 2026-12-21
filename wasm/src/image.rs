use core::arch::wasm32::*;
use wasm_bindgen::prelude::*;

// Image Processing Module
// Optimized for size and performance with minimal dependencies

#[wasm_bindgen]
pub struct ImageProcessor {
    width: u32,
    height: u32,
}

#[wasm_bindgen]
impl ImageProcessor {
    #[wasm_bindgen(constructor)]
    pub fn new(width: u32, height: u32) -> ImageProcessor {
        ImageProcessor { width, height }
    }

    #[wasm_bindgen]
    pub fn get_width(&self) -> u32 {
        self.width
    }

    #[wasm_bindgen]
    pub fn get_height(&self) -> u32 {
        self.height
    }

    #[wasm_bindgen]
    pub fn set_dimensions(&mut self, width: u32, height: u32) {
        self.width = width;
        self.height = height;
    }
}

// Gaussian blur implementation
#[wasm_bindgen]
pub fn apply_blur(data: &mut [u8], width: u32, height: u32, radius: f32) {
    if radius <= 0.0 || data.len() != (width * height * 4) as usize {
        return;
    }

    let sigma = radius / 3.0;
    let kernel_size = (radius * 2.0).ceil() as i32 + 1;
    let half_kernel = kernel_size / 2;

    // Generate Gaussian kernel
    let mut kernel = vec![0.0f32; kernel_size as usize];
    let mut sum = 0.0f32;

    for i in 0..kernel_size {
        let x = (i - half_kernel) as f32;
        let value = (-x * x / (2.0 * sigma * sigma)).exp();
        kernel[i as usize] = value;
        sum += value;
    }

    // Normalize kernel
    for i in 0..kernel_size {
        kernel[i as usize] /= sum;
    }

    let mut temp = vec![0u8; data.len()];

    // Horizontal pass
    for y in 0..height {
        for x in 0..width {
            let mut r = 0.0f32;
            let mut g = 0.0f32;
            let mut b = 0.0f32;
            let mut a = 0.0f32;

            for k in 0..kernel_size {
                let sample_x = (x as i32 + k - half_kernel).max(0).min(width as i32 - 1) as u32;
                let idx = ((y * width + sample_x) * 4) as usize;
                let weight = kernel[k as usize];

                r += data[idx] as f32 * weight;
                g += data[idx + 1] as f32 * weight;
                b += data[idx + 2] as f32 * weight;
                a += data[idx + 3] as f32 * weight;
            }

            let idx = ((y * width + x) * 4) as usize;
            temp[idx] = r.round() as u8;
            temp[idx + 1] = g.round() as u8;
            temp[idx + 2] = b.round() as u8;
            temp[idx + 3] = a.round() as u8;
        }
    }

    // Vertical pass
    for y in 0..height {
        for x in 0..width {
            let mut r = 0.0f32;
            let mut g = 0.0f32;
            let mut b = 0.0f32;
            let mut a = 0.0f32;

            for k in 0..kernel_size {
                let sample_y = (y as i32 + k - half_kernel).max(0).min(height as i32 - 1) as u32;
                let idx = ((sample_y * width + x) * 4) as usize;
                let weight = kernel[k as usize];

                r += temp[idx] as f32 * weight;
                g += temp[idx + 1] as f32 * weight;
                b += temp[idx + 2] as f32 * weight;
                a += temp[idx + 3] as f32 * weight;
            }

            let idx = ((y * width + x) * 4) as usize;
            data[idx] = r.round() as u8;
            data[idx + 1] = g.round() as u8;
            data[idx + 2] = b.round() as u8;
            data[idx + 3] = a.round() as u8;
        }
    }
}

// Sobel edge detection
#[wasm_bindgen]
pub fn apply_edge_detection(data: &mut [u8], width: u32, height: u32) {
    if data.len() != (width * height * 4) as usize {
        return;
    }

    let mut temp = vec![0u8; data.len()];

    // Sobel kernels
    let sobel_x = [-1i32, 0, 1, -2, 0, 2, -1, 0, 1];
    let sobel_y = [-1i32, -2, -1, 0, 0, 0, 1, 2, 1];

    for y in 1..(height - 1) {
        for x in 1..(width - 1) {
            let mut gx = 0i32;
            let mut gy = 0i32;

            // Apply Sobel kernels
            for ky in 0..3 {
                for kx in 0..3 {
                    let px = x + kx - 1;
                    let py = y + ky - 1;
                    let idx = ((py * width + px) * 4) as usize;

                    // Convert to grayscale using luminance formula
                    let gray = (0.299 * data[idx] as f32 +
                               0.587 * data[idx + 1] as f32 +
                               0.114 * data[idx + 2] as f32) as i32;

                    let kernel_idx = (ky * 3 + kx) as usize;
                    gx += gray * sobel_x[kernel_idx];
                    gy += gray * sobel_y[kernel_idx];
                }
            }

            let magnitude = ((gx * gx + gy * gy) as f32).sqrt().min(255.0) as u8;
            let idx = ((y * width + x) * 4) as usize;

            temp[idx] = magnitude;
            temp[idx + 1] = magnitude;
            temp[idx + 2] = magnitude;
            temp[idx + 3] = data[idx + 3]; // Preserve alpha
        }
    }

    // Copy result back
    data.copy_from_slice(&temp);
}

// Color filters
#[wasm_bindgen]
pub fn apply_color_filter(data: &mut [u8], width: u32, height: u32, filter_type: &str) {
    if data.len() != (width * height * 4) as usize {
        return;
    }

    match filter_type {
        "sepia" => {
            for i in (0..data.len()).step_by(4) {
                let r = data[i] as f32;
                let g = data[i + 1] as f32;
                let b = data[i + 2] as f32;

                data[i] = (r * 0.393 + g * 0.769 + b * 0.189).min(255.0) as u8;
                data[i + 1] = (r * 0.349 + g * 0.686 + b * 0.168).min(255.0) as u8;
                data[i + 2] = (r * 0.272 + g * 0.534 + b * 0.131).min(255.0) as u8;
            }
        },
        "grayscale" => {
            for i in (0..data.len()).step_by(4) {
                let gray = (0.299 * data[i] as f32 +
                           0.587 * data[i + 1] as f32 +
                           0.114 * data[i + 2] as f32) as u8;
                data[i] = gray;
                data[i + 1] = gray;
                data[i + 2] = gray;
            }
        },
        "invert" => {
            for i in (0..data.len()).step_by(4) {
                data[i] = 255 - data[i];
                data[i + 1] = 255 - data[i + 1];
                data[i + 2] = 255 - data[i + 2];
            }
        },
        "red" => {
            for i in (0..data.len()).step_by(4) {
                data[i + 1] = 0;
                data[i + 2] = 0;
            }
        },
        "green" => {
            for i in (0..data.len()).step_by(4) {
                data[i] = 0;
                data[i + 2] = 0;
            }
        },
        "blue" => {
            for i in (0..data.len()).step_by(4) {
                data[i] = 0;
                data[i + 1] = 0;
            }
        },
        _ => {} // Unknown filter, do nothing
    }
}

// Brightness adjustment
#[wasm_bindgen]
pub fn adjust_brightness(data: &mut [u8], width: u32, height: u32, factor: f32) {
    if data.len() != (width * height * 4) as usize {
        return;
    }

    for i in (0..data.len()).step_by(4) {
        data[i] = (data[i] as f32 * factor).max(0.0).min(255.0) as u8;
        data[i + 1] = (data[i + 1] as f32 * factor).max(0.0).min(255.0) as u8;
        data[i + 2] = (data[i + 2] as f32 * factor).max(0.0).min(255.0) as u8;
    }
}

// Contrast adjustment
#[wasm_bindgen]
pub fn adjust_contrast(data: &mut [u8], width: u32, height: u32, factor: f32) {
    if data.len() != (width * height * 4) as usize {
        return;
    }

    let contrast_factor = (259.0 * (factor + 255.0)) / (255.0 * (259.0 - factor));

    for i in (0..data.len()).step_by(4) {
        data[i] = (contrast_factor * (data[i] as f32 - 128.0) + 128.0).max(0.0).min(255.0) as u8;
        data[i + 1] = (contrast_factor * (data[i + 1] as f32 - 128.0) + 128.0).max(0.0).min(255.0) as u8;
        data[i + 2] = (contrast_factor * (data[i + 2] as f32 - 128.0) + 128.0).max(0.0).min(255.0) as u8;
    }
}

// Sharpen filter
#[wasm_bindgen]
pub fn apply_sharpen(data: &mut [u8], width: u32, height: u32, strength: f32) {
    if data.len() != (width * height * 4) as usize || strength <= 0.0 {
        return;
    }

    let mut temp = vec![0u8; data.len()];

    // Sharpen kernel
    let kernel = [
        0.0, -strength, 0.0,
        -strength, 1.0 + 4.0 * strength, -strength,
        0.0, -strength, 0.0
    ];

    for y in 1..(height - 1) {
        for x in 1..(width - 1) {
            for c in 0..3 { // RGB channels only
                let mut sum = 0.0f32;

                for ky in 0..3 {
                    for kx in 0..3 {
                        let px = x + kx - 1;
                        let py = y + ky - 1;
                        let idx = ((py * width + px) * 4 + c) as usize;
                        let kernel_idx = (ky * 3 + kx) as usize;

                        sum += data[idx] as f32 * kernel[kernel_idx];
                    }
                }

                let idx = ((y * width + x) * 4 + c) as usize;
                temp[idx] = sum.max(0.0).min(255.0) as u8;
            }

            // Preserve alpha
            let idx = ((y * width + x) * 4 + 3) as usize;
            temp[idx] = data[idx];
        }
    }

    // Copy result back
    data.copy_from_slice(&temp);
}

// Shared-primitive filters. Their JavaScript twins live in src/lib/image-filters.ts
// and must keep the same passes, arithmetic, edge policy and rounding, so the two
// outputs are identical. Here each step takes four pixels with SIMD, which every
// browser the site supports has (Safari since 16.4). The row functions write whole
// 16-byte blocks, so the buffers they touch carry at least one block of slack.

const BLOCK: usize = 16;

// Blur weights are integers that add up to exactly UNIT, so a flat area stays flat
const SHIFT: u32 = 15;
const UNIT: i32 = 1 << SHIFT;
const MAX_REACH: usize = 96;

// One channel of four pixels as two pairs of f64: shift 0 is red, 8 green, 16 blue, 24 alpha
#[inline]
#[target_feature(enable = "simd128")]
fn channel(pixels: v128, shift: u32) -> (v128, v128) {
    let v = v128_and(u32x4_shr(pixels, shift), u32x4_splat(255));
    (f64x2_convert_low_i32x4(v), f64x2_convert_low_i32x4(i32x4_shuffle::<2, 3, 2, 3>(v, v)))
}

// sum + k * v, for both pairs
#[inline]
#[target_feature(enable = "simd128")]
fn add_scaled(sum: (v128, v128), k: v128, v: (v128, v128)) -> (v128, v128) {
    (f64x2_add(sum.0, f64x2_mul(k, v.0)), f64x2_add(sum.1, f64x2_mul(k, v.1)))
}

// Rounds three channels of sums that already include the 0.5, clamps them and keeps the pixels' alpha
#[inline]
#[target_feature(enable = "simd128")]
fn pack(r: (v128, v128), g: (v128, v128), b: (v128, v128), pixels: v128) -> v128 {
    let byte = |(low, high): (v128, v128)| {
        let v = i32x4_shuffle::<0, 1, 4, 5>(i32x4_trunc_sat_f64x2_zero(low), i32x4_trunc_sat_f64x2_zero(high));
        i32x4_max(i32x4_min(v, i32x4_splat(255)), i32x4_splat(0))
    };
    let green_blue = v128_or(u32x4_shl(byte(g), 8), u32x4_shl(byte(b), 16));
    with_alpha(v128_or(byte(r), green_blue), pixels)
}

// Keeps the colour bytes of the first argument and the alpha byte of the second
#[inline]
#[target_feature(enable = "simd128")]
fn with_alpha(colour: v128, pixels: v128) -> v128 {
    v128_bitselect(colour, pixels, u32x4_splat(0x00ff_ffff))
}

fn valid_image(data: &[u8], width: u32, height: u32) -> bool {
    width > 0 && height > 0 && data.len() == (width as usize) * (height as usize) * 4
}

// Row y of a ring of `count` rows; rows past the edge of the image repeat the edge
fn ring_slot(y: isize, h: usize, count: usize) -> usize {
    y.clamp(0, h as isize - 1) as usize % count
}

// Copies a row of pixels to `to`, with its end pixels repeated `pad` times on either side
fn load_row(row: &[u8], pad: usize, to: &mut [u8]) {
    let end = pad * 4 + row.len();
    to[pad * 4..end].copy_from_slice(row);
    for i in 0..pad {
        to[i * 4..i * 4 + 4].copy_from_slice(&row[..4]);
        to[end + i * 4..end + i * 4 + 4].copy_from_slice(&row[row.len() - 4..]);
    }
}

// One output row: each pixel is the weighted sum of the pixels at the tap offsets
#[inline(never)]
#[target_feature(enable = "simd128")]
unsafe fn convolve_row(rows: *const u8, centre: usize, taps: &[usize], weights: &[f64], half: f64, out: *mut u8, len: usize) {
    for j in (0..len).step_by(BLOCK) {
        let load = |at: usize| unsafe { v128_load(rows.add(at + j) as *const v128) };
        let start = (f64x2_splat(half), f64x2_splat(half));
        let (mut r, mut g, mut b) = (start, start, start);
        for (&tap, &weight) in taps.iter().zip(weights) {
            let (px, k) = (load(tap), f64x2_splat(weight));
            r = add_scaled(r, k, channel(px, 0));
            g = add_scaled(g, k, channel(px, 8));
            b = add_scaled(b, k, channel(px, 16));
        }
        unsafe { v128_store(out.add(j) as *mut v128, pack(r, g, b, load(centre))) };
    }
}

#[wasm_bindgen]
pub fn convolve(data: &mut [u8], width: u32, height: u32, kernel: &[f64], ksize: u32, divisor: f64, bias: f64) {
    let k = ksize as usize;
    if !valid_image(data, width, height) || k % 2 == 0 || kernel.len() != k * k {
        return;
    }
    let (h, len, pad) = (height as usize, width as usize * 4, k / 2);
    let stride = len + pad * 8 + BLOCK;
    // Zero cells are left out on both sides
    let cells: Vec<usize> = (0..k * k).filter(|&i| kernel[i] != 0.0).collect();
    let weights: Vec<f64> = cells.iter().map(|&i| kernel[i] / if divisor == 0.0 { 1.0 } else { divisor }).collect();
    let mut taps = vec![0usize; cells.len()];
    // The last ksize source rows, so writing a row never disturbs one still to be read
    let mut rows = vec![0u8; stride * k];
    let mut out = vec![0u8; len + BLOCK];
    let slot = |y: isize| ring_slot(y, h, k) * stride;
    let mut loaded = 0;
    for y in 0..h {
        while loaded <= (y + pad).min(h - 1) {
            load_row(&data[loaded * len..(loaded + 1) * len], pad, &mut rows[slot(loaded as isize)..]);
            loaded += 1;
        }
        for (tap, &i) in taps.iter_mut().zip(&cells) {
            *tap = slot((y + i / k) as isize - pad as isize) + i % k * 4;
        }
        // Safety: every tap starts inside a ring row with a block of slack after it
        unsafe { convolve_row(rows.as_ptr(), slot(y as isize) + pad * 4, &taps, &weights, bias + 0.5, out.as_mut_ptr(), len) };
        data[y * len..(y + 1) * len].copy_from_slice(&out[..len]);
    }
}

#[inline(never)]
#[target_feature(enable = "simd128")]
fn matrix_row(row: &mut [u8], m: &[f64]) {
    let one = (f64x2_splat(1.0), f64x2_splat(1.0));
    let half = (f64x2_splat(0.5), f64x2_splat(0.5));
    let column = |c: usize| [f64x2_splat(m[c]), f64x2_splat(m[5 + c]), f64x2_splat(m[10 + c])];
    let (kr, kg, kb, ka, k1) = (column(0), column(1), column(2), column(3), column(4));
    for block in row.chunks_exact_mut(BLOCK) {
        let at = block.as_mut_ptr() as *mut v128;
        // Safety: the chunk is exactly one block long
        let px = unsafe { v128_load(at) };
        let (r, g, b, a) = (channel(px, 0), channel(px, 8), channel(px, 16), channel(px, 24));
        let mix = |i: usize| {
            let rgb = add_scaled(add_scaled(add_scaled(half, kr[i], r), kg[i], g), kb[i], b);
            add_scaled(add_scaled(rgb, ka[i], a), k1[i], one)
        };
        unsafe { v128_store(at, pack(mix(0), mix(1), mix(2), px)) };
    }
}

#[wasm_bindgen]
pub fn color_matrix(data: &mut [u8], m: &[f64]) {
    if m.len() != 20 || data.len() % 4 != 0 {
        return;
    }
    // Rows of 1024 pixels, then whatever is left over through one padded block
    let whole = data.len() - data.len() % BLOCK;
    let (blocks, rest) = data.split_at_mut(whole);
    for row in blocks.chunks_mut(BLOCK * 256) {
        matrix_row(row, m);
    }
    let mut last = [0u8; BLOCK];
    last[..rest.len()].copy_from_slice(rest);
    matrix_row(&mut last, m);
    rest.copy_from_slice(&last[..rest.len()]);
}

// The weight i pixels from the centre, for i from 0 to the blur's reach, in units of 1 / UNIT
fn gaussian_weights(sigma: f64) -> Vec<u16> {
    let reach = ((3.0 * sigma).ceil() as usize).min(MAX_REACH);
    let curve: Vec<f64> = (0..=reach).map(|i| (-((i * i) as f64) / (2.0 * sigma * sigma)).exp()).collect();
    let total = 2.0 * curve.iter().sum::<f64>() - 1.0;
    let mut weights: Vec<i32> = curve.iter().map(|v| (v / total * UNIT as f64 + 0.5).floor() as i32).collect();
    // Rounding can leave the total a little off; the centre takes up the difference
    weights[0] += UNIT + weights[0] - 2 * weights.iter().sum::<i32>();
    weights.iter().map(|&w| w as u16).collect()
}

// One output row of either pass. Tap i reads the pixels at before[i] and after[i],
// which share a weight, so each pair is added before it is multiplied.
#[inline(never)]
#[target_feature(enable = "simd128")]
unsafe fn blur_row(rows: *const u8, before: &[usize], after: &[usize], weights: &[u16], out: *mut u8, len: usize) {
    let half = u32x4_splat(UNIT as u32 / 2);
    let middle = u16x8_splat(weights[0]);
    let pairs = || before.iter().zip(after).zip(weights).skip(1);
    for j in (0..len).step_by(BLOCK) {
        let load = |at: usize| unsafe { v128_load(rows.add(at + j) as *const v128) };
        let centre = load(before[0]);
        let (low, high) = (u16x8_extend_low_u8x16(centre), u16x8_extend_high_u8x16(centre));
        let mut s0 = u32x4_add(half, u32x4_extmul_low_u16x8(low, middle));
        let mut s1 = u32x4_add(half, u32x4_extmul_high_u16x8(low, middle));
        let mut s2 = u32x4_add(half, u32x4_extmul_low_u16x8(high, middle));
        let mut s3 = u32x4_add(half, u32x4_extmul_high_u16x8(high, middle));
        for ((&p, &q), &weight) in pairs() {
            let (p, q, k) = (load(p), load(q), u16x8_splat(weight));
            let low = u16x8_add(u16x8_extend_low_u8x16(p), u16x8_extend_low_u8x16(q));
            let high = u16x8_add(u16x8_extend_high_u8x16(p), u16x8_extend_high_u8x16(q));
            s0 = u32x4_add(s0, u32x4_extmul_low_u16x8(low, k));
            s1 = u32x4_add(s1, u32x4_extmul_high_u16x8(low, k));
            s2 = u32x4_add(s2, u32x4_extmul_low_u16x8(high, k));
            s3 = u32x4_add(s3, u32x4_extmul_high_u16x8(high, k));
        }
        let low = i16x8_narrow_i32x4(u32x4_shr(s0, SHIFT), u32x4_shr(s1, SHIFT));
        let high = i16x8_narrow_i32x4(u32x4_shr(s2, SHIFT), u32x4_shr(s3, SHIFT));
        unsafe { v128_store(out.add(j) as *mut v128, with_alpha(u8x16_narrow_i16x8(low, high), centre)) };
    }
}

#[wasm_bindgen]
pub fn gaussian_blur(data: &mut [u8], width: u32, height: u32, sigma: f64) {
    if !valid_image(data, width, height) || !sigma.is_finite() || sigma <= 0.0 {
        return;
    }
    let (h, len) = (height as usize, width as usize * 4);
    let weights = gaussian_weights(sigma);
    let reach = weights.len() - 1;
    let span = 2 * reach + 1;
    let stride = len + BLOCK;
    let mut line = vec![0u8; len + reach * 8 + BLOCK];
    let left: Vec<usize> = (0..=reach).map(|i| (reach - i) * 4).collect();
    let right: Vec<usize> = (0..=reach).map(|i| (reach + i) * 4).collect();
    // The last `span` rows after the horizontal pass: all that the vertical pass reads
    let mut rows = vec![0u8; stride * span];
    let mut out = vec![0u8; stride];
    let slot = |y: isize| ring_slot(y, h, span) * stride;
    let (mut above, mut below) = (vec![0usize; reach + 1], vec![0usize; reach + 1]);
    let mut loaded = 0;
    for y in 0..h {
        while loaded <= (y + reach).min(h - 1) {
            load_row(&data[loaded * len..(loaded + 1) * len], reach, &mut line);
            // Safety: every tap starts inside `line` with a block of slack after its last pixel
            unsafe { blur_row(line.as_ptr(), &left, &right, &weights, rows[slot(loaded as isize)..].as_mut_ptr(), len) };
            loaded += 1;
        }
        for i in 0..=reach {
            above[i] = slot(y as isize - i as isize);
            below[i] = slot((y + i) as isize);
        }
        // Safety: every tap is the start of a ring row, which is `len` plus a block long
        unsafe { blur_row(rows.as_ptr(), &above, &below, &weights, out.as_mut_ptr(), len) };
        data[y * len..(y + 1) * len].copy_from_slice(&out[..len]);
    }
}

// Brightness of one row in thousandths, with one repeated pixel at either end
fn luma_row(row: &[u8], luma: &mut [i32]) {
    let w = row.len() / 4;
    for (to, px) in luma[1..=w].iter_mut().zip(row.chunks_exact(4)) {
        *to = 299 * px[0] as i32 + 587 * px[1] as i32 + 114 * px[2] as i32;
    }
    luma[0] = luma[1];
    luma[w + 1] = luma[w];
}

#[inline(never)]
#[target_feature(enable = "simd128")]
unsafe fn sobel_row(luma: *const i32, over: usize, row: usize, under: usize, out: *mut u8, w: usize) {
    let load = |at: usize| unsafe { v128_load(luma.add(at) as *const v128) };
    // a + 2b + c
    let sum = |a: v128, b: v128, c: v128| i32x4_add(i32x4_add(a, c), i32x4_shl(b, 1));
    let magnitude = |gx: v128, gy: v128| {
        let (gx, gy) = (f64x2_convert_low_i32x4(gx), f64x2_convert_low_i32x4(gy));
        let root = f64x2_sqrt(f64x2_add(f64x2_mul(gx, gx), f64x2_mul(gy, gy)));
        i32x4_trunc_sat_f64x2_zero(f64x2_add(f64x2_div(root, f64x2_splat(1000.0)), f64x2_splat(0.5)))
    };
    let upper = |v: v128| i32x4_shuffle::<2, 3, 2, 3>(v, v);
    for x in (0..w).step_by(4) {
        let (a, b, c) = (over + x, row + x, under + x);
        let gx = i32x4_sub(sum(load(a + 2), load(b + 2), load(c + 2)), sum(load(a), load(b), load(c)));
        let gy = i32x4_sub(sum(load(c), load(c + 1), load(c + 2)), sum(load(a), load(a + 1), load(a + 2)));
        let v = i32x4_shuffle::<0, 1, 4, 5>(magnitude(gx, gy), magnitude(upper(gx), upper(gy)));
        let grey = i32x4_mul(i32x4_min(v, i32x4_splat(255)), i32x4_splat(0x0001_0101));
        unsafe {
            let at = out.add(x * 4) as *mut v128;
            v128_store(at, with_alpha(grey, v128_load(at)));
        }
    }
}

#[wasm_bindgen]
pub fn sobel(data: &mut [u8], width: u32, height: u32) {
    if !valid_image(data, width, height) {
        return;
    }
    let (w, h, len) = (width as usize, height as usize, width as usize * 4);
    let stride = w + 2 + BLOCK / 4;
    let mut luma = vec![0i32; stride * 3];
    let mut out = vec![0u8; len + BLOCK];
    let slot = |y: isize| ring_slot(y, h, 3) * stride;
    let mut loaded = 0;
    for y in 0..h {
        while loaded <= (y + 1).min(h - 1) {
            luma_row(&data[loaded * len..(loaded + 1) * len], &mut luma[slot(loaded as isize)..]);
            loaded += 1;
        }
        let i = y as isize;
        let row = &mut data[y * len..(y + 1) * len];
        out[..len].copy_from_slice(row);
        // Safety: each ring row holds the padded width plus a block of slack
        unsafe { sobel_row(luma.as_ptr(), slot(i - 1), slot(i), slot(i + 1), out.as_mut_ptr(), w) };
        row.copy_from_slice(&out[..len]);
    }
}
