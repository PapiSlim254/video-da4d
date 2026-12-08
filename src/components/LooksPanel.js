import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { colors, radii } from '../theme';
import { VideoEngine } from '../lib/engine';
import { isBuiltin } from '../lib/luts';
import { Divider, SectionLabel, SliderRow } from './UI';

const INTENSITY_CONTROL = {
  key: 'intensity',
  label: '',
  min: 0,
  max: 1,
  step: 0.01,
  neutral: 1,
  format: () => '',
};

/**
 * Renders a preview of every look from one mid-clip frame. Lives in the screen
 * (not the panel) so closing and reopening the Filters tab does not re-render
 * every LUT preview natively.
 */
export function useLookPreviews(luts, thumbs) {
  const [previews, setPreviews] = useState({});
  // A mid-clip frame is more representative than the very first one, which is
  // often a camera still finding its subject.
  const sourceImage = thumbs?.length ? thumbs[Math.floor(thumbs.length / 2)]?.uri : undefined;

  useEffect(() => {
    // Drop previews rendered from a previous frame so a stale one never shows.
    setPreviews({});
    if (!sourceImage || !luts?.length) return undefined;
    let alive = true;

    (async () => {
      for (const lut of luts) {
        if (!alive) return;
        try {
          const uri = await VideoEngine.renderLUTPreview(lut.path, sourceImage, 280);
          if (alive) setPreviews((current) => ({ ...current, [lut.id]: uri }));
        } catch (error) {
          // The source frame stays as the fallback, but don't fail silently:
          // identical look cards are otherwise impossible to diagnose.
          console.warn(`LUT preview failed for ${lut.name}:`, error?.message || error);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [luts, sourceImage]);

  return { previews, sourceImage };
}

function LookCard({ lut, sourceImage, preview, active, onPress, onLongPress }) {
  const uri = preview || sourceImage;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={450}
      style={[styles.lookCard, active && styles.lookCardActive]}
      accessibilityRole="button"
      accessibilityLabel={`Look: ${lut?.name || 'None'}`}
      accessibilityState={{ selected: active }}
    >
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : (
        <LinearGradient colors={['#1B222B', '#101419']} style={StyleSheet.absoluteFill} />
      )}
      <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.82)']} style={styles.lookShade} />
      <Text style={styles.lookName} numberOfLines={1}>
        {lut?.name || 'None'}
      </Text>
      {active ? (
        <View style={styles.lookCheck}>
          <Ionicons name="checkmark" size={11} color={colors.onAccent} />
        </View>
      ) : null}
    </Pressable>
  );
}

/** The LOOKS grid (Filters tab): None + every LUT, import, remove, intensity. */
export default function LooksPanel({
  luts,
  activeLut,
  onSelectLut,
  lutIntensity,
  onChangeIntensity,
  previews,
  sourceImage,
  onImportLut,
  onRemoveLut,
}) {
  const [importing, setImporting] = useState(false);

  const importLook = async () => {
    setImporting(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const file = result.assets?.[0];
      if (!file?.uri) return;
      const name = file.name ? file.name.replace(/\.[^.]+$/, '') : 'Imported look';
      const imported = await VideoEngine.importLUT(file.uri, name);
      await onImportLut(imported);
    } catch (error) {
      Alert.alert('Could not import LUT', error?.message || String(error));
    } finally {
      setImporting(false);
    }
  };

  const confirmRemove = (lut) => {
    if (!lut || isBuiltin(lut)) return;
    Alert.alert('Remove look?', `"${lut.name}" will be deleted from this device.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await VideoEngine.removeLUT(lut.id);
            await onRemoveLut(lut);
          } catch (error) {
            Alert.alert('Could not remove look', error?.message || String(error));
          }
        },
      },
    ]);
  };

  return (
    <View>
      <SectionLabel
        right={
          <Pressable
            onPress={importLook}
            hitSlop={12}
            style={styles.importRow}
            accessibilityRole="button"
            accessibilityLabel="Import .cube look"
          >
            {importing ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="add-circle-outline" size={14} color={colors.accent} />
            )}
            <Text style={styles.importLabel}>Import .cube</Text>
          </Pressable>
        }
      >
        Film looks
      </SectionLabel>

      <View style={styles.grid}>
        <LookCard
          lut={null}
          sourceImage={sourceImage}
          active={!activeLut}
          onPress={() => onSelectLut(null)}
        />
        {luts.map((lut) => (
          <LookCard
            key={lut.id}
            lut={lut}
            sourceImage={sourceImage}
            preview={previews[lut.id]}
            active={activeLut?.id === lut.id}
            onPress={() => onSelectLut(lut)}
            onLongPress={() => confirmRemove(lut)}
          />
        ))}
      </View>

      {activeLut ? (
        <View style={styles.intensity}>
          <View style={styles.intensityHead}>
            <Text style={styles.intensityLabel}>Intensity</Text>
            <Text style={styles.intensityValue}>{Math.round(lutIntensity * 100)}%</Text>
          </View>
          <SliderRow
            control={INTENSITY_CONTROL}
            value={lutIntensity}
            onChange={onChangeIntensity}
            onReset={() => onChangeIntensity(1)}
          />
        </View>
      ) : (
        <Text style={styles.tip}>
          Pick a look to see it live on the video. Long-press an imported look to remove it.
        </Text>
      )}

      <Divider />
      <Text style={styles.tip}>
        .cube 3D LUTs work best — Resolve, Photoshop and most camera LUTs export this format.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  importRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
  },
  importLabel: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 8,
  },
  lookCard: {
    width: '47.5%',
    aspectRatio: 1.55,
    borderRadius: radii.md,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.surface3,
    justifyContent: 'flex-end',
    marginBottom: 4,
  },
  lookCardActive: {
    borderColor: colors.accent,
  },
  lookShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '55%',
  },
  lookName: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingBottom: 7,
  },
  lookCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  intensity: {
    marginTop: 12,
  },
  intensityHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  intensityLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  intensityValue: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tip: {
    color: colors.faint,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 10,
  },
});
