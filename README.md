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
