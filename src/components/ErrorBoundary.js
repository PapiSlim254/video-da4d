import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii } from '../theme';
import { log } from '../lib/logger';

/**
 * Last line of defence: a JS exception in render would otherwise leave a blank
 * screen with no explanation. Shows what happened, offers a retry, and points
 * at the log file so a test build can tell us what broke.
 */
export default class ErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    log('BOUNDARY', error?.message || error, info?.componentStack || '');
  }

  retry = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={styles.root}>
        <View style={styles.card}>
          <View style={styles.icon}>
            <Ionicons name="alert-circle-outline" size={26} color={colors.danger} />
          </View>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.message} numberOfLines={6}>
            {error?.message || String(error)}
          </Text>
          <Text style={styles.hint}>
            Your last edit is not saved. To help us fix it, open the Files app →
            On My iPhone/iPad → Video D4D → Logs and send video-d4d.log.
          </Text>
          <Pressable onPress={this.retry} style={styles.button}>
            <Text style={styles.buttonLabel}>Try again</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    padding: 24,
    borderRadius: radii.xl,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.line,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,93,93,0.12)',
    marginBottom: 16,
  },
  title: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
  },
  message: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
  hint: {
    color: colors.faint,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 14,
  },
  button: {
    marginTop: 20,
    alignSelf: 'flex-start',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  buttonLabel: {
    color: '#1A0E02',
    fontSize: 13,
    fontWeight: '800',
  },
});
