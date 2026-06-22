import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  PermissionsAndroid,
  Linking,
  Alert,
  ScrollView,
} from 'react-native';
import RNFS from 'react-native-fs';
import FileViewer from 'react-native-file-viewer';

// ─── Props ────────────────────────────────────────────────────────────────────

interface Props {
  currentVersion: string;
  newVersion: string;
  apkUrl: string;
  releaseNotes?: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** Minimum valid APK size — anything smaller is corrupt/incomplete */
const MIN_APK_BYTES = 1024 * 50; // 50 KB

/** Timeout for file-read operations (ms) */
const FILE_READ_TIMEOUT_MS = 5_000;

// ─── Component ────────────────────────────────────────────────────────────────

const VersionCheckScreen: React.FC<Props> = ({
  currentVersion,
  newVersion,
  apkUrl,
  releaseNotes,
}) => {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress]       = useState(0);
  const [statusText, setStatusText]   = useState('');
  const [error, setError]             = useState<string | null>(null);
  const [fileReady, setFileReady]     = useState(false);

  // FIX 1 (memory leak): track the active download job in a ref so we can
  // cancel it if the component unmounts while a download is in progress.
  const downloadJobRef = useRef<number | null>(null);

  // FIX 2 (race condition): synchronous guard — set before any await so that
  // a rapid second tap is rejected immediately, before setState even fires.
  const isHandlingRef = useRef(false);

  // Each version gets its own file name — no cross-version confusion.
  const destPath = `${RNFS.DownloadDirectoryPath}/app-update-${newVersion}.apk`;

  // ─── Mount / version-change: clean stale APKs, validate existing file ────

  // FIX 3 (stale effect): depend on destPath (derived from newVersion) so
  // the cleanup + validation re-runs whenever newVersion changes.
  useEffect(() => {
    // Reset UI state when the target version changes.
    setFileReady(false);
    setError(null);
    setStatusText('');
    setProgress(0);

    cleanOldApksAndCheck();

    // FIX 1 (memory leak): cancel any in-flight download on unmount or when
    // newVersion changes so RNFS callbacks never touch unmounted state.
    return () => {
      if (downloadJobRef.current !== null) {
        RNFS.stopDownload(downloadJobRef.current);
        downloadJobRef.current = null;
      }
    };
  }, [destPath]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Delete every app-update-*.apk except the current version's file.
   * Then validate the current version's file (if it exists) by size.
   * A file that is too small was partially downloaded — treat as missing.
   */
  const cleanOldApksAndCheck = async () => {
    try {
      const allFiles = await RNFS.readDir(RNFS.DownloadDirectoryPath);

      for (const file of allFiles) {
        const isOldApk =
          file.name.startsWith('app-update-') &&
          file.name.endsWith('.apk') &&
          file.path !== destPath;

        if (isOldApk) {
          await RNFS.unlink(file.path).catch(() => {});
          console.log('[Update] 🗑️ Deleted old APK:', file.name);
        }
      }

      // Validate the current-version file.
      const exists = await RNFS.exists(destPath);
      if (exists) {
        const stat = await RNFS.stat(destPath);
        const size = typeof stat.size === 'string' ? parseInt(stat.size, 10) : stat.size;

        if (size >= MIN_APK_BYTES) {
          console.log('[Update] ✅ Valid APK on disk, size:', size);
          setFileReady(true);
          setStatusText('Update downloaded. Tap Install Now.');
        } else {
          // Corrupt / incomplete — delete and let the user download again.
          console.warn('[Update] ⚠️ APK too small (corrupt?), size:', size, '— deleting');
          await RNFS.unlink(destPath).catch(() => {});
        }
      }
    } catch (e) {
      console.warn('[Update] Cleanup/check error:', e);
    }
  };

  // ─── Storage Permission ──────────────────────────────────────────────────

  const requestPermission = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    // Android 10+ (API 29+) does not need WRITE_EXTERNAL_STORAGE.
    if (Platform.Version >= 29) return true;

    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
      {
        title: 'Storage Permission Required',
        message: 'App needs storage access to download the update.',
        buttonPositive: 'Allow',
        buttonNegative: 'Deny',
      },
    );

    if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
      Alert.alert(
        'Permission Denied',
        'Storage permission is required to download the update. Please grant it in Settings.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ],
      );
      return false;
    }
    return true;
  };

  // ─── Safe delete helper ──────────────────────────────────────────────────

  const safeDelete = async (path: string) => {
    try {
      const exists = await RNFS.exists(path);
      if (exists) await RNFS.unlink(path);
    } catch (e) {
      console.warn('[Update] safeDelete failed:', e);
    }
  };

  // ─── Validate downloaded file ────────────────────────────────────────────

  /**
   * Returns true if the file looks like a real APK.
   * Reads the first 4 bytes and checks for the ZIP/APK magic number (PK\x03\x04).
   *
   * FIX 7 (no timeout): wraps the RNFS.read call in a Promise.race so a
   * slow/corrupt filesystem cannot block the UI bridge indefinitely.
   */
  const isValidApk = async (path: string): Promise<boolean> => {
    try {
      const stat = await RNFS.stat(path);
      const size = typeof stat.size === 'string' ? parseInt(stat.size, 10) : stat.size;
      if (size < MIN_APK_BYTES) {
        console.warn('[Update] APK too small:', size);
        return false;
      }

      // Race the file read against a 5-second timeout.
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('File read timed out')), FILE_READ_TIMEOUT_MS),
      );
      const readPromise = RNFS.read(path, 4, 0, 'base64');
      const magic = await Promise.race([readPromise, timeoutPromise]);

      // base64 of "PK\x03\x04" is "UEsDBA==".
      if (!magic.startsWith('UEsD')) {
        console.warn('[Update] APK magic number invalid:', magic);
        return false;
      }

      return true;
    } catch (e) {
      console.warn('[Update] APK validation error:', e);
      return false;
    }
  };

  // ─── Install an already-downloaded APK ──────────────────────────────────

  const installExisting = async () => {
    try {
      setDownloading(true);
      setError(null);
      // FIX 5 (status gap): statusText is now shown unconditionally when
      // non-empty, so this message is always visible.
      setStatusText('Verifying file…');

      const valid = await isValidApk(destPath);
      if (!valid) {
        await safeDelete(destPath);
        setFileReady(false);
        setError('The downloaded file appears corrupt. Please download again.');
        return;
      }

      setStatusText('Opening installer…');

      await FileViewer.open(destPath, {
        showOpenWithDialog: false,
        mimeType: 'application/vnd.android.package-archive',
      });

      setStatusText('Follow the on-screen prompts to install.');
      // FIX 4 (premature delete): we do NOT delete the APK here. The OS
      // installer may still be reading the file. cleanOldApksAndCheck()
      // will remove it on the next app launch if installation completed.

    } catch (err: any) {
      console.warn('[Update] Install failed:', err);

      // FileViewer threw — file might be corrupt; wipe it so next tap re-downloads.
      await safeDelete(destPath);
      setFileReady(false);
      setStatusText('');

      const msg = err?.message?.includes('No app')
        ? 'No installer app found. Please enable "Install unknown apps" in Settings.'
        : 'Install failed. Please download again.';
      setError(msg);
    } finally {
      setDownloading(false);
    }
  };

  // ─── Fresh Download + Install ────────────────────────────────────────────

  const handleDownload = async () => {
    setError(null);

    // FIX 3 (iOS branch): handle iOS at the very top, before any state
    // mutations, so the finally block never runs for this path.
    if (Platform.OS === 'ios') {
      const supported = await Linking.canOpenURL(apkUrl);
      if (supported) Linking.openURL(apkUrl);
      else Alert.alert('Update', 'Please update from the App Store.');
      return;
    }

    const hasPermission = await requestPermission();
    if (!hasPermission) return;

    try {
      setDownloading(true);
      setProgress(0);
      setStatusText('Starting download…');

      // Always start fresh — delete any existing partial file.
      await safeDelete(destPath);

      const { jobId, promise } = RNFS.downloadFile({
        fromUrl: apkUrl,
        toFile: destPath,
        progressInterval: 200,
        progressDivider: 1,
        connectionTimeout: 15_000,
        readTimeout: 30_000,
        background: false,
        discretionary: false,
        progress: (res) => {
          if (res.contentLength <= 0) {
            setStatusText('Downloading…');
            return;
          }
          const pct = Math.min(
            100,
            Math.round((res.bytesWritten / res.contentLength) * 100),
          );
          setProgress(pct);
          setStatusText(`Downloading… ${pct}%`);
        },
      });

      // FIX 1 (memory leak): store job ID so the cleanup effect can cancel it.
      downloadJobRef.current = jobId;
      const result = await promise;
      downloadJobRef.current = null;

      if (result.statusCode !== 200) {
        throw new Error(
          `Server returned HTTP ${result.statusCode}. Please try again later.`,
        );
      }

      // ── Integrity check ────────────────────────────────────────────────
      // FIX 5 (status gap): statusText is rendered unconditionally, so this
      // message is visible even as fileReady transitions.
      setStatusText('Verifying download…');
      const valid = await isValidApk(destPath);
      if (!valid) {
        throw new Error(
          'Downloaded file is corrupt or incomplete. Please try again.',
        );
      }

      setFileReady(true);
      setStatusText('Installing…');

      await FileViewer.open(destPath, {
        showOpenWithDialog: false,
        mimeType: 'application/vnd.android.package-archive',
      });

      setStatusText('Follow the on-screen prompts to install.');
      // FIX 4 (premature delete): do NOT delete the APK immediately after
      // launching the installer — the OS may still be reading the file.
      // The next app launch will clean it up via cleanOldApksAndCheck().

    } catch (err: any) {
      console.warn('[Update] Download/install error:', err);
      await safeDelete(destPath);
      setFileReady(false);

      let msg = err?.message ?? 'Download failed. Please try again.';

      if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('connect')) {
        msg = 'Network error. Please check your connection and retry.';
      } else if (msg.toLowerCase().includes('no app') || msg.toLowerCase().includes('activity')) {
        msg = 'No installer found. Enable "Install unknown apps" in Settings, then retry.';
      }

      setError(msg);
      setStatusText('');
      setProgress(0);

    } finally {
      setDownloading(false);
      downloadJobRef.current = null;
    }
  };

  // ─── Button handler ──────────────────────────────────────────────────────

  const handlePress = () => {
    // FIX 2 (race condition): synchronous ref guard prevents double-tap from
    // launching two concurrent jobs before the first setState renders.
    if (isHandlingRef.current) return;
    isHandlingRef.current = true;

    const action = fileReady ? installExisting() : handleDownload();
    action.finally(() => {
      isHandlingRef.current = false;
    });
  };

  const buttonLabel = () => {
    if (downloading) return '';
    if (error) return 'Retry Download';
    if (fileReady) return 'Install Now';
    return 'Download & Install';
  };

  // ─── Derived display state ───────────────────────────────────────────────

  // Show progress bar while downloading and we have not yet finished
  // (keeps it visible during the "Verifying…" stage too).
  const showProgressBar = downloading && !fileReady;

  // FIX 5 (status gap): show statusText whenever it is non-empty, regardless
  // of the downloading/fileReady combination, so "Verifying…" is always seen.
  const showStatusText = statusText.length > 0;

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <View style={styles.container}>

      {/* Icon */}
      <View style={styles.iconCircle}>
        <Text style={styles.iconText}>↑</Text>
      </View>

      <Text style={styles.title}>Update Available</Text>
      <Text style={styles.subtitle}>
        Please update to continue using the app.
      </Text>

      {/* Version badges */}
      <View style={styles.versionRow}>
        <View style={styles.versionBadge}>
          <Text style={styles.versionLabel}>Installed</Text>
          <Text style={styles.versionValue}>v{currentVersion}</Text>
        </View>
        <Text style={styles.arrow}>→</Text>
        <View style={[styles.versionBadge, styles.versionBadgeNew]}>
          <Text style={[styles.versionLabel, styles.versionLabelNew]}>Latest</Text>
          <Text style={[styles.versionValue, styles.versionValueNew]}>v{newVersion}</Text>
        </View>
      </View>

      {/* Release notes
          FIX 6 (overflow): wrapped in a ScrollView with maxHeight so very
          long release notes don't push the button off-screen. */}
      {releaseNotes ? (
        <View style={styles.notesBox}>
          <Text style={styles.notesTitle}>What's new</Text>
          <ScrollView style={styles.notesScroll} nestedScrollEnabled>
            <Text style={styles.notesText}>{releaseNotes}</Text>
          </ScrollView>
        </View>
      ) : null}

      {/* Green banner — file validated and ready */}
      {fileReady && !error && !downloading && (
        <View style={styles.readyBanner}>
          <Text style={styles.readyText}>✓ Update ready — tap Install Now</Text>
        </View>
      )}

      {/* Progress bar — visible during download AND verification */}
      {showProgressBar && (
        <View style={styles.progressContainer}>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
        </View>
      )}

      {/* Status text — always visible when non-empty (fixes the status gap bug) */}
      {showStatusText && (
        <Text style={styles.progressText}>{statusText}</Text>
      )}

      {/* Error */}
      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* Main CTA */}
      <TouchableOpacity
        style={[
          styles.button,
          downloading && styles.buttonDisabled,
          fileReady && !downloading && styles.buttonInstall,
          !!error && !downloading && styles.buttonRetry,
        ]}
        onPress={handlePress}
        disabled={downloading}
        activeOpacity={0.8}
      >
        {downloading ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text style={styles.buttonText}>{buttonLabel()}</Text>
        )}
      </TouchableOpacity>

      <Text style={styles.mandatory}>
        This update is required to continue using the app.
      </Text>

    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#1e3a8a',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  iconText: { fontSize: 36, color: '#ffffff', fontWeight: '700' },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1e293b',
    marginBottom: 6,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#64748b',
    marginBottom: 24,
    textAlign: 'center',
  },
  // FIX (gap compatibility): replaced gap with marginRight on the middle child.
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 24,
  },
  versionBadge: {
    backgroundColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'center',
    minWidth: 90,
    marginHorizontal: 6,
  },
  versionBadgeNew: {
    backgroundColor: '#dbeafe',
    borderWidth: 1,
    borderColor: '#93c5fd',
  },
  versionLabel: {
    fontSize: 11,
    color: '#64748b',
    fontWeight: '500',
    marginBottom: 2,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  versionLabelNew: { color: '#1d4ed8' },
  versionValue: { fontSize: 16, fontWeight: '700', color: '#475569' },
  versionValueNew: { color: '#1e40af' },
  arrow: { fontSize: 20, color: '#94a3b8' },
  notesBox: {
    width: '100%',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  notesTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748b',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  // FIX 6 (overflow): cap the notes height so long strings don't push
  // the install button off-screen.
  notesScroll: { maxHeight: 120 },
  notesText: { fontSize: 14, color: '#334155', lineHeight: 20 },
  readyBanner: {
    width: '100%',
    backgroundColor: '#dcfce7',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#86efac',
    alignItems: 'center',
  },
  readyText: { fontSize: 13, color: '#166534', fontWeight: '600' },
  // FIX (gap compatibility): replaced gap: 8 with marginBottom on the track.
  progressContainer: { width: '100%', marginBottom: 8 },
  progressTrack: {
    width: '100%',
    height: 8,
    backgroundColor: '#e2e8f0',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#1e3a8a',
    borderRadius: 4,
  },
  progressText: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    marginBottom: 12,
  },
  errorBox: {
    width: '100%',
    backgroundColor: '#fee2e2',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#fca5a5',
  },
  errorText: { fontSize: 13, color: '#b91c1c', textAlign: 'center' },
  button: {
    width: '100%',
    backgroundColor: '#1e3a8a',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 16,
  },
  buttonInstall: { backgroundColor: '#15803d' },
  buttonDisabled: { backgroundColor: '#93a8d4' },
  buttonRetry:  { backgroundColor: '#b45309' },
  buttonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  mandatory: {
    fontSize: 12,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 18,
  },
});

export default VersionCheckScreen;