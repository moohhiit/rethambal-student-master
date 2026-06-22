import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, StyleSheet, Text } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DeviceInfo from 'react-native-device-info';

import NativeBottomTabsNavigator from './BottomTabNavigation';
import LoginScreen, { StoredStudent } from '../Screens/LoginScreen';
import CacheService, { CacheKeys } from '../services/CacheService';
import VersionCheckScreen from '../Screens/VersionCheckScreen';

import MyDetailsScreen from '../Screens/MyDetailsScreen';
import {
  TransportDetailsScreen,
  HostelDetailsScreen,
  NotificationsScreen,
  PrivacyScreen,
  AboutScreen,
} from '../Screens/ProfileSubScreens';

// ─── Version JSON URL ─────────────────────────────────────────────────────────

const VERSION_JSON_URL =
  'https://raw.githubusercontent.com/moohhiit/rethambal_apk/main/version.json';

/** How long (ms) we wait for the version check before giving up and letting the
 *  user in normally.  Prevents the app hanging on a slow/flaky connection. */
const VERSION_CHECK_TIMEOUT_MS = 8_000;

// ─── Types ────────────────────────────────────────────────────────────────────

interface RemoteVersionInfo {
  version: string;
  apkUrl: string;
  releaseNotes?: string;
}

// ─── Route param list ─────────────────────────────────────────────────────────

export type RootStackParamList = {
  StudentLogin: undefined;
  Main: undefined;
  MyDetails: undefined;
  TransportDetails: undefined;
  HostelDetails: undefined;
  Notifications: undefined;
  Privacy: undefined;
  About: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const subHeader = (title: string) => ({
  headerShown: true,
  headerTitle: title,
  headerStyle: { backgroundColor: '#1e3a8a' } as any,
  headerTintColor: '#ffffff' as const,
  headerTitleStyle: { fontWeight: 'bold' as const, fontSize: 18, color: '#ffffff' },
  gestureEnabled: true,
});

// ─── Navigator ────────────────────────────────────────────────────────────────

const StackNavigation: React.FC = () => {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updateRequired, setUpdateRequired] = useState(false);
  const [remoteVersion, setRemoteVersion] = useState<RemoteVersionInfo | null>(null);

  // DeviceInfo.getVersion() reads from build.gradle — never hardcode this
  const APP_VERSION = DeviceInfo.getVersion();

  useEffect(() => {
    initApp();
  }, []);

  // ─── Init ──────────────────────────────────────────────────────────────────

  const initApp = async () => {
    try {
      setError(null);
      const needsUpdate = await checkVersion();
      if (needsUpdate) {
        setIsLoading(false);
        return;
      }
      await checkAuthStatus();
    } catch (err: any) {
      console.error('[Init] Error:', err);
      setError('Startup failed. Please restart the app.');
      setIsLoading(false);
    }
  };

 
  const checkVersion = async (): Promise<boolean> => {
    try {
      console.log('[Version] Local (build.gradle):', APP_VERSION);
      console.log('[Version] Fetching:', VERSION_JSON_URL);

      // Race: fetch vs timeout
      const fetchPromise = fetch(VERSION_JSON_URL, {
        headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
      });

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Version check timed out')), VERSION_CHECK_TIMEOUT_MS),
      );

      const response = await Promise.race([fetchPromise, timeoutPromise]) as Response;

      if (!response.ok) {
        console.warn('[Version] HTTP error:', response.status);
        return false;
      }

      const text = await response.text();

      let data: RemoteVersionInfo;
      try {
        data = JSON.parse(text);
      } catch {
        console.warn('[Version] version.json is not valid JSON:', text.slice(0, 100));
        return false;
      }

      if (!data.version || !data.apkUrl) {
        console.warn('[Version] version.json missing required fields');
        return false;
      }

      console.log('[Version] Remote:', data.version, '| Local:', APP_VERSION);

      if (data.version !== APP_VERSION) {
        console.log('[Version] 🔴 Update required');
        setRemoteVersion(data);
        setUpdateRequired(true);
        return true;
      }

      console.log('[Version] ✅ Up to date');
      return false;

    } catch (err: any) {
      // Timeout, no internet, DNS failure, etc. — fail open
      console.warn('[Version] Check failed (offline / timeout?):', err?.message);
      return false;
    }
  };

  // ─── Auth Check ────────────────────────────────────────────────────────────

  const checkAuthStatus = async () => {
    try {
      setError(null);

      const [[, token], [, expiry]] = await AsyncStorage.multiGet([
        'authToken',
        'tokenExpiry',
      ]);

      console.log('[Auth] Token:', !!token, '| Expiry:', !!expiry);

      if (!token || !expiry) {
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      if (Date.now() >= parseInt(expiry, 10)) {
        console.log('[Auth] Token expired');
        await clearAuthData();
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      let activeStudent: StoredStudent | null =
        await CacheService.getActiveStudent<StoredStudent>();

      if (!activeStudent) {
        const raw = await AsyncStorage.getItem('activeStudent');
        if (raw) {
          try {
            activeStudent = JSON.parse(raw) as StoredStudent;
            await CacheService.saveActiveStudent<StoredStudent>(activeStudent);

            const linkedRaw = await AsyncStorage.getItem('linkedStudents');
            if (linkedRaw) {
              const linked: StoredStudent[] = JSON.parse(linkedRaw);
              await CacheService.saveLinkedStudents<StoredStudent>(linked);
              for (const s of linked) {
                const ok = await CacheService.isValid(CacheKeys.studentProfile(s.studentId));
                if (!ok) {
                  await CacheService.set(CacheKeys.studentProfile(s.studentId), s, 24 * 60 * 60);
                }
              }
            }
          } catch {
            activeStudent = null;
          }
        }
      }

      if (!activeStudent?.studentId || !activeStudent?.userId) {
        await clearAuthData();
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      if (activeStudent.status !== 'active') {
        await clearAuthData();
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      console.log('[Auth] ✅', activeStudent.firstName, activeStudent.lastName);
      setIsAuthenticated(true);

    } catch (err: any) {
      console.error('[Auth] checkAuthStatus error:', err);
      setError('Authentication check failed. Please restart the app.');
      setIsAuthenticated(false);
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Clear Auth Data ───────────────────────────────────────────────────────

  const clearAuthData = async () => {
    try {
      await CacheService.clearAll();
      await AsyncStorage.multiRemove([
        'authToken', 'tokenExpiry', 'userRole', 'mobileNumber', 'loginTime',
        'linkedStudents', 'activeStudent', 'activeStudentId', 'userId', 'fcmToken',
        'userData', 'staffId', 'employeeId', 'selectedOption', 'deviceInfo',
      ]);
    } catch (err) {
      console.error('[Auth] clearAuthData error:', err);
    }
  };

  // ─── Loading ───────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  // ─── Force Update Screen ───────────────────────────────────────────────────

  if (updateRequired && remoteVersion) {
    return (
      <VersionCheckScreen
        currentVersion={APP_VERSION}
        newVersion={remoteVersion.version}
        apkUrl={remoteVersion.apkUrl}
        releaseNotes={remoteVersion.releaseNotes}
      />
    );
  }

  // ─── Error ─────────────────────────────────────────────────────────────────

  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorIcon}>⚠️</Text>
        <Text style={styles.errorText}>{error}</Text>
        <Text style={styles.errorSubText}>Please restart the app</Text>
      </View>
    );
  }

  // ─── Main Stack ────────────────────────────────────────────────────────────

  return (
    <Stack.Navigator
      screenOptions={{ headerShown: false, animation: 'slide_from_right' }}
      initialRouteName={isAuthenticated ? 'Main' : 'StudentLogin'}
    >
      <Stack.Screen name="StudentLogin" component={LoginScreen} options={{ gestureEnabled: false }} />
      <Stack.Screen name="Main" component={NativeBottomTabsNavigator} options={{ gestureEnabled: false }} />
      <Stack.Screen name="MyDetails" component={MyDetailsScreen} options={subHeader('My Details')} />
      <Stack.Screen name="TransportDetails" component={TransportDetailsScreen} options={subHeader('Transport Details')} />
      <Stack.Screen name="HostelDetails" component={HostelDetailsScreen} options={subHeader('Hostel Details')} />
      <Stack.Screen name="Notifications" component={NotificationsScreen} options={subHeader('Notifications')} />
      <Stack.Screen name="Privacy" component={PrivacyScreen} options={subHeader('Privacy Policy')} />
      <Stack.Screen name="About" component={AboutScreen} options={subHeader('About')} />
    </Stack.Navigator>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f3f4f6',
  },
  loadingText: { marginTop: 12, fontSize: 16, color: '#64748b', fontWeight: '500' },
  errorContainer: {
    flex: 1, justifyContent: 'center', alignItems: 'center',
    backgroundColor: '#f3f4f6', padding: 24,
  },
  errorIcon: { fontSize: 48, marginBottom: 16 },
  errorText: { fontSize: 18, color: '#dc2626', fontWeight: '600', textAlign: 'center', marginBottom: 8 },
  errorSubText: { fontSize: 14, color: '#64748b', textAlign: 'center' },
});

export default StackNavigation;