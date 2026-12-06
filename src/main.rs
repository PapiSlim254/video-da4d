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
}

#[derive(Subcommand)]
enum Cmd {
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

fn validate(a: &Adjust) -> Result<(), String> {
    if !(-1.0..=1.0).contains(&a.brightness)
        || !(0.0..=2.0).contains(&a.contrast)
        || !(0.0..=3.0).contains(&a.saturation)
        || !(0.1..=10.0).contains(&a.gamma)
    {
        return Err("adjustment value out of range (see --help)".into());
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
            let lut_path = lut
                .as_deref()
                .map(|n| resolve_lut(n, &lut_dir))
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
            let lut_path = lut
                .as_deref()
                .map(|n| resolve_lut(n, &lut_dir))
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
                    chain.push(format!("lut3d=file={}", esc(&luts[i - 1])));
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
        };
        assert!(build_filter(&a, None).is_none());
    }

    #[test]
    fn label_text_cannot_break_the_filtergraph() {
        let f = label_filter("a:b,c'd%e");
        assert!(f.contains(r"text=a\:b\,c\'d\%e:"), "{f}");
    }
}
