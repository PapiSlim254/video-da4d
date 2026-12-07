//! Cutting: trim, remove spans, join clips. Frame-accurate (re-encodes through ffmpeg).

use crate::analyze::{self, Span};
use std::path::{Path, PathBuf};
use std::process::Command;

const MIN_SEGMENT: f64 = 0.04; // shorter than one frame at 25 fps

/// Parse "start-end" in seconds, e.g. "1.5-4".
pub fn parse_span(s: &str) -> Result<Span, String> {
    let bad = || format!("'{s}' is not a time range like 1.5-4");
    let (a, b) = s.split_once('-').ok_or_else(bad)?;
    let (start, end): (f64, f64) = (
        a.trim().parse().map_err(|_| bad())?,
        b.trim().parse().map_err(|_| bad())?,
    );
    if !(start >= 0.0 && end > start) {
        return Err(format!("'{s}': end must be after start, both at least 0"));
    }
    Ok(Span { start, end })
}

/// What is left of `0..duration` after removing `removes` (any order, may overlap).
pub fn keep_ranges(duration: f64, removes: &[Span]) -> Vec<Span> {
    let mut r: Vec<Span> = removes
        .iter()
        .map(|s| Span {
            start: s.start.max(0.0),
            end: s.end.min(duration),
        })
        .filter(|s| s.end > s.start)
        .collect();
    r.sort_by(|a, b| a.start.total_cmp(&b.start));
    let (mut keep, mut cursor) = (Vec::new(), 0.0);
    for s in r {
        if s.start > cursor {
            keep.push(Span {
                start: cursor,
                end: s.start,
            });
        }
        cursor = cursor.max(s.end);
    }
    if cursor < duration {
        keep.push(Span {
            start: cursor,
            end: duration,
        });
    }
    keep.retain(|s| s.end - s.start >= MIN_SEGMENT);
    keep
}

fn keep_filter(keep: &[Span], has_audio: bool) -> String {
    let mut g = String::new();
    for (i, s) in keep.iter().enumerate() {
        g.push_str(&format!(
            "[0:v]trim=start={:.3}:end={:.3},setpts=PTS-STARTPTS[v{i}];",
            s.start, s.end
        ));
        if has_audio {
            g.push_str(&format!(
                "[0:a]atrim=start={:.3}:end={:.3},asetpts=PTS-STARTPTS[a{i}];",
                s.start, s.end
            ));
        }
    }
    for i in 0..keep.len() {
        g.push_str(&format!("[v{i}]"));
        if has_audio {
            g.push_str(&format!("[a{i}]"));
        }
    }
    g.push_str(&format!(
        "concat=n={}:v=1:a={}",
        keep.len(),
        has_audio as u8
    ));
    g.push_str(if has_audio { "[v][a]" } else { "[v]" });
    g
}

fn encode(mut cmd: Command, output: &Path, crf: u8, has_audio: bool) -> Result<(), String> {
    cmd.args(["-map", "[v]"]);
    if has_audio {
        cmd.args(["-map", "[a]", "-c:a", "aac", "-b:a", "192k"]);
    }
    cmd.args([
        "-c:v",
        "libx264",
        "-crf",
        &crf.to_string(),
        "-pix_fmt",
        "yuv420p",
    ])
    .arg(output);
    let st = cmd
        .status()
        .map_err(|e| format!("cannot run ffmpeg: {e}"))?;
    st.success()
        .then_some(())
        .ok_or_else(|| format!("ffmpeg failed: {st}"))
}

/// Keep only `keep` from `input`, joined back to back.
pub fn render_keep(input: &Path, output: &Path, keep: &[Span], crf: u8) -> Result<(), String> {
    if keep.is_empty() {
        return Err("nothing would be left after this edit".into());
    }
    if crf > 51 {
        return Err("crf must be 0..51".into());
    }
    let (_, _, has_audio) = analyze::probe(input)?;
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-y", "-hide_banner", "-loglevel", "warning", "-stats", "-i"])
        .arg(input);
    cmd.args(["-filter_complex", &keep_filter(keep, has_audio)]);
    encode(cmd, output, crf, has_audio)
}

pub fn duration_of(input: &Path) -> Result<f64, String> {
    Ok(analyze::probe(input)?.0)
}

/// Silences from analysis, long enough to be worth cutting, as spans to remove.
pub fn silence_spans(input: &Path, min_len: f64) -> Result<Vec<Span>, String> {
    let r = analyze::analyze(input)?;
    Ok(r.silences
        .into_iter()
        .filter(|s| s.end - s.start >= min_len)
        .collect())
}

fn join_filter(n: usize, w: u32, h: u32, fps: f64, has_audio: bool) -> String {
    let mut g = String::new();
    for i in 0..n {
        g.push_str(&format!(
            "[{i}:v]scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps:.3}[v{i}];"
        ));
        if has_audio {
            g.push_str(&format!(
                "[{i}:a]aresample=48000,aformat=channel_layouts=stereo[a{i}];"
            ));
        }
    }
    for i in 0..n {
        g.push_str(&format!("[v{i}]"));
        if has_audio {
            g.push_str(&format!("[a{i}]"));
        }
    }
    g.push_str(&format!("concat=n={n}:v=1:a={}", has_audio as u8));
    g.push_str(if has_audio { "[v][a]" } else { "[v]" });
    g
}

/// Join clips in order, matching the first clip's size and frame rate.
pub fn join(inputs: &[PathBuf], output: &Path, crf: u8) -> Result<(), String> {
    if inputs.len() < 2 {
        return Err("join needs at least two clips".into());
    }
    if crf > 51 {
        return Err("crf must be 0..51".into());
    }
    let probes: Vec<_> = inputs
        .iter()
        .map(|p| analyze::probe(p))
        .collect::<Result<_, _>>()?;
    let first = probes[0].1.as_ref().ok_or("first clip has no video")?;
    if probes.iter().any(|p| p.1.is_none()) {
        return Err("every clip needs a video stream".into());
    }
    let audio = probes.iter().filter(|p| p.2).count();
    if audio != 0 && audio != probes.len() {
        return Err("some clips have audio and some do not; join them separately".into());
    }
    let has_audio = audio == probes.len();
    let fps = if first.fps > 0.0 { first.fps } else { 30.0 };
    let (w, h) = (first.width & !1, first.height & !1);
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-y", "-hide_banner", "-loglevel", "warning", "-stats"]);
    for p in inputs {
        cmd.arg("-i").arg(p);
    }
    cmd.args([
        "-filter_complex",
        &join_filter(inputs.len(), w, h, fps, has_audio),
    ]);
    encode(cmd, output, crf, has_audio)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sp(a: f64, b: f64) -> Span {
        Span { start: a, end: b }
    }

    #[test]
    fn removed_spans_leave_the_gaps_between_them() {
        let keep = keep_ranges(10.0, &[sp(6.0, 7.0), sp(0.0, 2.0)]);
        assert_eq!(keep.len(), 2);
        assert_eq!((keep[0].start, keep[0].end), (2.0, 6.0));
        assert_eq!((keep[1].start, keep[1].end), (7.0, 10.0));
    }

    #[test]
    fn overlapping_and_out_of_range_spans_are_merged_and_clamped() {
        let keep = keep_ranges(10.0, &[sp(3.0, 5.0), sp(4.0, 8.0), sp(9.0, 99.0)]);
        let total: f64 = keep.iter().map(|k| k.end - k.start).sum();
        assert!((total - 4.0).abs() < 1e-9, "{total}"); // 0-3 and 8-9 remain
    }

    #[test]
    fn removing_everything_leaves_nothing() {
        assert!(keep_ranges(5.0, &[sp(0.0, 5.0)]).is_empty());
    }

    #[test]
    fn span_text_must_be_a_forward_range() {
        assert!(parse_span("1.5-4").is_ok());
        assert!(parse_span("4-1").is_err());
        assert!(parse_span("abc").is_err());
    }
}
