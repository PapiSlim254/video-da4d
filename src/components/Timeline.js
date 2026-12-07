import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';
import { clamp, duration as formatDuration, snapFrame, timecode } from '../lib/format';

const RAIL_PAD = 14;
const RULER_H = 20;
const RAIL_H = 84;

function Tool({ icon, label, onPress, disabled }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.tool,
        (pressed || disabled) && { opacity: disabled ? 0.3 : 0.6 },
      ]}
    >
      <Ionicons name={icon} size={13} color={colors.text} />
      <Text style={styles.toolLabel}>{label}</Text>
    </Pressable>
  );
}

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
  onSplit,
  onDelete,
  onReset,
  compact = false,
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

  const trackWidth = Math.max(1, width - RAIL_PAD * 2);
  const safeDuration = Math.max(duration || 0, 0.001);
  // Landscape phones get a shorter rail so the preview keeps usable height.
  const railHeight = dense ? 56 : RAIL_H;
  const rulerHeight = dense ? 16 : RULER_H;
  const thumbWidth = dense ? 56 : 68;
  const thumbHeight = railHeight - (dense ? 8 : 12);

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
    const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((candidate) => duration / candidate <= 9) || 900;
    const list = [];
    for (let t = 0; t <= duration + 0.001; t += step) list.push(t);
    return list;
  }, [duration]);

  const outputDuration = shown.reduce((sum, clip) => sum + (clip.end - clip.start), 0);

  return (
    <View style={styles.root}>
      <View style={[styles.header, dense && styles.headerDense]}>
        <View style={styles.headerLeft}>
          {compact ? null : <Text style={styles.title}>TIMELINE</Text>}
          <Text style={styles.meta}>
            {clips.length} {clips.length === 1 ? 'clip' : 'clips'} · {formatDuration(outputDuration)}
          </Text>
        </View>
        <View style={styles.tools}>
          <Tool icon="cut-outline" label="Split" onPress={onSplit} />
          <Tool
            icon="trash-outline"
            label="Delete"
            onPress={onDelete}
            disabled={clips.length <= 1}
          />
          <Tool icon="refresh-outline" label="Reset" onPress={onReset} />
        </View>
      </View>

      <View
        style={[styles.railWrap, { height: rulerHeight + railHeight + (dense ? 2 : 6) }]}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.width;
          widthRef.current = next;
          setWidth(next);
        }}
      >
        <View style={[styles.ruler, { height: rulerHeight }]}>
          {ticks.map((tick) => (
            <View key={tick} style={[styles.tick, { left: timeToX(tick) - 20 }]}>
              <Text style={styles.tickLabel}>{formatDuration(tick)}</Text>
            </View>
          ))}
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

          <View style={StyleSheet.absoluteFill} {...scrubResponder.panHandlers} />

          <View
            pointerEvents="none"
            style={[styles.playhead, { left: timeToX(playhead) - 1 }]}
          >
            <View style={styles.playheadKnob} />
          </View>
          <View
            pointerEvents="none"
            style={[
              styles.playheadBubble,
              { left: clamp(timeToX(playhead) - 28, 0, Math.max(0, width - 58)) },
            ]}
          >
            <Text style={styles.playheadText}>{timecode(playhead)}</Text>
          </View>

          <View
            style={[styles.handle, { left: timeToX(shown[0].start) - 10 }]}
            {...startResponder.panHandlers}
          >
            <View style={styles.handleGrip} />
          </View>
          <View
            style={[
              styles.handle,
              { left: timeToX(shown[shown.length - 1].end) - 10 },
            ]}
            {...endResponder.panHandlers}
          >
            <View style={styles.handleGrip} />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingBottom: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  headerDense: {
    paddingTop: 6,
    paddingBottom: 4,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  title: {
    color: colors.faint,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.7,
  },
  meta: {
    color: colors.muted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  tools: {
    flexDirection: 'row',
    gap: 6,
  },
  tool: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface2,
  },
  toolLabel: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '600',
  },
  railWrap: {
    height: RULER_H + RAIL_H + 6,
    marginTop: 2,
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
    fontSize: 9,
    fontVariant: ['tabular-nums'],
  },
  rail: {
    height: RAIL_H,
    marginHorizontal: 0,
    backgroundColor: '#0A0C0F',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.lineSoft,
    overflow: 'hidden',
  },
  thumb: {
    position: 'absolute',
    top: 6,
    borderRadius: 4,
    opacity: 0.42,
  },
  clip: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,158,61,0.05)',
    padding: 5,
  },
  clipSelected: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(255,158,61,0.11)',
  },
  clipTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  clipIndex: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '800',
  },
  clipDuration: {
    color: colors.faint,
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
    top: 12,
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
    top: -3,
    bottom: -3,
    width: 20,
    borderRadius: 7,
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
});
