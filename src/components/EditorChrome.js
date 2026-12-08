import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, disabledOpacity, radii } from '../theme';
import { codecLabel, resolutionLabel } from '../lib/format';
import Timeline, { timelineMetrics } from './Timeline';
import TrackRows from './TrackRows';
import { CoverTile, LEFT_RAIL_WIDTH, MuteButton } from './LeftRail';
import { notInBuild } from './ToolTabs';
import { GradientButton } from './UI';

/** 00:14 — whole seconds, for the editor-zone readout. */
function mmss(seconds) {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/* ───────────────────────── 1. Top bar ───────────────────────── */

export function TopBar({ onClose, onExport, compact }) {
  return (
    <View style={[styles.topBar, compact && styles.topBarCompact]}>
      <Pressable
        onPress={onClose}
        style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Close editor"
      >
        <Ionicons name="close" size={26} color={colors.text} />
      </Pressable>
      <GradientButton
        label="Export"
        icon="arrow-up-outline"
        onPress={onExport}
        compact
        hitSlop={8}
      />
    </View>
  );
}

/* ──────────────────── 2. Preview info strip ──────────────────── */

/**
 * resolution · codec · fps, then HDR→SDR / 3D→2D / active look. Long-press
 * (or the VoiceOver long-press action) opens Clip details.
 */
export function PreviewInfoStrip({ video, activeLut, onShowDetails }) {
  const summary = [
    video.fileName || 'Untitled clip',
    resolutionLabel(video.width, video.height),
    codecLabel(video.codec),
    video.fps ? `${Math.round(video.fps)} fps` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <Pressable
      style={styles.infoStrip}
      onLongPress={onShowDetails}
      delayLongPress={400}
      accessibilityRole="button"
      accessibilityLabel={`Clip info: ${summary}`}
      accessibilityHint="Long-press for clip details"
      accessibilityActions={[{ name: 'longpress', label: 'Clip details' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') onShowDetails();
      }}
    >
      <View style={styles.pill}>
        <Text style={styles.pillText}>{resolutionLabel(video.width, video.height)}</Text>
      </View>
      <View style={styles.pill}>
        <Text style={styles.pillText}>{codecLabel(video.codec)}</Text>
      </View>
      {video.fps ? (
        <View style={styles.pill}>
          <Text style={styles.pillText}>{`${Math.round(video.fps)} fps`}</Text>
        </View>
      ) : null}
      {video.hdr ? (
        <View style={[styles.pill, styles.pillInfo]}>
          <Ionicons name="sunny-outline" size={10} color={colors.teal} />
          <Text style={[styles.pillText, styles.pillTextInfo]}>HDR→SDR</Text>
        </View>
      ) : null}
      {video.stereo ? (
        <View style={[styles.pill, styles.pillInfo]}>
          <Ionicons name="glasses-outline" size={10} color={colors.teal} />
          <Text style={[styles.pillText, styles.pillTextInfo]}>3D→2D</Text>
        </View>
      ) : null}
      {activeLut ? (
        <View style={[styles.pill, styles.pillLook]}>
          <Ionicons name="color-palette" size={10} color={colors.accent} />
          <Text style={[styles.pillText, styles.pillTextLook]} numberOfLines={1}>
            {activeLut.name}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/* ───────────────────────── 3. Transport ───────────────────────── */

function TransportButton({ icon, label, onPress, disabled, onNotice, tint }) {
  return (
    <Pressable
      onPress={disabled ? () => onNotice(notInBuild(label)) : onPress}
      style={({ pressed }) => [
        styles.transportButton,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={disabled ? `${label}, not in this build` : label}
      accessibilityState={{ disabled: !!disabled }}
    >
      <Ionicons name={icon} size={21} color={disabled ? colors.faint : tint || colors.text} />
    </Pressable>
  );
}

export function TransportRow({
  playing,
  onTogglePlay,
  muted,
  hasAudio,
  onToggleMute,
  onNotice,
  compact,
}) {
  return (
    <View style={[styles.transport, compact && styles.transportCompact]}>
      <View style={styles.transportSide}>
        <TransportButton icon="expand-outline" label="Full screen" disabled onNotice={onNotice} />
        <Pressable
          onPress={onToggleMute}
          style={({ pressed }) => [styles.transportButton, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={muted ? 'Unmute preview' : 'Mute preview'}
        >
          <Ionicons
            name={muted || !hasAudio ? 'volume-mute' : 'volume-high'}
            size={19}
            color={hasAudio ? colors.text : colors.faint}
          />
        </Pressable>
      </View>
      <Pressable
        onPress={onTogglePlay}
        style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause' : 'Play'}
      >
        <Ionicons
          name={playing ? 'pause' : 'play'}
          size={20}
          color={colors.onAccent}
          style={playing ? undefined : styles.playIconNudge}
        />
      </Pressable>
      <View style={[styles.transportSide, styles.transportSideRight]}>
        <TransportButton icon="layers-outline" label="Overlay" disabled onNotice={onNotice} />
        <TransportButton icon="arrow-undo-outline" label="Undo" disabled onNotice={onNotice} />
        <TransportButton icon="arrow-redo-outline" label="Redo" disabled onNotice={onNotice} />
      </View>
    </View>
  );
}

/* ───────────────────────── 4. Editor zone ───────────────────────── */

/**
 * Timecode + ruler, left rail (mute, cover), clip strip and track lanes. The
 * strip is the existing Timeline: trim handles, selection and scrub are its own.
 */
export function EditorZone({
  video,
  clips,
  thumbs,
  playhead,
  outputDuration,
  selected,
  onScrub,
  onSelect,
  onChangeClips,
  onAddClips,
  muted,
  onToggleMute,
  onNotice,
  dense,
  showTracks,
}) {
  const { rulerHeight, railHeight } = timelineMetrics(dense);
  return (
    <View style={[styles.zone, dense && styles.zoneDense]}>
      <View style={styles.zoneRow}>
        <View style={styles.leftCol}>
          <View style={[styles.timecodeCell, { height: rulerHeight }]}>
            <Text style={styles.timecode} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {mmss(playhead)}
              <Text style={styles.timecodeDim}>{` / ${mmss(outputDuration)}`}</Text>
            </Text>
          </View>
          <MuteButton
            muted={muted}
            hasAudio={!!video.hasAudio}
            onToggle={onToggleMute}
            height={railHeight}
          />
        </View>
        <Timeline
          duration={video.duration}
          fps={video.fps}
          clips={clips}
          thumbnails={thumbs}
          playhead={playhead}
          selectedIndex={selected}
          onScrub={onScrub}
          onSelect={onSelect}
          onChangeClips={onChangeClips}
          onAdd={onAddClips}
          addDisabled
          dense={dense}
        />
      </View>
      {showTracks ? (
        <View style={[styles.zoneRow, styles.tracksRow]}>
          <View style={styles.leftCol}>
            <CoverTile thumbUri={thumbs?.[0]?.uri} onNotice={onNotice} size={64} />
          </View>
          <View style={styles.tracks}>
            <TrackRows onNotice={onNotice} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: disabledOpacity,
  },
  topBar: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 4,
    paddingRight: 14,
    backgroundColor: colors.bg,
  },
  topBarCompact: {
    height: 46,
  },
  close: {
    width: 48,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoStrip: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 4,
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    alignContent: 'flex-end',
    gap: 5,
    paddingVertical: 6,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radii.sm,
    backgroundColor: colors.scrim,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  pillInfo: {
    borderColor: 'rgba(70,215,196,0.35)',
    backgroundColor: 'rgba(8,26,24,0.7)',
  },
  pillLook: {
    maxWidth: 140,
    borderColor: 'rgba(255,158,61,0.4)',
    backgroundColor: 'rgba(20,12,4,0.7)',
  },
  pillText: {
    color: '#DCE3EB',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  pillTextInfo: {
    color: colors.teal,
  },
  pillTextLook: {
    color: colors.accent,
    flexShrink: 1,
  },
  transport: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    backgroundColor: colors.bg,
  },
  transportCompact: {
    height: 46,
  },
  transportSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  transportSideRight: {
    justifyContent: 'flex-end',
  },
  transportButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIconNudge: {
    marginLeft: 2,
  },
  zone: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: 6,
    paddingBottom: 8,
  },
  zoneDense: {
    paddingTop: 2,
    paddingBottom: 4,
  },
  zoneRow: {
    flexDirection: 'row',
  },
  leftCol: {
    width: LEFT_RAIL_WIDTH,
  },
  timecodeCell: {
    justifyContent: 'center',
    paddingLeft: 8,
    paddingRight: 2,
  },
  timecode: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  timecodeDim: {
    color: colors.faint,
    fontWeight: '500',
  },
  tracksRow: {
    marginTop: 8,
    alignItems: 'center',
  },
  tracks: {
    flex: 1,
    paddingLeft: 14,
    paddingRight: 14,
  },
});
