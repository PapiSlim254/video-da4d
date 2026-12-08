import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, disabledOpacity, radii } from '../theme';
import { duration as formatDuration } from '../lib/format';
import AdjustPanel from './AdjustPanel';
import LooksPanel from './LooksPanel';
import { SoonRow } from './TrackRows';
import { TOOL_TABS, notInBuild } from './ToolTabs';
import { SectionLabel } from './UI';

function ActionButton({ icon, label, onPress, disabled }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.action,
        disabled && styles.actionDisabled,
        pressed && !disabled && styles.actionPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
    >
      <Ionicons name={icon} size={20} color={colors.text} />
      <Text style={styles.actionLabel} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function EditContent({ edit, adjust }) {
  const { clips, outputDuration, onSplit, onDelete, onResetCuts, onResetGrade } = edit;
  return (
    <>
      <SectionLabel>
        {`Cuts · ${clips.length} ${clips.length === 1 ? 'clip' : 'clips'} · ${formatDuration(
          outputDuration
        )}`}
      </SectionLabel>
      <View style={styles.actions}>
        <ActionButton icon="cut-outline" label="Split" onPress={onSplit} />
        <ActionButton
          icon="trash-outline"
          label="Delete"
          onPress={onDelete}
          disabled={clips.length <= 1}
        />
        <ActionButton icon="refresh-outline" label="Reset cuts" onPress={onResetCuts} />
        <ActionButton icon="color-palette" label="Reset grade" onPress={onResetGrade} />
      </View>
      <Text style={styles.tip}>
        Split cuts at the playhead. Drag the orange handles on the strip to trim the ends.
      </Text>
      <View style={styles.sectionGap} />
      <AdjustPanel {...adjust} />
    </>
  );
}

function AudioContent({ audio, onNotice }) {
  const { muted, hasAudio, audioTracks, onToggleMute } = audio;
  const label = muted ? 'Unmute preview audio' : 'Mute preview audio';
  return (
    <>
      <SectionLabel>Source audio</SectionLabel>
      <Pressable
        onPress={onToggleMute}
        style={({ pressed }) => [
          styles.row,
          !hasAudio && styles.rowDim,
          pressed && styles.actionPressed,
        ]}
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={{ checked: muted }}
      >
        <Ionicons
          name={muted || !hasAudio ? 'volume-mute-outline' : 'volume-high-outline'}
          size={20}
          color={hasAudio ? colors.text : colors.faint}
        />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>{label}</Text>
          <Text style={styles.rowMeta}>
            {`Source: ${audioTracks} audio ${audioTracks === 1 ? 'track' : 'tracks'}`}
          </Text>
        </View>
        <View style={[styles.pill, muted && styles.pillOn]}>
          <Text style={[styles.pillText, muted && styles.pillTextOn]}>
            {muted ? 'MUTED' : 'ON'}
          </Text>
        </View>
      </Pressable>
      <Text style={styles.tip}>
        Mute only silences the preview. Exports keep every source audio track.
      </Text>
      <View style={styles.sectionGap} />
      <SoonRow icon="add" label="Add audio" onPress={() => onNotice(notInBuild('Add audio'))} />
    </>
  );
}

/**
 * The tool sheet that sits directly above the tab bar (portrait) or fills the
 * right column above it (landscape). One sheet, contents chosen by tab.
 */
export default function ToolPanel({
  tab,
  embedded = false,
  maxHeight,
  onClose,
  onNotice,
  edit,
  audio,
  looks,
  adjust,
}) {
  const meta = TOOL_TABS.find((item) => item.key === tab);

  let content = null;
  if (tab === 'edit') content = <EditContent edit={edit} adjust={adjust} />;
  else if (tab === 'audio') content = <AudioContent audio={audio} onNotice={onNotice} />;
  else if (tab === 'filters') content = <LooksPanel {...looks} />;
  else if (tab === 'adjust') content = <AdjustPanel {...adjust} />;

  if (!content) {
    // Landscape keeps the column visible when no tool is open.
    return embedded ? (
      <View style={[styles.root, styles.embedded, styles.empty]}>
        <Ionicons name="construct-outline" size={22} color={colors.faint} />
        <Text style={styles.emptyText}>Pick a tool below</Text>
      </View>
    ) : null;
  }

  return (
    <View
      style={[styles.root, embedded ? styles.embedded : styles.sheet, maxHeight ? { maxHeight } : null]}
    >
      <View style={styles.head}>
        <Text style={styles.title}>{meta?.label}</Text>
        {embedded ? null : (
          <Pressable
            onPress={onClose}
            style={styles.handleHit}
            accessibilityRole="button"
            accessibilityLabel="Close tool panel"
          >
            <View style={styles.handle} />
          </Pressable>
        )}
        <Pressable
          onPress={onClose}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel={`Close ${meta?.label || 'tool'} panel`}
        >
          <Ionicons name="chevron-down" size={20} color={colors.muted} />
        </Pressable>
      </View>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {content}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.surface,
  },
  sheet: {
    flexShrink: 0,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  embedded: {
    flex: 1,
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyText: {
    color: colors.faint,
    fontSize: 12,
    fontWeight: '600',
  },
  head: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  title: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    minWidth: 72,
  },
  handleHit: {
    height: 44,
    width: 88,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
  },
  close: {
    width: 72,
    height: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 16,
  },
  scroll: {
    flexShrink: 1,
  },
  content: {
    padding: 14,
    paddingBottom: 24,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
  action: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface2,
  },
  actionDisabled: {
    opacity: disabledOpacity * 0.7,
  },
  actionPressed: {
    opacity: 0.7,
  },
  actionLabel: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '600',
  },
  sectionGap: {
    height: 18,
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface2,
  },
  rowDim: {
    opacity: disabledOpacity,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  rowMeta: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pillOn: {
    borderColor: colors.accent,
    backgroundColor: colors.accent,
  },
  pillText: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  pillTextOn: {
    color: colors.onAccent,
  },
  tip: {
    color: colors.faint,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 10,
  },
});
