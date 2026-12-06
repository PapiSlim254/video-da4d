mod analyze;
mod edit;

use clap::{Args, Parser, Subcommand};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Args, Clone)]
struct AdjustArgs {
    /// -1.0..1.0, 0 = unchanged
    #[arg(long, default_value_t = 0.0)]
    brightness: f32,
    /// 0.0..2.0, 1 = unchanged
    #[arg(long, default_value_t = 1.0)]
    contrast: f32,
    /// 0.0..3.0, 1 = unchanged
    #[arg(long, default_value_t = 1.0)]
    saturation: f32,
    /// 0.1..10.0, 1 = unchanged
    #[arg(long, default_value_t = 1.0)]
    gamma: f32,
    /// Colour temperature in Kelvin (1000..40000); omit to leave alone
    #[arg(long)]
    temperature: Option<u32>,
    /// LUT strength in percent, 0 = off, 100 = full (.cube LUTs only below 100)
    #[arg(long, default_value_t = 100.0)]
    strength: f32,
}

#[derive(Subcommand)]
enum Cmd {
    /// Analyze a clip and suggest edits
    Analyze {
        input: PathBuf,
        /// Also write the full report as JSON to this file
        #[arg(long)]
        json: Option<PathBuf>,
    },
    /// Keep only the part between --start and --end
    Trim {
        input: PathBuf,
        output: PathBuf,
        /// Seconds; default 0
        #[arg(long, default_value_t = 0.0)]
        start: f64,
        /// Seconds; default end of clip
        #[arg(long)]
        end: Option<f64>,
        #[arg(long, default_value_t = 18)]
        crf: u8,
    },
    /// Remove time ranges (repeat --remove), or all silences with --silences
    Cut {
        input: PathBuf,
        output: PathBuf,
        /// Range to remove in seconds, like 1.5-4
        #[arg(long)]
        remove: Vec<String>,
        /// Also remove every silence found by analysis
        #[arg(long)]
        silences: bool,
        /// Shortest silence to remove, in seconds
        #[arg(long, default_value_t = 0.8)]
        min_silence: f64,
        #[arg(long, default_value_t = 18)]
        crf: u8,
    },
    /// Join clips in order: join a.mp4 b.mp4 out.mp4
    Join {
        /// Two or more clips, then the output file
        #[arg(required = true, num_args = 3..)]
        paths: Vec<PathBuf>,
        #[arg(long, default_value_t = 18)]
        crf: u8,
    },
    /// List LUTs (.cube, .3dl) in a folder
    Luts {
        #[arg(default_value = "luts")]
        dir: PathBuf,
    },
    /// Adjust a clip and/or apply a LUT, then export
    Grade {
        input: PathBuf,
        output: PathBuf,
        /// LUT file, or a name found in --lut-dir
        #[arg(long)]
        lut: Option<String>,
        #[arg(long, default_value = "luts")]
        lut_dir: PathBuf,
        /// x264 quality: lower is bigger and better (0..51)
        #[arg(long, default_value_t = 18)]
        crf: u8,
        #[command(flatten)]
        adjust: AdjustArgs,
        /// Print the ffmpeg command instead of running it
        #[arg(long)]
        dry_run: bool,
    },
    /// Save one graded frame as an image, to judge a look quickly
    Preview {
        input: PathBuf,
        output: PathBuf,
        /// Time in seconds
        #[arg(long, default_value_t = 0.0)]
        at: f64,
        /// Output width in pixels
        #[arg(long, default_value_t = 960)]
        width: u32,
        #[arg(long)]
        lut: Option<String>,
        #[arg(long, default_value = "luts")]
        lut_dir: PathBuf,
        #[command(flatten)]
        adjust: AdjustArgs,
    },
    /// One image showing the original and every LUT in the folder on the same frame
    Sheet {
        input: PathBuf,
        output: PathBuf,
        #[arg(long, default_value_t = 0.0)]
        at: f64,
        /// Width of each tile in pixels
        #[arg(long, default_value_t = 480)]
        width: u32,
        #[arg(long, default_value_t = 4)]
        cols: usize,
        /// Do not draw the LUT name on each tile
        #[arg(long)]
        no_labels: bool,
        #[arg(long, default_value = "luts")]
        lut_dir: PathBuf,
        #[command(flatten)]
        adjust: AdjustArgs,
    },
}

#[derive(Parser)]
#[command(name = "lumacut", about = "Adjust footage and apply LUTs")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

fn is_lut(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|e| e.to_str())
            .map(str::to_lowercase)
            .as_deref(),
        Some("cube" | "3dl")
    )
}

fn list_luts(dir: &Path) -> Result<Vec<PathBuf>, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("cannot read {}: {e}", dir.display()))?;
    let mut v: Vec<PathBuf> = rd
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| is_lut(p))
        .collect();
    v.sort();
    Ok(v)
}

fn resolve_lut(name: &str, dir: &Path) -> Result<PathBuf, String> {
    let direct = PathBuf::from(name);
    if direct.is_file() {
        return Ok(direct);
    }
    let want = name.to_lowercase();
    list_luts(dir)?
        .into_iter()
        .find(|p| {
            let stem = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            let file = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();
            stem == want || file == want
        })
        .ok_or_else(|| format!("LUT '{name}' not found in {}", dir.display()))
}

/// Escape a path for use inside an ffmpeg filtergraph option value.
fn esc_char(c: char) -> String {
    if matches!(c, '\\' | ':' | '\'' | ',' | '[' | ']' | ';' | '=') {
        format!("\\{c}")
    } else {
        c.to_string()
    }
}

fn esc(p: &Path) -> String {
    p.to_string_lossy().chars().map(esc_char).collect()
}

type Adjust = AdjustArgs;

/// drawtext filter that writes `name` in the top-left corner of a tile.
fn label_filter(name: &str) -> String {
    let text: String = name
        .chars()
        .map(|c| {
            if c == '%' {
                "\\%".to_string()
            } else {
                esc_char(c)
            }
        })
        .collect();
    format!("drawtext=text={text}:x=10:y=10:fontsize=h/14:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=6")
}

/// Temp files that are deleted when dropped.
#[derive(Default)]
struct TempFiles(Vec<PathBuf>);

impl Drop for TempFiles {
    fn drop(&mut self) {
        for p in &self.0 {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// Mix a 3D `.cube` LUT with the identity: `strength` 0..100 percent.
fn blend_cube(text: &str, strength: f32) -> Result<String, String> {
    let k = strength / 100.0;
    let (mut size, mut lo, mut hi) = (0usize, [0f32; 3], [1f32; 3]);
    let mut out = String::new();
    let mut idx = 0usize;
    for line in text.lines() {
        let t = line.trim();
        let mut it = t.split_whitespace();
        let key = it.next().unwrap_or("");
        let nums: Vec<f32> = t
            .split_whitespace()
            .filter_map(|w| w.parse().ok())
            .collect();
        let is_data = nums.len() == 3 && t.split_whitespace().count() == 3;
        match key {
            "LUT_1D_SIZE" => return Err("strength below 100 needs a 3D LUT".into()),
            "LUT_3D_SIZE" => size = it.next().and_then(|v| v.parse().ok()).unwrap_or(0),
            "DOMAIN_MIN" if nums.len() == 3 => lo = [nums[0], nums[1], nums[2]],
            "DOMAIN_MAX" if nums.len() == 3 => hi = [nums[0], nums[1], nums[2]],
            _ => {}
        }
        if !is_data {
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if size < 2 {
            return Err("LUT data before LUT_3D_SIZE".into());
        }
        let pos = [idx % size, (idx / size) % size, idx / (size * size)];
        let mut v = [0f32; 3];
        for c in 0..3 {
            let ident = lo[c] + (hi[c] - lo[c]) * pos[c] as f32 / (size - 1) as f32;
            v[c] = ident + (nums[c] - ident) * k;
        }
        out.push_str(&format!("{:.6} {:.6} {:.6}\n", v[0], v[1], v[2]));
        idx += 1;
    }
    if size < 2 || idx != size * size * size {
        return Err("malformed 3D LUT (wrong number of entries)".into());
    }
    Ok(out)
}

/// The LUT file to hand to ffmpeg: the original at full strength, else a blended copy.
fn lut_at_strength(
    path: &Path,
    strength: f32,
    tag: usize,
    tmp: &mut TempFiles,
) -> Result<PathBuf, String> {
    if strength >= 100.0 {
        return Ok(path.to_path_buf());
    }
    let is_cube = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase)
        .as_deref()
        == Some("cube");
    if !is_cube {
        return Err("strength below 100 needs a .cube LUT".into());
    }
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let blended = blend_cube(&text, strength).map_err(|e| format!("{}: {e}", path.display()))?;
    let out = std::env::temp_dir().join(format!("lumacut-lut-{}-{tag}.cube", std::process::id()));
    std::fs::write(&out, blended).map_err(|e| format!("cannot write temp LUT: {e}"))?;
    tmp.0.push(out.clone());
    Ok(out)
}

fn validate(a: &Adjust) -> Result<(), String> {
    if !(-1.0..=1.0).contains(&a.brightness)
        || !(0.0..=2.0).contains(&a.contrast)
        || !(0.0..=3.0).contains(&a.saturation)
        || !(0.1..=10.0).contains(&a.gamma)
    {
        return Err("adjustment value out of range (see --help)".into());
    }
    if !(0.0..=100.0).contains(&a.strength) {
        return Err("strength must be 0..100".into());
    }
    if a.temperature.is_some_and(|k| !(1000..=40000).contains(&k)) {
        return Err("temperature must be 1000..40000".into());
    }
    Ok(())
}

/// Grab one frame at `at` seconds, scaled to `width`, into a temp PNG.
fn grab_frame(input: &Path, at: f64, width: u32) -> Result<PathBuf, String> {
    let tmp = std::env::temp_dir().join(format!("lumacut-frame-{}.png", std::process::id()));
    let st = Command::new("ffmpeg")
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &at.to_string(),
            "-i",
        ])
        .arg(input)
        .args(["-frames:v", "1", "-vf", &format!("scale={width}:-2")])
        .arg(&tmp)
        .status()
        .map_err(|e| format!("cannot run ffmpeg: {e}"))?;
    if st.success() && tmp.is_file() {
        Ok(tmp)
    } else {
        Err("could not read a frame (is --at inside the clip?)".into())
    }
}

fn ffmpeg_ok(mut cmd: Command) -> Result<(), String> {
    let st = cmd
        .status()
        .map_err(|e| format!("cannot run ffmpeg: {e}"))?;
    st.success()
        .then_some(())
        .ok_or_else(|| format!("ffmpeg failed: {st}"))
}

fn build_filter(a: &Adjust, lut: Option<&Path>) -> Option<String> {
    let mut f: Vec<String> = Vec::new();
    if let Some(k) = a.temperature {
        f.push(format!("colortemperature=temperature={k}"));
    }
    if a.brightness != 0.0 || a.contrast != 1.0 || a.saturation != 1.0 || a.gamma != 1.0 {
        f.push(format!(
            "eq=brightness={}:contrast={}:saturation={}:gamma={}",
            a.brightness, a.contrast, a.saturation, a.gamma
        ));
    }
    if let Some(p) = lut {
        f.push(format!("lut3d=file={}", esc(p)));
    }
    (!f.is_empty()).then(|| f.join(","))
}

fn run() -> Result<(), String> {
    match Cli::parse().cmd {
        Cmd::Luts { dir } => {
            let luts = list_luts(&dir)?;
            if luts.is_empty() {
                println!("No LUTs (.cube, .3dl) in {}", dir.display());
            }
            for p in luts {
                println!("{}", p.file_stem().and_then(|s| s.to_str()).unwrap_or("?"));
            }
            Ok(())
        }
        Cmd::Trim {
            input,
            output,
            start,
            end,
            crf,
        } => {
            let dur = edit::duration_of(&input)?;
            let end = end.unwrap_or(dur).min(dur);
            if !(start >= 0.0 && end > start) {
                return Err(format!("need 0 <= --start < --end <= {dur:.2}"));
            }
            edit::render_keep(&input, &output, &[analyze::Span { start, end }], crf)
        }
        Cmd::Cut {
            input,
            output,
            remove,
            silences,
            min_silence,
            crf,
        } => {
            let mut spans: Vec<analyze::Span> = remove
                .iter()
                .map(|s| edit::parse_span(s))
                .collect::<Result<_, _>>()?;
            if silences {
                spans.extend(edit::silence_spans(&input, min_silence)?);
            }
            if spans.is_empty() {
                return Err("nothing to remove: give --remove A-B and/or --silences".into());
            }
            let keep = edit::keep_ranges(edit::duration_of(&input)?, &spans);
            edit::render_keep(&input, &output, &keep, crf)
        }
        Cmd::Join { mut paths, crf } => {
            let output = paths.pop().ok_or("missing output file")?;
            edit::join(&paths, &output, crf)
        }
        Cmd::Analyze { input, json } => {
            let report = analyze::analyze(&input)?;
            analyze::print_summary(&report);
            if let Some(p) = json {
                let text = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
                std::fs::write(&p, text)
                    .map_err(|e| format!("cannot write {}: {e}", p.display()))?;
                println!("\nfull report: {}", p.display());
            }
            Ok(())
        }
        Cmd::Grade {
            input,
            output,
            lut,
            lut_dir,
            crf,
            adjust,
            dry_run,
        } => {
            validate(&adjust)?;
            if crf > 51 {
                return Err("crf must be 0..51".into());
            }
            let mut tmp = TempFiles::default();
            let lut_path = lut
                .as_deref()
                .map(|n| resolve_lut(n, &lut_dir))
                .transpose()?
                .map(|p| lut_at_strength(&p, adjust.strength, 0, &mut tmp))
                .transpose()?;
            let filter = build_filter(&adjust, lut_path.as_deref());
            let mut cmd = Command::new("ffmpeg");
            cmd.args(["-y", "-hide_banner", "-loglevel", "warning", "-stats", "-i"])
                .arg(&input);
            if let Some(f) = &filter {
                cmd.args(["-vf", f]);
            }
            cmd.args([
                "-c:v",
                "libx264",
                "-crf",
                &crf.to_string(),
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "copy",
            ])
            .arg(&output);
            if dry_run {
                println!("{cmd:?}");
                return Ok(());
            }
            if filter.is_none() {
                eprintln!("note: no adjustments or LUT given; re-encoding unchanged");
            }
            ffmpeg_ok(cmd)
        }
        Cmd::Preview {
            input,
            output,
            at,
            width,
            lut,
            lut_dir,
            adjust,
        } => {
            validate(&adjust)?;
            let mut tmp = TempFiles::default();
            let lut_path = lut
                .as_deref()
                .map(|n| resolve_lut(n, &lut_dir))
                .transpose()?
                .map(|p| lut_at_strength(&p, adjust.strength, 0, &mut tmp))
                .transpose()?;
            let frame = grab_frame(&input, at, width)?;
            let mut cmd = Command::new("ffmpeg");
            cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
                .arg(&frame);
            if let Some(f) = build_filter(&adjust, lut_path.as_deref()) {
                cmd.args(["-vf", &f]);
            }
            cmd.args(["-frames:v", "1"]).arg(&output);
            let r = ffmpeg_ok(cmd);
            let _ = std::fs::remove_file(&frame);
            r
        }
        Cmd::Sheet {
            input,
            output,
            at,
            width,
            cols,
            no_labels,
            lut_dir,
            adjust,
        } => {
            validate(&adjust)?;
            let luts = list_luts(&lut_dir)?;
            if luts.is_empty() || cols == 0 {
                return Err(format!(
                    "need at least one LUT in {} and --cols >= 1",
                    lut_dir.display()
                ));
            }
            let mut tmp = TempFiles::default();
            let used: Vec<PathBuf> = luts
                .iter()
                .enumerate()
                .map(|(i, p)| lut_at_strength(p, adjust.strength, i, &mut tmp))
                .collect::<Result<_, _>>()?;
            let frame = grab_frame(&input, at, width)?;
            let n = luts.len() + 1;
            let base = build_filter(&adjust, None);
            let mut g = format!("[0:v]split={n}", n = n);
            for i in 0..n {
                g.push_str(&format!("[s{i}]"));
            }
            g.push(';');
            for i in 0..n {
                let mut chain: Vec<String> = base.iter().cloned().collect();
                if i > 0 {
                    chain.push(format!("lut3d=file={}", esc(&used[i - 1])));
                }
                if !no_labels {
                    let name = if i == 0 {
                        "original".to_string()
                    } else {
                        luts[i - 1]
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("?")
                            .to_string()
                    };
                    chain.push(label_filter(&name));
                }
                g.push_str(&format!(
                    "[s{i}]{}[o{i}];",
                    if chain.is_empty() {
                        "null".into()
                    } else {
                        chain.join(",")
                    }
                ));
            }
            let layout: Vec<String> = (0..n)
                .map(|i| {
                    let (c, r) = (i % cols, i / cols);
                    let x = if c == 0 {
                        "0".to_string()
                    } else {
                        vec!["w0"; c].join("+")
                    };
                    let y = if r == 0 {
                        "0".to_string()
                    } else {
                        vec!["h0"; r].join("+")
                    };
                    format!("{x}_{y}")
                })
                .collect();
            for i in 0..n {
                g.push_str(&format!("[o{i}]"));
            }
            g.push_str(&format!(
                "xstack=inputs={n}:layout={}:fill=black",
                layout.join("|")
            ));
            let mut cmd = Command::new("ffmpeg");
            cmd.args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
                .arg(&frame);
            cmd.args(["-filter_complex", &g, "-frames:v", "1"])
                .arg(&output);
            let r = ffmpeg_ok(cmd);
            let _ = std::fs::remove_file(&frame);
            r?;
            println!("tile order (left to right, top to bottom):");
            println!("  1. original");
            for (i, p) in luts.iter().enumerate() {
                println!(
                    "  {}. {}",
                    i + 2,
                    p.file_stem().and_then(|s| s.to_str()).unwrap_or("?")
                );
            }
            Ok(())
        }
    }
}

fn main() {
    if let Err(e) = run() {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lut_path_is_escaped_for_filtergraph() {
        let a = Adjust {
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            gamma: 1.0,
            temperature: None,
            strength: 100.0,
        };
        let f = build_filter(&a, Some(Path::new("my luts/a:b,c.cube"))).unwrap();
        assert!(f.contains(r"a\:b\,c.cube"), "{f}");
    }

    #[test]
    fn no_filter_when_nothing_changes() {
        let a = Adjust {
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            gamma: 1.0,
            temperature: None,
            strength: 100.0,
        };
        assert!(build_filter(&a, None).is_none());
    }

    #[test]
    fn label_text_cannot_break_the_filtergraph() {
        let f = label_filter("a:b,c'd%e");
        assert!(f.contains(r"text=a\:b\,c\'d\%e:"), "{f}");
    }

    fn tiny_cube() -> String {
        // 2x2x2 LUT that inverts every channel
        let mut t = String::from("LUT_3D_SIZE 2\n");
        for b in 0..2 {
            for g in 0..2 {
                for r in 0..2 {
                    t.push_str(&format!("{} {} {}\n", 1 - r, 1 - g, 1 - b));
                }
            }
        }
        t
    }

    fn first_data(t: &str, n: usize) -> Vec<f32> {
        t.lines()
            .filter(|l| !l.starts_with("LUT"))
            .nth(n)
            .unwrap()
            .split_whitespace()
            .map(|v| v.parse().unwrap())
            .collect()
    }

    #[test]
    fn strength_zero_is_identity_and_half_is_in_between() {
        let cube = tiny_cube();
        // entry 0 is input (0,0,0): full LUT maps it to white, identity keeps black
        let none = blend_cube(&cube, 0.0).unwrap();
        let half = blend_cube(&cube, 50.0).unwrap();
        let full = blend_cube(&cube, 100.0).unwrap();
        let (n, h, f) = (
            first_data(&none, 0),
            first_data(&half, 0),
            first_data(&full, 0),
        );
        assert!(n[0] < h[0] && h[0] < f[0], "{n:?} {h:?} {f:?}");
        assert_eq!(first_data(&none, 7), vec![1.0, 1.0, 1.0]);
    }

    #[test]
    fn truncated_lut_is_rejected() {
        let mut cube = tiny_cube();
        cube.truncate(cube.len() - 6);
        assert!(blend_cube(&cube, 50.0).is_err());
    }
}
