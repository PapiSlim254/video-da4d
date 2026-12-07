import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { VideoPreview, VideoEngine, DEFAULT_ADJUSTMENTS, gradePayload, projectPayload } from '../lib/engine';
import { codecLabel, duration as formatDuration, resolutionLabel, timecode } from '../lib/format';
import { colors, radii } from '../theme';
import Timeline from '../components/Timeline';
import Inspector from '../components/Inspector';
import ExportSheet from '../components/ExportSheet';
import { GhostButton, GradientButton, IconButton } from '../components/UI';

export default function EditorScreen({ video, luts, onClose, onRefreshLuts }) {
  const { width } = useWindowDimensions();
  const wide = width >= 900;

  const [clips, setClips] = useState([{ start: 0, end: video.duration }]);
  const [selected, setSelected] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [adjustments, setAdjustments] = useState(DEFAULT_ADJUSTMENTS);
  const [activeLut, setActiveLut] = useState(null);
  const [lutIntensity, setLutIntensity] = useState(1);
  const [thumbs, setThumbs] = useState([]);
  const [notice, setNotice] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const previewRef = useRef(null);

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
    VideoEngine.generateThumbnails(video.uri, 14, 180)
      .then((list) => {
        if (alive) setThumbs(list);
      })
      .catch((error) => {
        if (alive) setNotice(error?.message || 'Could not read thumbnails');
      });
    return () => {
      alive = false;
    };
  }, [video.uri]);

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

  const splitAtPlayhead = useCallback(() => {
    const index = clips.findIndex(
      (clip) => playhead > clip.start + 0.08 && playhead < clip.end - 0.08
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
  }, [clips, playhead]);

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

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <IconButton icon="chevron-back" size={20} onPress={onClose} />
          <View style={styles.wordmark}>
            <Text style={styles.wordmarkText}>VIDEO D4D</Text>
          </View>
          <View style={styles.topDivider} />
          <View style={styles.fileBlock}>
            <Text style={styles.fileName} numberOfLines={1}>
              {video.fileName || 'Untitled clip'}
            </Text>
            <Text style={styles.fileMeta} numberOfLines={1}>
              {resolutionLabel(video.width, video.height)} · {codecLabel(video.codec)}
              {video.fps ? ` · ${Math.round(video.fps)} fps` : ''}
            </Text>
          </View>
        </View>
        <View style={styles.topRight}>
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
        <View style={styles.mainColumn}>
          <View style={styles.previewPane}>
            <VideoPreview
              ref={previewRef}
              style={StyleSheet.absoluteFill}
              projectJson={projectJson}
              gradeJson={gradeJson}
              playing={playing}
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
          />
        </View>

        <Inspector
          style={wide ? styles.inspectorWide : styles.inspectorNarrow}
          luts={luts}
          activeLut={activeLut}
          onSelectLut={(lut) => {
            setActiveLut(lut);
            setLutIntensity(1);
          }}
          lutIntensity={lutIntensity}
          onChangeIntensity={setLutIntensity}
          adjustments={adjustments}
          onChangeAdjustment={changeAdjustment}
          onResetAdjustments={resetGrade}
          thumbs={thumbs}
          onImportLut={importLut}
          onRemoveLut={removeLut}
        />
      </View>

      <ExportSheet
        visible={exportOpen}
        video={video}
        clips={clips}
        adjustments={adjustments}
        lut={activeLut}
        lutIntensity={lutIntensity}
        outputDuration={outputDuration}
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
  previewPane: {
    flex: 1,
    minHeight: 240,
    backgroundColor: '#000000',
    position: 'relative',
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
    height: 380,
    borderTopWidth: 1,
    borderTopColor: colors.lineSoft,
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
