import React, { useEffect } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar, Platform, PermissionsAndroid } from 'react-native';
import messaging from '@react-native-firebase/messaging';

import StackNavigation from './Navigation/StackNavigation';
import { NotificationProvider, useNotifications } from './Context/NotificationContext';
import NotificationStorageService from './services/NotificationServices';

// ─── Background / Quit handler ────────────────────────────────────────────────
// ⚠️  Yeh component ke BAHAR hona ZAROORI hai — module level pe register hota hai.
// Jab app background ya quit state mein ho, React state accessible nahi hoti,
// isliye sirf AsyncStorage mein save karte hain. Agla open hone pe Context
// apne aap loadAll() se yeh notifications uthaa lega.

messaging().setBackgroundMessageHandler(async remoteMessage => {
  console.log('[FCM] Background/Quit message received:', remoteMessage);
  await NotificationStorageService.save(
    NotificationStorageService.fromFCM(remoteMessage)
  );
});

// ─── Inner component — NotificationProvider ke andar hona chahiye ─────────────
// Sirf isliye alag nikala hai taaki useNotifications() hook safely use ho sake.

const AppContent: React.FC = () => {
  const { enqueueNotification } = useNotifications();

  useEffect(() => {
    requestUserPermission();

    // ── Foreground messages ──────────────────────────────────────────────────
    // App khuli ho tab FCM message aaye — storage mein save + queue mein add.
    const unsubscribeForeground = messaging().onMessage(async remoteMessage => {
      console.log('[FCM] Foreground notification:', remoteMessage);
      await enqueueNotification(
        NotificationStorageService.fromFCM(remoteMessage)
      );
    });

    // ── Background tap ───────────────────────────────────────────────────────
    // User ne background mein notification tap ki.
    // setBackgroundMessageHandler ne already storage mein save kar diya tha.
    messaging().onNotificationOpenedApp(remoteMessage => {
      console.log('[FCM] App opened from background tap:', remoteMessage);
      // TODO: remoteMessage.data?.screen pe navigate karo agar chahiye
    });

    // ── Quit state tap ───────────────────────────────────────────────────────
    // App band thi, user ne notification tap ki — ek baar milta hai.
    messaging()
      .getInitialNotification()
      .then(remoteMessage => {
        if (remoteMessage) {
          console.log('[FCM] App opened from quit state:', remoteMessage);
          // TODO: remoteMessage.data?.screen pe navigate karo agar chahiye
        }
      });

    return () => {
      unsubscribeForeground();
    };
  }, [enqueueNotification]);

  return (
    <SafeAreaProvider>
      <NavigationContainer>
        <StatusBar
          barStyle="light-content"
          backgroundColor="#1e3a8a"
          translucent={false}
        />
        <StackNavigation />
      </NavigationContainer>
    </SafeAreaProvider>
  );
};

// ─── Permission helper ────────────────────────────────────────────────────────

const requestUserPermission = async () => {
  if (Platform.OS === 'android' && Platform.Version >= 33) {
    const granted = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
    console.log('[FCM] Notification permission:', granted);
  }

  const authStatus = await messaging().requestPermission();
  const enabled =
    authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
    authStatus === messaging.AuthorizationStatus.PROVISIONAL;

  if (enabled) {
    const token = await messaging().getToken();
    console.log('[FCM] Token:', token);
    // TODO: yeh token apne backend pe bhejo
  }
};

// ─── Root App ─────────────────────────────────────────────────────────────────

const App: React.FC = () => {
  return (
    // NotificationProvider sabse upar wrap karo —
    // iske andar koi bhi screen useNotifications() use kar sakti hai
    <NotificationProvider>
      <AppContent />
    </NotificationProvider>
  );
};

export default App;