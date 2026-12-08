import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';
import { ADJUSTMENT_CONTROLS } from '../lib/engine';
import { Divider, SectionLabel, SliderRow } from './UI';

/**
 * The one slider implementation for the colour adjustments. Rendered by both
 * the Edit and the Adjust tool tabs so the two can never drift apart.
 */
export default function AdjustPanel({ adjustments, onChangeAdjustment, onResetAdjustments }) {
  const activeCount = useMemo(
    () =>
      ADJUSTMENT_CONTROLS.filter(
        (control) => Math.abs(adjustments[control.key] - control.neutral) > 0.0001
      ).length,
    [adjustments]
  );

  return (
    <View>
      <SectionLabel
        right={
          <Pressable
            onPress={onResetAdjustments}
            hitSlop={12}
            style={styles.resetRow}
            accessibilityRole="button"
            accessibilityLabel="Reset grade"
          >
            <Ionicons name="refresh-outline" size={13} color={colors.muted} />
            <Text style={styles.resetLabel}>Reset all</Text>
          </Pressable>
        }
      >
        Colour {activeCount > 0 ? `· ${activeCount} active` : ''}
      </SectionLabel>

      {ADJUSTMENT_CONTROLS.map((control) => (
        <SliderRow
          key={control.key}
          control={control}
          value={adjustments[control.key]}
          onChange={(value) => onChangeAdjustment(control.key, value)}
          onReset={() => onChangeAdjustment(control.key, control.neutral)}
        />
      ))}

      <Divider />
      <Text style={styles.tip}>
        Adjustments are applied before the look, like a colourist would: correct the image,
        then style it. Reset all also clears the look.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  resetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
  },
  resetLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
  },
  tip: {
    color: colors.faint,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 10,
  },
});
