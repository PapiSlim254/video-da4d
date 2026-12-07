import React from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { GradientButton } from '../components/UI';
import { colors } from '../theme';

function Feature({ icon, label }) {
  return (
    <View style={styles.feature}>
      <Ionicons name={icon} size={15} color={colors.teal} />
      <Text style={styles.featureLabel}>{label}</Text>
    </View>
  );
}

export default function ImportScreen({ onImport, importing, lutsReady, lutCount, error }) {
  const { width, height } = useWindowDimensions();
  const compact = height < 640;
  const cardWidth = Math.min(560, width - 48);

  return (
    <SafeAreaView style={styles.root}>
      <LinearGradient
        colors={['#151A21', colors.bg, colors.bg]}
        locations={[0, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.blob, styles.blobWarm]} />
      <View style={[styles.blob, styles.blobCool]} />

      <View style={styles.brandRow}>
        <View style={styles.brandLeft}>
          <View style={styles.brandMark}>
            <Ionicons name="film-outline" size={16} color={colors.accent} />
          </View>
          <Text style={styles.brandName}>VIDEO D4D</Text>
        </View>
        <Text style={styles.version}>v1.0 · on-device</Text>
      </View>

      <View style={styles.center}>
        <View style={[styles.card, { width: cardWidth }, compact && styles.cardCompact]}>
          <View style={styles.badge}>
            <Ionicons name="color-filter-outline" size={30} color={colors.accent} />
          </View>
          <Text style={[styles.title, compact && { fontSize: 34 }]}>
            Grade. Cut.{'\n'}
            <Text style={{ color: colors.accent }}>Deliver.</Text>
          </Text>
          <Text style={styles.subtitle}>
            Cinematic LUTs, pro colour adjustments and frame-accurate trims — for any
            video on your device.
          </Text>

          <GradientButton
            label={importing ? 'Opening library…' : 'Import video'}
            icon={importing ? undefined : 'add'}
            onPress={onImport}
            disabled={importing}
            style={{ marginTop: 30, alignSelf: 'stretch' }}
          />
          {importing ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: 14 }} />
          ) : (
            <Text style={styles.helper}>
              {lutsReady
                ? `${lutCount} looks installed · H.264, HEVC & ProRes · .cube import`
                : 'Preparing looks…'}
            </Text>
          )}
        </View>
      </View>

      <View style={styles.footer}>
        <Feature icon="color-palette-outline" label="Film looks" />
        <Feature icon="options-outline" label="Live grade" />
        <Feature icon="cut-outline" label="Trim & cut" />
        <Feature icon="cloud-download-outline" label="4K export" />
      </View>
      {error ? <Text style={styles.error}>Look setup: {error}</Text> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  blob: {
    position: 'absolute',
    width: 520,
    height: 520,
    borderRadius: 260,
    opacity: 0.12,
  },
  blobWarm: {
    backgroundColor: colors.accentDeep,
    top: -220,
    left: -160,
  },
  blobCool: {
    backgroundColor: colors.teal,
    bottom: -260,
    right: -180,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    paddingTop: 10,
  },
  brandLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandMark: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface3,
    borderWidth: 1,
    borderColor: colors.line,
  },
  brandName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2.4,
  },
  version: {
    color: colors.faint,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    alignItems: 'center',
    paddingHorizontal: 36,
    paddingVertical: 40,
    borderRadius: 28,
    backgroundColor: 'rgba(20,24,30,0.86)',
    borderWidth: 1,
    borderColor: colors.line,
  },
  cardCompact: {
    paddingVertical: 26,
  },
  badge: {
    width: 68,
    height: 68,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,158,61,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,158,61,0.28)',
    marginBottom: 24,
  },
  title: {
    color: colors.text,
    fontSize: 46,
    lineHeight: 50,
    fontWeight: '800',
    letterSpacing: -1.2,
    textAlign: 'center',
  },
  subtitle: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 16,
    maxWidth: 420,
  },
  helper: {
    color: colors.faint,
    fontSize: 11,
    letterSpacing: 0.4,
    marginTop: 16,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 22,
    paddingBottom: 26,
  },
  feature: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  featureLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  error: {
    color: colors.danger,
    fontSize: 11,
    textAlign: 'center',
    paddingBottom: 12,
  },
});
