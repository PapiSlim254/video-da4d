import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { colors, radii } from '../theme';

export function GradientButton({
  label,
  icon,
  onPress,
  disabled,
  style,
  compact,
  hitSlop,
  accessibilityLabel,
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.gradientPress,
        style,
        (pressed || disabled) && { opacity: disabled ? 0.45 : 0.85 },
      ]}
    >
      <LinearGradient
        colors={[colors.accent, colors.accentDeep]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.gradient, compact && styles.gradientCompact]}
      >
        {icon ? <Ionicons name={icon} size={compact ? 16 : 20} color="#1A0E02" /> : null}
        <Text style={[styles.gradientLabel, compact && styles.gradientLabelCompact]}>{label}</Text>
      </LinearGradient>
    </Pressable>
  );
}

export function GhostButton({ label, icon, onPress, disabled, style }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.ghost,
        style,
        (pressed || disabled) && { opacity: disabled ? 0.35 : 0.7 },
      ]}
    >
      {icon ? <Ionicons name={icon} size={15} color={colors.text} /> : null}
      <Text style={styles.ghostLabel}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, size = 18, color = colors.text, style, disabled }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={10}
      style={({ pressed }) => [styles.iconButton, style, (pressed || disabled) && { opacity: 0.5 }]}
    >
      <Ionicons name={icon} size={size} color={color} />
    </Pressable>
  );
}

export function SliderRow({ control, value, onChange, onReset }) {
  const modified = Math.abs(value - control.neutral) > 0.0001;
  return (
    <View style={styles.sliderRow}>
      <View style={styles.sliderHead}>
        <Text style={styles.sliderLabel}>{control.label}</Text>
        <Pressable onPress={onReset} hitSlop={8}>
          <Text style={[styles.sliderValue, modified && { color: colors.accent }]}>
            {control.format(value)}
          </Text>
        </Pressable>
      </View>
      <Slider
        style={styles.slider}
        value={value}
        minimumValue={control.min}
        maximumValue={control.max}
        step={control.step}
        onValueChange={onChange}
        minimumTrackTintColor={modified ? colors.accent : colors.faint}
        maximumTrackTintColor={colors.line}
        thumbTintColor={colors.text}
      />
    </View>
  );
}

export function SectionLabel({ children, right }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionLabel}>{children}</Text>
      {right}
    </View>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  gradientPress: {
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  gradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 24,
    paddingVertical: 15,
    borderRadius: radii.pill,
  },
  gradientCompact: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  gradientLabel: {
    color: '#1A0E02',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  gradientLabelCompact: {
    fontSize: 13,
  },
  ghost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface2,
  },
  ghostLabel: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  iconButton: {
    padding: 7,
    borderRadius: radii.sm,
  },
  sliderRow: {
    marginBottom: 18,
  },
  sliderHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  sliderLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  sliderValue: {
    color: colors.text,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  slider: {
    width: '100%',
    height: 30,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionLabel: {
    color: colors.faint,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.6,
    textTransform: 'uppercase',
  },
  divider: {
    height: 1,
    backgroundColor: colors.lineSoft,
    marginVertical: 14,
  },
});
