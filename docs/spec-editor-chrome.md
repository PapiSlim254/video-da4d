# Spec — editor chrome restructure (reference: the CapCut-style layout)

Status: to implement. Owner: Claude Code dispatch, reviewed by Hermes.

## Goal

Restructure the **editor screen chrome** of Video D4D so the information architecture matches the
reference editor the founder uses daily (CapCut-class app), **keeping D4D's own visual identity**
(dark `#07080A` ground, amber `#FF9E3D` accent, teal `#46D7C4` for informational badges) and
**every existing behaviour**.

Reference screenshots (read these files, they are real images, look at them):
- `/home/cloud/.hermes/image_cache/img_084c7c4bec4e.jpg` — the target editor layout (primary).
- `/home/cloud/.hermes/image_cache/img_9457f82cb837.jpg` — the single-clip trim/confirm step of the
  same app. Secondary: our Trim affordance lives inside the new Edit panel; do not build a separate
  screen for it.

This is a **layout** change. Do not invent new editing capabilities, and do not fake any. Controls
with no implemented feature behind them must be visibly disabled (see "Disabled tabs").

## Target structure (top to bottom)

Portrait, one column, five zones:

1. **Top bar** — `✕` close on the left; on the right the accent `Export` pill. The file name /
   codec / fps block moves out of the top bar into the preview's info strip (see 2), where it keeps
   the **long-press → Clip details** behaviour. No search icon, no "Reset" text button in the top
   bar (Reset moves into the Edit panel).
2. **Preview zone** — video fills the width, aspect-correct, capped so the editor zone below always
   has room. Over it, bottom-left, a single compact row of small pills: resolution · codec · fps,
   then the conditional `HDR→SDR`, `3D→2D`, and active-LUT pills. Long-press this row → the existing
   Clip details dialog. Keep the speaker/mute control and the play control, but move them into
   zone 3, not floating on the preview.
3. **Transport row** — full-bleed row directly under the preview: `expand` on the left, `play/pause`
   centred, and on the right `overlay` (see Disabled), `undo`, `redo` (see Disabled). Undo/redo are
   greyed in this build.
4. **Editor zone** — the core of the reference:
   - **Timecode + ruler row**: `MM:SS / MM:SS` on the left (tabular numerals, current/dim total),
     then the scrub ruler with tick labels every 2 s. The playhead spans this row and the clip strip.
   - **Left rail** (fixed width ~72 pt, sits left of the tracks, may scroll with them): a
     `Mute clip audio` button (speaker icon + two-line label, **functional**, toggles the existing
     mute state, dimmed when the clip has no audio track), and a `Cover` tile showing the clip's
     thumbnail with a pencil glyph (**disabled in this build**, visibly greyed).
   - **Clip strip**: the existing `Timeline` component, restyled — clip thumbnails, selection
     outline, trim handles at the outer edges, and an accent `+` button pinned at the right edge of
     the strip that opens the existing multi-clip import path.
   - **Track rows** under the strip, inset to the right of the left rail: `+ Add audio` and
     `+ Add text`. Both **disabled in this build** ("Soon" on tap, see below).
5. **Tool tab bar** — pinned to the bottom, above the safe-area inset, horizontally scrollable, 8
   items with icon above an ~11 pt label: `Edit`, `Audio`, `Text`, `Effects`, `Overlay`,
   `Captions`, `Filters`, and `Adjust`.
   - Active tab: accent-coloured icon + label. Inactive: `#8D98A7`.
   - Disabled tab: `#5B6573` at ~50 % opacity.
   - Tapping an enabled tab opens a **panel** immediately above the tab bar (not a full-screen
     modal) containing that tool's controls; tapping the active tab closes the panel. The panel is
     a sheet with a grab handle, max ~38 % of screen height, internally scrollable.
   - Tapping a disabled tab does not open a panel; it shows the standard notice: `Text is not in
     this build yet` (same `notice` mechanism already in `EditorScreen`).

### Tab → feature mapping (binding)

| Tab | Contents | State |
|---|---|---|
| Edit | Split at playhead, Delete clip, Reset cuts, plus the `ADJUSTMENT_CONTROLS` sliders | functional (existing calls only) |
| Audio | Per-clip mute toggle, source `n` audio tracks line, `Add audio` row | mute functional, add-audio disabled |
| Filters | The existing LUT grid (LOOKS) with None + previews | functional (existing) |
| Adjust | Same slider set as Edit's adjust section — single implementation, rendered by both | functional |
| Text | — | disabled, "Soon" |
| Effects | — | disabled, "Soon" |
| Overlay | — | disabled, "Soon" |
| Captions | — | disabled, "Soon" |

Do not duplicate slider logic: one `AdjustPanel` component used by the Edit and Adjust tabs.

## Landscape

The reference is portrait. In landscape **do not reflow to the reference**; keep the existing
side-by-side arrangement (preview left, panel right) and put the tool tab bar at the bottom of the
right column. Requirement: nothing clips, all eight tabs remain reachable by scrolling, and the
preview keeps its aspect ratio. Verify with the existing `wide` / `short` dimension logic —
`useWindowDimensions` is already in the screen. Do **not** regress the landscape fix that is
currently in `main` (preview keeps height, inspector accessible).

## Hard constraints

- **Plain JavaScript, no TypeScript.** No new npm dependencies. Do not touch `babel.config.js`,
  `package.json`, `app.json`, or `metro.config.js`.
- **Do not modify** `modules/video-engine/**` (Swift), `src/lib/engine*`, the export pipeline, the
  Photos save ladder, the cache-key module, or the logger. This is a UI change; native stays put.
- **Preserve every existing behaviour**: split's 0.1 s minimum guard, clip selection and trim hand-
  les, multi-clip add path, long-press → Clip details, HDR/3D/LUT badges, mute state, ExportSheet,
  ErrorBoundary, the `notice` toast, autosave-free session behaviour.
- Do not silently drop logic while restyling. Every `onPress` that exists today must still exist
  afterwards, wired to the same callback. If you consolidate handlers, list the before/after in your
  report.
- New components belong in `src/components/` (`EditorChrome.js`, `ToolTabs.js`, `ToolPanel.js`,
  `LeftRail.js`, `TrackRows.js` — your call on the exact split) so `EditorScreen.js` does not grow
  past ~700 lines.
- `StyleSheet.create` only; no inline style objects except dynamic values. Reuse `src/theme.js`
  tokens; no new hex values outside the ones already in the theme.
- Accessibility: every icon-only control gets an `accessibilityLabel`; the tab bar items use
  `accessibilityRole="tab"` and `accessibilityState={{ selected, disabled }}`.
- Minimum hit target 44 × 44 pt.

## Definition of done

1. `npx expo lint` clean (zero warnings introduced).
2. `npx expo-doctor` passes.
3. `npx expo export --platform ios` succeeds (JS bundle builds).
4. `git diff --stat` shows only UI files: `src/screens/EditorScreen.js`, `src/components/*`,
   optionally `src/theme.js` (tokens only) and docs.
5. A written report containing: files changed; a table of every control with `functional` /
   `disabled`; the three command outputs (tail); any behaviour you deliberately changed; anything
   you found broken in the product that you did **not** fix.

Do not commit. Leave the working tree dirty for review; report the `git diff --stat` instead.
