import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii } from '../theme';
import { VideoEngine } from '../lib/engine';
import { duration as formatDuration, fileSize } from '../lib/format';
import { logError, logInfo } from '../lib/logger';
import {
  describeSaveError,
  ensureAddPermission,
  openAppSettings,
  saveVideoToPhotos,
} from '../lib/photos';
import { GhostButton, GradientButton } from './UI';

function OptionChip({ label, detail, active, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.option, active && styles.optionActive]}
    >
      <Text style={[styles.optionLabel, active && styles.optionLabelActive]}>{label}</Text>
      {detail ? (
        <Text style={[styles.optionDetail, active && styles.optionDetailActive]}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

export default function ExportSheet({
  visible,
  video,
  clips,
  adjustments,
  lut,
  lutIntensity,
  outputDuration,
  onExportStart,
  onClose,
}) {
  const { width } = useWindowDimensions();
  const [resolution, setResolution] = useState('original');
  const [codec, setCodec] = useState('hevc');
  const [phase, setPhase] = useState('setup');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [saveState, setSaveState] = useState('idle');
  const [saveError, setSaveError] = useState(null);
  const [error, setError] = useState(null);

  const sourceLong = Math.max(video.width, video.height);
  const resolutionOptions = useMemo(() => {
    const list = [{ id: 'original', label: 'Original', detail: `${video.width}×${video.height}` }];
    if (sourceLong > 1920) list.push({ id: '1080', label: '1080p', detail: '1920 long edge' });
    if (sourceLong > 1280) list.push({ id: '720', label: '720p', detail: '1280 long edge' });
    return list;
  }, [sourceLong, video.height, video.width]);

  useEffect(() => {
    if (!visible) return;
    setPhase('setup');
    setProgress(0);
    setResult(null);
    setSaveState('idle');
    setSaveError(null);
    setError(null);
    setResolution('original');
    setCodec('hevc');
  }, [visible]);

  const estimateMb = useMemo(() => {
    const targetLong =
      resolution === 'original' ? sourceLong : resolution === '1080' ? 1920 : 1280;
    const scale = Math.min(1, targetLong / sourceLong);
    const targetShort = Math.min(video.width, video.height) * scale;
    const bitrate =
      codec === 'hevc'
        ? targetShort >= 1800
          ? 18
          : targetShort >= 1000
            ? 8
            : 5
        : targetShort >= 1800
          ? 28
          : targetShort >= 1000
            ? 14
            : 8;
    return Math.max(1, Math.round((bitrate * outputDuration) / 8));
  }, [codec, outputDuration, resolution, sourceLong, video.height, video.width]);

  const saveToPhotos = async (target = result) => {
    if (!target?.uri) return;
    setSaveState('saving');
    setSaveError(null);
    try {
      const outcome = await saveVideoToPhotos(target.uri, { size: target.size });
      logInfo('Photos save', outcome?.method || 'unknown');
      setSaveState('saved');
    } catch (photosError) {
      console.warn('Save to Photos failed', photosError?.code, photosError?.detail);
      setSaveError(photosError);
      setSaveState('failed');
    }
  };

  const runExport = async () => {
    // Free the GPU/CPU for the render, and ask for Photos access before the
    // long job rather than after it (the prompt belongs on the setup screen).
    onExportStart?.();
    try {
      await ensureAddPermission();
    } catch {
      // The save flow asks again if it needs to.
    }

    setPhase('exporting');
    setProgress(0);
    setError(null);
    setSaveState('idle');
    setSaveError(null);

    const subscription = VideoEngine.addListener('onExportProgress', ({ progress: value }) => {
      setProgress(Number.isFinite(value) ? value : 0);
    });

    try {
      const maxDimension =
        resolution === 'original' ? null : resolution === '1080' ? 1920 : 1280;

      const exported = await VideoEngine.export(
        JSON.stringify({
          uri: video.uri,
          clips,
          grade: {
            lutPath: lut?.path || null,
            lutIntensity,
            adjustments,
          },
          codec,
          maxDimension,
        })
      );

      setResult(exported);
      setProgress(1);
      setPhase('done');
      logInfo(
        'Export done',
        `${exported.width}x${exported.height}`,
        exported.codec,
        fileSize(exported.size),
        `${Math.round((exported.duration || 0) * 10) / 10}s`
      );
      saveToPhotos(exported);
    } catch (exportError) {
      const message = exportError?.message || String(exportError);
      if (!/cancel/i.test(message)) {
        logError('Export failed', message);
        setError(message);
        setPhase('error');
      } else {
        logInfo('Export cancelled');
        setPhase('setup');
      }
    } finally {
      subscription?.remove?.();
    }
  };

  const cancel = () => {
    VideoEngine.cancelExport();
    setPhase('setup');
    setProgress(0);
  };

  const share = async () => {
    if (!result?.uri) return;
    try {
      await Share.share({ url: result.uri, message: 'Graded with Video D4D' });
    } catch (shareError) {
      Alert.alert('Could not share', shareError?.message || String(shareError));
    }
  };

  const close = () => {
    if (phase === 'exporting') return;
    onClose();
  };

  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} />
        <View style={[styles.card, { width: Math.min(520, width - 40) }]}>
          {phase === 'setup' ? (
            <>
              <View style={styles.head}>
                <View>
                  <Text style={styles.title}>Export</Text>
                  <Text style={styles.subtitle}>
                    {formatDuration(outputDuration)} · {clips.length} clip
                    {clips.length === 1 ? '' : 's'} · est. ≈ {estimateMb} MB
                  </Text>
                </View>
                <Pressable onPress={close} hitSlop={10} style={styles.close}>
                  <Ionicons name="close" size={18} color={colors.muted} />
                </Pressable>
              </View>

              <Text style={styles.groupLabel}>Resolution</Text>
              <View style={styles.optionsRow}>
                {resolutionOptions.map((option) => (
                  <OptionChip
                    key={option.id}
                    label={option.label}
                    detail={option.detail}
                    active={resolution === option.id}
                    onPress={() => setResolution(option.id)}
                  />
                ))}
              </View>

              <Text style={styles.groupLabel}>Codec</Text>
              <View style={styles.optionsRow}>
                <OptionChip
                  label="HEVC"
                  detail="smaller files"
                  active={codec === 'hevc'}
                  onPress={() => setCodec('hevc')}
                />
                <OptionChip
                  label="H.264"
                  detail="maximum compatibility"
                  active={codec === 'h264'}
                  onPress={() => setCodec('h264')}
                />
              </View>

              <View style={styles.summary}>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryKey}>Look</Text>
                  <Text style={styles.summaryValue}>{lut?.name || 'None'}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryKey}>Colour</Text>
                  <Text style={styles.summaryValue}>
                    {video.hdr ? 'SDR (from HDR)' : 'SDR'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryKey}>Audio</Text>
                  <Text style={styles.summaryValue}>
                    {video.hasAudio
                      ? `${video.audioTracks || 1} track${(video.audioTracks || 1) === 1 ? '' : 's'}`
                      : 'none in this clip'}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryKey}>Codec</Text>
                  <Text style={styles.summaryValue}>{codec === 'hevc' ? 'HEVC' : 'H.264'}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryKey}>Saves to</Text>
                  <Text style={styles.summaryValue}>Photos</Text>
                </View>
              </View>

              <GradientButton
                label="Export video"
                icon="download-outline"
                onPress={runExport}
                style={{ alignSelf: 'stretch', marginTop: 18 }}
              />
              <Text style={styles.footnote}>
                Full quality, audio preserved. Nothing is uploaded — everything renders on
                this device.
              </Text>
            </>
          ) : null}

          {phase === 'exporting' ? (
            <View style={styles.exporting}>
              <ActivityIndicator color={colors.accent} size="large" />
              <Text style={styles.exportTitle}>Rendering your grade…</Text>
              <Text style={styles.exportMeta}>
                {codec === 'hevc' ? 'HEVC' : 'H.264'} · {resolution === 'original' ? 'original resolution' : resolution + 'p'}
              </Text>
              <View style={styles.progressTrack}>
                <LinearGradient
                  colors={[colors.accent, colors.accentDeep]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={[styles.progressFill, { width: `${percent}%` }]}
                />
              </View>
              <Text style={styles.progressLabel}>{percent}%</Text>
              <GhostButton label="Cancel" icon="close" onPress={cancel} style={{ marginTop: 18 }} />
            </View>
          ) : null}

          {phase === 'done' && result ? (
            <View style={styles.done}>
              <View style={styles.doneIcon}>
                <Ionicons name="checkmark" size={30} color={colors.teal} />
              </View>
              <Text style={styles.title}>Export complete</Text>
              <Text style={styles.subtitle}>
                {result.width}×{result.height} · {result.codec} · {fileSize(result.size)}
                {result.hasAudio === false ? ' · no audio' : ' · with audio'}
              </Text>
              {video.hasAudio && result.hasAudio === false ? (
                <Text style={[styles.saveHint, { color: colors.danger }]}>
                  The source clip has audio but this file has none. Send me the log, or try
                  H.264.
                </Text>
              ) : null}
              {saveState === 'saving' || saveState === 'idle' ? (
                <View style={styles.savedRow}>
                  <ActivityIndicator size="small" color={colors.muted} />
                  <Text style={styles.savedLabel}>Saving to Photos…</Text>
                </View>
              ) : null}
              {saveState === 'saved' ? (
                <View style={styles.savedRow}>
                  <Ionicons name="checkmark-circle" size={15} color={colors.teal} />
                  <Text style={[styles.savedLabel, { color: colors.teal }]}>Saved to Photos</Text>
                </View>
              ) : null}
              {saveState === 'failed' ? (
                <>
                  <View style={styles.savedRow}>
                    <Ionicons name="alert-circle-outline" size={15} color={colors.danger} />
                    <Text style={[styles.savedLabel, { color: colors.danger }]}>
                      Not saved to Photos
                    </Text>
                  </View>
                  <Text style={styles.saveHint} numberOfLines={4}>
                    {describeSaveError(saveError)}
                  </Text>
                  <View style={styles.saveActions}>
                    <GhostButton
                      label="Retry save"
                      icon="refresh"
                      onPress={() => saveToPhotos()}
                      style={{ flex: 1 }}
                    />
                    {saveError?.canOpenSettings ? (
                      <GhostButton
                        label="Open Settings"
                        icon="settings-outline"
                        onPress={openAppSettings}
                        style={{ flex: 1 }}
                      />
                    ) : null}
                  </View>
                </>
              ) : null}
              <View style={styles.doneActions}>
                <GhostButton label="Share" icon="share-outline" onPress={share} style={{ flex: 1 }} />
                <GradientButton
                  label="Done"
                  icon="checkmark"
                  onPress={onClose}
                  style={{ flex: 1 }}
                  compact
                />
              </View>
            </View>
          ) : null}

          {phase === 'error' ? (
            <View style={styles.done}>
              <View style={[styles.doneIcon, { backgroundColor: 'rgba(255,93,93,0.12)' }]}>
                <Ionicons name="alert" size={28} color={colors.danger} />
              </View>
              <Text style={styles.title}>Export failed</Text>
              <Text style={[styles.subtitle, { color: colors.muted }]}>{error}</Text>
              <View style={styles.doneActions}>
                <GhostButton label="Close" onPress={onClose} style={{ flex: 1 }} />
                <GradientButton label="Try again" onPress={runExport} style={{ flex: 1 }} compact />
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,4,6,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.surface2,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 22,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 20,
  },
  close: {
    padding: 4,
  },
  title: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
    lineHeight: 17,
  },
  groupLabel: {
    color: colors.faint,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  optionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 18,
  },
  option: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface3,
  },
  optionActive: {
    borderColor: colors.accent,
    backgroundColor: 'rgba(255,158,61,0.12)',
  },
  optionLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  optionLabelActive: {
    color: colors.accent,
  },
  optionDetail: {
    color: colors.faint,
    fontSize: 10,
    marginTop: 2,
  },
  optionDetailActive: {
    color: 'rgba(255,158,61,0.8)',
  },
  summary: {
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
    paddingTop: 12,
    gap: 7,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  summaryKey: {
    color: colors.faint,
    fontSize: 12,
  },
  summaryValue: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
  footnote: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 12,
  },
  exporting: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  exportTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
    marginTop: 16,
  },
  exportMeta: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  progressTrack: {
    height: 6,
    width: '100%',
    borderRadius: 3,
    backgroundColor: colors.line,
    overflow: 'hidden',
    marginTop: 22,
  },
  progressFill: {
    height: 6,
    borderRadius: 3,
  },
  progressLabel: {
    color: colors.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    marginTop: 8,
  },
  done: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  doneIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: 'rgba(70,215,196,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 18,
  },
  savedLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  saveHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 4,
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  saveActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
    alignSelf: 'stretch',
  },
  doneActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 24,
    alignSelf: 'stretch',
  },
});
