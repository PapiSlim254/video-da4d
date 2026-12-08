import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, disabledOpacity, radii } from '../theme';
import { notInBuild } from './ToolTabs';

export const LEFT_RAIL_WIDTH = 88;

/**
 * Functional: toggles the screen's existing (preview) mute state. Dimmed when
 * the clip has no audio track; still tappable, exactly like the old speaker.
 */
export function MuteButton({ muted, hasAudio, onToggle, height }) {
  const label = muted ? 'Unmute preview audio' : 'Mute preview audio';
  return (
    <Pressable
      onPress={onToggle}
      style={({ pressed }) => [
        styles.mute,
        { height },
        !hasAudio && styles.dim,
        pressed && styles.pressed,
      ]}
      accessibilityRole="switch"
      accessibilityLabel={hasAudio ? label : `${label}, clip has no audio`}
      accessibilityState={{ checked: muted }}
    >
      <Ionicons
        name={muted || !hasAudio ? 'volume-mute-outline' : 'volume-high-outline'}
        size={20}
        color={muted ? colors.accent : hasAudio ? colors.text : colors.faint}
      />
      <Text style={[styles.muteLabel, muted && styles.muteLabelOn]} numberOfLines={2}>
        {muted ? 'Unmute\npreview' : 'Mute\npreview'}
      </Text>
    </Pressable>
  );
}

/** Disabled in this build: shows the cover frame, greyed, notice on tap. */
export function CoverTile({ thumbUri, onNotice, size }) {
  return (
    <Pressable
      onPress={() => onNotice(notInBuild('Cover'))}
      style={[styles.cover, { width: size, height: size }]}
      accessibilityRole="button"
      accessibilityLabel="Cover, not in this build"
      accessibilityState={{ disabled: true }}
    >
      {thumbUri ? (
        <Image source={{ uri: thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : null}
      <View style={styles.coverShade}>
        <Ionicons name="pencil" size={14} color={colors.text} />
        <Text style={styles.coverLabel}>Cover</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  mute: {
    width: LEFT_RAIL_WIDTH,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  dim: {
    opacity: disabledOpacity,
  },
  pressed: {
    opacity: 0.7,
  },
  muteLabel: {
    color: colors.muted,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  muteLabelOn: {
    color: colors.accent,
  },
  cover: {
    alignSelf: 'center',
    borderRadius: radii.sm,
    overflow: 'hidden',
    backgroundColor: colors.surface3,
    opacity: disabledOpacity,
  },
  coverShade: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    backgroundColor: colors.scrim,
  },
  coverLabel: {
    color: colors.text,
    fontSize: 10,
    fontWeight: '600',
  },
});
