import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  ActivityIndicator, RefreshControl, Platform, Image,
} from 'react-native';
import { supabase } from '../services/Supabase';
import CacheService, { CacheKeys, CacheTTL } from '../services/CacheService';
import { useStudentSwitcher } from '../Context/useStudentSwitcher';

// ─── Types ────────────────────────────────────────────────────────────────────

interface FullStudentData {
  // User table
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  date_of_birth: string | null;
  gender: string | null;
  blood_group: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  photo_url: string | null;
  // Student table
  admission_number: string;
  roll_number: string | null;
  admission_date: string;
  previous_school: string | null;
  medical_conditions: string | null;
  allergies: string | null;
  religion: string | null;
  category: string | null;
  aadhar_number: string | null;
  transport_required: boolean;
  hostel_required: boolean;
  status: string;
  // Class
  class_name: string | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const fmt = (val: string | null | undefined, fallback = '—') =>
  val?.trim() ? val.trim() : fallback;

const fmtDate = (d: string | null) => {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric',
  });
};

const capitalize = (s: string | null) =>
  s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '—';

// ─── Sub-components ───────────────────────────────────────────────────────────

const Section: React.FC<{ title: string; icon: string; children: React.ReactNode }> = ({
  title, icon, children,
}) => (
  <View style={s.section}>
    <View style={s.sectionHeader}>
      <Text style={s.sectionIcon}>{icon}</Text>
      <Text style={s.sectionTitle}>{title}</Text>
    </View>
    <View style={s.sectionCard}>{children}</View>
  </View>
);

const Row: React.FC<{ label: string; value: string; last?: boolean }> = ({
  label, value, last = false,
}) => (
  <View style={[s.row, !last && s.rowBorder]}>
    <Text style={s.rowLabel}>{label}</Text>
    <Text style={s.rowValue} numberOfLines={2}>{value}</Text>
  </View>
);

const Badge: React.FC<{ label: string; color: string; bg: string }> = ({ label, color, bg }) => (
  <View style={[s.badge, { backgroundColor: bg }]}>
    <Text style={[s.badgeTxt, { color }]}>{label}</Text>
  </View>
);

// ─── Main ─────────────────────────────────────────────────────────────────────

const MyDetailsScreen: React.FC = () => {
  const { activeStudent } = useStudentSwitcher();
  const [data, setData] = useState<FullStudentData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchDetails = async (force = false) => {
    if (!activeStudent?.studentId || !activeStudent?.userId) return;

    const cacheKey = `cache:s:${activeStudent.studentId}:fulldetails`;

    const { data: cached } = await CacheService.getOrFetch<FullStudentData>(
      cacheKey,
      async () => {
        // Fetch user + student joined
        const { data: userData, error: uErr } = await supabase
          .from('users')
          .select(`
            first_name, last_name, email, phone,
            date_of_birth, gender, blood_group,
            address, city, state, pincode, photo_url
          `)
          .eq('id', activeStudent.userId)
          .single();

        if (uErr) return { data: null, error: uErr };

        const { data: stuData, error: sErr } = await supabase
          .from('students')
          .select(`
            admission_number, roll_number, admission_date,
            previous_school, medical_conditions, allergies,
            religion, category, aadhar_number,
            transport_required, hostel_required, status,
            class:classes!students_class_id_fkey(
              grade:grades!classes_grade_id_fkey(grade),
              section:sections!classes_section_id_fkey(section)
            )
          `)
          .eq('id', activeStudent.studentId)
          .single();

        if (sErr) return { data: null, error: sErr };

        const cls = (stuData as any)?.class;
        const grade = cls?.grade?.grade ?? '';
        const section = cls?.section?.section ?? '';
        const class_name = grade
          ? `${grade}${section ? ' - ' + section : ''}`
          : null;

        const merged: FullStudentData = {
          ...userData as any,
          ...stuData as any,
          class_name,
        };

        return { data: merged, error: null };
      },
      CacheTTL.PROFILE,
      force,
    );

    if (cached) setData(cached);
    setLoading(false);
    setRefreshing(false);
  };

  useEffect(() => { fetchDetails(); }, [activeStudent?.studentId]);

  const onRefresh = () => { setRefreshing(true); fetchDetails(true); };

  if (loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={s.loadTxt}>Loading details…</Text>
      </View>
    );
  }

  if (!data) {
    return (
      <View style={s.center}>
        <Text style={s.emptyIcon}>😕</Text>
        <Text style={s.emptyTxt}>Could not load student details.</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={s.root}
      contentContainerStyle={{ paddingBottom: 100 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />}
    >
      {/* ── Avatar + name hero ─────────────────────────────────────── */}
      <View style={s.hero}>
        {data.photo_url ? (
          <Image source={{ uri: data.photo_url }} style={s.heroAvatar} resizeMode="cover" />
        ) : (
          <View style={s.heroAvatarPlaceholder}>
            <Text style={s.heroInitial}>{data.first_name.charAt(0).toUpperCase()}</Text>
          </View>
        )}
        <Text style={s.heroName}>{data.first_name} {data.last_name}</Text>
        <View style={s.heroBadges}>
          <Badge
            label={data.status === 'active' ? '● Active' : '● Inactive'}
            color={data.status === 'active' ? '#16a34a' : '#dc2626'}
            bg={data.status === 'active' ? '#dcfce7' : '#fee2e2'}
          />
          {data.class_name && (
            <Badge label={`Class ${data.class_name}`} color="#1e3a8a" bg="#eff6ff" />
          )}
        </View>
      </View>

      {/* ── Personal ───────────────────────────────────────────────── */}
      <Section title="Personal Information" icon="👤">
        <Row label="Full Name" value={`${data.first_name} ${data.last_name}`} />
        <Row label="Gender" value={capitalize(data.gender)} />
        <Row label="Date of Birth" value={fmtDate(data.date_of_birth)} />
        <Row label="Blood Group" value={fmt(data.blood_group)} />
        <Row label="Religion" value={capitalize(data.religion)} />
        <Row label="Category" value={fmt(data.category)} last />
      </Section>

      {/* ── Contact ────────────────────────────────────────────────── */}
      <Section title="Contact Information" icon="📞">
        <Row label="Mobile" value={fmt(data.phone)} />
        <Row label="Email" value={fmt(data.email)} />
        <Row label="Address" value={fmt(data.address)} />
        <Row label="City" value={fmt(data.city)} />
        <Row label="State" value={fmt(data.state)} />
        <Row label="Pincode" value={fmt(data.pincode)} last />
      </Section>

      {/* ── Academic ───────────────────────────────────────────────── */}
      <Section title="Academic Information" icon="🎓">
        <Row label="Admission No." value={fmt(data.admission_number)} />
        <Row label="Roll No." value={fmt(data.roll_number)} />
        <Row label="Class" value={fmt(data.class_name)} />
        <Row label="Admission Date" value={fmtDate(data.admission_date)} />
        <Row label="Previous School" value={fmt(data.previous_school)} last />
      </Section>

      {/* ── Medical ────────────────────────────────────────────────── */}
      <Section title="Medical Information" icon="🏥">
        <Row label="Aadhar No." value={data.aadhar_number ? `XXXX-XXXX-${data.aadhar_number.slice(-4)}` : '—'} />
        <Row label="Medical Conditions" value={fmt(data.medical_conditions)} />
        <Row label="Allergies" value={fmt(data.allergies)} last />
      </Section>

    </ScrollView>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' },
  loadTxt: { marginTop: 10, fontSize: 14, color: '#94a3b8' },
  emptyIcon: { fontSize: 40, marginBottom: 8 },
  emptyTxt: { fontSize: 14, color: '#94a3b8' },

  // Hero
  hero: { alignItems: 'center', paddingVertical: 28, backgroundColor: '#1e3a8a' },
  heroAvatar: { width: 88, height: 88, borderRadius: 44, borderWidth: 3, borderColor: 'rgba(255,255,255,0.6)' },
  heroAvatarPlaceholder: { width: 88, height: 88, borderRadius: 44, backgroundColor: 'rgba(255,255,255,0.15)', borderWidth: 3, borderColor: 'rgba(255,255,255,0.4)', justifyContent: 'center', alignItems: 'center' },
  heroInitial: { fontSize: 36, fontWeight: '800', color: '#ffffff' },
  heroName: { fontSize: 22, fontWeight: '800', color: '#ffffff', marginTop: 12 },
  heroBadges: { flexDirection: 'row', gap: 8, marginTop: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  badgeTxt: { fontSize: 12, fontWeight: '700' },

  // Section
  section: { marginTop: 20, paddingHorizontal: 16 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  sectionIcon: { fontSize: 16 },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.6 },
  sectionCard: { backgroundColor: '#ffffff', borderRadius: 14, paddingHorizontal: 16, shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 3 },

  // Row
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 13 },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#f1f5f9' },
  rowLabel: { fontSize: 13, color: '#94a3b8', fontWeight: '500', flex: 1 },
  rowValue: { fontSize: 14, color: '#1e293b', fontWeight: '600', flex: 1.4, textAlign: 'right' },
});

export default MyDetailsScreen;
