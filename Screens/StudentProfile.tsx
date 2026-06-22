import React, { useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Image, Alert, RefreshControl, Modal, FlatList,
  ActivityIndicator, Dimensions, Platform,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CommonActions } from '@react-navigation/native';
import messaging from '@react-native-firebase/messaging';
import { supabase } from '../services/Supabase';

import CacheService from '../services/CacheService';
import { useStudentSwitcher, StoredStudent } from '../Context/useStudentSwitcher';
import DeviceInfo from 'react-native-device-info';

const { height } = Dimensions.get('window');

interface StudentProfileProps {
  navigation: any;
}

// ─── Avatar ───────────────────────────────────────────────────────────────────

const Avatar: React.FC<{
  photoUrl: string | null;
  name: string;
  size: number;
  borderColor?: string;
}> = ({ photoUrl, name, size, borderColor = '#1e3a8a' }) => {
  const half = size / 2;
  const fontSize = size * 0.38;

  if (photoUrl) {
    return (
      <Image
        source={{ uri: photoUrl }}
        style={{ width: size, height: size, borderRadius: half, borderWidth: 2.5, borderColor }}
        resizeMode="cover"
      />
    );
  }
  return (
    <View style={[
      av.placeholder,
      { width: size, height: size, borderRadius: half, borderColor },
    ]}>
      <Text style={[av.initial, { fontSize }]}>
        {name.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
};

const av = StyleSheet.create({
  placeholder: { backgroundColor: '#dbeafe', borderWidth: 2.5, justifyContent: 'center', alignItems: 'center' },
  initial: { fontWeight: '800', color: '#1e3a8a' },
});

// ─── InfoRow ──────────────────────────────────────────────────────────────────

const InfoRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={ir.row}>
    <Text style={ir.label}>{label}</Text>
    <Text style={ir.value}>{value}</Text>
  </View>
);

const ir = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#f1f5f9' },
  label: { fontSize: 13, color: '#94a3b8', fontWeight: '500' },
  value: { fontSize: 14, color: '#1e293b', fontWeight: '600' },
});

// ─── MenuItem ─────────────────────────────────────────────────────────────────

const MenuItem: React.FC<{
  icon: string; label: string; onPress?: () => void;
  accent?: string; danger?: boolean; loading?: boolean;
  badge?: string;
}> = ({ icon, label, onPress, accent = '#f1f5f9', danger = false, loading = false, badge }) => (
  <TouchableOpacity style={mi.row} onPress={onPress} activeOpacity={0.7} disabled={loading}>
    <View style={[mi.iconBox, { backgroundColor: accent }]}>
      <Text style={mi.icon}>{icon}</Text>
    </View>
    <Text style={[mi.label, danger && { color: '#ef4444' }]}>{label}</Text>
    {badge && (
      <View style={mi.badge}>
        <Text style={mi.badgeTxt}>{badge}</Text>
      </View>
    )}
    {loading
      ? <ActivityIndicator size="small" color="#1e3a8a" style={{ marginLeft: 8 }} />
      : <Text style={mi.arrow}>›</Text>
    }
  </TouchableOpacity>
);

const mi = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', paddingVertical: 13, paddingHorizontal: 14, borderRadius: 12, marginBottom: 8, shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 2 },
  iconBox: { width: 38, height: 38, borderRadius: 10, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
  icon: { fontSize: 19 },
  label: { flex: 1, fontSize: 15, color: '#1e293b', fontWeight: '500' },
  arrow: { fontSize: 22, color: '#cbd5e1' },
  badge: { backgroundColor: '#dcfce7', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, marginRight: 6 },
  badgeTxt: { fontSize: 11, color: '#16a34a', fontWeight: '700' },
});

// ─── Main Component ───────────────────────────────────────────────────────────

const StudentProfile: React.FC<StudentProfileProps> = ({ navigation }) => {
  const { activeStudent, linkedStudents, switchStudent, refreshStudents } = useStudentSwitcher();

  const [refreshing, setRefreshing] = useState(false);
  const [showSwitcher, setShowSwitcher] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [fcmUpdating, setFcmUpdating] = useState(false);
  const [fcmUpdated, setFcmUpdated] = useState(false);   // shows ✓ badge briefly

  // ── Pull-to-refresh ────────────────────────────────────────────────────
  const onRefresh = async () => {
    setRefreshing(true);
    await refreshStudents();
    setRefreshing(false);
  };

  // ── FCM Token Update ───────────────────────────────────────────────────
  /**
   * Steps:
   * 1. Request notification permission (in case it was denied earlier)
   * 2. Get a fresh FCM token from Firebase
   * 3. Update the token in Supabase for ALL linked students' user accounts
   * 4. Persist the new token in AsyncStorage
   */
  const handleUpdateFCM = async () => {
    setFcmUpdating(true);
    setFcmUpdated(false);

    try {
      // Step 1 — ensure permission
      const authStatus = await messaging().requestPermission();
      const permitted =
        authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
        authStatus === messaging.AuthorizationStatus.PROVISIONAL;

      if (!permitted) {
        Alert.alert(
          'Permission Required',
          'Please enable notifications for this app in your device settings to receive updates.',
        );
        setFcmUpdating(false);
        return;
      }

      // Step 2 — get fresh token
      const fcmToken = await messaging().getToken();
      if (!fcmToken) {
        throw new Error('Could not retrieve FCM token from Firebase.');
      }

      // Step 3 — collect unique userIds from all linked students
      const userIds = [...new Set(linkedStudents.map((s) => s.userId))];

      // Update all linked user accounts in parallel
      const updates = await Promise.all(
        userIds.map((uid) =>
          supabase
            .from('users')
            .update({ fcm_token: fcmToken })
            .eq('id', uid),
        ),
      );

      // Check for Supabase errors
      const failed = updates.filter((r) => r.error);
      if (failed.length > 0) {
        console.error('[FCM] Supabase update errors:', failed.map((f) => f.error));
        throw new Error('Failed to save FCM token on server. Please try again.');
      }

      // Step 4 — persist locally
      await AsyncStorage.setItem('fcmToken', fcmToken);

      console.log('[FCM] Token refreshed and saved for', userIds.length, 'user(s):', fcmToken.slice(0, 20) + '...');

      setFcmUpdated(true);

      // Reset the ✓ badge after 4 seconds
      setTimeout(() => setFcmUpdated(false), 4000);

      Alert.alert(
        '✅ Notifications Updated',
        'Your device is now registered to receive push notifications.',
        [{ text: 'OK' }],
      );
    } catch (err: any) {
      console.error('[FCM] Update failed:', err);
      Alert.alert('Update Failed', err.message || 'Could not update notification token. Please try again.');
    } finally {
      setFcmUpdating(false);
    }
  };

  // ── Switch student ─────────────────────────────────────────────────────
  const handleSwitch = async (student: StoredStudent) => {
    if (student.studentId === activeStudent?.studentId) {
      setShowSwitcher(false);
      return;
    }

    setSwitching(true);
    setSwitchingId(student.studentId);

    const { success, error } = await switchStudent(student.studentId);

    setSwitching(false);
    setSwitchingId(null);

    if (success) {
      setShowSwitcher(false);
      setTimeout(() => {
        Alert.alert(
          '✅ Switched',
          `Now viewing ${student.firstName} ${student.lastName}'s profile`,
          [{ text: 'OK' }],
        );
      }, 300);
    } else {
      Alert.alert('Switch Failed', error ?? 'Please try again.');
    }
  };

  // ── Logout ─────────────────────────────────────────────────────────────
  const handleLogout = () => {
    Alert.alert(
      'Logout',
      'Are you sure you want to logout?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Logout', style: 'destructive',
          onPress: async () => {
            try {
              await CacheService.clearAll();
              await AsyncStorage.multiRemove([
                'authToken', 'tokenExpiry', 'userRole',
                'activeStudent', 'activeStudentId', 'userId',
                'linkedStudents', 'loginTime', 'fcmToken', 'mobileNumber',
              ]);
              navigation.dispatch(
                CommonActions.reset({ index: 0, routes: [{ name: 'StudentLogin' }] }),
              );
            } catch (err) {
              Alert.alert('Error', 'Failed to logout. Please try again.');
            }
          },
        },
      ],
    );
  };

  // ── Student card in switcher modal ─────────────────────────────────────
  const renderStudentCard = ({ item }: { item: StoredStudent }) => {
    const isActive = item.studentId === activeStudent?.studentId;
    const isSwitching = switchingId === item.studentId;

    return (
      <TouchableOpacity
        style={[sw.card, isActive && sw.cardActive]}
        onPress={() => handleSwitch(item)}
        disabled={switching || isActive}
        activeOpacity={0.75}
      >
        <Avatar photoUrl={item.photoUrl} name={item.firstName} size={52}
          borderColor={isActive ? '#1e3a8a' : '#e2e8f0'} />

        <View style={sw.info}>
          <Text style={[sw.name, isActive && sw.nameActive]}>
            {item.firstName} {item.lastName}
          </Text>
          <Text style={sw.meta}>Admission: {item.admissionNumber}</Text>
          {item.className && <Text style={sw.meta}>Class: {item.className}</Text>}
          {item.rollNumber && <Text style={sw.meta}>Roll: {item.rollNumber}</Text>}
        </View>

        <View style={sw.right}>
          {isSwitching ? (
            <ActivityIndicator size="small" color="#1e3a8a" />
          ) : isActive ? (
            <View style={sw.activeBadge}>
              <Text style={sw.activeBadgeTxt}>Active</Text>
            </View>
          ) : (
            <View style={sw.switchPill}>
              <Text style={sw.switchPillTxt}>Switch</Text>
            </View>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  // ── Loading state ──────────────────────────────────────────────────────
  if (!activeStudent) {
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={s.loadingTxt}>Loading profile…</Text>
      </View>
    );
  }

  const hasMultiple = linkedStudents.length > 1;

  return (
    <View style={s.root}>

      <ScrollView
        contentContainerStyle={{ paddingBottom: 100 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />}
      >

        {/* ── PROFILE HERO CARD ──────────────────────────────────────── */}
        <View style={s.heroCard}>
          <View style={s.heroTop}>
            <Avatar
              photoUrl={activeStudent.photoUrl}
              name={activeStudent.firstName}
              size={76}
            />
            <View style={s.heroInfo}>
              <Text style={s.heroName}>
                {activeStudent.firstName} {activeStudent.lastName}
              </Text>
              <View style={s.heroBadgeRow}>
                <View style={s.roleBadge}>
                  <Text style={s.roleBadgeTxt}>Student</Text>
                </View>
                <View style={[s.statusBadge, { backgroundColor: activeStudent.status === 'active' ? '#dcfce7' : '#fee2e2' }]}>
                  <Text style={[s.statusBadgeTxt, { color: activeStudent.status === 'active' ? '#16a34a' : '#dc2626' }]}>
                    {activeStudent.status === 'active' ? '● Active' : '● Inactive'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Logout icon top-right */}
            <TouchableOpacity onPress={handleLogout} style={s.logoutIconBtn} activeOpacity={0.7}>
              <Text style={s.logoutIcon}>⎋</Text>
            </TouchableOpacity>
          </View>

          {/* Info rows */}
          <View style={s.infoBlock}>
            <InfoRow label="Admission No." value={activeStudent.admissionNumber} />
            {activeStudent.rollNumber && (
              <InfoRow label="Roll No." value={activeStudent.rollNumber} />
            )}
            {activeStudent.className && (
              <InfoRow label="Class" value={activeStudent.className} />
            )}
            {activeStudent.transportRequired && (
              <InfoRow label="Transport" value="🚌 Enrolled" />
            )}
            {activeStudent.hostelRequired && (
              <InfoRow label="Hostel" value="🏠 Enrolled" />
            )}
          </View>
        </View>

        {/* ── SWITCH STUDENT BANNER ──────────────────────────────────── */}
        {hasMultiple && (
          <TouchableOpacity
            style={s.switchBanner}
            onPress={() => setShowSwitcher(true)}
            activeOpacity={0.8}
          >
            <View style={s.switchAvatars}>
              {linkedStudents.slice(0, 3).map((st, i) => (
                <View key={st.studentId} style={[s.stackAvatar, { marginLeft: i === 0 ? 0 : -10, zIndex: 3 - i }]}>
                  <Avatar photoUrl={st.photoUrl} name={st.firstName} size={32}
                    borderColor={st.studentId === activeStudent.studentId ? '#1e3a8a' : '#ffffff'} />
                </View>
              ))}
            </View>
            <View style={s.switchBannerInfo}>
              <Text style={s.switchBannerTitle}>Switch Student</Text>
              <Text style={s.switchBannerSub}>
                {linkedStudents.length} students linked
              </Text>
            </View>
            <View style={s.switchBannerArrow}>
              <Text style={s.switchBannerArrowTxt}>›</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* ── MENU SECTIONS ──────────────────────────────────────────── */}
        <View style={s.section}>
          <Text style={s.sectionLabel}>PERSONAL</Text>
          <MenuItem icon="📋" label="My Details" accent="#eff6ff" onPress={() => navigation.navigate('MyDetails')} />
          {activeStudent.transportRequired && (
            <MenuItem icon="🚌" label="Transport Details" accent="#f0fdf4" onPress={() => navigation.navigate('TransportDetails')} />
          )}
          {activeStudent.hostelRequired && (
            <MenuItem icon="🏠" label="Hostel Details" accent="#fef9c3" onPress={() => navigation.navigate('HostelDetails')} />
          )}
        </View>

        <View style={s.section}>
          <Text style={s.sectionLabel}>SETTINGS</Text>

          {/* Standard Notifications nav */}
          <MenuItem
            icon="🔔"
            label="Notifications"
            accent="#fff7ed"
            onPress={() => navigation.navigate('Notifications')}
          />

          {/* ── FCM UPDATE BUTTON ───────────────────────────────────── */}
          <MenuItem
            icon="📡"
            label={fcmUpdating ? 'Updating…' : 'Update Notification Token'}
            accent="#f0fdf4"
            loading={fcmUpdating}
            badge={fcmUpdated ? '✓ Updated' : undefined}
            onPress={handleUpdateFCM}
          />

          <MenuItem icon="🔒" label="Privacy" accent="#fdf2f8" onPress={() => navigation.navigate('Privacy')} />
          <MenuItem icon="ℹ️" label="About" accent="#f1f5f9" onPress={() => navigation.navigate('About')} />
        </View>

        <View style={s.section}>
          <Text style={s.sectionLabel}>ACCOUNT</Text>
          <MenuItem
            icon="⎋"
            label="Logout"
            accent="#fef2f2"
            danger
            onPress={handleLogout}
          />
        </View>

        <View style={s.footer}>
          <Text style={s.footerTxt}>© 2026 Rethambal</Text>
          <Text style={s.versionTxt}>{DeviceInfo.getVersion()}</Text>
        </View>

      </ScrollView>

      {/* ── STUDENT SWITCHER MODAL ─────────────────────────────────── */}
      <Modal
        visible={showSwitcher}
        transparent
        animationType="slide"
        onRequestClose={() => !switching && setShowSwitcher(false)}
      >
        <View style={mo.overlay}>
          <View style={mo.sheet}>

            <View style={mo.handle} />

            <View style={mo.header}>
              <View>
                <Text style={mo.title}>Switch Student</Text>
                <Text style={mo.sub}>
                  {linkedStudents.length} student{linkedStudents.length !== 1 ? 's' : ''} linked
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => { if (!switching) setShowSwitcher(false); }}
                style={mo.closeBtn}
                activeOpacity={0.7}
              >
                <Text style={mo.closeTxt}>✕</Text>
              </TouchableOpacity>
            </View>

            <FlatList
              data={linkedStudents}
              keyExtractor={(item) => item.studentId}
              renderItem={renderStudentCard}
              style={{ maxHeight: height * 0.52 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 8 }}
            />

            <TouchableOpacity
              style={[mo.cancelBtn, switching && { opacity: 0.4 }]}
              onPress={() => { if (!switching) setShowSwitcher(false); }}
              disabled={switching}
              activeOpacity={0.7}
            >
              <Text style={mo.cancelTxt}>Cancel</Text>
            </TouchableOpacity>

          </View>
        </View>
      </Modal>

    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const RADIUS = 14;
const SHADOW = { shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 8, elevation: 3 };

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' },
  loadingTxt: { marginTop: 12, fontSize: 14, color: '#94a3b8' },

  heroCard: { backgroundColor: '#fff', margin: 16, borderRadius: RADIUS, padding: 18, ...SHADOW },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 16 },
  heroInfo: { flex: 1, marginLeft: 14, paddingTop: 2 },
  heroName: { fontSize: 20, fontWeight: '800', color: '#1e293b', marginBottom: 6 },
  heroBadgeRow: { flexDirection: 'row', gap: 8 },
  roleBadge: { backgroundColor: '#eff6ff', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  roleBadgeTxt: { fontSize: 11, color: '#1e3a8a', fontWeight: '700' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusBadgeTxt: { fontSize: 11, fontWeight: '700' },
  infoBlock: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e2e8f0', paddingTop: 4 },
  logoutIconBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#fef2f2', justifyContent: 'center', alignItems: 'center' },
  logoutIcon: { fontSize: 18 },

  switchBanner: {
    backgroundColor: '#fff', marginHorizontal: 16, marginBottom: 4,
    borderRadius: RADIUS, padding: 14,
    flexDirection: 'row', alignItems: 'center', ...SHADOW,
    borderLeftWidth: 4, borderLeftColor: '#1e3a8a',
  },
  switchAvatars: { flexDirection: 'row', alignItems: 'center', marginRight: 12 },
  stackAvatar: {},
  switchBannerInfo: { flex: 1 },
  switchBannerTitle: { fontSize: 15, fontWeight: '700', color: '#1e293b' },
  switchBannerSub: { fontSize: 12, color: '#64748b', marginTop: 1 },
  switchBannerArrow: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#eff6ff', justifyContent: 'center', alignItems: 'center' },
  switchBannerArrowTxt: { fontSize: 20, color: '#1e3a8a', fontWeight: '700', lineHeight: 22 },

  section: { paddingHorizontal: 16, marginTop: 20 },
  sectionLabel: { fontSize: 11, fontWeight: '700', color: '#94a3b8', letterSpacing: 0.8, marginBottom: 10, textTransform: 'uppercase' },

  footer: { alignItems: 'center', paddingVertical: 32 },
  footerTxt: { fontSize: 12, color: '#94a3b8' },
  versionTxt: { fontSize: 11, color: '#cbd5e1', marginTop: 2 },
});

const sw = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#f8fafc', borderRadius: RADIUS,
    padding: 14, marginBottom: 10,
    borderWidth: 2, borderColor: '#e2e8f0',
  },
  cardActive: { backgroundColor: '#eff6ff', borderColor: '#1e3a8a' },
  info: { flex: 1, marginLeft: 12 },
  name: { fontSize: 15, fontWeight: '700', color: '#1e293b', marginBottom: 2 },
  nameActive: { color: '#1e3a8a' },
  meta: { fontSize: 11, color: '#64748b', marginBottom: 1 },
  right: { marginLeft: 8, alignItems: 'center', minWidth: 60 },
  activeBadge: { backgroundColor: '#1e3a8a', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8 },
  activeBadgeTxt: { fontSize: 11, color: '#ffffff', fontWeight: '700' },
  switchPill: { backgroundColor: '#eff6ff', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: '#bfdbfe' },
  switchPillTxt: { fontSize: 11, color: '#1e3a8a', fontWeight: '700' },
});

const mo = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 20, paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24,
  },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#e2e8f0', alignSelf: 'center', marginBottom: 16 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e2e8f0' },
  title: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  sub: { fontSize: 13, color: '#94a3b8', marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' },
  closeTxt: { fontSize: 16, color: '#64748b', fontWeight: '700' },
  cancelBtn: { marginTop: 10, height: 46, borderRadius: 12, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#e2e8f0' },
  cancelTxt: { fontSize: 15, color: '#64748b', fontWeight: '600' },
});

export default StudentProfile;