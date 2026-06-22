/**
 * ProfileSubScreens.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * All small profile sub-screens in one file:
 *   - TransportDetailsScreen
 *   - HostelDetailsScreen
 *   - NotificationsScreen
 *   - PrivacyScreen
 *   - AboutScreen
 */

import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  ActivityIndicator, RefreshControl, Switch,
  TouchableOpacity, Linking, Platform,
} from 'react-native';
import { supabase } from '../services/Supabase';
import CacheService, { CacheTTL } from '../services/CacheService';
import { useStudentSwitcher } from '../Context/useStudentSwitcher';

// ─── Shared helpers ───────────────────────────────────────────────────────────

const fmt = (v: string | null | undefined) => v?.trim() || '—';

const SectionCard: React.FC<{ title: string; icon: string; children: React.ReactNode }> = ({
  title, icon, children,
}) => (
  <View style={sh.section}>
    <View style={sh.secHeader}>
      <Text style={sh.secIcon}>{icon}</Text>
      <Text style={sh.secTitle}>{title}</Text>
    </View>
    <View style={sh.card}>{children}</View>
  </View>
);

const Row: React.FC<{ label: string; value: string; last?: boolean }> = ({ label, value, last }) => (
  <View style={[sh.row, !last && sh.rowBorder]}>
    <Text style={sh.label}>{label}</Text>
    <Text style={sh.value} numberOfLines={2}>{value}</Text>
  </View>
);

const InfoChip: React.FC<{ label: string; accent: string }> = ({ label, accent }) => (
  <View style={[sh.chip, { borderLeftColor: accent }]}>
    <Text style={sh.chipTxt}>{label}</Text>
  </View>
);

const sh = StyleSheet.create({
  root:      { flex: 1, backgroundColor: '#f8fafc' },
  center:    { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' },
  loadTxt:   { marginTop: 10, fontSize: 14, color: '#94a3b8' },
  emptyTxt:  { fontSize: 14, color: '#94a3b8', marginTop: 8 },
  emptyIcon: { fontSize: 36 },
  section:   { marginTop: 20, paddingHorizontal: 16 },
  secHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  secIcon:   { fontSize: 16 },
  secTitle:  { fontSize: 13, fontWeight: '700', color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.6 },
  card:      { backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 16, shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 3 },
  row:       { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 13 },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#f1f5f9' },
  label:     { fontSize: 13, color: '#94a3b8', fontWeight: '500', flex: 1 },
  value:     { fontSize: 14, color: '#1e293b', fontWeight: '600', flex: 1.4, textAlign: 'right' },
  chip:      { backgroundColor: '#f8fafc', borderLeftWidth: 3, borderRadius: 8, padding: 12, marginBottom: 8 },
  chipTxt:   { fontSize: 14, color: '#1e293b', fontWeight: '500' },
});

// ─── 1. Transport Details ─────────────────────────────────────────────────────

interface TransportData {
  route_name: string | null;
  description: string | null;
  distance_km: number | null;
  estimated_time: number | null;
  pickup_points: any;
  drop_points: any;
  driver_name: string | null;
  driver_phone: string | null;
  vehicle_number: string | null;
  vehicle_type: string | null;
  transportation_fee: number;
}

export const TransportDetailsScreen: React.FC = () => {
  const { activeStudent } = useStudentSwitcher();
  const [data, setData]       = useState<TransportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = async (force = false) => {
    if (!activeStudent?.studentId) return;
    const key = `cache:s:${activeStudent.studentId}:transport`;

    const { data: res } = await CacheService.getOrFetch<TransportData>(
      key,
      async () => {
        const { data: stu, error } = await supabase
          .from('students')
          .select(`
            transportation_fee,
            route:routes!students_route_id_fkey(
              name, description, distance_km, estimated_time_minutes,
              pickup_points, drop_points,
              driver:staff!routes_assigned_staff_id_fkey(
                license_number,
                user:users!staff_user_id_fkey(first_name, last_name, phone),
                vehicle:vehicles!inner(vehicle_number, vehicle_type)
              )
            )
          `)
          .eq('id', activeStudent.studentId)
          .single();

        if (error) return { data: null, error };

        const route  = (stu as any)?.route ?? null;
        const driver = route?.driver ?? null;
        const vehicle = driver?.vehicle?.[0] ?? null;

        return {
          data: {
            route_name:       route?.name       ?? null,
            description:      route?.description ?? null,
            distance_km:      route?.distance_km ?? null,
            estimated_time:   route?.estimated_time_minutes ?? null,
            pickup_points:    route?.pickup_points ?? null,
            drop_points:      route?.drop_points   ?? null,
            driver_name:      driver?.user ? `${driver.user.first_name} ${driver.user.last_name}` : null,
            driver_phone:     driver?.user?.phone ?? null,
            vehicle_number:   vehicle?.vehicle_number ?? null,
            vehicle_type:     vehicle?.vehicle_type   ?? null,
            transportation_fee: (stu as any)?.transportation_fee ?? 0,
          },
          error: null,
        };
      },
      CacheTTL.STANDARD,
      force,
    );

    if (res) setData(res);
    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => { fetchData(); }, [activeStudent?.studentId]);
  const onRefresh = () => { setRefreshing(true); fetchData(true); };

  if (loading) return (
    <View style={sh.center}>
      <ActivityIndicator size="large" color="#1e3a8a" />
      <Text style={sh.loadTxt}>Loading transport info…</Text>
    </View>
  );

  if (!data || !data.route_name) return (
    <View style={sh.center}>
      <Text style={sh.emptyIcon}>🚌</Text>
      <Text style={sh.emptyTxt}>No transport route assigned yet.</Text>
    </View>
  );

  return (
    <ScrollView style={sh.root} contentContainerStyle={{ paddingBottom: 100 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />}>

      {/* Route banner */}
      <View style={tr.banner}>
        <Text style={tr.bannerIcon}>🚌</Text>
        <View>
          <Text style={tr.bannerRoute}>{data.route_name}</Text>
          {data.description && <Text style={tr.bannerDesc}>{data.description}</Text>}
        </View>
      </View>

      <SectionCard title="Route Info" icon="🗺️">
        <Row label="Route Name"     value={fmt(data.route_name)} />
        <Row label="Distance"       value={data.distance_km ? `${data.distance_km} km` : '—'} />
        <Row label="Est. Duration"  value={data.estimated_time ? `${data.estimated_time} min` : '—'} />
        <Row label="Transport Fee"  value={data.transportation_fee > 0 ? `₹${data.transportation_fee.toLocaleString('en-IN')}` : 'Included'} last />
      </SectionCard>

      <SectionCard title="Driver Details" icon="👨‍✈️">
        <Row label="Driver Name"  value={fmt(data.driver_name)} />
        <Row label="Phone"        value={fmt(data.driver_phone)} />
        <Row label="Vehicle No."  value={fmt(data.vehicle_number)} />
        <Row label="Vehicle Type" value={fmt(data.vehicle_type)} last />
      </SectionCard>

      {data.pickup_points && (
        <SectionCard title="Pickup Points" icon="📍">
          {Array.isArray(data.pickup_points)
            ? data.pickup_points.map((p: any, i: number) => (
              <InfoChip key={i} label={typeof p === 'string' ? p : p?.name ?? JSON.stringify(p)} accent="#22c55e" />
            ))
            : <InfoChip label={JSON.stringify(data.pickup_points)} accent="#22c55e" />}
        </SectionCard>
      )}

    </ScrollView>
  );
};

const tr = StyleSheet.create({
  banner:      { backgroundColor: '#1e3a8a', flexDirection: 'row', alignItems: 'center', gap: 14, padding: 20, paddingTop: 24 },
  bannerIcon:  { fontSize: 36 },
  bannerRoute: { fontSize: 20, fontWeight: '800', color: '#fff' },
  bannerDesc:  { fontSize: 13, color: '#bfdbfe', marginTop: 3 },
});

// ─── 2. Hostel Details ────────────────────────────────────────────────────────

export const HostelDetailsScreen: React.FC = () => {
  const { activeStudent } = useStudentSwitcher();
  const [fee, setFee]       = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      if (!activeStudent?.studentId) return;
      const { data } = await supabase
        .from('students')
        .select('hostel_fee')
        .eq('id', activeStudent.studentId)
        .single();
      setFee((data as any)?.hostel_fee ?? 0);
      setLoading(false);
    };
    load();
  }, [activeStudent?.studentId]);

  if (loading) return (
    <View style={sh.center}><ActivityIndicator size="large" color="#1e3a8a" /></View>
  );

  return (
    <ScrollView style={sh.root} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
      <View style={ho.banner}>
        <Text style={ho.bannerIcon}>🏠</Text>
        <Text style={ho.bannerTitle}>Hostel Enrolled</Text>
        <Text style={ho.bannerSub}>
          {activeStudent?.firstName} {activeStudent?.lastName}
        </Text>
      </View>

      <SectionCard title="Hostel Info" icon="🏠">
        <Row label="Student"     value={`${activeStudent?.firstName} ${activeStudent?.lastName}`} />
        <Row label="Hostel Fee"  value={fee && fee > 0 ? `₹${fee.toLocaleString('en-IN')} / year` : 'Included'} last />
      </SectionCard>

      <View style={ho.noticeCard}>
        <Text style={ho.noticeTitle}>📋 For queries contact school admin</Text>
        <Text style={ho.noticeSub}>
          Room allocation and warden details are managed by the school office.
        </Text>
      </View>
    </ScrollView>
  );
};

const ho = StyleSheet.create({
  banner:      { backgroundColor: '#0f766e', alignItems: 'center', padding: 28 },
  bannerIcon:  { fontSize: 40, marginBottom: 8 },
  bannerTitle: { fontSize: 22, fontWeight: '800', color: '#fff' },
  bannerSub:   { fontSize: 14, color: '#99f6e4', marginTop: 4 },
  noticeCard:  { margin: 16, marginTop: 20, backgroundColor: '#fff', borderRadius: 14, padding: 16, borderLeftWidth: 4, borderLeftColor: '#f59e0b' },
  noticeTitle: { fontSize: 14, fontWeight: '700', color: '#1e293b', marginBottom: 6 },
  noticeSub:   { fontSize: 13, color: '#64748b', lineHeight: 19 },
});

// ─── 3. Notifications Settings ────────────────────────────────────────────────

export const NotificationsScreen: React.FC = () => {
  const [settings, setSettings] = useState({
    announcements:  true,
    attendance:     true,
    homework:       true,
    fees:           true,
    examResults:    true,
    generalAlerts:  false,
  });

  const toggle = (key: keyof typeof settings) =>
    setSettings(prev => ({ ...prev, [key]: !prev[key] }));

  const items: { key: keyof typeof settings; label: string; sub: string; icon: string }[] = [
    { key: 'announcements', label: 'Announcements',   sub: 'School notices and updates',  icon: '📢' },
    { key: 'attendance',    label: 'Attendance',      sub: 'Daily attendance marked',      icon: '✅' },
    { key: 'homework',      label: 'Homework',        sub: 'New homework assigned',        icon: '📝' },
    { key: 'fees',          label: 'Fee Reminders',   sub: 'Due dates and receipts',       icon: '💳' },
    { key: 'examResults',   label: 'Exam Results',    sub: 'Results published',            icon: '🏆' },
    { key: 'generalAlerts', label: 'General Alerts',  sub: 'Miscellaneous notifications',  icon: '🔔' },
  ];

  return (
    <ScrollView style={sh.root} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
      <View style={no.header}>
        <Text style={no.headerTitle}>Notification Preferences</Text>
        <Text style={no.headerSub}>Choose what you want to be notified about</Text>
      </View>

      <View style={no.card}>
        {items.map((item, i) => (
          <View key={item.key} style={[no.row, i < items.length - 1 && no.rowBorder]}>
            <View style={no.rowLeft}>
              <View style={no.iconBox}>
                <Text style={no.icon}>{item.icon}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={no.rowLabel}>{item.label}</Text>
                <Text style={no.rowSub}>{item.sub}</Text>
              </View>
            </View>
            <Switch
              value={settings[item.key]}
              onValueChange={() => toggle(item.key)}
              trackColor={{ false: '#e2e8f0', true: '#bfdbfe' }}
              thumbColor={settings[item.key] ? '#1e3a8a' : '#94a3b8'}
            />
          </View>
        ))}
      </View>
    </ScrollView>
  );
};

const no = StyleSheet.create({
  header:      { padding: 20, paddingBottom: 8 },
  headerTitle: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  headerSub:   { fontSize: 13, color: '#94a3b8', marginTop: 4 },
  card:        { marginHorizontal: 16, backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 16, shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 3 },
  row:         { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13 },
  rowBorder:   { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#f1f5f9' },
  rowLeft:     { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 12 },
  iconBox:     { width: 36, height: 36, borderRadius: 10, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' },
  icon:        { fontSize: 18 },
  rowLabel:    { fontSize: 14, fontWeight: '600', color: '#1e293b' },
  rowSub:      { fontSize: 11, color: '#94a3b8', marginTop: 1 },
});

// ─── 4. Privacy Screen ────────────────────────────────────────────────────────

export const PrivacyScreen: React.FC = () => (
  <ScrollView style={sh.root} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
    <View style={pr.header}>
      <Text style={pr.icon}>🔒</Text>
      <Text style={pr.title}>Privacy Policy</Text>
      <Text style={pr.sub}>Last updated: January 2025</Text>
    </View>

    {[
      {
        heading: 'Data We Collect',
        body: 'We collect student information including name, class, attendance, exam marks, and fee records. This data is used solely for school management purposes.',
      },
      {
        heading: 'How We Use Your Data',
        body: 'Your data is used to provide attendance tracking, homework reminders, exam results, and fee notifications through this app.',
      },
      {
        heading: 'Data Storage',
        body: 'All data is securely stored on our servers. Local caching is used on your device for faster loading — this cache is cleared on logout.',
      },
      {
        heading: 'Third-Party Services',
        body: 'We use Firebase Cloud Messaging (FCM) for push notifications. No personal data is shared with advertisers or external parties.',
      },
      {
        heading: 'Your Rights',
        body: 'You may request data deletion or correction by contacting your school admin. Students cannot directly modify records through this app.',
      },
      {
        heading: 'Contact',
        body: 'For privacy concerns, contact your school administration directly.',
      },
    ].map((item, i) => (
      <View key={i} style={pr.block}>
        <Text style={pr.heading}>{item.heading}</Text>
        <Text style={pr.body}>{item.body}</Text>
      </View>
    ))}
  </ScrollView>
);

const pr = StyleSheet.create({
  header: { alignItems: 'center', padding: 28, backgroundColor: '#1e3a8a' },
  icon:   { fontSize: 36, marginBottom: 8 },
  title:  { fontSize: 22, fontWeight: '800', color: '#fff' },
  sub:    { fontSize: 12, color: '#bfdbfe', marginTop: 4 },
  block:  { marginHorizontal: 16, marginTop: 16, backgroundColor: '#fff', borderRadius: 14, padding: 16, shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 2 },
  heading:{ fontSize: 15, fontWeight: '700', color: '#1e293b', marginBottom: 6 },
  body:   { fontSize: 13, color: '#64748b', lineHeight: 20 },
});

// ─── 5. About Screen ──────────────────────────────────────────────────────────

export const AboutScreen: React.FC = () => (
  <ScrollView style={sh.root} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
    <View style={ab.hero}>
      <View style={ab.logoBox}>
        <Text style={ab.logoTxt}>SMS</Text>
      </View>
      <Text style={ab.appName}>School Management System</Text>
      <Text style={ab.version}>Version 1.0.0  •  Build 100</Text>
    </View>

    <SectionCard title="App Info" icon="ℹ️">
      <Row label="App Name"      value="School Management System" />
      <Row label="Version"       value="1.0.0" />
      <Row label="Platform"      value={Platform.OS === 'ios' ? 'iOS' : 'Android'} />
      <Row label="Developer"     value="Rethambal Tech" last />
    </SectionCard>

    <SectionCard title="Support" icon="🛠️">
      <TouchableOpacity
        style={[sh.row, sh.rowBorder]}
        onPress={() => Linking.openURL('mailto:support@rethambal.com')}
        activeOpacity={0.7}
      >
        <Text style={sh.label}>Email Support</Text>
        <Text style={[sh.value, { color: '#1e3a8a' }]}>support@rethambal.com</Text>
      </TouchableOpacity>
      <View style={sh.row}>
        <Text style={sh.label}>Website</Text>
        <Text style={[sh.value, { color: '#1e3a8a' }]}>rethambal.com</Text>
      </View>
    </SectionCard>

    <View style={ab.footer}>
      <Text style={ab.footerTxt}>© 2025 Rethambal. All rights reserved.</Text>
      <Text style={ab.footerSub}>Made with ❤️ for better education</Text>
    </View>
  </ScrollView>
);

const ab = StyleSheet.create({
  hero:      { alignItems: 'center', paddingVertical: 32, backgroundColor: '#1e3a8a' },
  logoBox:   { width: 72, height: 72, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center', marginBottom: 12, borderWidth: 2, borderColor: 'rgba(255,255,255,0.3)' },
  logoTxt:   { fontSize: 22, fontWeight: '900', color: '#fff', letterSpacing: 1 },
  appName:   { fontSize: 20, fontWeight: '800', color: '#fff' },
  version:   { fontSize: 12, color: '#bfdbfe', marginTop: 6 },
  footer:    { alignItems: 'center', padding: 32 },
  footerTxt: { fontSize: 12, color: '#94a3b8' },
  footerSub: { fontSize: 12, color: '#cbd5e1', marginTop: 4 },
});
