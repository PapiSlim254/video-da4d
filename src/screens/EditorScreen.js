import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { VideoPreview, VideoEngine, DEFAULT_ADJUSTMENTS, gradePayload, projectPayload } from '../lib/engine';
import { codecLabel, resolutionLabel, timecode } from '../lib/format';
import { logError, logInfo } from '../lib/logger';
import { colors, radii } from '../theme';
import Timeline from '../components/Timeline';
import Inspector from '../components/Inspector';
import ExportSheet from '../components/ExportSheet';
import { GradientButton, IconButton } from '../components/UI';

export default function EditorScreen({ video, luts, onClose, onRefreshLuts }) {
  const { width, height } = useWindowDimensions();
  const wide = width >= 900;
  // Landscape phone: there is no room for preview + timeline + inspector in a
  // column, so the inspector moves into a sheet and the timeline gets dense.
  const short = !wide && height < 520;
  // Phones: give the preview a fixed 16:9-ish height so the timeline and the
  // inspector both fit; otherwise the inspector covers the timeline rail.
  const narrowPreviewHeight = Math.round(Math.min(Math.max(width * 0.6, 200), 320));

  const [clips, setClips] = useState([{ start: 0, end: video.duration }]);
  const [selected, setSelected] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [adjustments, setAdjustments] = useState(DEFAULT_ADJUSTMENTS);
  const [activeLut, setActiveLut] = useState(null);
  const [lutIntensity, setLutIntensity] = useState(1);
  const [thumbs, setThumbs] = useState([]);
  const [notice, setNotice] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const previewRef = useRef(null);

  // Say it once, at import: HDR and spatial clips are edited and delivered as
  // SDR / 2D. Silently flattening them only shows up when the client sees the
  // final file.
  useEffect(() => {
    if (video.hdr && video.stereo) {
      setNotice('HDR 3D clip: exports are SDR, 2D');
    } else if (video.hdr) {
      setNotice('HDR clip: exports are SDR (Rec.709)');
    } else if (video.stereo) {
      setNotice('3D clip: exports are 2D');
    }
  }, [video.hdr, video.stereo]);

  const outputDuration = useMemo(
    () => clips.reduce((sum, clip) => sum + (clip.end - clip.start), 0),
    [clips]
  );

  const projectJson = useMemo(() => projectPayload(video.uri, clips), [video.uri, clips]);
  const gradeJson = useMemo(
    () => gradePayload(activeLut?.path, lutIntensity, adjustments),
    [activeLut, lutIntensity, adjustments]
  );

  useEffect(() => {
    let alive = true;
    // Roughly one frame every 5 s, capped, at 240 px so the rail stays sharp @3x.
    const count = Math.min(32, Math.max(10, Math.round(video.duration / 5)));
    VideoEngine.generateThumbnails(video.uri, count, 240)
      .then((list) => {
        if (alive) setThumbs(list);
      })
      .catch((error) => {
        if (alive) {
          logError('Thumbnails failed', error?.message || error);
          setNotice(error?.message || 'Could not read thumbnails');
        }
      });
    return () => {
      alive = false;
    };
  }, [video.uri, video.duration]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 3800);
    return () => clearTimeout(timer);
  }, [notice]);

  const seek = useCallback((time) => {
    setPlayhead(time);
    previewRef.current?.seek?.(time);
  }, []);

  const handleTimeUpdate = useCallback((event) => {
    const time = event?.nativeEvent?.time;
    if (Number.isFinite(time)) setPlayhead(time);
  }, []);

  const handlePlaybackState = useCallback((event) => {
    const value = event?.nativeEvent?.playing;
    if (typeof value === 'boolean') setPlaying(value);
  }, []);

  const showClipInfo = useCallback(() => {
    const lines = [
      `Codec: ${codecLabel(video.codec)}`,
      `Size: ${video.width}×${video.height}${video.rotation ? ` (${video.rotation}°)` : ''}`,
      `Frame rate: ${Math.round(video.fps || 0)} fps${video.highFrameRate ? ' (high frame rate)' : ''}`,
      `Depth: ${video.bitDepth || 8}-bit`,
      `Colour: ${video.hdr ? 'HDR' : 'SDR'}${video.transferFunction ? ` · ${video.transferFunction}` : ''}`,
      `Audio tracks: ${video.audioTracks ?? (video.hasAudio ? 1 : 0)}`,
      `Stereo: ${video.stereo ? 'yes' : 'no'}`,
      `Duration: ${Number(video.duration || 0).toFixed(1)} s`,
    ];
    Alert.alert('Clip details', lines.join('\n'));
  }, [video]);

  const splitAtPlayhead = useCallback(() => {
    // Native drops clips shorter than 0.1 s, so refuse a split that would
    // create one instead of silently losing a sliver.
    const margin = Math.max(0.1, 1 / (video.fps || 30));
    const index = clips.findIndex(
      (clip) => playhead > clip.start + margin && playhead < clip.end - margin
    );
    if (index < 0) {
      setNotice('Move the playhead inside a clip to split');
      return;
    }
    const clip = clips[index];
    const next = [...clips];
    next.splice(
      index,
      1,
      { start: clip.start, end: playhead },
      { start: playhead, end: clip.end }
    );
    setClips(next);
    setSelected(index + 1);
    logInfo('Split at', `${playhead.toFixed(2)}s`, `clip ${index + 1}`);
  }, [clips, playhead, video.fps]);

  const deleteSelected = useCallback(() => {
    if (clips.length <= 1) {
      setNotice('Keep at least one clip');
      return;
    }
    const next = clips.filter((_, index) => index !== selected);
    const nextSelected = Math.max(0, Math.min(selected, next.length - 1));
    setClips(next);
    setSelected(nextSelected);
    seek(next[nextSelected].start);
  }, [clips, seek, selected]);

  const resetCuts = useCallback(() => {
    setClips([{ start: 0, end: video.duration }]);
    setSelected(0);
    seek(0);
  }, [seek, video.duration]);

  const resetGrade = useCallback(() => {
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setActiveLut(null);
    setLutIntensity(1);
    setNotice('Grade reset');
  }, []);

  const changeAdjustment = useCallback((key, value) => {
    setAdjustments((current) => ({ ...current, [key]: value }));
  }, []);

  const importLut = useCallback(
    async (lut) => {
      await onRefreshLuts?.();
      setActiveLut(lut);
      setLutIntensity(1);
      setNotice(`Added ${lut.name}`);
    },
    [onRefreshLuts]
  );

  const removeLut = useCallback(
    async (lut) => {
      setActiveLut((current) => (current?.id === lut.id ? null : current));
      await onRefreshLuts?.();
    },
    [onRefreshLuts]
  );

  // Shared by the inline inspector (iPad, portrait phone) and the sheet
  // (landscape phone), so the two can never drift apart.
  const inspectorProps = {
    luts,
    activeLut,
    onSelectLut: (lut) => {
      setActiveLut(lut);
      setLutIntensity(1);
    },
    lutIntensity,
    onChangeIntensity: setLutIntensity,
    adjustments,
    onChangeAdjustment: changeAdjustment,
    onResetAdjustments: resetGrade,
    thumbs,
    onImportLut: importLut,
    onRemoveLut: removeLut,
  };

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <IconButton icon="chevron-back" size={20} onPress={onClose} />
          {wide ? (
            <>
              <View style={styles.wordmark}>
                <Text style={styles.wordmarkText}>VIDEO D4D</Text>
              </View>
              <View style={styles.topDivider} />
            </>
          ) : null}
          <Pressable
            style={styles.fileBlock}
            onLongPress={showClipInfo}
            delayLongPress={400}
          >
            <Text style={styles.fileName} numberOfLines={1}>
              {video.fileName || 'Untitled clip'}
            </Text>
            <Text style={styles.fileMeta} numberOfLines={1}>
              {resolutionLabel(video.width, video.height)} · {codecLabel(video.codec)}
              {video.fps ? ` · ${Math.round(video.fps)} fps` : ''}
            </Text>
          </Pressable>
        </View>
        <View style={styles.topRight}>
          {short ? (
            <IconButton icon="options-outline" size={18} onPress={() => setInspectorOpen(true)} />
          ) : null}
          <Pressable onPress={resetGrade} style={styles.resetButton} hitSlop={6}>
            <Ionicons name="refresh-outline" size={14} color={colors.muted} />
            <Text style={styles.resetLabel}>Reset</Text>
          </Pressable>
          <GradientButton
            label="Export"
            icon="arrow-up-outline"
            onPress={() => setExportOpen(true)}
            compact
          />
        </View>
      </View>

      <View style={[styles.body, wide ? styles.bodyWide : styles.bodyNarrow]}>
        <View
          style={wide ? styles.mainColumn : short ? styles.mainColumnFill : styles.mainColumnNarrow}
        >
          <View
            style={[
              styles.previewPane,
              short && styles.previewPaneShort,
              !wide && !short && { flex: 0, minHeight: 0, height: narrowPreviewHeight },
            ]}
          >
            <VideoPreview
              ref={previewRef}
              style={StyleSheet.absoluteFill}
              projectJson={projectJson}
              gradeJson={gradeJson}
              playing={playing}
              muted={muted}
              onTimeUpdate={handleTimeUpdate}
              onPlaybackState={handlePlaybackState}
              onError={(event) => setNotice(event?.nativeEvent?.message || 'Preview error')}
            />

            <View style={styles.badgeRow} pointerEvents="none">
              <View style={styles.badge}>
                <Text style={styles.badgeText}>
                  {resolutionLabel(video.width, video.height)}
                </Text>
              </View>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{codecLabel(video.codec)}</Text>
              </View>
              {video.hdr ? (
                <View style={[styles.badge, styles.badgeWarn]}>
                  <Ionicons name="sunny-outline" size={10} color={colors.teal} />
                  <Text style={[styles.badgeText, { color: colors.teal }]}>HDR→SDR</Text>
                </View>
              ) : null}
              {video.stereo ? (
                <View style={[styles.badge, styles.badgeWarn]}>
                  <Ionicons name="glasses-outline" size={10} color={colors.teal} />
                  <Text style={[styles.badgeText, { color: colors.teal }]}>3D→2D</Text>
                </View>
              ) : null}
              {activeLut ? (
                <View style={[styles.badge, styles.badgeLook]}>
                  <Ionicons name="color-palette" size={10} color={colors.accent} />
                  <Text style={[styles.badgeText, { color: colors.accent }]}>
                    {activeLut.name}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.transport}>
              <Pressable
                onPress={() => setMuted((value) => !value)}
                style={({ pressed }) => [styles.speaker, pressed && { opacity: 0.7 }]}
                hitSlop={8}
                accessibilityLabel={muted ? 'Unmute preview' : 'Mute preview'}
              >
                <Ionicons
                  name={muted || !video.hasAudio ? 'volume-mute' : 'volume-high'}
                  size={16}
                  color={video.hasAudio ? colors.text : colors.faint}
                />
              </Pressable>
              <Pressable
                onPress={() => setPlaying((value) => !value)}
                style={({ pressed }) => [styles.playButton, pressed && { opacity: 0.8 }]}
              >
                <Ionicons
                  name={playing ? 'pause' : 'play'}
                  size={20}
                  color="#140A02"
                  style={playing ? undefined : { marginLeft: 2 }}
                />
              </Pressable>
              <Text style={styles.timecode}>
                {timecode(playhead)} <Text style={styles.timecodeDim}>/ {timecode(outputDuration)}</Text>
              </Text>
            </View>
          </View>

          <Timeline
            duration={video.duration}
            fps={video.fps}
            clips={clips}
            thumbnails={thumbs}
            playhead={playhead}
            selectedIndex={selected}
            onScrub={seek}
            onSelect={setSelected}
            onChangeClips={setClips}
            onSplit={splitAtPlayhead}
            onDelete={deleteSelected}
            onReset={resetCuts}
            compact={!wide}
            dense={short}
          />
        </View>

        {short ? null : (
          <Inspector
            {...inspectorProps}
            style={wide ? styles.inspectorWide : styles.inspectorNarrow}
          />
        )}
      </View>

      {short ? (
        <Modal
          visible={inspectorOpen}
          transparent
          animationType="slide"
          onRequestClose={() => setInspectorOpen(false)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setInspectorOpen(false)}
            />
            <View style={styles.sheet}>
              <View style={styles.sheetHead}>
                <View style={styles.sheetHandle} />
                <Pressable onPress={() => setInspectorOpen(false)} hitSlop={10}>
                  <Ionicons name="close" size={20} color={colors.muted} />
                </Pressable>
              </View>
              <Inspector {...inspectorProps} style={styles.sheetInspector} />
            </View>
          </View>
        </Modal>
      ) : null}

      <ExportSheet
        visible={exportOpen}
        video={video}
        clips={clips}
        adjustments={adjustments}
        lut={activeLut}
        lutIntensity={lutIntensity}
        outputDuration={outputDuration}
        onExportStart={() => setPlaying(false)}
        onClose={() => setExportOpen(false)}
      />

      {notice ? (
        <View style={styles.toast} pointerEvents="none">
          <Text style={styles.toastText}>{notice}</Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  topBar: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  wordmark: {
    paddingHorizontal: 2,
  },
  wordmarkText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
  },
  topDivider: {
    width: 1,
    height: 22,
    backgroundColor: colors.line,
  },
  fileBlock: {
    flexShrink: 1,
  },
  fileName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    maxWidth: 320,
  },
  fileMeta: {
    color: colors.faint,
    fontSize: 10,
    marginTop: 1,
    letterSpacing: 0.2,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  resetLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '600',
  },
  body: {
    flex: 1,
  },
  bodyWide: {
    flexDirection: 'row',
  },
  bodyNarrow: {
    flexDirection: 'column',
  },
  mainColumn: {
    flex: 1,
  },
  mainColumnNarrow: {
    flexShrink: 0,
  },
  mainColumnFill: {
    flex: 1,
  },
  previewPane: {
    flex: 1,
    minHeight: 240,
    backgroundColor: '#000000',
    position: 'relative',
  },
  previewPaneShort: {
    flex: 1,
    minHeight: 0,
  },
  badgeRow: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    gap: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.sm,
    backgroundColor: 'rgba(6,8,10,0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)',
  },
  badgeLook: {
    borderColor: 'rgba(255,158,61,0.4)',
    backgroundColor: 'rgba(20,12,4,0.7)',
  },
  badgeWarn: {
    borderColor: 'rgba(70,215,196,0.35)',
    backgroundColor: 'rgba(8,26,24,0.7)',
  },
  badgeText: {
    color: '#DCE3EB',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  transport: {
    position: 'absolute',
    bottom: 14,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(8,10,13,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  playButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speaker: {
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  timecode: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    paddingRight: 6,
  },
  timecodeDim: {
    color: colors.faint,
    fontWeight: '500',
  },
  inspectorWide: {
    width: 356,
    borderLeftWidth: 1,
    borderLeftColor: colors.lineSoft,
  },
  inspectorNarrow: {
    flex: 1,
    minHeight: 220,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,4,6,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    height: '64%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineSoft,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
  },
  sheetInspector: {
    flex: 1,
  },
  toast: {
    position: 'absolute',
    bottom: 210,
    alignSelf: 'center',
    backgroundColor: 'rgba(20,24,30,0.95)',
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radii.pill,
  },
  toastText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
});
