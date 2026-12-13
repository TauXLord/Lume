//! An isolated instance per microphone. The WebView writes the analyser's
//! samples directly into linear memory, without inter-process transfers.
const SIZE: usize = 512;

fn detect(samples: &[f32], gate: u32, previous: u32) -> u32 {
    let sum = samples.iter().fold(0.0f64, |acc, &sample| {
        let x = if sample.is_finite() {
            sample as f64
        } else {
            0.
        };
        acc + x * x
    });
    let threshold = if gate == 0 {
        -48.
    } else {
        -68. + 0.52 * gate.min(100) as f64
    };
    if sum > 10f64.powf(threshold / 10.) * samples.len() as f64 {
        4
    } else {
        previous.saturating_sub(1).min(3)
    }
}

#[cfg(target_arch = "wasm32")]
static mut INPUT: [f32; SIZE] = [0.; SIZE];

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn samples() -> *mut f32 {
    (&raw mut INPUT).cast()
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn voice(gate: u32, previous: u32) -> u32 {
    // SAFETY: INPUT has exactly SIZE entries. The module has no shared
    // memory or host callbacks. The analyser finishes writing before voice().
    let data = unsafe { std::slice::from_raw_parts(samples(), SIZE) };
    detect(data, gate, previous)
}

#[unsafe(no_mangle)]
pub extern "C" fn adapt(ratio: f64, loss: f64, rtt: f64, reason: u32) -> f64 {
    if loss > 0.07 || rtt > 450. || reason == 1 {
        (ratio * 0.70).max(0.24)
    } else if loss > 0.025 || rtt > 240. || reason == 2 {
        (ratio * 0.88).max(0.30)
    } else {
        (ratio + 0.045).min(1.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_and_invalid_input() {
        let mut state = detect(&[0.1; SIZE], 0, 0);
        assert_eq!(state, 4);
        for remain in [3, 2, 1, 0, 0] {
            state = detect(&[f32::NAN; SIZE], 0, state);
            assert_eq!(state, remain);
        }
        assert_eq!(detect(&[0.001; SIZE], 1, 0), 4);
        assert_eq!(detect(&[0.001; SIZE], 100, 0), 0);
    }
    #[test]
    fn adapts_to_loss_and_recovers() {
        assert_eq!(adapt(1., 0.1, 0., 0), 0.70);
        assert_eq!(adapt(1., 0., 0., 2), 0.88);
        assert_eq!(adapt(0.99, 0., 0., 0), 1.);
    }
}
