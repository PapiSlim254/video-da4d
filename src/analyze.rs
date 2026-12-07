//! Footage analysis: probes a clip with ffmpeg and turns the numbers into edit suggestions.

use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Serialize, Default)]
pub struct Report {
    pub file: String,
    pub duration: f64,
    pub video: Option<VideoInfo>,
    pub audio: Option<AudioInfo>,
    pub silences: Vec<Span>,
    pub scene_cuts: Vec<f64>,
    pub exposure: Option<Exposure>,
    /// One row per second of footage.
    pub timeline: Vec<Second>,
    pub suggestions: Vec<Suggestion>,
}

#[derive(Serialize)]
pub struct VideoInfo {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub codec: String,
}

#[derive(Serialize, Default)]
pub struct AudioInfo {
    pub loudness_lufs: Option<f64>,
    pub loudness_range: Option<f64>,
    pub true_peak_dbfs: Option<f64>,
    pub noise_floor_db: Option<f64>,
}

#[derive(Serialize, Clone, Copy)]
pub struct Span {
    pub start: f64,
    pub end: f64,
}

#[derive(Serialize)]
pub struct Exposure {
    pub avg_luma: f64,
    pub contrast_range: f64,
    pub label: String,
}

#[derive(Serialize, Default, Clone)]
pub struct Second {
    pub t: u32,
    pub luma: Option<f64>,
    pub motion: Option<f64>,
    pub loudness: Option<f64>,
}

#[derive(Serialize)]
pub struct Suggestion {
    pub kind: String,
    pub message: String,
    pub start: Option<f64>,
    pub end: Option<f64>,
    /// A lumacut command that applies it, when lumacut can already do it.
    pub command: Option<String>,
    /// False when lumacut cannot apply this yet (shown as advice only).
    pub available: bool,
}

// ---- parsers (pure, unit-tested) ----

/// Values of `key` from ffmpeg `metadata=print` output, paired with the frame's pts_time.
pub fn parse_meta(text: &str, key: &str) -> Vec<(f64, f64)> {
    let prefix = format!("{key}=");
    let mut t = 0.0;
    let mut out = Vec::new();
    for line in text.lines() {
        if let Some(i) = line.find("pts_time:") {
            let rest = &line[i + "pts_time:".len()..];
            t = rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse().ok())
                .unwrap_or(t);
        } else if let Some(v) = line.trim().strip_prefix(&prefix) {
            if let Ok(v) = v.trim().parse::<f64>() {
                if v.is_finite() {
                    out.push((t, v));
                }
            }
        }
    }
    out
}

pub fn parse_silences(log: &str, duration: f64) -> Vec<Span> {
    let num = |line: &str, tag: &str| -> Option<f64> {
        let i = line.find(tag)?;
        line[i + tag.len()..]
            .split_whitespace()
            .next()?
            .parse()
            .ok()
    };
    let mut spans = Vec::new();
    let mut open: Option<f64> = None;
    for line in log.lines() {
        if let Some(s) = num(line, "silence_start: ") {
            open = Some(s.max(0.0));
        } else if let Some(e) = num(line, "silence_end: ") {
            if let Some(s) = open.take() {
                spans.push(Span { start: s, end: e });
            }
        }
    }
    if let Some(s) = open {
        spans.push(Span {
            start: s,
            end: duration,
        });
    }
    spans
}

fn first_number(s: &str) -> Option<f64> {
    s.split_whitespace()
        .find_map(|w| w.parse::<f64>().ok())
        .filter(|v| v.is_finite())
}

pub fn parse_audio_log(log: &str) -> AudioInfo {
    let mut a = AudioInfo::default();
    let mut in_true_peak = false;
    for line in log.lines() {
        let l = line.trim();
        if let Some(r) = l.strip_prefix("I:") {
            a.loudness_lufs = first_number(r);
        } else if let Some(r) = l.strip_prefix("LRA:") {
            if !l.starts_with("LRA low") && !l.starts_with("LRA high") {
                a.loudness_range = first_number(r);
            }
        } else if l.starts_with("True peak:") {
            in_true_peak = true;
        } else if in_true_peak {
            if let Some(r) = l.strip_prefix("Peak:") {
                a.true_peak_dbfs = first_number(r);
                in_true_peak = false;
            }
        }
    }
    // astats prints per-channel blocks, then "Overall"; take the numbers after the last one.
    if let Some(i) = log.rfind("Overall") {
        for line in log[i..].lines() {
            if let Some((_, r)) = line.split_once("Noise floor dB:") {
                a.noise_floor_db = first_number(r);
                break;
            }
        }
    }
    a
}

// ---- derived values ----

/// `eq` gamma that moves a mean luma (limited range 16..235) to a mid-grey target.
pub fn gamma_for(avg_luma: f64) -> f64 {
    let a = ((avg_luma - 16.0) / 219.0).clamp(0.02, 0.98);
    let target: f64 = 0.45;
    (a.ln() / target.ln()).clamp(0.5, 2.5)
}

/// Start of the best `len`-second window by summed score.
pub fn best_window(scores: &[f64], len: usize) -> Option<usize> {
    if len == 0 || scores.len() < len {
        return None;
    }
    let mut best = (0, f64::MIN);
    for i in 0..=scores.len() - len {
        let s: f64 = scores[i..i + len].iter().sum();
        if s > best.1 {
            best = (i, s);
        }
    }
    Some(best.0)
}

fn zscores(v: &[Option<f64>]) -> Vec<f64> {
    let xs: Vec<f64> = v.iter().flatten().copied().collect();
    if xs.len() < 2 {
        return vec![0.0; v.len()];
    }
    let mean = xs.iter().sum::<f64>() / xs.len() as f64;
    let sd = (xs.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / xs.len() as f64).sqrt();
    v.iter()
        .map(|x| x.map_or(0.0, |x| if sd < 1e-9 { 0.0 } else { (x - mean) / sd }))
        .collect()
}

fn bin_mean(samples: &[(f64, f64)], secs: usize) -> Vec<Option<f64>> {
    let mut sum = vec![0.0; secs];
    let mut n = vec![0u32; secs];
    for &(t, v) in samples {
        let i = (t.max(0.0) as usize).min(secs.saturating_sub(1));
        if secs > 0 {
            sum[i] += v;
            n[i] += 1;
        }
    }
    (0..secs)
        .map(|i| (n[i] > 0).then(|| sum[i] / n[i] as f64))
        .collect()
}

// ---- running ffmpeg ----

fn capture(args: &[&str], input: &Path) -> Result<(String, String), String> {
    let out = Command::new("ffmpeg")
        .args(["-hide_banner", "-nostats", "-i"])
        .arg(input)
        .args(args)
        .output()
        .map_err(|e| format!("cannot run ffmpeg: {e}"))?;
    Ok((
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    ))
}

pub fn probe(input: &Path) -> Result<(f64, Option<VideoInfo>, bool), String> {
    let out = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
        ])
        .arg(input)
        .output()
        .map_err(|e| format!("cannot run ffprobe: {e}"))?;
    if !out.status.success() {
        return Err(format!("ffprobe could not read {}", input.display()));
    }
    let j: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let duration = j["format"]["duration"]
        .as_str()
        .and_then(|d| d.parse().ok())
        .unwrap_or(0.0);
    let streams = j["streams"].as_array().cloned().unwrap_or_default();
    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");
    let video = streams
        .iter()
        .find(|s| s["codec_type"] == "video")
        .map(|s| {
            let fps = s["r_frame_rate"].as_str().and_then(|r| {
                let (a, b) = r.split_once('/')?;
                let (a, b): (f64, f64) = (a.parse().ok()?, b.parse().ok()?);
                (b > 0.0).then_some(a / b)
            });
            VideoInfo {
                width: s["width"].as_u64().unwrap_or(0) as u32,
                height: s["height"].as_u64().unwrap_or(0) as u32,
                fps: fps.unwrap_or(0.0),
                codec: s["codec_name"].as_str().unwrap_or("?").to_string(),
            }
        });
    Ok((duration, video, has_audio))
}

pub fn analyze(input: &Path) -> Result<Report, String> {
    let (duration, video, has_audio) = probe(input)?;
    let secs = duration.ceil() as usize;
    let mut r = Report {
        file: input.display().to_string(),
        duration,
        video,
        ..Default::default()
    };
    let mut loud: Vec<(f64, f64)> = Vec::new();

    if has_audio {
        let (stdout, stderr) = capture(
            &[
                "-vn",
                "-af",
                "silencedetect=n=-35dB:d=0.4,astats,ebur128=peak=true:metadata=1:framelog=quiet,\
                 ametadata=mode=print:key=lavfi.r128.M:file=-",
                "-f",
                "null",
                "-",
            ],
            input,
        )?;
        r.silences = parse_silences(&stderr, duration);
        r.audio = Some(parse_audio_log(&stderr));
        loud = parse_meta(&stdout, "lavfi.r128.M");
    }

    let mut motion = Vec::new();
    if r.video.is_some() {
        let (stdout, _) = capture(
            &[
                "-an",
                "-vf",
                "scale=320:-2,select='gte(scene,0)',metadata=mode=print:key=lavfi.scene_score:file=-",
                "-f",
                "null",
                "-",
            ],
            input,
        )?;
        motion = parse_meta(&stdout, "lavfi.scene_score");
        r.scene_cuts = motion
            .iter()
            .filter(|(_, s)| *s > 0.3)
            .map(|(t, _)| *t)
            .collect();
    }

    let mut luma = Vec::new();
    let (mut lows, mut highs) = (Vec::new(), Vec::new());
    if r.video.is_some() {
        let (stdout, _) = capture(
            &[
                "-an",
                "-vf",
                "fps=2,scale=320:-2,signalstats,metadata=mode=print:file=-",
                "-f",
                "null",
                "-",
            ],
            input,
        )?;
        luma = parse_meta(&stdout, "lavfi.signalstats.YAVG");
        lows = parse_meta(&stdout, "lavfi.signalstats.YLOW");
        highs = parse_meta(&stdout, "lavfi.signalstats.YHIGH");
    }

    let (l, m, a) = (
        bin_mean(&luma, secs),
        bin_mean(&motion, secs),
        bin_mean(&loud, secs),
    );
    r.timeline = (0..secs)
        .map(|i| Second {
            t: i as u32,
            luma: l[i],
            motion: m[i],
            loudness: a[i],
        })
        .collect();

    if !luma.is_empty() {
        let mean = |v: &[(f64, f64)]| v.iter().map(|x| x.1).sum::<f64>() / v.len().max(1) as f64;
        let avg = mean(&luma);
        let range = mean(&highs) - mean(&lows);
        let label = if avg < 85.0 {
            "dark"
        } else if avg > 170.0 {
            "bright"
        } else if range < 50.0 {
            "flat"
        } else {
            "balanced"
        };
        r.exposure = Some(Exposure {
            avg_luma: avg,
            contrast_range: range,
            label: label.into(),
        });
    }

    // Highlight score: loud and busy seconds.
    let (zm, za) = (zscores(&m), zscores(&a));
    let scores: Vec<f64> = zm.iter().zip(&za).map(|(x, y)| x + y).collect();
    r.suggestions = suggest(&r, &scores, input);
    Ok(r)
}

fn suggest(r: &Report, scores: &[f64], input: &Path) -> Vec<Suggestion> {
    let name = input.display();
    let mut out = Vec::new();
    let mut add =
        |kind: &str, message: String, span: Option<(f64, f64)>, command: Option<String>| {
            out.push(Suggestion {
                kind: kind.into(),
                message,
                start: span.map(|s| s.0),
                end: span.map(|s| s.1),
                available: command.is_some(),
                command,
            });
        };

    if let Some(e) = &r.exposure {
        match e.label.as_str() {
            "dark" => add(
                "exposure",
                format!(
                    "Footage is dark (average luma {:.0}/255). If that is not intended, lift it.",
                    e.avg_luma
                ),
                None,
                Some(format!(
                    "lumacut grade {name} out.mp4 --gamma {:.2}",
                    gamma_for(e.avg_luma)
                )),
            ),
            "bright" => add(
                "exposure",
                format!(
                    "Footage is bright (average luma {:.0}/255); highlights may be washed out.",
                    e.avg_luma
                ),
                None,
                Some(format!(
                    "lumacut grade {name} out.mp4 --gamma {:.2}",
                    gamma_for(e.avg_luma)
                )),
            ),
            "flat" => add(
                "contrast",
                format!(
                    "Low contrast (spread {:.0}); a small boost will add punch.",
                    e.contrast_range
                ),
                None,
                Some(format!("lumacut grade {name} out.mp4 --contrast 1.2")),
            ),
            _ => {}
        }
    }
    if let Some(a) = &r.audio {
        if a.true_peak_dbfs.is_some_and(|p| p > -1.0) {
            add(
                "audio-clipping",
                format!(
                    "Audio peaks at {:.1} dBFS, so it is close to clipping. Lower the gain.",
                    a.true_peak_dbfs.unwrap_or(0.0)
                ),
                None,
                None,
            );
        }
        if let Some(l) = a.loudness_lufs {
            if !(-20.0..=-9.0).contains(&l) {
                add(
                    "loudness",
                    format!(
                        "Loudness is {l:.1} LUFS; most platforms aim for about -14. Normalize it."
                    ),
                    None,
                    None,
                );
            }
        }
    }
    for s in &r.silences {
        let at_edge = s.start < 0.5 || (r.duration - s.end) < 0.5;
        let verb = if at_edge {
            "Trim the silence"
        } else {
            "Cut or tighten the silence"
        };
        add(
            "silence",
            format!("{verb} from {:.1}s to {:.1}s.", s.start, s.end),
            Some((s.start, s.end)),
            None,
        );
    }
    for t in &r.scene_cuts {
        add(
            "scene-cut",
            format!("Shot change at {t:.1}s, a natural place to cut."),
            Some((*t, *t)),
            None,
        );
    }
    if r.duration >= 8.0 {
        let len = 5usize.min(scores.len());
        if let Some(i) = best_window(scores, len) {
            add(
                "highlight",
                format!(
                    "Most energetic {len}s (loud and busy): {i}s to {}s.",
                    i + len
                ),
                Some((i as f64, (i + len) as f64)),
                Some(format!(
                    "lumacut trim {name} out.mp4 --start {i} --end {}",
                    i + len
                )),
            );
        }
    }
    if r.scene_cuts.is_empty() && r.duration > 0.0 {
        add(
            "info",
            "No shot changes found: this looks like a single continuous shot.".into(),
            None,
            None,
        );
    }
    out
}

pub fn print_summary(r: &Report) {
    println!("{}", r.file);
    print!("  {:.1}s", r.duration);
    if let Some(v) = &r.video {
        print!(", {}x{} {:.0}fps {}", v.width, v.height, v.fps, v.codec);
    }
    println!();
    if let Some(e) = &r.exposure {
        println!(
            "  exposure: {} (luma {:.0}, contrast spread {:.0})",
            e.label, e.avg_luma, e.contrast_range
        );
    }
    if let Some(a) = &r.audio {
        let f = |v: Option<f64>, u: &str| v.map_or("?".into(), |v| format!("{v:.1} {u}"));
        println!(
            "  audio: {} loudness, {} true peak, range {}",
            f(a.loudness_lufs, "LUFS"),
            f(a.true_peak_dbfs, "dBFS"),
            f(a.loudness_range, "LU")
        );
    }
    println!(
        "  silences: {}, shot changes: {}",
        r.silences.len(),
        r.scene_cuts.len()
    );
    println!("\nSuggestions:");
    for s in &r.suggestions {
        let tag = if s.available { "ready" } else { "advice" };
        println!("  [{tag}] {}", s.message);
        if let Some(c) = &s.command {
            println!("          {c}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meta_values_get_the_frame_time() {
        let text = "frame:0    pts:0       pts_time:0\nlavfi.signalstats.YAVG=90.5\n\
                    frame:1    pts:1       pts_time:0.5\nlavfi.signalstats.YAVG=100\nlavfi.signalstats.YMIN=3\n";
        let v = parse_meta(text, "lavfi.signalstats.YAVG");
        assert_eq!(v, vec![(0.0, 90.5), (0.5, 100.0)]);
    }

    #[test]
    fn silence_open_at_end_runs_to_the_end() {
        let log = "[silencedetect @ 0x1] silence_start: 0\n\
                   [silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5\n\
                   [silencedetect @ 0x1] silence_start: 8.25\n";
        let s = parse_silences(log, 10.0);
        assert_eq!(s.len(), 2);
        assert!(s[0].end > s[0].start);
        assert_eq!(s[1].end, 10.0);
    }

    #[test]
    fn audio_summary_is_read_from_ebur128_and_astats() {
        let log = "[Parsed_astats_1 @ 0x1] Overall\n[Parsed_astats_1 @ 0x1] Noise floor dB: -50.5\n\
                   [Parsed_ebur128_2 @ 0x2] Summary:\n\n  Integrated loudness:\n    I:         -16.2 LUFS\n\
                   \n  Loudness range:\n    LRA:         7.1 LU\n    LRA low:   -20.0 LUFS\n\
                   \n  True peak:\n    Peak:       -0.4 dBFS\n";
        let a = parse_audio_log(log);
        assert_eq!(a.loudness_lufs, Some(-16.2));
        assert_eq!(a.loudness_range, Some(7.1));
        assert_eq!(a.true_peak_dbfs, Some(-0.4));
        assert_eq!(a.noise_floor_db, Some(-50.5));
    }

    #[test]
    fn darker_footage_gets_a_stronger_lift() {
        assert!(gamma_for(60.0) > gamma_for(90.0));
        assert!(gamma_for(90.0) > 1.0);
    }

    #[test]
    fn best_window_finds_the_busy_stretch() {
        let scores = [0.0, 0.1, 3.0, 4.0, 0.0, 0.0];
        assert_eq!(best_window(&scores, 2), Some(2));
        assert_eq!(best_window(&scores, 9), None);
    }
}
