import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Dimensions,
} from 'react-native';

import { useStudentSwitcher } from '../Context/useStudentSwitcher';
import { supabase } from '../services/Supabase';
import CacheService, { CacheKeys, CacheTTL } from '../services/CacheService';

const { width: SW } = Dimensions.get('window');

// ─── Design Tokens ────────────────────────────────────────────────────────────

const T = {
  ink: '#0a0f1e',
  inkMid: '#3d4a6b',
  inkLight: '#7b8aad',
  inkFaint: '#c4cde0',
  bg: '#f4f6fb',
  surface: '#ffffff',
  navy: '#0f2d6e',
  amber: '#f59e0b',
  amberBg: '#fffbeb',
  green: '#059669',
  greenBg: '#ecfdf5',
  red: '#dc2626',
  redBg: '#fef2f2',
  blue: '#2563eb',
  blueBg: '#eff6ff',
};

const SHADOW_SM = {
  shadowColor: '#0a1a3e',
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.06,
  shadowRadius: 4,
  elevation: 2,
};
const SHADOW_MD = {
  shadowColor: '#0a1a3e',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.09,
  shadowRadius: 8,
  elevation: 3,
};

// ─── Types ────────────────────────────────────────────────────────────────────

interface AttendanceSummary {
  total: number; present: number; absent: number; late: number; percentage: number;
}
interface TimetableEntry {
  id: string; day: string;
  subject: { name: string; code: string };
  period: { period_number: number; start_time: string; end_time: string };
  staff: { user: { first_name: string; last_name: string } };
}
interface HomeworkItem {
  id: string; title: string; description: string; date: string;
  subject: { name: string }; status?: string;
}
interface ExamMark {
  id: string; total_marks: number; percentage: number; grade: string; status: string;
  exam: { name: string; total_max_marks: number; date: string; subject: { name: string } };
}
interface FeeStatus {
  totalDue: number; totalPaid: number; pending: number; lastPayment: string | null;
}
interface Announcement {
  id: string; title: string; content: string; category: string;
  priority: string; posted_date: string;
}
interface DashboardData {
  attendance: AttendanceSummary | null;
  todayTimetable: TimetableEntry[];
  pendingHomework: HomeworkItem[];
  recentMarks: ExamMark[];
  feeStatus: FeeStatus | null;
  announcements: Announcement[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const fmt12 = (t: string) => {
  if (!t) return '';
  const [h, m] = t.split(':');
  const hr = parseInt(h);
  return `${hr > 12 ? hr - 12 : hr || 12}:${m} ${hr >= 12 ? 'PM' : 'AM'}`;
};

const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

const gradeColor = (g: string) => {
  if (['A+', 'A', 'O'].includes(g)) return T.green;
  if (['B+', 'B'].includes(g)) return T.blue;
  if (['C+', 'C'].includes(g)) return T.amber;
  return T.red;
};
const gradeBg = (g: string) => {
  if (['A+', 'A', 'O'].includes(g)) return T.greenBg;
  if (['B+', 'B'].includes(g)) return T.blueBg;
  if (['C+', 'C'].includes(g)) return T.amberBg;
  return T.redBg;
};

const priorityColor = (p: string) => {
  if (p?.toLowerCase() === 'high') return T.red;
  if (p?.toLowerCase() === 'medium') return T.amber;
  return T.green;
};

// ─── Shared micro-components ──────────────────────────────────────────────────

const Tag: React.FC<{ label: string; color: string; bg: string }> = ({ label, color, bg }) => (
  <View style={[mc.tag, { backgroundColor: bg }]}>
    <Text style={[mc.tagTxt, { color }]}>{label}</Text>
  </View>
);

const HDivider = () => <View style={mc.hDiv} />;

const Empty: React.FC<{ msg: string }> = ({ msg }) => (
  <View style={mc.empty}>
    <Text style={mc.emptyTxt}>{msg}</Text>
  </View>
);

const SectionHead: React.FC<{ label: string; count?: number }> = ({ label, count }) => (
  <View style={mc.secHead}>
    <Text style={mc.secTitle}>{label}</Text>
    {count !== undefined && count > 0 && (
      <View style={mc.secBadge}>
        <Text style={mc.secBadgeTxt}>{count}</Text>
      </View>
    )}
  </View>
);

// ─── Main Component ───────────────────────────────────────────────────────────

const StudentDashboard: React.FC = () => {
  const { activeStudent } = useStudentSwitcher();
  const [data, setData] = useState<DashboardData>({
    attendance: null, todayTimetable: [], pendingHomework: [],
    recentMarks: [], feeStatus: null, announcements: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchDashboard = useCallback(async (force = false) => {
    if (!activeStudent?.studentId || !activeStudent?.classId) return;
    const sid = activeStudent.studentId;
    const cid = activeStudent.classId;
    const todayName = DAYS[new Date().getDay()];
    const startOfYear = `${new Date().getFullYear()}-01-01`;
    const week7ago = new Date(Date.now() - 7 * 86400000).toISOString().split('T')[0];

    try {
      const { data: attRows } = await CacheService.getOrFetch(
        CacheKeys.studentAttendance(sid),
        () => supabase.from('student_attendance').select('status').eq('student_id', sid).gte('date', startOfYear),
        CacheTTL.SHORT, force,
      );
      let attendance: AttendanceSummary | null = null;
      if (attRows) {
        const rows = attRows as { status: string }[];
        const total = rows.length;
        const present = rows.filter(r => r.status === 'present').length;
        const absent = rows.filter(r => r.status === 'absent').length;
        const late = rows.filter(r => r.status === 'late').length;
        attendance = {
          total, present, absent, late,
          percentage: total > 0 ? Math.round(((present + late * 0.5) / total) * 100) : 0
        };
      }

      const { data: ttRows } = await CacheService.getOrFetch(
        CacheKeys.studentTimetable(sid),
        () => supabase.from('timetable').select(`
          id, day,
          subject:subjects!timetable_subject_id_fkey(name, code),
          period:periods!timetable_period_id_fkey(period_number, start_time, end_time),
          staff:staff!timetable_staff_id_fkey(user:users!staff_user_id_fkey(first_name, last_name))
        `).eq('class_id', cid).eq('day', todayName).order('period_id'),
        CacheTTL.STANDARD, force,
      );

      const { data: hwRaw } = await CacheService.getOrFetch(
        CacheKeys.studentHomework(sid),
        () => supabase.from('homework').select(`
          id, title, description, date,
          subject:subjects!homework_subject_id_fkey(name),
          submissions:homework_submissions!homework_submissions_homework_id_fkey(status, student_id)
        `).eq('class_id', cid).eq('status', 'Published').gte('date', week7ago).order('date', { ascending: false }),
        CacheTTL.SHORT, force,
      );
      const pendingHomework: HomeworkItem[] = hwRaw
        ? (hwRaw as any[]).filter(hw => {
          const mine = hw.submissions?.find((s: any) => s.student_id === sid);
          return !mine || mine.status === 'Pending';
        }).map(hw => ({
          id: hw.id, title: hw.title, description: hw.description,
          date: hw.date, subject: hw.subject,
          status: hw.submissions?.find((s: any) => s.student_id === sid)?.status ?? 'Pending',
        })).slice(0, 4)
        : [];

      const { data: marksRows } = await CacheService.getOrFetch(
        CacheKeys.studentExamMarks(sid),
        () => supabase.from('exam_marks').select(`
          id, total_marks, percentage, grade, status,
          exam:exams!exam_marks_exam_id_fkey(name, total_max_marks, date,
            subject:subjects!exams_subject_id_fkey(name))
        `).eq('student_id', sid).order('created_at', { ascending: false }).limit(5),
        CacheTTL.SHORT, force,
      );

      const { data: feeRows } = await CacheService.getOrFetch(
        CacheKeys.studentFees(sid),
        () => supabase.from('fee_payment_history')
          .select('total_amount, paid_amount, pending_amount, payment_date, payment_status')
          .eq('student_id', sid).order('payment_date', { ascending: false }),
        CacheTTL.SHORT, force,
      );
      let feeStatus: FeeStatus | null = null;
      if (feeRows && (feeRows as any[]).length > 0) {
        const rows = feeRows as any[];
        feeStatus = {
          totalDue: rows.reduce((s, f) => s + (f.total_amount || 0), 0),
          totalPaid: rows.reduce((s, f) => s + (f.paid_amount || 0), 0),
          pending: rows.reduce((s, f) => s + (f.pending_amount || 0), 0),
          lastPayment: rows.find(f => f.payment_status === 'paid')?.payment_date ?? null,
        };
      }

      const { data: annRows } = await CacheService.getOrFetch(
        CacheKeys.announcements(cid),
        () => supabase.from('announcements')
          .select('id, title, content, category, priority, posted_date')
          .in('target_audience', ['Students', 'Both']).eq('status', 'Published')
          .order('posted_date', { ascending: false }).limit(5),
        CacheTTL.STANDARD, force,
      );

      setData({
        attendance,
        todayTimetable: (ttRows as TimetableEntry[]) ?? [],
        pendingHomework,
        recentMarks: (marksRows as ExamMark[]) ?? [],
        feeStatus,
        announcements: (annRows as Announcement[]) ?? [],
      });
    } catch (err) {
      console.error('[Dashboard] fetch:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeStudent?.studentId, activeStudent?.classId]);

  useEffect(() => { setLoading(true); fetchDashboard(); }, [fetchDashboard]);
  const onRefresh = () => { setRefreshing(true); fetchDashboard(true); };

  if (loading) {
    return (
      <View style={s.loader}>
        <ActivityIndicator size="large" color={T.navy} />
        <Text style={s.loaderTxt}>Loading dashboard…</Text>
      </View>
    );
  }

  const { attendance, todayTimetable, pendingHomework, recentMarks, feeStatus, announcements } = data;
  const attPct = attendance?.percentage ?? 0;
  const attOk = attPct >= 75;
  const paidPct = feeStatus && feeStatus.totalDue > 0
    ? Math.round((feeStatus.totalPaid / feeStatus.totalDue) * 100) : 0;

  return (
    <ScrollView
      style={s.root}
      contentContainerStyle={s.scroll}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={T.navy} />}
    >

      {/* ── METRICS STRIP ────────────────────────────────────────────── */}
      <View style={s.metricsRow}>

        {/* Attendance — large prominent tile */}
        <View style={[s.metricBig, { backgroundColor: attOk ? T.navy : T.red }]}>
          <Text style={s.metricBigLabel}>Attendance</Text>
          <Text style={s.metricBigValue}>{attPct}%</Text>
          <View style={s.metricBigBar}>
            <View style={[s.metricBigBarFill, { width: `${attPct}%` as any }]} />
          </View>
          <Text style={s.metricBigSub}>
            {attendance?.present ?? 0} present · {attendance?.absent ?? 0} absent
          </Text>
        </View>

        {/* Right column — 3 small tiles */}
        <View style={s.metricSmallCol}>
          <MetricSmall label="Absent Days" value={`${attendance?.absent ?? 0}`} color={T.red} bg={T.redBg} />
          <MetricSmall label="Homework Due" value={`${pendingHomework.length}`} color={T.amber} bg={T.amberBg} />
          <MetricSmall
            label="Fee Pending"
            value={feeStatus ? (feeStatus.pending > 0 ? `₹${(feeStatus.pending / 1000).toFixed(1)}k` : 'Clear') : '—'}
            color={feeStatus?.pending ? T.red : T.green}
            bg={feeStatus?.pending ? T.redBg : T.greenBg}
          />
        </View>
      </View>

      {/* ── TODAY'S TIMETABLE ─────────────────────────────────────────── */}
      <SectionHead label="Today's Classes" count={todayTimetable.length} />
      {todayTimetable.length === 0
        ? <Empty msg="No classes scheduled today" />
        : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.hList}>
            {todayTimetable.map((e, idx) => {
              const palette = ['#e8edf8', '#fdf3e7', '#eaf7f1', '#fce8e8', '#ede8fc'];
              const bg = palette[idx % palette.length];
              return (
                <View key={e.id} style={[s.ttCard, { backgroundColor: bg }]}>
                  <View style={s.ttTopRow}>
                    <View style={s.ttPeriodCircle}>
                      <Text style={s.ttPeriodNum}>{e.period.period_number}</Text>
                    </View>
                    <Text style={s.ttCode}>{e.subject.code}</Text>
                  </View>
                  <Text style={s.ttSubject} numberOfLines={2}>{e.subject.name}</Text>
                  <Text style={s.ttTeacher} numberOfLines={1}>
                    {e.staff?.user
                      ? `${e.staff.user.first_name[0]}. ${e.staff.user.last_name}`
                      : 'TBA'}
                  </Text>
                  <View style={s.ttTimePill}>
                    <Text style={s.ttTimeText}>{fmt12(e.period.start_time)} – {fmt12(e.period.end_time)}</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}

      {/* ── PENDING HOMEWORK ──────────────────────────────────────────── */}
      <SectionHead label="Pending Homework" count={pendingHomework.length} />
      {pendingHomework.length === 0
        ? <Empty msg="🎉  All caught up!" />
        : (
          <View style={s.card}>
            {pendingHomework.map((hw, i) => (
              <React.Fragment key={hw.id}>
                {i > 0 && <HDivider />}
                <View style={s.hwRow}>
                  <View style={s.hwLeft}>
                    <Text style={s.hwSubject}>{hw.subject?.name ?? '—'}</Text>
                    <Text style={s.hwTitle} numberOfLines={1}>{hw.title}</Text>
                    <Text style={s.hwDesc} numberOfLines={1}>{hw.description}</Text>
                  </View>
                  <View style={s.hwRight}>
                    <Tag label="Due" color={T.red} bg={T.redBg} />
                    <Text style={s.hwDate}>{fmtDate(hw.date)}</Text>
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>
        )}

      {/* ── EXAM RESULTS ──────────────────────────────────────────────── */}
      <SectionHead label="Exam Results" count={recentMarks.length} />
      {recentMarks.length === 0
        ? <Empty msg="No results published yet" />
        : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.hList}>
            {recentMarks.map(m => {
              const gc = gradeColor(m.grade);
              const gBg = gradeBg(m.grade);
              const pct = Math.min(m.percentage ?? 0, 100);
              return (
                <View key={m.id} style={s.markCard}>
                  <View style={[s.markGradeBlock, { backgroundColor: gBg }]}>
                    <Text style={[s.markGrade, { color: gc }]}>{m.grade ?? '—'}</Text>
                  </View>
                  <View style={s.markBody}>
                    <Text style={s.markSubject} numberOfLines={1}>{m.exam?.subject?.name ?? '—'}</Text>
                    <Text style={s.markExam} numberOfLines={1}>{m.exam?.name ?? '—'}</Text>
                    <Text style={s.markScore}>
                      <Text style={s.markNum}>{m.total_marks ?? 0}</Text>
                      <Text style={s.markDen}>/{m.exam?.total_max_marks ?? 0}</Text>
                    </Text>
                    <View style={s.markBarBg}>
                      <View style={[s.markBarFill, { width: `${pct}%` as any, backgroundColor: gc }]} />
                    </View>
                    <Text style={[s.markPct, { color: gc }]}>{pct.toFixed(0)}%</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}

      {/* ── FEE STATUS ────────────────────────────────────────────────── */}
      <SectionHead label="Fee Status" />
      {!feeStatus
        ? <Empty msg="No fee records found" />
        : (
          <View style={s.card}>
            <View style={s.feeCols}>
              <FeeCell label="Total Fees" value={`₹${feeStatus.totalDue.toLocaleString('en-IN')}`} color={T.ink} />
              <View style={s.feeVLine} />
              <FeeCell label="Paid" value={`₹${feeStatus.totalPaid.toLocaleString('en-IN')}`} color={T.green} />
              <View style={s.feeVLine} />
              <FeeCell
                label="Balance"
                value={feeStatus.pending > 0 ? `₹${feeStatus.pending.toLocaleString('en-IN')}` : 'Nil'}
                color={feeStatus.pending > 0 ? T.red : T.green}
              />
            </View>

            <HDivider />

            <View style={s.feeProgressWrap}>
              <View style={s.feeProgressTrack}>
                <View style={[s.feeProgressFill, { width: `${paidPct}%` as any }]} />
              </View>
              <View style={s.feeProgressLabels}>
                <Text style={s.feePct}>{paidPct}% paid</Text>
                {feeStatus.lastPayment && (
                  <Text style={s.feeLastPay}>Last: {fmtDate(feeStatus.lastPayment)}</Text>
                )}
              </View>
            </View>

            {feeStatus.pending > 0 && (
              <>
                <HDivider />
                <TouchableOpacity style={s.feeBtn} activeOpacity={0.8}>
                  <Text style={s.feeBtnTxt}>Pay Outstanding Balance</Text>
                  <Text style={s.feeBtnAmt}>₹{feeStatus.pending.toLocaleString('en-IN')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

      {/* ── ANNOUNCEMENTS ─────────────────────────────────────────────── */}
      <SectionHead label="Announcements" count={announcements.length} />
      {announcements.length === 0
        ? <Empty msg="No announcements" />
        : (
          <View style={s.card}>
            {announcements.map((ann, i) => (
              <React.Fragment key={ann.id}>
                {i > 0 && <HDivider />}
                <View style={s.annRow}>
                  <View style={[s.annBar, { backgroundColor: priorityColor(ann.priority) }]} />
                  <View style={s.annBody}>
                    <View style={s.annTopRow}>
                      <Tag label={ann.category} color={T.navy} bg={T.blueBg} />
                      <Text style={s.annDate}>{fmtDate(ann.posted_date)}</Text>
                    </View>
                    <Text style={s.annTitle}>{ann.title}</Text>
                    <Text style={s.annContent} numberOfLines={2}>{ann.content}</Text>
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>
        )}

      <View style={{ height: 40 }} />
    </ScrollView>
  );
};

// ─── Sub-Components ───────────────────────────────────────────────────────────

const MetricSmall: React.FC<{ label: string; value: string; color: string; bg: string }> = ({
  label, value, color, bg,
}) => (
  <View style={[ms.card, { backgroundColor: bg }]}>
    <Text style={ms.label}>{label}</Text>
    <Text style={[ms.value, { color }]}>{value}</Text>
  </View>
);

const FeeCell: React.FC<{ label: string; value: string; color: string }> = ({ label, value, color }) => (
  <View style={feeC.cell}>
    <Text style={feeC.label}>{label}</Text>
    <Text style={[feeC.value, { color }]}>{value}</Text>
  </View>
);

// ─── StyleSheets ──────────────────────────────────────────────────────────────

const mc = StyleSheet.create({
  tag: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 5, alignSelf: 'flex-start' },
  tagTxt: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  hDiv: { height: StyleSheet.hairlineWidth, backgroundColor: '#eaecf4' },
  empty: { backgroundColor: T.surface, borderRadius: 12, padding: 20, alignItems: 'center', ...SHADOW_SM, marginBottom: 4 },
  emptyTxt: { fontSize: 13, color: T.inkLight, fontWeight: '500' },
  secHead: { flexDirection: 'row', alignItems: 'center', marginTop: 22, marginBottom: 10 },
  secTitle: { fontSize: 14, fontWeight: '700', color: T.ink, flex: 1, letterSpacing: -0.2 },
  secBadge: { backgroundColor: T.navy, minWidth: 20, height: 20, borderRadius: 10, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 5 },
  secBadgeTxt: { color: '#fff', fontSize: 10, fontWeight: '800' },
});

const ms = StyleSheet.create({
  card: { flex: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, justifyContent: 'center' },
  label: { fontSize: 9, color: T.inkLight, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 3 },
  value: { fontSize: 20, fontWeight: '800', letterSpacing: -0.5 },
});

const feeC = StyleSheet.create({
  cell: { flex: 1, alignItems: 'center', paddingVertical: 4 },
  label: { fontSize: 10, color: T.inkLight, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 5 },
  value: { fontSize: 14, fontWeight: '800', letterSpacing: -0.3 },
});

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.bg },
  scroll: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 20 },
  loader: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: T.bg },
  loaderTxt: { marginTop: 10, fontSize: 13, color: T.inkLight, fontWeight: '500' },

  // Metrics
  metricsRow: { flexDirection: 'row', gap: 10 },
  metricBig: { flex: 1.3, borderRadius: 14, padding: 16, justifyContent: 'space-between', minHeight: 144, ...SHADOW_MD },
  metricBigLabel: { fontSize: 10, color: 'rgba(255,255,255,0.6)', fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  metricBigValue: { fontSize: 38, fontWeight: '800', color: '#fff', letterSpacing: -1.5, marginTop: 4 },
  metricBigBar: { height: 3, backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 2, marginVertical: 8, overflow: 'hidden' },
  metricBigBarFill: { height: '100%', backgroundColor: 'rgba(255,255,255,0.75)', borderRadius: 2 },
  metricBigSub: { fontSize: 10, color: 'rgba(255,255,255,0.6)', fontWeight: '500' },
  metricSmallCol: { flex: 1, gap: 8 },

  // Shared card
  card: { backgroundColor: T.surface, borderRadius: 12, overflow: 'hidden', ...SHADOW_SM },

  // Horizontal list
  hList: { marginBottom: 2 },

  // Timetable
  ttCard: { borderRadius: 12, padding: 12, marginRight: 8, width: 136, ...SHADOW_SM },
  ttTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  ttPeriodCircle: { width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(15,45,110,0.12)', justifyContent: 'center', alignItems: 'center' },
  ttPeriodNum: { fontSize: 11, fontWeight: '800', color: T.navy },
  ttCode: { fontSize: 9, fontWeight: '700', color: T.inkMid, textTransform: 'uppercase', letterSpacing: 0.4 },
  ttSubject: { fontSize: 13, fontWeight: '700', color: T.ink, lineHeight: 17, marginBottom: 3 },
  ttTeacher: { fontSize: 10, color: T.inkMid, marginBottom: 10 },
  ttTimePill: { backgroundColor: 'rgba(15,45,110,0.08)', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 4, alignSelf: 'flex-start' },
  ttTimeText: { fontSize: 9, fontWeight: '700', color: T.navy },

  // Homework
  hwRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12 },
  hwLeft: { flex: 1, marginRight: 12 },
  hwRight: { alignItems: 'flex-end', gap: 5 },
  hwSubject: { fontSize: 9, fontWeight: '700', color: T.navy, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 3 },
  hwTitle: { fontSize: 13, fontWeight: '700', color: T.ink, marginBottom: 2 },
  hwDesc: { fontSize: 11, color: T.inkLight },
  hwDate: { fontSize: 10, color: T.inkFaint, fontWeight: '600' },

  // Exam marks — horizontal card, grade block on left
  markCard: { backgroundColor: T.surface, borderRadius: 12, flexDirection: 'row', marginRight: 8, width: 200, overflow: 'hidden', ...SHADOW_SM },
  markGradeBlock: { width: 52, justifyContent: 'center', alignItems: 'center' },
  markGrade: { fontSize: 26, fontWeight: '800', letterSpacing: -1 },
  markBody: { flex: 1, padding: 12 },
  markSubject: { fontSize: 9, fontWeight: '800', color: T.navy, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  markExam: { fontSize: 10, color: T.inkLight, marginBottom: 6 },
  markScore: { marginBottom: 6 },
  markNum: { fontSize: 20, fontWeight: '800', color: T.ink, letterSpacing: -0.5 },
  markDen: { fontSize: 12, color: T.inkFaint },
  markBarBg: { height: 4, backgroundColor: '#eef0f9', borderRadius: 2, overflow: 'hidden', marginBottom: 4 },
  markBarFill: { height: '100%', borderRadius: 2 },
  markPct: { fontSize: 10, fontWeight: '700', textAlign: 'right' },

  // Fee
  feeCols: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  feeVLine: { width: StyleSheet.hairlineWidth, height: 36, backgroundColor: '#eaecf4' },
  feeProgressWrap: { paddingHorizontal: 14, paddingVertical: 12 },
  feeProgressTrack: { height: 6, backgroundColor: '#eef0f8', borderRadius: 3, overflow: 'hidden', marginBottom: 8 },
  feeProgressFill: { height: '100%', backgroundColor: T.green, borderRadius: 3 },
  feeProgressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  feePct: { fontSize: 12, fontWeight: '700', color: T.inkMid },
  feeLastPay: { fontSize: 12, color: T.inkLight },
  feeBtn: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: T.navy, paddingHorizontal: 16, paddingVertical: 13 },
  feeBtnTxt: { fontSize: 13, fontWeight: '700', color: '#fff' },
  feeBtnAmt: { fontSize: 13, fontWeight: '800', color: 'rgba(255,255,255,0.7)' },

  // Announcements
  annRow: { flexDirection: 'row', paddingVertical: 12, paddingRight: 14 },
  annBar: { width: 3, alignSelf: 'stretch', borderRadius: 2, marginRight: 12, marginLeft: 4 },
  annBody: { flex: 1 },
  annTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 },
  annDate: { fontSize: 10, color: T.inkLight },
  annTitle: { fontSize: 13, fontWeight: '700', color: T.ink, marginBottom: 3 },
  annContent: { fontSize: 11, color: T.inkMid, lineHeight: 16 },
});

export default StudentDashboard;