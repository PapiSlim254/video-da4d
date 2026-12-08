import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, disabledOpacity, radii } from '../theme';
import { clamp, duration as formatDuration, snapFrame, timecode } from '../lib/format';

const RAIL_PAD = 14;
// Room on the right of the strip for the pinned `+` button, kept clear of the
// end trim handle so the two never overlap.
const ADD_ZONE = 74;
const RULER_H = 22;
const RAIL_H = 64;
const HANDLE_W = 36;

/** Heights the editor zone uses to line the left rail up with the strip. */
export function timelineMetrics(dense) {
  return {
    rulerHeight: dense ? 18 : RULER_H,
    railHeight: dense ? 52 : RAIL_H,
  };
}

/** 00:14 — the ruler's labels. */
function mmss(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// Labels every 2 s; longer clips step up so labels never collide on a strip
// that always shows the whole clip.
const TICK_STEPS = [2, 4, 10, 20, 30, 60, 120, 300, 600, 900, 1800, 3600];
const MIN_LABEL_GAP = 46;

export default function Timeline({
  duration,
  fps,
  clips,
  thumbnails,
  playhead,
  selectedIndex,
  onScrub,
  onSelect,
  onChangeClips,
  onAdd,
  addDisabled = false,
  dense = false,
}) {
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  const trimOriginRef = useRef(null);
  const clipsRef = useRef(clips);
  const widthRef = useRef(0);
  const durationRef = useRef(duration);
  const onScrubRef = useRef(onScrub);

  clipsRef.current = clips;
  durationRef.current = duration;
  onScrubRef.current = onScrub;

  const padRight = onAdd ? ADD_ZONE : RAIL_PAD;
  const trackWidth = Math.max(1, width - RAIL_PAD - padRight);
  const safeDuration = Math.max(duration || 0, 0.001);
  // Landscape phones get a shorter rail so the preview keeps usable height.
  const { railHeight, rulerHeight } = timelineMetrics(dense);
  const thumbHeight = railHeight - 8;
  const thumbWidth = Math.round(thumbHeight * 1.2);

  const timeToX = useCallback(
    (time) => RAIL_PAD + (clamp(time, 0, duration) / safeDuration) * trackWidth,
    [duration, safeDuration, trackWidth]
  );

  const xToTime = useCallback(
    (x) => clamp(((x - RAIL_PAD) / trackWidth) * safeDuration, 0, duration),
    [safeDuration, duration, trackWidth]
  );

  const scrubResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          onScrubRef.current(xToTime(event.nativeEvent.locationX));
        },
        onPanResponderMove: (event) => {
          onScrubRef.current(xToTime(event.nativeEvent.locationX));
        },
        onPanResponderRelease: (event, gesture) => {
          if (Math.abs(gesture.dx) < 5 && Math.abs(gesture.dy) < 5) {
            const time = xToTime(event.nativeEvent.locationX);
            const index = clipsRef.current.findIndex(
              (clip) => time >= clip.start && time <= clip.end
            );
            if (index >= 0) onSelect(index);
          }
        },
      }),
    [xToTime, onSelect]
  );

  const makeTrimResponder = useCallback(
    (edge) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const current = clipsRef.current;
          const origin =
            edge === 'start' ? current[0].start : current[current.length - 1].end;
          trimOriginRef.current = { edge, origin };
          dragRef.current = { edge, value: origin };
          setDrag({ edge, value: origin });
        },
        onPanResponderMove: (_event, gesture) => {
          const origin = trimOriginRef.current?.origin ?? 0;
          const deltaTime = (gesture.dx / trackWidth) * durationRef.current;
          let value = origin + deltaTime;
          const current = clipsRef.current;
          if (edge === 'start') {
            value = clamp(value, 0, current[0].end - 0.25);
          } else {
            value = clamp(
              value,
              current[current.length - 1].start + 0.25,
              durationRef.current
            );
          }
          value = snapFrame(value, fps);
          dragRef.current = { edge, value };
          setDrag({ edge, value });
          onScrubRef.current(value);
        },
        onPanResponderRelease: () => {
          const result = dragRef.current;
          if (result) {
            const next = clipsRef.current.map((clip) => ({ ...clip }));
            if (result.edge === 'start') next[0].start = result.value;
            else next[next.length - 1].end = result.value;
            onChangeClips(next);
          }
          dragRef.current = null;
          trimOriginRef.current = null;
          setDrag(null);
        },
        onPanResponderTerminate: () => {
          dragRef.current = null;
          trimOriginRef.current = null;
          setDrag(null);
        },
      }),
    [fps, onChangeClips, trackWidth]
  );

  const startResponder = useMemo(() => makeTrimResponder('start'), [makeTrimResponder]);
  const endResponder = useMemo(() => makeTrimResponder('end'), [makeTrimResponder]);

  const shown = useMemo(() => {
    const next = clips.map((clip) => ({ ...clip }));
    if (!next.length) return [{ start: 0, end: duration }];
    if (drag) {
      if (drag.edge === 'start') next[0].start = drag.value;
      else next[next.length - 1].end = drag.value;
    }
    return next;
  }, [clips, drag, duration]);

  const gaps = useMemo(() => {
    const result = [];
    let cursor = 0;
    for (const clip of shown) {
      if (clip.start > cursor + 0.03) result.push({ start: cursor, end: clip.start });
      cursor = clip.end;
    }
    if (cursor < duration - 0.03) result.push({ start: cursor, end: duration });
    return result;
  }, [shown, duration]);

  const ticks = useMemo(() => {
    const step =
      TICK_STEPS.find((candidate) => (candidate / safeDuration) * trackWidth >= MIN_LABEL_GAP) ||
      TICK_STEPS[TICK_STEPS.length - 1];
    const list = [];
    for (let t = 0; t <= duration + 0.001; t += step) list.push(t);
    return { step, list };
  }, [duration, safeDuration, trackWidth]);

  return (
    <View style={styles.root}>
      <View
        style={[styles.railWrap, { height: rulerHeight + railHeight }]}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.width;
          widthRef.current = next;
          setWidth(next);
        }}
      >
        <View style={[styles.ruler, { height: rulerHeight }]} pointerEvents="none">
          {width > 0
            ? ticks.list.map((tick) => (
                <React.Fragment key={tick}>
                  <View style={[styles.tick, { left: timeToX(tick) - 20 }]}>
                    <Text style={styles.tickLabel}>{mmss(tick)}</Text>
                  </View>
                  {tick + ticks.step / 2 < duration ? (
                    <View
                      style={[styles.tickDot, { left: timeToX(tick + ticks.step / 2) - 1.5 }]}
                    />
                  ) : null}
                </React.Fragment>
              ))
            : null}
        </View>

        <View style={[styles.rail, { height: railHeight }]}>
          {thumbnails.map((thumb, index) => (
            <Image
              key={`${thumb.uri}-${index}`}
              source={{ uri: thumb.uri }}
              style={[
                styles.thumb,
                {
                  left: timeToX(thumb.time) - thumbWidth / 2,
                  width: thumbWidth,
                  height: thumbHeight,
                },
              ]}
            />
          ))}

          {gaps.map((gap, index) => {
            const left = timeToX(gap.start);
            const right = timeToX(gap.end);
            const gapWidth = Math.max(0, right - left);
            return (
              <View
                key={`gap-${index}`}
                style={[styles.gap, { left, width: gapWidth }]}
                pointerEvents="none"
              >
                {gapWidth > 48 ? <Text style={styles.gapLabel}>CUT</Text> : null}
              </View>
            );
          })}

          {shown.map((clip, index) => {
            const left = timeToX(clip.start);
            const right = timeToX(clip.end);
            const clipWidth = Math.max(2, right - left);
            const isSelected = index === selectedIndex;
            return (
              <View
                key={`clip-${index}`}
                pointerEvents="none"
                style={[
                  styles.clip,
                  { left, width: clipWidth },
                  isSelected && styles.clipSelected,
                ]}
              >
                <View style={styles.clipTop}>
                  <Text
                    style={[styles.clipIndex, isSelected && { color: colors.accent }]}
                  >
                    {index + 1}
                  </Text>
                  {clipWidth > 96 ? (
                    <Text style={styles.clipDuration}>
                      {formatDuration(clip.end - clip.start)}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}

        </View>

        {/* Scrub surface spans the ruler and the strip. */}
        <View
          style={StyleSheet.absoluteFill}
          accessibilityRole="adjustable"
          accessibilityLabel="Timeline scrubber"
          accessibilityValue={{ text: timecode(playhead) }}
          {...scrubResponder.panHandlers}
        />

        <View
          pointerEvents="none"
          style={[styles.playhead, { left: timeToX(playhead) - 1 }]}
        >
          <View style={styles.playheadKnob} />
        </View>
        {drag ? (
          // Frame-accurate readout only while a trim handle is held.
          <View
            pointerEvents="none"
            style={[
              styles.playheadBubble,
              {
                top: rulerHeight + 4,
                left: clamp(timeToX(playhead) - 28, 0, Math.max(0, width - 58)),
              },
            ]}
          >
            <Text style={styles.playheadText}>{timecode(playhead)}</Text>
          </View>
        ) : null}

        <View
          style={[
            styles.handle,
            { top: rulerHeight - 3, left: timeToX(shown[0].start) - HANDLE_W / 2 },
          ]}
          accessibilityLabel="Trim start"
          {...startResponder.panHandlers}
        >
          <View style={styles.handleBar}>
            <View style={styles.handleGrip} />
          </View>
        </View>
        <View
          style={[
            styles.handle,
            {
              top: rulerHeight - 3,
              left: timeToX(shown[shown.length - 1].end) - HANDLE_W / 2,
            },
          ]}
          accessibilityLabel="Trim end"
          {...endResponder.panHandlers}
        >
          <View style={styles.handleBar}>
            <View style={styles.handleGrip} />
          </View>
        </View>

        {onAdd ? (
          <Pressable
            onPress={onAdd}
            style={({ pressed }) => [
              styles.add,
              { top: rulerHeight + (railHeight - 44) / 2 },
              addDisabled ? styles.addDisabled : styles.addEnabled,
              pressed && !addDisabled && styles.addPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={addDisabled ? 'Add clips, not in this build' : 'Add clips'}
            accessibilityState={{ disabled: addDisabled }}
          >
            <Ionicons
              name="add"
              size={26}
              color={addDisabled ? colors.faint : colors.onAccent}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  railWrap: {
    height: RULER_H + RAIL_H,
  },
  ruler: {
    height: RULER_H,
    position: 'relative',
  },
  tick: {
    position: 'absolute',
    width: 40,
    alignItems: 'center',
  },
  tickLabel: {
    color: colors.faint,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
    marginTop: 3,
  },
  tickDot: {
    position: 'absolute',
    top: 9,
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: colors.faint,
  },
  rail: {
    height: RAIL_H,
    overflow: 'hidden',
  },
  thumb: {
    position: 'absolute',
    top: 4,
    opacity: 0.85,
  },
  clip: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    borderRadius: radii.sm,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.22)',
    padding: 5,
  },
  clipSelected: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  clipTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  clipIndex: {
    color: colors.text,
    fontSize: 10,
    fontWeight: '800',
  },
  clipDuration: {
    color: colors.text,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
  },
  gap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(4,5,7,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gapLabel: {
    color: colors.danger,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.2,
    opacity: 0.7,
  },
  playhead: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: colors.text,
  },
  playheadKnob: {
    position: 'absolute',
    top: 0,
    left: -4,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.text,
  },
  playheadBubble: {
    position: 'absolute',
    width: 56,
    alignItems: 'center',
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  playheadText: {
    color: '#0B0D10',
    fontSize: 9,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  handle: {
    position: 'absolute',
    bottom: -3,
    width: HANDLE_W,
    alignItems: 'center',
  },
  handleBar: {
    flex: 1,
    width: 14,
    borderRadius: 6,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.35)',
  },
  handleGrip: {
    width: 2,
    height: 18,
    borderRadius: 1,
    backgroundColor: 'rgba(20,10,2,0.55)',
  },
  add: {
    position: 'absolute',
    right: 6,
    width: 44,
    height: 44,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addEnabled: {
    backgroundColor: colors.accent,
  },
  addDisabled: {
    backgroundColor: colors.surface3,
    borderWidth: 1,
    borderColor: colors.line,
    opacity: disabledOpacity,
  },
  addPressed: {
    opacity: 0.8,
  },
});
