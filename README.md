# lumacut

Free, local video editor. First features: footage adjustments and LUTs.

```
lumacut luts [DIR]                          # list LUTs in DIR (default ./luts)
lumacut sheet in.mp4 sheet.png --at 5       # labelled: original + every LUT (--no-labels to hide)
lumacut preview in.mp4 p.png --at 5 --lut Vivid
lumacut grade in.mp4 out.mp4 --lut Vivid --contrast 1.1 --crf 20
```

Adjustments (all commands): `--brightness -1..1`, `--contrast 0..2`, `--saturation 0..3`,
`--gamma 0.1..10`, `--temperature <K>`, `--strength 0..100` (LUT mix in percent; below 100 needs a 3D `.cube`).
LUT files in `luts/` are git-ignored (your own content).

## Analyze

```
lumacut analyze clip.mp4 --json report.json
```

Reports exposure, loudness and peak, silences, shot changes and the most energetic
stretch, then suggests edits. Suggestions marked `[ready]` come with a lumacut command;
`[advice]` ones (trim, normalize, cut) are not applicable by lumacut yet.

## Cut

```
lumacut trim in.mp4 out.mp4 --start 1 --end 6
lumacut cut in.mp4 out.mp4 --remove 0-3 --remove 5.5-6     # or --silences
lumacut join a.mp4 b.mp4 out.mp4                           # matches the first clip's size and fps
```
