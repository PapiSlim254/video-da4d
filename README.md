# lumacut

Free, local video editor. First features: footage adjustments and LUTs.

```
lumacut luts [DIR]                      # list LUTs in DIR (default ./luts)
lumacut grade in.mp4 out.mp4 --lut warm --contrast 1.2 --saturation 1.3
```

Options: `--brightness -1..1`, `--contrast 0..2`, `--saturation 0..3`, `--gamma 0.1..10`,
`--temperature <K>`, `--lut <name|path>`, `--lut-dir <dir>`, `--dry-run`.
Supports `.cube` and `.3dl` LUTs. Requires `ffmpeg` on PATH.
