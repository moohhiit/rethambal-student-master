import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet, TouchableOpacity,
  ActivityIndicator, RefreshControl, Dimensions,
} from 'react-native';
import { supabase } from '../services/Supabase';
import CacheService, { CacheKeys, CacheTTL } from '../services/CacheService';
import useStudentSwitcher from '../Context/useStudentSwitcher';

const { width } = Dimensions.get('window');

// ─── Date helpers ─────────────────────────────────────────────────────────────

const startOfDay = (d: Date) => { const n = new Date(d); n.setHours(0,0,0,0); return n; };
const isToday     = (d: Date) => startOfDay(new Date()).getTime() === startOfDay(d).getTime();
const isYesterday = (d: Date) => {
  const y = startOfDay(new Date()); y.setDate(y.getDate() - 1);
  return y.getTime() === startOfDay(d).getTime();
};

const fmtDate = (s: string) => {
  const d = new Date(s);
  if (isToday(d))     return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

// ─── Types ────────────────────────────────────────────────────────────────────

interface Homework {
  id: string;
  date: string;
  title: string;
  description: string;
  status: string;
  subject?: { id: string; name: string };
  staff?: { users?: { first_name: string; last_name: string } };
  homework_submissions?: Array<{ id: string; status: string; submitted_at: string | null; student_id: string }>;
}

type FilterTab = 'All' | 'Pending' | 'Done';

// ─── Sub-components ───────────────────────────────────────────────────────────

const StatPill: React.FC<{ label: string; value: number; accent: string; bg: string }> = ({
  label, value, accent, bg,
}) => (
  <View style={[sp.pill, { backgroundColor: bg, borderColor: accent + '40' }]}>
    <Text style={[sp.value, { color: accent }]}>{value}</Text>
    <Text style={sp.label}>{label}</Text>
  </View>
);

const sp = StyleSheet.create({
  pill:  { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: 12, borderWidth: 1 },
  value: { fontSize: 22, fontWeight: '800' },
  label: { fontSize: 10, color: '#94a3b8', fontWeight: '600', marginTop: 2, textTransform: 'uppercase' },
});

const HomeworkCard: React.FC<{ hw: Homework; done: boolean }> = ({ hw, done }) => (
  <View style={[hc.card, done && hc.cardDone]}>
    {/* Top row */}
    <View style={hc.topRow}>
      <View style={hc.subjectChip}>
        <Text style={hc.subjectTxt} numberOfLines={1}>
          {hw.subject?.name ?? 'General'}
        </Text>
      </View>
      <View style={[hc.statusPill, done ? hc.donePill : hc.pendingPill]}>
        <Text style={[hc.statusTxt, done ? hc.doneTxt : hc.pendingTxt]}>
          {done ? '✓ Done' : '● Pending'}
        </Text>
      </View>
    </View>

    {/* Title */}
    <Text style={hc.title} numberOfLines={2}>{hw.title}</Text>

    {/* Description */}
    <Text style={hc.desc} numberOfLines={3}>{hw.description}</Text>

    {/* Footer */}
    <View style={hc.footer}>
      <View style={hc.dateRow}>
        <Text style={hc.dateIcon}>📅</Text>
        <Text style={hc.date}>{fmtDate(hw.date)}</Text>
      </View>
      {hw.staff?.users && (
        <Text style={hc.teacher} numberOfLines={1}>
          👨‍🏫 {hw.staff.users.first_name} {hw.staff.users.last_name}
        </Text>
      )}
    </View>

    {/* Left accent bar */}
    <View style={[hc.accent, { backgroundColor: done ? '#22c55e' : '#f59e0b' }]} />
  </View>
);

const hc = StyleSheet.create({
  card: {
    backgroundColor: '#fff', borderRadius: 14, padding: 14,
    marginBottom: 10, overflow: 'hidden',
    shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 8, elevation: 3,
  },
  cardDone: { opacity: 0.75 },
  accent: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },

  topRow:      { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, paddingLeft: 8 },
  subjectChip: { backgroundColor: '#eff6ff', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  subjectTxt:  { fontSize: 10, color: '#1e3a8a', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },

  statusPill:  { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  donePill:    { backgroundColor: '#dcfce7' },
  pendingPill: { backgroundColor: '#fef3c7' },
  statusTxt:   { fontSize: 10, fontWeight: '700' },
  doneTxt:     { color: '#16a34a' },
  pendingTxt:  { color: '#d97706' },

  title:  { fontSize: 15, fontWeight: '700', color: '#1e293b', marginBottom: 5, paddingLeft: 8, lineHeight: 21 },
  desc:   { fontSize: 13, color: '#64748b', lineHeight: 19, marginBottom: 10, paddingLeft: 8 },

  footer:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#f1f5f9' },
  dateRow:  { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dateIcon: { fontSize: 11 },
  date:     { fontSize: 11, color: '#94a3b8', fontWeight: '600' },
  teacher:  { fontSize: 11, color: '#94a3b8', maxWidth: width * 0.45 },
});

// ─── Main ─────────────────────────────────────────────────────────────────────

const HomeworkScreen: React.FC = () => {
  const { activeStudent, loading: studentLoading } = useStudentSwitcher();
  const [homeworkList, setHomeworkList]   = useState<Homework[]>([]);
  const [loading, setLoading]             = useState(true);
  const [refreshing, setRefreshing]       = useState(false);
  const [activeFilter, setActiveFilter]   = useState<FilterTab>('All');

  const fetchHomework = useCallback(async (force = false) => {
    if (!activeStudent?.classId || !activeStudent?.studentId) {
      setLoading(false);
      return;
    }

    const { data, error } = await CacheService.getOrFetch<Homework[]>(
      CacheKeys.studentHomework(activeStudent.studentId),
      async () => {
        const { data: hw, error: err } = await supabase
          .from('homework')
          .select(`
            id, date, title, description, status,
            subject:subjects(id, name),
            staff:staff(
              user_id,
              users:users!staff_user_id_fkey(first_name, last_name)
            ),
            homework_submissions!left(
              id, status, submitted_at, student_id
            )
          `)
          .eq('class_id', activeStudent.classId)
          .eq('status', 'Published')
          .order('date', { ascending: false })
          .limit(40);

        if (err) return { data: null, error: err };
        return { data: hw as Homework[], error: null };
      },
      CacheTTL.SHORT,
      force,
    );

    if (data) {
      // Filter submissions to only this student's
      const processed = data.map(hw => ({
        ...hw,
        homework_submissions: (hw.homework_submissions ?? []).filter(
          s => s.student_id === activeStudent.studentId,
        ),
      }));
      setHomeworkList(processed);
    }
    setLoading(false);
    setRefreshing(false);
  }, [activeStudent?.studentId, activeStudent?.classId]);

  useEffect(() => {
    if (activeStudent?.studentId) { setLoading(true); fetchHomework(); }
  }, [activeStudent?.studentId]);

  const onRefresh = () => { setRefreshing(true); fetchHomework(true); };

  // ── Derived data ────────────────────────────────────────────────────────
  const isDone = (hw: Homework) =>
    hw.homework_submissions?.[0]?.status === 'Submitted';

  const total   = homeworkList.length;
  const done    = homeworkList.filter(isDone).length;
  const pending = total - done;

  const todayHW     = homeworkList.filter(hw => isToday(new Date(hw.date)));
  const todayDone   = todayHW.filter(isDone).length;

  const filtered = homeworkList.filter(hw => {
    if (activeFilter === 'Done')    return isDone(hw);
    if (activeFilter === 'Pending') return !isDone(hw);
    return true;
  });

  const TABS: FilterTab[] = ['All', 'Pending', 'Done'];

  // ── Loading ──────────────────────────────────────────────────────────
  if (studentLoading || loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={s.loadTxt}>Loading homework…</Text>
      </View>
    );
  }

  return (
    <View style={s.root}>

      {/* ── STATS ROW ────────────────────────────────────────────────── */}
      <View style={s.statsRow}>
        <StatPill label="Total"   value={total}   accent="#1e3a8a" bg="#eff6ff" />
        <StatPill label="Pending" value={pending} accent="#f59e0b" bg="#fffbeb" />
        <StatPill label="Done"    value={done}    accent="#16a34a" bg="#f0fdf4" />
      </View>

      {/* ── TODAY STATUS ─────────────────────────────────────────────── */}
      {todayHW.length > 0 && (
        <View style={s.todayBanner}>
          <View style={s.todayLeft}>
            <Text style={s.todayIcon}>📅</Text>
            <View>
              <Text style={s.todayTitle}>Today's Homework</Text>
              <Text style={s.todaySub}>
                {todayDone} of {todayHW.length} completed
              </Text>
            </View>
          </View>
          {/* Progress bar */}
          <View style={s.todayBarWrap}>
            <View style={[
              s.todayBarFill,
              { width: `${todayHW.length > 0 ? Math.round((todayDone / todayHW.length) * 100) : 0}%` as any },
            ]} />
          </View>
        </View>
      )}

      {/* ── FILTER TABS ──────────────────────────────────────────────── */}
      <View style={s.tabsWrap}>
        {TABS.map(tab => (
          <TouchableOpacity
            key={tab}
            style={[s.tab, activeFilter === tab && s.tabActive]}
            onPress={() => setActiveFilter(tab)}
            activeOpacity={0.7}
          >
            <Text style={[s.tabTxt, activeFilter === tab && s.tabTxtActive]}>
              {tab}
              {tab === 'Pending' && pending > 0 ? ` (${pending})` : ''}
              {tab === 'Done'    && done    > 0 ? ` (${done})`    : ''}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* ── HOMEWORK LIST ────────────────────────────────────────────── */}
      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />
        }
      >
        {filtered.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyIcon}>
              {activeFilter === 'Done' ? '📭' : activeFilter === 'Pending' ? '🎉' : '📚'}
            </Text>
            <Text style={s.emptyTitle}>
              {activeFilter === 'Done'    ? 'No completed homework yet'  :
               activeFilter === 'Pending' ? 'All homework done!'          :
               'No homework assigned yet'}
            </Text>
            <Text style={s.emptySub}>
              {activeFilter === 'Pending' ? 'Great job keeping up! 🎊' : 'Pull down to refresh'}
            </Text>
          </View>
        ) : (
          filtered.map(hw => (
            <HomeworkCard key={hw.id} hw={hw} done={isDone(hw)} />
          ))
        )}
        <View style={{ height: 100 }} />
      </ScrollView>

    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  root:   { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' },
  loadTxt:{ marginTop: 10, fontSize: 14, color: '#94a3b8' },

  // Stats
  statsRow: { flexDirection: 'row', gap: 10, padding: 16, paddingBottom: 8 },

  // Today banner
  todayBanner: {
    marginHorizontal: 16, marginBottom: 8,
    backgroundColor: '#fff', borderRadius: 14, padding: 14,
    shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 8, elevation: 3,
    borderLeftWidth: 4, borderLeftColor: '#1e3a8a',
  },
  todayLeft:    { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  todayIcon:    { fontSize: 22 },
  todayTitle:   { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  todaySub:     { fontSize: 12, color: '#64748b', marginTop: 1 },
  todayBarWrap: { height: 6, backgroundColor: '#f1f5f9', borderRadius: 3, overflow: 'hidden' },
  todayBarFill: { height: '100%', backgroundColor: '#1e3a8a', borderRadius: 3 },

  // Filter tabs
  tabsWrap: {
    flexDirection: 'row', gap: 8,
    paddingHorizontal: 16, paddingBottom: 10,
  },
  tab: {
    flex: 1, paddingVertical: 8, borderRadius: 10,
    backgroundColor: '#fff', alignItems: 'center',
    borderWidth: 1.5, borderColor: '#e2e8f0',
  },
  tabActive: { backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' },
  tabTxt:    { fontSize: 12, fontWeight: '700', color: '#94a3b8' },
  tabTxtActive: { color: '#fff' },

  // Scroll
  scroll:        { flex: 1 },
  scrollContent: { paddingHorizontal: 16 },

  // Empty
  empty:      { alignItems: 'center', paddingTop: 60 },
  emptyIcon:  { fontSize: 44, marginBottom: 12 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#1e293b', marginBottom: 6 },
  emptySub:   { fontSize: 13, color: '#94a3b8' },
});

export default HomeworkScreen;