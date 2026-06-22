import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet, TouchableOpacity,
  ActivityIndicator, RefreshControl, Dimensions, Modal,
} from 'react-native';
import { supabase } from '../services/Supabase';
import CacheService, { CacheKeys, CacheTTL } from '../services/CacheService';
import useStudentSwitcher from '../Context/useStudentSwitcher';

const { width } = Dimensions.get('window');

// ─── Constants ────────────────────────────────────────────────────────────────

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Subtle colors per subject (cycles through)
const SUBJECT_COLORS = [
  { bg: '#eff6ff', border: '#bfdbfe', text: '#1e3a8a' },
  { bg: '#f0fdf4', border: '#bbf7d0', text: '#166534' },
  { bg: '#fff7ed', border: '#fed7aa', text: '#9a3412' },
  { bg: '#fdf4ff', border: '#e9d5ff', text: '#6b21a8' },
  { bg: '#fef2f2', border: '#fecaca', text: '#991b1b' },
  { bg: '#f0fdfa', border: '#99f6e4', text: '#0f766e' },
  { bg: '#fffbeb', border: '#fde68a', text: '#92400e' },
];

// ─── Types ────────────────────────────────────────────────────────────────────

interface Period {
  id: string;
  period_number: number;
  start_time: string;
  end_time: string;
}

interface TimetableEntry {
  id: string;
  day: string;
  period: Period;
  subject: { id: string; name: string; code: string };
  staff: { user_id: string; users?: { first_name: string; last_name: string } };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const getCurrentDay = (): string => {
  const idx = new Date().getDay(); // 0 = Sun
  return idx === 0 || idx === 7 ? 'Monday' : DAYS[idx - 1];
};

const fmt12 = (t: string) => {
  if (!t) return '';
  const [h, m] = t.split(':');
  const hr = parseInt(h);
  return `${hr > 12 ? hr - 12 : hr || 12}:${m} ${hr >= 12 ? 'PM' : 'AM'}`;
};

// Deterministic color per subject name
const subjectColor = (name: string) =>
  SUBJECT_COLORS[name.charCodeAt(0) % SUBJECT_COLORS.length];

// ─── Sub-components ───────────────────────────────────────────────────────────

// Day tab pill
const DayTab: React.FC<{
  day: string; selected: boolean; isToday: boolean; onPress: () => void;
}> = ({ day, selected, isToday, onPress }) => (
  <TouchableOpacity
    style={[dt.pill, selected && dt.pillActive, isToday && !selected && dt.pillToday]}
    onPress={onPress}
    activeOpacity={0.7}
  >
    <Text style={[dt.label, selected && dt.labelActive]}>{day.slice(0, 3)}</Text>
    {isToday && <View style={[dt.dot, selected && dt.dotActive]} />}
  </TouchableOpacity>
);

const dt = StyleSheet.create({
  pill:        { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: '#f1f5f9', marginRight: 8, alignItems: 'center' },
  pillActive:  { backgroundColor: '#1e3a8a' },
  pillToday:   { backgroundColor: '#eff6ff', borderWidth: 1.5, borderColor: '#1e3a8a' },
  label:       { fontSize: 13, fontWeight: '700', color: '#94a3b8' },
  labelActive: { color: '#ffffff' },
  dot:         { width: 4, height: 4, borderRadius: 2, backgroundColor: '#1e3a8a', marginTop: 3 },
  dotActive:   { backgroundColor: '#fff' },
});

// Period card (day view)
const PeriodCard: React.FC<{ period: Period; entry: TimetableEntry | undefined; idx: number }> = ({
  period, entry, idx,
}) => {
  const color = entry ? subjectColor(entry.subject.name) : null;

  return (
    <View style={[pc.card, entry && { borderLeftColor: color!.border, borderLeftWidth: 4 }]}>
      {/* Left: period number + time */}
      <View style={pc.left}>
        <View style={pc.numBox}>
          <Text style={pc.num}>{period.period_number}</Text>
        </View>
        <Text style={pc.time}>{fmt12(period.start_time)}</Text>
        <Text style={pc.timeSep}>↓</Text>
        <Text style={pc.time}>{fmt12(period.end_time)}</Text>
      </View>

      {/* Divider */}
      <View style={pc.divider} />

      {/* Right: subject info */}
      {entry ? (
        <View style={pc.right}>
          <View style={[pc.subjectChip, { backgroundColor: color!.bg }]}>
            <Text style={[pc.subjectCode, { color: color!.text }]}>
              {entry.subject.code ?? entry.subject.name.slice(0, 4).toUpperCase()}
            </Text>
          </View>
          <Text style={pc.subjectName} numberOfLines={2}>{entry.subject.name}</Text>
          {entry.staff?.users && (
            <Text style={pc.teacher} numberOfLines={1}>
              👨‍🏫 {entry.staff.users.first_name} {entry.staff.users.last_name}
            </Text>
          )}
        </View>
      ) : (
        <View style={pc.right}>
          <Text style={pc.free}>Free Period</Text>
        </View>
      )}
    </View>
  );
};

const pc = StyleSheet.create({
  card:        { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 14, marginBottom: 10, overflow: 'hidden', shadowColor: '#1e3a8a', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 8, elevation: 3, borderLeftWidth: 4, borderLeftColor: '#f1f5f9' },
  left:        { width: 72, alignItems: 'center', paddingVertical: 14, backgroundColor: '#f8fafc' },
  numBox:      { width: 30, height: 30, borderRadius: 15, backgroundColor: '#1e3a8a', justifyContent: 'center', alignItems: 'center', marginBottom: 8 },
  num:         { fontSize: 14, fontWeight: '800', color: '#fff' },
  time:        { fontSize: 9, color: '#64748b', fontWeight: '600' },
  timeSep:     { fontSize: 8, color: '#cbd5e1', marginVertical: 1 },
  divider:     { width: StyleSheet.hairlineWidth, backgroundColor: '#e2e8f0', marginVertical: 8 },
  right:       { flex: 1, paddingHorizontal: 14, paddingVertical: 14, justifyContent: 'center' },
  subjectChip: { alignSelf: 'flex-start', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, marginBottom: 5 },
  subjectCode: { fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  subjectName: { fontSize: 15, fontWeight: '700', color: '#1e293b', marginBottom: 4, lineHeight: 20 },
  teacher:     { fontSize: 11, color: '#94a3b8' },
  free:        { fontSize: 14, color: '#cbd5e1', fontStyle: 'italic' },
});

// ─── Main ─────────────────────────────────────────────────────────────────────

const TimetableScreen: React.FC = () => {
  const { activeStudent, loading: studentLoading } = useStudentSwitcher();
  const [timetable, setTimetable]   = useState<TimetableEntry[]>([]);
  const [periods, setPeriods]       = useState<Period[]>([]);
  const [loading, setLoading]       = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string>(getCurrentDay());
  const [viewMode, setViewMode]     = useState<'day' | 'week'>('day');
  const [showModal, setShowModal]   = useState(false);

  const fetchTimetable = useCallback(async (force = false) => {
    if (!activeStudent?.classId) { setLoading(false); return; }

    // Periods (fairly static — cache 7 days)
    const { data: periodsData } = await CacheService.getOrFetch<Period[]>(
      'cache:school:periods',
      () => supabase.from('periods').select('*').order('period_number', { ascending: true }),
      CacheTTL.STATIC,
      force,
    );

    // Timetable for this class
    const { data: ttData } = await CacheService.getOrFetch<TimetableEntry[]>(
      CacheKeys.studentTimetable(activeStudent.classId),
      () => supabase.from('timetable').select(`
          id, day,
          period:periods(id, period_number, start_time, end_time),
          subject:subjects(id, name, code),
          staff:staff(
            user_id,
            users:users!staff_user_id_fkey(first_name, last_name)
          )
        `).eq('class_id', activeStudent.classId),
      CacheTTL.STANDARD,
      force,
    );

    if (periodsData) setPeriods(periodsData);
    if (ttData)      setTimetable(ttData as TimetableEntry[]);

    setLoading(false);
    setRefreshing(false);
  }, [activeStudent?.classId]);

  useEffect(() => {
    if (activeStudent?.classId) { setLoading(true); fetchTimetable(); }
  }, [activeStudent?.classId]);

  const onRefresh = () => { setRefreshing(true); fetchTimetable(true); };

  // ── Derived ────────────────────────────────────────────────────────────
  const getDay = (day: string) =>
    timetable
      .filter(e => e.day === day)
      .sort((a, b) => a.period.period_number - b.period.period_number);

  const grid: Record<string, Record<number, TimetableEntry>> = {};
  DAYS.forEach(day => {
    grid[day] = {};
    getDay(day).forEach(e => { grid[day][e.period.period_number] = e; });
  });

  const todayName = getCurrentDay();
  const dayEntries = getDay(selectedDay);
  const classCount = dayEntries.length;
  const freeCount  = periods.length - classCount;

  // ── Loading ────────────────────────────────────────────────────────────
  if (studentLoading || loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={s.loadTxt}>Loading timetable…</Text>
      </View>
    );
  }

  return (
    <View style={s.root}>

      {/* ── DAY TABS ────────────────────────────────────────────────── */}
      <View style={s.tabsOuter}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabsScroll}>
          {DAYS.map(day => (
            <DayTab
              key={day}
              day={day}
              selected={selectedDay === day}
              isToday={day === todayName}
              onPress={() => { setSelectedDay(day); setViewMode('day'); }}
            />
          ))}
        </ScrollView>
      </View>

      {/* ── DAY SUMMARY STRIP ───────────────────────────────────────── */}
      <View style={s.summaryStrip}>
        <View style={s.summaryItem}>
          <Text style={s.summaryVal}>{periods.length}</Text>
          <Text style={s.summaryLbl}>Periods</Text>
        </View>
        <View style={s.summaryDiv} />
        <View style={s.summaryItem}>
          <Text style={[s.summaryVal, { color: '#1e3a8a' }]}>{classCount}</Text>
          <Text style={s.summaryLbl}>Classes</Text>
        </View>
        <View style={s.summaryDiv} />
        <View style={s.summaryItem}>
          <Text style={[s.summaryVal, { color: '#94a3b8' }]}>{freeCount}</Text>
          <Text style={s.summaryLbl}>Free</Text>
        </View>
        <View style={{ flex: 1 }} />
        {/* Week toggle */}
        <TouchableOpacity
          style={s.weekToggle}
          onPress={() => setViewMode(v => v === 'day' ? 'week' : 'day')}
          activeOpacity={0.7}
        >
          <Text style={s.weekToggleTxt}>
            {viewMode === 'day' ? '📊 Week' : '📅 Day'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── CONTENT ─────────────────────────────────────────────────── */}
      {periods.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.emptyIcon}>🗓</Text>
          <Text style={s.emptyTitle}>No timetable available</Text>
          <Text style={s.emptySub}>Pull down to refresh</Text>
        </View>
      ) : viewMode === 'day' ? (

        /* ── DAY VIEW ─────────────────────────────────────────────── */
        <ScrollView
          style={s.scroll}
          contentContainerStyle={s.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />}
        >
          {periods.map((p, i) => (
            <PeriodCard key={p.id} period={p} entry={grid[selectedDay][p.period_number]} idx={i} />
          ))}
          <View style={{ height: 100 }} />
        </ScrollView>

      ) : (

        /* ── WEEK VIEW ────────────────────────────────────────────── */
        <ScrollView
          style={s.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />}
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.weekOuter}>
            <View>
              {/* Header */}
              <View style={wk.headerRow}>
                <View style={wk.periodHeaderCell}>
                  <Text style={wk.headerTxt}>Period</Text>
                </View>
                {DAYS.map(day => (
                  <TouchableOpacity
                    key={day}
                    style={[wk.dayHeaderCell, day === todayName && wk.dayHeaderToday, day === selectedDay && wk.dayHeaderSelected]}
                    onPress={() => { setSelectedDay(day); setViewMode('day'); }}
                    activeOpacity={0.8}
                  >
                    <Text style={[wk.headerTxt, (day === todayName || day === selectedDay) && { color: '#fff' }]}>
                      {day.slice(0, 3)}
                    </Text>
                    {day === todayName && <View style={wk.todayDot} />}
                  </TouchableOpacity>
                ))}
              </View>

              {/* Rows */}
              {periods.map((p, ri) => (
                <View key={p.id} style={[wk.row, ri % 2 === 1 && wk.rowAlt]}>
                  {/* Period cell */}
                  <View style={wk.periodCell}>
                    <Text style={wk.periodNum}>{p.period_number}</Text>
                    <Text style={wk.periodTime}>{fmt12(p.start_time)}</Text>
                  </View>
                  {/* Day cells */}
                  {DAYS.map(day => {
                    const e = grid[day][p.period_number];
                    const color = e ? subjectColor(e.subject.name) : null;
                    return (
                      <View key={day} style={[wk.cell, e && { backgroundColor: color!.bg }]}>
                        {e ? (
                          <>
                            <Text style={[wk.cellSubject, { color: color!.text }]} numberOfLines={2}>
                              {e.subject.name}
                            </Text>
                            <Text style={wk.cellTeacher} numberOfLines={1}>
                              {e.staff?.users
                                ? `${e.staff.users.first_name.charAt(0)}. ${e.staff.users.last_name}`
                                : ''}
                            </Text>
                          </>
                        ) : (
                          <Text style={wk.cellFree}>—</Text>
                        )}
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
          <View style={{ height: 100 }} />
        </ScrollView>
      )}

      {/* ── DAY PICKER MODAL ────────────────────────────────────────── */}
      <Modal visible={showModal} transparent animationType="slide" onRequestClose={() => setShowModal(false)}>
        <View style={mo.overlay}>
          <View style={mo.sheet}>
            <View style={mo.handle} />
            <View style={mo.header}>
              <Text style={mo.title}>Select Day</Text>
              <TouchableOpacity onPress={() => setShowModal(false)} style={mo.closeBtn}>
                <Text style={mo.closeTxt}>✕</Text>
              </TouchableOpacity>
            </View>
            {DAYS.map(day => {
              const isT = day === todayName;
              const isSel = day === selectedDay;
              return (
                <TouchableOpacity
                  key={day}
                  style={[mo.dayRow, isSel && mo.dayRowActive]}
                  onPress={() => { setSelectedDay(day); setViewMode('day'); setShowModal(false); }}
                  activeOpacity={0.7}
                >
                  <Text style={[mo.dayName, isSel && mo.dayNameActive]}>{day}</Text>
                  <View style={mo.dayRight}>
                    {isT && <View style={mo.todayBadge}><Text style={mo.todayBadgeTxt}>Today</Text></View>}
                    {isSel && <Text style={mo.check}>✓</Text>}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </Modal>

    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  root:   { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f8fafc' },
  loadTxt:{ marginTop: 10, fontSize: 14, color: '#94a3b8' },

  // Tabs
  tabsOuter:  { backgroundColor: '#fff', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e2e8f0' },
  tabsScroll: { paddingHorizontal: 16 },

  // Summary strip
  summaryStrip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#fff', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#f1f5f9' },
  summaryItem:  { alignItems: 'center', minWidth: 48 },
  summaryVal:   { fontSize: 18, fontWeight: '800', color: '#1e293b' },
  summaryLbl:   { fontSize: 9, color: '#94a3b8', fontWeight: '600', textTransform: 'uppercase', marginTop: 1 },
  summaryDiv:   { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: '#e2e8f0', marginHorizontal: 12 },
  weekToggle:   { backgroundColor: '#1e3a8a', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  weekToggleTxt:{ fontSize: 12, color: '#fff', fontWeight: '700' },

  // Scroll
  scroll:        { flex: 1 },
  scrollContent: { padding: 16 },
  weekOuter:     { padding: 16 },

  // Empty
  empty:      { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 80 },
  emptyIcon:  { fontSize: 44, marginBottom: 12 },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: '#1e293b' },
  emptySub:   { fontSize: 13, color: '#94a3b8', marginTop: 4 },
});

// Week view styles
const wk = StyleSheet.create({
  headerRow:        { flexDirection: 'row', marginBottom: 4 },
  periodHeaderCell: { width: 64, backgroundColor: '#f1f5f9', borderRadius: 8, padding: 8, marginRight: 4, justifyContent: 'center', alignItems: 'center' },
  dayHeaderCell:    { width: 96, backgroundColor: '#f1f5f9', borderRadius: 8, padding: 8, marginRight: 4, alignItems: 'center' },
  dayHeaderToday:   { backgroundColor: '#22c55e' },
  dayHeaderSelected:{ backgroundColor: '#1e3a8a' },
  headerTxt:        { fontSize: 12, fontWeight: '700', color: '#64748b' },
  todayDot:         { width: 4, height: 4, borderRadius: 2, backgroundColor: '#fff', marginTop: 3 },
  row:              { flexDirection: 'row', marginBottom: 4 },
  rowAlt:           { opacity: 0.95 },
  periodCell:       { width: 64, backgroundColor: '#f8fafc', borderRadius: 8, padding: 8, marginRight: 4, justifyContent: 'center', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: '#e2e8f0' },
  periodNum:        { fontSize: 15, fontWeight: '800', color: '#1e3a8a' },
  periodTime:       { fontSize: 8, color: '#94a3b8', marginTop: 2, fontWeight: '600' },
  cell:             { width: 96, minHeight: 68, backgroundColor: '#fff', borderRadius: 8, padding: 8, marginRight: 4, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: '#e2e8f0' },
  cellSubject:      { fontSize: 11, fontWeight: '700', lineHeight: 15, marginBottom: 3 },
  cellTeacher:      { fontSize: 9, color: '#94a3b8' },
  cellFree:         { fontSize: 13, color: '#e2e8f0', textAlign: 'center', fontWeight: '700' },
});

// Modal styles
const mo = StyleSheet.create({
  overlay:       { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet:         { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingBottom: 40, paddingTop: 12 },
  handle:        { width: 40, height: 4, borderRadius: 2, backgroundColor: '#e2e8f0', alignSelf: 'center', marginBottom: 16 },
  header:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#f1f5f9' },
  title:         { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  closeBtn:      { width: 32, height: 32, borderRadius: 16, backgroundColor: '#f1f5f9', justifyContent: 'center', alignItems: 'center' },
  closeTxt:      { fontSize: 15, color: '#64748b', fontWeight: '700' },
  dayRow:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 12, borderRadius: 12, marginBottom: 6, backgroundColor: '#f8fafc' },
  dayRowActive:  { backgroundColor: '#eff6ff', borderWidth: 1.5, borderColor: '#1e3a8a' },
  dayName:       { fontSize: 16, fontWeight: '600', color: '#1e293b' },
  dayNameActive: { color: '#1e3a8a', fontWeight: '800' },
  dayRight:      { flexDirection: 'row', alignItems: 'center', gap: 8 },
  todayBadge:    { backgroundColor: '#22c55e', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  todayBadgeTxt: { fontSize: 11, color: '#fff', fontWeight: '700' },
  check:         { fontSize: 18, color: '#1e3a8a', fontWeight: '800' },
});

export default TimetableScreen;