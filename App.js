import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StatusBar, StyleSheet, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { colors } from './src/theme';
import { VideoEngine } from './src/lib/engine';
import { ensureBuiltinLUTs } from './src/lib/luts';
import { installGlobalErrorHandlers, logError, logInfo } from './src/lib/logger';
import ImportScreen from './src/screens/ImportScreen';
import EditorScreen from './src/screens/EditorScreen';
import ErrorBoundary from './src/components/ErrorBoundary';

// Install before anything renders so a crash during boot is still recorded.
installGlobalErrorHandlers();

export default function App() {
  const [luts, setLuts] = useState([]);
  const [lutsReady, setLutsReady] = useState(false);
  const [bootError, setBootError] = useState(null);
  const [video, setVideo] = useState(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Housekeeping: drop exports, previews and thumbnails older than 3 days.
    VideoEngine.cleanupCaches?.().catch(() => {});
    ensureBuiltinLUTs()
      .then((list) => {
        if (cancelled) return;
        setLuts(list);
        setLutsReady(true);
        logInfo('Boot: LUT library ready', `${list.length} looks`);
      })
      .catch((error) => {
        if (cancelled) return;
        logError('Boot: LUT setup failed', error?.message || error);
        setBootError(error?.message || String(error));
        setLutsReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshLuts = useCallback(async () => {
    try {
      const list = await VideoEngine.listLUTs();
      setLuts(list);
      return list;
    } catch (error) {
      console.warn('Could not list LUTs', error);
      return luts;
    }
  }, [luts]);

  const importVideo = useCallback(async () => {
    if (importing) return;
    setImporting(true);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Photo access needed',
          'Allow access to your photo library so you can pick a video to edit.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsMultipleSelection: false,
        quality: 1,
        videoQuality: ImagePicker.UIImagePickerControllerQualityType.High,
        exif: false,
      });

      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      const info = await VideoEngine.probe(asset.uri);
      logInfo(
        'Import',
        `${info.width}x${info.height}`,
        `${info.bitDepth || 8}-bit`,
        info.codec,
        info.hdr ? 'HDR' : 'SDR',
        info.stereo ? 'stereo' : 'mono',
        `${Math.round(info.duration * 10) / 10}s`,
        `${Math.round((info.fileSize || 0) / 1024 / 1024)}MB`
      );
      setVideo({
        ...info,
        uri: asset.uri,
        fileName: asset.fileName || info.fileName || 'Untitled clip',
      });
    } catch (error) {
      logError('Import failed', error?.message || error);
      Alert.alert('Could not open video', error?.message || String(error));
    } finally {
      setImporting(false);
    }
  }, [importing]);

  return (
    <ErrorBoundary>
      <View style={styles.root}>
        <StatusBar barStyle="light-content" />
        {video ? (
          <EditorScreen
            key={video.uri}
            video={video}
            luts={luts}
            onClose={() => setVideo(null)}
            onRefreshLuts={refreshLuts}
          />
        ) : (
          <ImportScreen
            onImport={importVideo}
            importing={importing}
            lutsReady={lutsReady}
            lutCount={luts.length}
            error={bootError}
          />
        )}
      </View>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});
