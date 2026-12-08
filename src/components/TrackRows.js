import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, disabledOpacity, radii } from '../theme';
import { notInBuild } from './ToolTabs';

/**
 * A row with no feature behind it in this build. It looks disabled (greyed,
 * "Soon" tag) and a tap only explains that, via `onPress` → notice.
 */
export function SoonRow({ icon, label, onPress, style }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.row, style]}
      accessibilityRole="button"
      accessibilityLabel={`${label}, not in this build`}
      accessibilityState={{ disabled: true }}
    >
      <Ionicons name={icon} size={16} color={colors.faint} />
      <Text style={styles.label} numberOfLines={1}>
        {label}
      </Text>
      <View style={styles.soon}>
        <Text style={styles.soonText}>SOON</Text>
      </View>
    </Pressable>
  );
}

/** `+ Add audio` / `+ Add text` lanes under the clip strip. Both disabled. */
export default function TrackRows({ onNotice }) {
  return (
    <View style={styles.root}>
      <SoonRow icon="add" label="Add audio" onPress={() => onNotice(notInBuild('Add audio'))} />
      <SoonRow icon="add" label="Add text" onPress={() => onNotice(notInBuild('Add text'))} />
    </View>
  );
}

export const TRACK_ROWS_HEIGHT = 44 * 2 + 6;

const styles = StyleSheet.create({
  root: {
    gap: 6,
  },
  row: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: radii.sm,
    backgroundColor: colors.surface2,
    opacity: disabledOpacity,
  },
  label: {
    flex: 1,
    color: colors.faint,
    fontSize: 13,
    fontWeight: '600',
  },
  soon: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
  },
  soonText: {
    color: colors.faint,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
});
