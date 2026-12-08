import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, SafeAreaView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { VideoPreview, VideoEngine, DEFAULT_ADJUSTMENTS, gradePayload, projectPayload } from '../lib/engine';
import { codecLabel } from '../lib/format';
import { logError, logInfo } from '../lib/logger';
import { colors, radii } from '../theme';
import ExportSheet from '../components/ExportSheet';
import {
  EditorZone,
  PreviewInfoStrip,
  TopBar,
  TransportRow,
} from '../components/EditorChrome';
import ToolPanel from '../components/ToolPanel';
import ToolTabs, { notInBuild } from '../components/ToolTabs';
import { useLookPreviews } from '../components/LooksPanel';

export default function EditorScreen({ video, luts, onClose, onRefreshLuts }) {
  const { width, height } = useWindowDimensions();
  const wide = width >= 900;
  // Landscape phone: there is no room for preview + timeline + tools in a
  // column, so the tools move into a right-hand column and the strip gets dense.
  const short = !wide && height < 520;
  // iPad and landscape phone keep the side-by-side arrangement (preview left,
  // tools right); portrait phone gets the one-column editor layout.
  const sideBySide = wide || short;
  const sideWidth = wide ? 356 : Math.round(Math.min(340, Math.max(280, width * 0.4)));
  // Portrait tool sheet never takes more than ~38 % of the screen, so the
  // preview and the strip always stay on screen.
  const panelMaxHeight = Math.round(height * 0.38);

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
  // Which tool panel is open (null = none). Starts on Filters where there is
  // a permanent tools column, so the looks are one glance away like before.
  const [activeTab, setActiveTab] = useState(sideBySide ? 'filters' : null);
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
      `File: ${video.fileName || 'Untitled clip'}`,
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

  const toggleMute = useCallback(() => setMuted((value) => !value), []);
  const togglePlay = useCallback(() => setPlaying((value) => !value), []);
  const openExport = useCallback(() => setExportOpen(true), []);
  const closePanel = useCallback(() => setActiveTab(null), []);
  // There is no multi-clip import path in this build (the project is one
  // source file with cut ranges), so the strip's `+` is disabled and says so.
  const addClips = useCallback(() => setNotice(notInBuild('Adding clips')), []);

  const { previews, sourceImage } = useLookPreviews(luts, thumbs);

  // Everything the tool panel renders, shared by the portrait sheet and the
  // landscape column so the two can never drift apart.
  const panelProps = {
    onNotice: setNotice,
    onClose: closePanel,
    edit: {
      clips,
      outputDuration,
      onSplit: splitAtPlayhead,
      onDelete: deleteSelected,
      onResetCuts: resetCuts,
      onResetGrade: resetGrade,
    },
    audio: {
      muted,
      hasAudio: !!video.hasAudio,
      audioTracks: video.audioTracks ?? (video.hasAudio ? 1 : 0),
      onToggleMute: toggleMute,
    },
    looks: {
      luts,
      activeLut,
      onSelectLut: (lut) => {
        setActiveLut(lut);
        setLutIntensity(1);
      },
      lutIntensity,
      onChangeIntensity: setLutIntensity,
      previews,
      sourceImage,
      onImportLut: importLut,
      onRemoveLut: removeLut,
    },
    adjust: {
      adjustments,
      onChangeAdjustment: changeAdjustment,
      onResetAdjustments: resetGrade,
    },
  };

  const tabs = (
    <ToolTabs activeTab={activeTab} onChange={setActiveTab} onDisabled={setNotice} />
  );

  return (
    <SafeAreaView style={styles.root}>
      <TopBar onClose={onClose} onExport={openExport} compact={short} />

      <View style={[styles.body, sideBySide && styles.bodySide]}>
        <View style={styles.mainColumn}>
          <View style={[styles.previewPane, short && styles.previewPaneShort]}>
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
            <PreviewInfoStrip video={video} activeLut={activeLut} onShowDetails={showClipInfo} />
            {notice ? (
              <View style={styles.toast} pointerEvents="none">
                <Text style={styles.toastText}>{notice}</Text>
              </View>
            ) : null}
          </View>

          <TransportRow
            playing={playing}
            onTogglePlay={togglePlay}
            muted={muted}
            hasAudio={!!video.hasAudio}
            onToggleMute={toggleMute}
            onNotice={setNotice}
            compact={short}
          />

          <EditorZone
            video={video}
            clips={clips}
            thumbs={thumbs}
            playhead={playhead}
            outputDuration={outputDuration}
            selected={selected}
            onScrub={seek}
            onSelect={setSelected}
            onChangeClips={setClips}
            onAddClips={addClips}
            muted={muted}
            onToggleMute={toggleMute}
            onNotice={setNotice}
            dense={short}
            // Lanes need vertical room: hidden on landscape phones and while a
            // portrait tool sheet is open.
            showTracks={wide || (!short && !activeTab)}
          />
        </View>

        {sideBySide ? (
          <View style={[styles.sideColumn, { width: sideWidth }]}>
            <ToolPanel tab={activeTab} embedded {...panelProps} />
            {tabs}
          </View>
        ) : null}
      </View>

      {sideBySide ? null : (
        <>
          {activeTab ? (
            <ToolPanel tab={activeTab} maxHeight={panelMaxHeight} {...panelProps} />
          ) : null}
          {tabs}
        </>
      )}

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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  body: {
    flex: 1,
    flexDirection: 'column',
  },
  bodySide: {
    flexDirection: 'row',
  },
  mainColumn: {
    flex: 1,
  },
  previewPane: {
    // Takes whatever the transport and editor zone leave; the native player
    // letterboxes (aspect-fit), so the picture keeps its aspect ratio.
    flex: 1,
    minHeight: 120,
    backgroundColor: colors.black,
    overflow: 'hidden',
  },
  previewPaneShort: {
    minHeight: 0,
  },
  sideColumn: {
    borderLeftWidth: 1,
    borderLeftColor: colors.lineSoft,
    backgroundColor: colors.surface,
  },
  toast: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    maxWidth: '90%',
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
    textAlign: 'center',
  },
});
