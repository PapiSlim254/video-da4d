import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, disabledOpacity } from '../theme';

/**
 * The bottom tool bar. `enabled: false` means there is no feature behind the
 * tab in this build: it renders greyed and never opens a panel.
 */
export const TOOL_TABS = [
  { key: 'edit', label: 'Edit', icon: 'cut-outline', enabled: true },
  { key: 'audio', label: 'Audio', icon: 'musical-note-outline', enabled: true },
  { key: 'text', label: 'Text', icon: 'text-outline', enabled: false },
  { key: 'effects', label: 'Effects', icon: 'sparkles-outline', enabled: false },
  { key: 'overlay', label: 'Overlay', icon: 'images-outline', enabled: false },
  { key: 'captions', label: 'Captions', icon: 'chatbox-ellipses-outline', enabled: false },
  { key: 'filters', label: 'Filters', icon: 'color-filter-outline', enabled: true },
  { key: 'adjust', label: 'Adjust', icon: 'options-outline', enabled: true },
];

/** The one wording for anything that is not in this build. */
export function notInBuild(label) {
  return `${label} is not in this build yet`;
}

function ToolTab({ tab, active, onPress }) {
  const disabled = !tab.enabled;
  const tint = disabled ? colors.faint : active ? colors.accent : colors.muted;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.tab,
        disabled && styles.tabDisabled,
        pressed && !disabled && styles.tabPressed,
      ]}
      accessibilityRole="tab"
      accessibilityLabel={disabled ? `${tab.label}, not in this build` : tab.label}
      accessibilityState={{ selected: active, disabled }}
    >
      <Ionicons name={tab.icon} size={22} color={tint} />
      <Text style={[styles.label, { color: tint }]} numberOfLines={1}>
        {tab.label}
      </Text>
    </Pressable>
  );
}

/**
 * Tapping an enabled tab toggles its panel; tapping a disabled one only
 * raises the standard notice (via `onDisabled`).
 */
export default function ToolTabs({ activeTab, onChange, onDisabled, style }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[styles.bar, style]}
      contentContainerStyle={styles.content}
      accessibilityRole="tablist"
    >
      {TOOL_TABS.map((tab) => (
        <ToolTab
          key={tab.key}
          tab={tab}
          active={tab.enabled && activeTab === tab.key}
          onPress={() => {
            if (!tab.enabled) {
              onDisabled(notInBuild(tab.label));
              return;
            }
            onChange(activeTab === tab.key ? null : tab.key);
          }}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: colors.bg,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  content: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  tab: {
    width: 66,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tabDisabled: {
    opacity: disabledOpacity,
  },
  tabPressed: {
    opacity: 0.7,
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
  },
});
