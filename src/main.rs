use clap::{Parser, Subcommand};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Parser)]
#[command(name = "lumacut", about = "Adjust footage and apply LUTs")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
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
        /// Print the ffmpeg command instead of running it
        #[arg(long)]
        dry_run: bool,
    },
}

fn is_lut(p: &Path) -> bool {
    matches!(
        p.extension().and_then(|e| e.to_str()).map(str::to_lowercase).as_deref(),
        Some("cube" | "3dl")
    )
}

fn list_luts(dir: &Path) -> Result<Vec<PathBuf>, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("cannot read {}: {e}", dir.display()))?;
    let mut v: Vec<PathBuf> = rd.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| is_lut(p)).collect();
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
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
            let file = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
            stem == want || file == want
        })
        .ok_or_else(|| format!("LUT '{name}' not found in {}", dir.display()))
}

/// Escape a path for use inside an ffmpeg filtergraph option value.
fn esc(p: &Path) -> String {
    let mut s = String::new();
    for c in p.to_string_lossy().chars() {
        if matches!(c, '\\' | ':' | '\'' | ',' | '[' | ']' | ';' | '=') {
            s.push('\\');
        }
        s.push(c);
    }
    s
}

struct Adjust {
    brightness: f32,
    contrast: f32,
    saturation: f32,
    gamma: f32,
    temperature: Option<u32>,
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
        Cmd::Grade { input, output, lut, lut_dir, brightness, contrast, saturation, gamma, temperature, dry_run } => {
            if !(-1.0..=1.0).contains(&brightness) || !(0.0..=2.0).contains(&contrast)
                || !(0.0..=3.0).contains(&saturation) || !(0.1..=10.0).contains(&gamma)
            {
                return Err("adjustment value out of range (see --help)".into());
            }
            if temperature.is_some_and(|k| !(1000..=40000).contains(&k)) {
                return Err("temperature must be 1000..40000".into());
            }
            let lut_path = lut.as_deref().map(|n| resolve_lut(n, &lut_dir)).transpose()?;
            let adj = Adjust { brightness, contrast, saturation, gamma, temperature };
            let filter = build_filter(&adj, lut_path.as_deref());
            let mut cmd = Command::new("ffmpeg");
            cmd.args(["-y", "-hide_banner", "-i"]).arg(&input);
            if let Some(f) = &filter {
                cmd.args(["-vf", f]);
            }
            cmd.args(["-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy"]).arg(&output);
            if dry_run {
                println!("{cmd:?}");
                return Ok(());
            }
            if filter.is_none() {
                eprintln!("note: no adjustments or LUT given; re-encoding unchanged");
            }
            let st = cmd.status().map_err(|e| format!("cannot run ffmpeg: {e}"))?;
            st.success().then_some(()).ok_or_else(|| format!("ffmpeg failed: {st}"))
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
        let a = Adjust { brightness: 0.0, contrast: 1.0, saturation: 1.0, gamma: 1.0, temperature: None };
        let f = build_filter(&a, Some(Path::new("my luts/a:b,c.cube"))).unwrap();
        assert!(f.contains(r"a\:b\,c.cube"), "{f}");
    }

    #[test]
    fn no_filter_when_nothing_changes() {
        let a = Adjust { brightness: 0.0, contrast: 1.0, saturation: 1.0, gamma: 1.0, temperature: None };
        assert!(build_filter(&a, None).is_none());
    }
}
