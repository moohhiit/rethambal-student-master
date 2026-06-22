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
  Modal,
  FlatList,
} from 'react-native';

import { useStudentSwitcher } from '../Context/useStudentSwitcher';
import { supabase } from '../services/Supabase';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// ─── Types ────────────────────────────────────────────────────────────────────

interface FeeComponent {
  id: string;
  component_name: string;
  component_type: string;
  amount: number;
  is_mandatory: boolean;
  is_refundable: boolean;
}

interface FeeStructure {
  id: string;
  name: string;
  academic_year: string;
  total_amount: number;
  installments: number;
  description: string | null;
  components: FeeComponent[];
}

interface PaymentFeeComponent {
  component_name: string;
  component_type: string;
  component_amount: number;
  paid_amount: number;
}

interface PaymentOtherCharge {
  charge_name: string;
  charge_type: string;
  charge_amount: number;
  quantity: number;
  total_charge_amount: number;
  remarks: string | null;
}

interface Payment {
  id: string;
  payment_number: string;
  receipt_number: string | null;
  total_amount: number;
  paid_amount: number;
  pending_amount: number;
  discount_amount: number;
  late_fee_amount: number;
  payment_date: string;
  due_date: string | null;
  payment_method: string;
  transaction_id: string | null;
  payment_status: string;
  payment_type: string | null;
  installment_number: number | null;
  academic_year: string | null;
  remarks: string | null;
  fee_components: PaymentFeeComponent[];
  other_charges: PaymentOtherCharge[];
}

interface FeeConcession {
  id: string;
  concession_type: string;
  percentage: number;
  amount: number | null;
  applicable_from: string;
  applicable_to: string | null;
  reason: string | null;
  status: string;
}

interface FeeData {
  structure: FeeStructure | null;
  payments: Payment[];
  concessions: FeeConcession[];
  summary: {
    totalFee: number;
    totalPaid: number;
    totalPending: number;
    totalDiscount: number;
    totalLateFee: number;
    concessionAmount: number;
    paymentCount: number;
    lastPaymentDate: string | null;
    overdueCount: number;
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const formatCurrency = (amount: number) =>
  `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

const formatDate = (dateStr: string) => {
  if (!dateStr) return 'N/A';
  return new Date(dateStr).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
};

const PAYMENT_METHOD_ICONS: Record<string, string> = {
  cash: '💵',
  card: '💳',
  upi: '📲',
  cheque: '📄',
  bank_transfer: '🏦',
  online: '🌐',
};

const STATUS_CONFIG: Record<string, { color: string; bg: string; label: string }> = {
  paid:      { color: '#16a34a', bg: '#dcfce7', label: 'Paid' },
  partial:   { color: '#d97706', bg: '#fef3c7', label: 'Partial' },
  pending:   { color: '#2563eb', bg: '#dbeafe', label: 'Pending' },
  overdue:   { color: '#dc2626', bg: '#fee2e2', label: 'Overdue' },
  cancelled: { color: '#6b7280', bg: '#f3f4f6', label: 'Cancelled' },
  refunded:  { color: '#7c3aed', bg: '#ede9fe', label: 'Refunded' },
};

const COMPONENT_TYPE_ICONS: Record<string, string> = {
  tuition: '📚', admission: '🎓', examination: '📝',
  library: '📖', laboratory: '🔬', sports: '⚽',
  computer: '💻', development: '🏗️', transportation: '🚌',
  hostel: '🏠', miscellaneous: '📦',
};

const CONCESSION_LABELS: Record<string, string> = {
  merit: '🏆 Merit',
  sibling: '👫 Sibling',
  staff_ward: '👨‍🏫 Staff Ward',
  economically_weaker: '🤝 EWS',
  scholarship: '🎖️ Scholarship',
  sports: '⚽ Sports',
  special_category: '⭐ Special',
};

// ─── Sub-components ───────────────────────────────────────────────────────────

const SummaryCard: React.FC<{
  label: string; value: string; color: string; bg: string; icon: string;
}> = ({ label, value, color, bg, icon }) => (
  <View style={[styles.summaryCard, { backgroundColor: bg }]}>
    <Text style={styles.summaryIcon}>{icon}</Text>
    <Text style={[styles.summaryValue, { color }]}>{value}</Text>
    <Text style={styles.summaryLabel}>{label}</Text>
  </View>
);

const SectionHeader: React.FC<{ title: string; icon: string }> = ({ title, icon }) => (
  <View style={styles.sectionHeader}>
    <Text style={styles.sectionIcon}>{icon}</Text>
    <Text style={styles.sectionTitle}>{title}</Text>
  </View>
);

// ─── Payment Detail Modal ─────────────────────────────────────────────────────

const PaymentDetailModal: React.FC<{
  payment: Payment | null;
  visible: boolean;
  onClose: () => void;
}> = ({ payment, visible, onClose }) => {
  if (!payment) return null;
  const statusCfg = STATUS_CONFIG[payment.payment_status] ?? STATUS_CONFIG.pending;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalSheet}>
          {/* Handle */}
          <View style={styles.modalHandle} />

          {/* Header */}
          <View style={styles.modalHeader}>
            <View>
              <Text style={styles.modalTitle}>Payment Receipt</Text>
              <Text style={styles.modalSubtitle}>#{payment.receipt_number ?? payment.payment_number}</Text>
            </View>
            <TouchableOpacity onPress={onClose} activeOpacity={0.7} style={styles.modalClose}>
              <Text style={styles.modalCloseText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {/* Status + method */}
            <View style={styles.modalStatusRow}>
              <View style={[styles.statusBadge, { backgroundColor: statusCfg.bg }]}>
                <Text style={[styles.statusBadgeText, { color: statusCfg.color }]}>
                  {statusCfg.label}
                </Text>
              </View>
              <Text style={styles.modalMethod}>
                {PAYMENT_METHOD_ICONS[payment.payment_method] ?? '💳'}{' '}
                {payment.payment_method.replace(/_/g, ' ').toUpperCase()}
              </Text>
              {payment.transaction_id && (
                <Text style={styles.modalTxn}>TXN: {payment.transaction_id}</Text>
              )}
            </View>

            {/* Amounts */}
            <View style={styles.modalAmountBox}>
              <View style={styles.modalAmountRow}>
                <Text style={styles.modalAmountLabel}>Total Amount</Text>
                <Text style={styles.modalAmountValue}>{formatCurrency(payment.total_amount)}</Text>
              </View>
              {payment.discount_amount > 0 && (
                <View style={styles.modalAmountRow}>
                  <Text style={styles.modalAmountLabel}>Discount</Text>
                  <Text style={[styles.modalAmountValue, { color: '#16a34a' }]}>
                    -{formatCurrency(payment.discount_amount)}
                  </Text>
                </View>
              )}
              {payment.late_fee_amount > 0 && (
                <View style={styles.modalAmountRow}>
                  <Text style={styles.modalAmountLabel}>Late Fee</Text>
                  <Text style={[styles.modalAmountValue, { color: '#dc2626' }]}>
                    +{formatCurrency(payment.late_fee_amount)}
                  </Text>
                </View>
              )}
              <View style={[styles.modalAmountRow, styles.modalAmountDivider]}>
                <Text style={styles.modalAmountLabelBold}>Paid</Text>
                <Text style={[styles.modalAmountValueBold, { color: '#16a34a' }]}>
                  {formatCurrency(payment.paid_amount)}
                </Text>
              </View>
              {payment.pending_amount > 0 && (
                <View style={styles.modalAmountRow}>
                  <Text style={styles.modalAmountLabelBold}>Pending</Text>
                  <Text style={[styles.modalAmountValueBold, { color: '#dc2626' }]}>
                    {formatCurrency(payment.pending_amount)}
                  </Text>
                </View>
              )}
            </View>

            {/* Dates */}
            <View style={styles.modalDatesRow}>
              <View style={styles.modalDateItem}>
                <Text style={styles.modalDateLabel}>Payment Date</Text>
                <Text style={styles.modalDateValue}>{formatDate(payment.payment_date)}</Text>
              </View>
              {payment.due_date && (
                <View style={styles.modalDateItem}>
                  <Text style={styles.modalDateLabel}>Due Date</Text>
                  <Text style={styles.modalDateValue}>{formatDate(payment.due_date)}</Text>
                </View>
              )}
              {payment.installment_number && (
                <View style={styles.modalDateItem}>
                  <Text style={styles.modalDateLabel}>Installment</Text>
                  <Text style={styles.modalDateValue}>#{payment.installment_number}</Text>
                </View>
              )}
            </View>

            {/* Fee components breakdown */}
            {payment.fee_components.length > 0 && (
              <View style={styles.modalSection}>
                <Text style={styles.modalSectionTitle}>Fee Breakdown</Text>
                {payment.fee_components.map((fc, i) => (
                  <View key={i} style={styles.breakdownRow}>
                    <Text style={styles.breakdownIcon}>
                      {COMPONENT_TYPE_ICONS[fc.component_type] ?? '📦'}
                    </Text>
                    <Text style={styles.breakdownName}>{fc.component_name}</Text>
                    <Text style={styles.breakdownAmount}>{formatCurrency(fc.paid_amount)}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Other charges */}
            {payment.other_charges.length > 0 && (
              <View style={styles.modalSection}>
                <Text style={styles.modalSectionTitle}>Other Charges</Text>
                {payment.other_charges.map((oc, i) => (
                  <View key={i} style={styles.breakdownRow}>
                    <Text style={styles.breakdownIcon}>💰</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.breakdownName}>{oc.charge_name}</Text>
                      {oc.quantity > 1 && (
                        <Text style={styles.breakdownMeta}>
                          {formatCurrency(oc.charge_amount)} × {oc.quantity}
                        </Text>
                      )}
                      {oc.remarks && (
                        <Text style={styles.breakdownMeta}>{oc.remarks}</Text>
                      )}
                    </View>
                    <Text style={styles.breakdownAmount}>
                      {formatCurrency(oc.total_charge_amount)}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {payment.remarks && (
              <View style={styles.modalRemarks}>
                <Text style={styles.modalRemarksLabel}>Remarks</Text>
                <Text style={styles.modalRemarksText}>{payment.remarks}</Text>
              </View>
            )}

            <View style={{ height: 20 }} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

// ─── Main Component ───────────────────────────────────────────────────────────

const FeeStatus: React.FC = () => {
  const { activeStudent } = useStudentSwitcher();
  const [feeData, setFeeData] = useState<FeeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [activeTab, setActiveTab] = useState<'all' | 'paid' | 'pending' | 'overdue'>('all');

  const fetchFeeData = useCallback(async () => {
    if (!activeStudent?.studentId || !activeStudent?.classId) return;

    try {
      const [paymentsRes, structureRes, concessionsRes] = await Promise.all([

        // All payments with component + charge breakdown
        supabase
        
          .from('fee_payment_history')
          .select(`
            id, payment_number, receipt_number,
            total_amount, paid_amount, pending_amount,
            discount_amount, late_fee_amount,
            payment_date, due_date, payment_method,
            transaction_id, payment_status, payment_type,
            installment_number, academic_year, remarks,
            fee_components:payment_fee_components!payment_fee_components_payment_id_fkey(
              component_amount, paid_amount,
              fee_component:fee_components!payment_fee_components_fee_component_id_fkey(
                component_name, component_type
              )
            ),
            other_charges:payment_other_charges!payment_other_charges_payment_id_fkey(
              charge_amount, quantity, total_charge_amount, remarks,
              other_charge:other_charges!payment_other_charges_other_charge_id_fkey(
                charge_name, charge_type
              )
            )
          `)
          .eq('student_id', activeStudent.studentId)
          .order('payment_date', { ascending: false }),

        // Fee structure for student's class (latest active)
        supabase
          .from('fee_structures')
          .select(`
            id, name, academic_year, total_amount, installments, description,
            components:fee_components!fee_components_fee_structure_id_fkey(
              id, component_name, component_type, amount, is_mandatory, is_refundable
            )
          `)
          .eq('class_id', activeStudent.classId)
          .eq('is_active', true)
          .order('created_at', { ascending: false })
          .limit(1)
          .single(),

        // Fee concessions for this student
        supabase
          .from('fee_concessions')
          .select(
            'id, concession_type, percentage, amount, applicable_from, applicable_to, reason, status'
          )
          .eq('student_id', activeStudent.studentId)
          .order('applicable_from', { ascending: false }),
      ]);

      // ── Normalise payments ────────────────────────────────────────────
      const payments: Payment[] = (paymentsRes.data ?? []).map((p: any) => ({
        id: p.id,
        payment_number: p.payment_number,
        receipt_number: p.receipt_number,
        total_amount: p.total_amount,
        paid_amount: p.paid_amount,
        pending_amount: p.pending_amount,
        discount_amount: p.discount_amount ?? 0,
        late_fee_amount: p.late_fee_amount ?? 0,
        payment_date: p.payment_date,
        due_date: p.due_date,
        payment_method: p.payment_method,
        transaction_id: p.transaction_id,
        payment_status: p.payment_status,
        payment_type: p.payment_type,
        installment_number: p.installment_number,
        academic_year: p.academic_year,
        remarks: p.remarks,
        fee_components: (p.fee_components ?? []).map((fc: any) => ({
          component_name: fc.fee_component?.component_name ?? '',
          component_type: fc.fee_component?.component_type ?? '',
          component_amount: fc.component_amount,
          paid_amount: fc.paid_amount,
        })),
        other_charges: (p.other_charges ?? []).map((oc: any) => ({
          charge_name: oc.other_charge?.charge_name ?? '',
          charge_type: oc.other_charge?.charge_type ?? '',
          charge_amount: oc.charge_amount,
          quantity: oc.quantity,
          total_charge_amount: oc.total_charge_amount,
          remarks: oc.remarks,
        })),
      }));

      // ── Fee structure ────────────────────────────────────────────────
      const structure: FeeStructure | null = structureRes.data
        ? {
            id: structureRes.data.id,
            name: structureRes.data.name,
            academic_year: structureRes.data.academic_year,
            total_amount: structureRes.data.total_amount,
            installments: structureRes.data.installments,
            description: structureRes.data.description,
            components: structureRes.data.components ?? [],
          }
        : null;

      // ── Concessions ──────────────────────────────────────────────────
      const concessions: FeeConcession[] = concessionsRes.data ?? [];

      // ── Summary ──────────────────────────────────────────────────────
      const totalFee = payments.reduce((s, p) => s + p.total_amount, 0);
      const totalPaid = payments.reduce((s, p) => s + p.paid_amount, 0);
      const totalPending = payments.reduce((s, p) => s + p.pending_amount, 0);
      const totalDiscount = payments.reduce((s, p) => s + p.discount_amount, 0);
      const totalLateFee = payments.reduce((s, p) => s + p.late_fee_amount, 0);
      const concessionAmount = concessions.reduce((s, c) => s + (c.amount ?? 0), 0);
      const overdueCount = payments.filter((p) => p.payment_status === 'overdue').length;
      const lastPaid = payments.find((p) => p.payment_status === 'paid');

      setFeeData({
        structure,
        payments,
        concessions,
        summary: {
          totalFee,
          totalPaid,
          totalPending,
          totalDiscount,
          totalLateFee,
          concessionAmount,
          paymentCount: payments.length,
          lastPaymentDate: lastPaid?.payment_date ?? null,
          overdueCount,
        },
      });
    } catch (error: any) {
      console.error('[FeeStatus] fetchFeeData error:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeStudent?.studentId, activeStudent?.classId]);

  useEffect(() => {
    setLoading(true);
    fetchFeeData();
  }, [fetchFeeData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchFeeData();
  };

  // ── Filtered payments by tab ──────────────────────────────────────────
  const filteredPayments = feeData?.payments.filter((p) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'paid') return p.payment_status === 'paid';
    if (activeTab === 'pending') return ['pending', 'partial'].includes(p.payment_status);
    if (activeTab === 'overdue') return p.payment_status === 'overdue';
    return true;
  }) ?? [];

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#1e3a8a" />
        <Text style={styles.loadingText}>Loading fee details...</Text>
      </View>
    );
  }

  if (!feeData) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={{ fontSize: 40 }}>😕</Text>
        <Text style={styles.loadingText}>No fee data found</Text>
      </View>
    );
  }

  const { summary, structure, payments, concessions } = feeData;
  const paidPercent = summary.totalFee > 0
    ? Math.min((summary.totalPaid / summary.totalFee) * 100, 100)
    : 0;

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#1e3a8a" />
        }
      >
        {/* ── Hero payment overview ─────────────────────────────────── */}
        <View style={styles.heroBanner}>
          {/* Student + year */}
          <View style={styles.heroTopRow}>
            <View>
              <Text style={styles.heroStudentName}>
                {activeStudent?.firstName} {activeStudent?.lastName}
              </Text>
              <Text style={styles.heroClass}>
                {activeStudent?.className ?? ''} · {structure?.academic_year ?? 'Current Year'}
              </Text>
            </View>
            {summary.overdueCount > 0 && (
              <View style={styles.overdueAlert}>
                <Text style={styles.overdueAlertText}>
                  ⚠️ {summary.overdueCount} Overdue
                </Text>
              </View>
            )}
          </View>

          {/* Big total */}
          <View style={styles.heroCenterAmount}>
            <Text style={styles.heroPendingLabel}>Total Pending</Text>
            <Text style={styles.heroPendingAmount}>
              {formatCurrency(summary.totalPending)}
            </Text>
          </View>

          {/* Progress bar */}
          <View style={styles.heroProgressBg}>
            <View style={[styles.heroProgressFill, { width: `${paidPercent}%` as any }]} />
          </View>
          <View style={styles.heroProgressLabels}>
            <Text style={styles.heroProgressPaid}>
              Paid {formatCurrency(summary.totalPaid)}
            </Text>
            <Text style={styles.heroProgressTotal}>
              of {formatCurrency(summary.totalFee)}
            </Text>
          </View>
        </View>

        {/* ── Summary cards ─────────────────────────────────────────── */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.summaryRow}
        >
          <SummaryCard
            icon="💰" label="Total Fee"
            value={formatCurrency(summary.totalFee)}
            color="#1e3a8a" bg="#eff6ff"
          />
          <SummaryCard
            icon="✅" label="Paid"
            value={formatCurrency(summary.totalPaid)}
            color="#16a34a" bg="#dcfce7"
          />
          <SummaryCard
            icon="⏳" label="Pending"
            value={formatCurrency(summary.totalPending)}
            color={summary.totalPending > 0 ? '#dc2626' : '#16a34a'}
            bg={summary.totalPending > 0 ? '#fee2e2' : '#dcfce7'}
          />
          {summary.totalDiscount > 0 && (
            <SummaryCard
              icon="🎁" label="Discount"
              value={formatCurrency(summary.totalDiscount)}
              color="#7c3aed" bg="#ede9fe"
            />
          )}
          {summary.totalLateFee > 0 && (
            <SummaryCard
              icon="⚡" label="Late Fee"
              value={formatCurrency(summary.totalLateFee)}
              color="#dc2626" bg="#fee2e2"
            />
          )}
          {summary.concessionAmount > 0 && (
            <SummaryCard
              icon="🏆" label="Concession"
              value={formatCurrency(summary.concessionAmount)}
              color="#d97706" bg="#fef3c7"
            />
          )}
        </ScrollView>

        {/* ── Fee Structure breakdown ───────────────────────────────── */}
        {structure && (
          <View style={styles.section}>
            <SectionHeader title="Fee Structure" icon="📋" />
            <View style={styles.card}>
              <View style={styles.structureHeader}>
                <Text style={styles.structureName}>{structure.name}</Text>
                <View style={styles.installmentBadge}>
                  <Text style={styles.installmentBadgeText}>
                    {structure.installments} Installment{structure.installments > 1 ? 's' : ''}
                  </Text>
                </View>
              </View>
              {structure.description && (
                <Text style={styles.structureDesc}>{structure.description}</Text>
              )}
              <View style={styles.componentList}>
                {structure.components.map((comp) => (
                  <View key={comp.id} style={styles.componentRow}>
                    <Text style={styles.componentIcon}>
                      {COMPONENT_TYPE_ICONS[comp.component_type] ?? '📦'}
                    </Text>
                    <View style={styles.componentInfo}>
                      <Text style={styles.componentName}>{comp.component_name}</Text>
                      <View style={styles.componentTags}>
                        {comp.is_mandatory && (
                          <View style={styles.tag}>
                            <Text style={styles.tagText}>Mandatory</Text>
                          </View>
                        )}
                        {comp.is_refundable && (
                          <View style={[styles.tag, { backgroundColor: '#dcfce7' }]}>
                            <Text style={[styles.tagText, { color: '#16a34a' }]}>Refundable</Text>
                          </View>
                        )}
                      </View>
                    </View>
                    <Text style={styles.componentAmount}>{formatCurrency(comp.amount)}</Text>
                  </View>
                ))}
              </View>
              {/* Total */}
              <View style={styles.componentTotalRow}>
                <Text style={styles.componentTotalLabel}>Total Fee</Text>
                <Text style={styles.componentTotalValue}>
                  {formatCurrency(structure.total_amount)}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* ── Concessions ───────────────────────────────────────────── */}
        {concessions.length > 0 && (
          <View style={styles.section}>
            <SectionHeader title="Concessions & Scholarships" icon="🏆" />
            {concessions.map((c) => (
              <View key={c.id} style={styles.concessionCard}>
                <View style={styles.concessionLeft}>
                  <Text style={styles.concessionType}>
                    {CONCESSION_LABELS[c.concession_type] ?? c.concession_type}
                  </Text>
                  {c.reason && (
                    <Text style={styles.concessionReason}>{c.reason}</Text>
                  )}
                  <Text style={styles.concessionValidity}>
                    From {formatDate(c.applicable_from)}
                    {c.applicable_to ? ` to ${formatDate(c.applicable_to)}` : ' (ongoing)'}
                  </Text>
                </View>
                <View style={styles.concessionRight}>
                  <Text style={styles.concessionPercent}>{c.percentage}%</Text>
                  {c.amount && (
                    <Text style={styles.concessionAmount}>{formatCurrency(c.amount)}</Text>
                  )}
                  <View style={[
                    styles.concessionStatus,
                    { backgroundColor: c.status === 'active' ? '#dcfce7' : '#f3f4f6' },
                  ]}>
                    <Text style={[
                      styles.concessionStatusText,
                      { color: c.status === 'active' ? '#16a34a' : '#6b7280' },
                    ]}>
                      {c.status.toUpperCase()}
                    </Text>
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* ── Payment History ───────────────────────────────────────── */}
        <View style={styles.section}>
          <SectionHeader title="Payment History" icon="🧾" />

          {/* Tab filter */}
          <View style={styles.tabRow}>
            {(['all', 'paid', 'pending', 'overdue'] as const).map((tab) => {
              const counts: Record<string, number> = {
                all: payments.length,
                paid: payments.filter((p) => p.payment_status === 'paid').length,
                pending: payments.filter((p) => ['pending', 'partial'].includes(p.payment_status)).length,
                overdue: payments.filter((p) => p.payment_status === 'overdue').length,
              };
              return (
                <TouchableOpacity
                  key={tab}
                  style={[styles.tabBtn, activeTab === tab && styles.tabBtnActive]}
                  onPress={() => setActiveTab(tab)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.tabBtnText, activeTab === tab && styles.tabBtnTextActive]}>
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                    {counts[tab] > 0 ? ` (${counts[tab]})` : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {filteredPayments.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>No {activeTab} payments</Text>
            </View>
          ) : (
            filteredPayments.map((payment) => {
              const statusCfg = STATUS_CONFIG[payment.payment_status] ?? STATUS_CONFIG.pending;
              return (
                <TouchableOpacity
                  key={payment.id}
                  style={styles.paymentCard}
                  onPress={() => setSelectedPayment(payment)}
                  activeOpacity={0.8}
                >
                  {/* Left accent bar */}
                  <View style={[styles.paymentAccent, { backgroundColor: statusCfg.color }]} />

                  <View style={styles.paymentBody}>
                    {/* Top row */}
                    <View style={styles.paymentTopRow}>
                      <View style={styles.paymentTopLeft}>
                        <Text style={styles.paymentMethod}>
                          {PAYMENT_METHOD_ICONS[payment.payment_method] ?? '💳'}{' '}
                          {payment.payment_method.replace(/_/g, ' ')}
                        </Text>
                        <Text style={styles.paymentNumber}>
                          #{payment.receipt_number ?? payment.payment_number}
                        </Text>
                      </View>
                      <View style={[styles.statusBadge, { backgroundColor: statusCfg.bg }]}>
                        <Text style={[styles.statusBadgeText, { color: statusCfg.color }]}>
                          {statusCfg.label}
                        </Text>
                      </View>
                    </View>

                    {/* Amount row */}
                    <View style={styles.paymentAmountRow}>
                      <View>
                        <Text style={styles.paymentPaidLabel}>Paid</Text>
                        <Text style={styles.paymentPaidAmount}>
                          {formatCurrency(payment.paid_amount)}
                        </Text>
                      </View>
                      {payment.pending_amount > 0 && (
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={styles.paymentPendingLabel}>Pending</Text>
                          <Text style={styles.paymentPendingAmount}>
                            {formatCurrency(payment.pending_amount)}
                          </Text>
                        </View>
                      )}
                    </View>

                    {/* Bottom row */}
                    <View style={styles.paymentBottomRow}>
                      <Text style={styles.paymentDate}>
                        📅 {formatDate(payment.payment_date)}
                      </Text>
                      {payment.academic_year && (
                        <Text style={styles.paymentYear}>{payment.academic_year}</Text>
                      )}
                      <Text style={styles.paymentViewDetail}>View details →</Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </View>

        {/* Last payment info */}
        {summary.lastPaymentDate && (
          <View style={styles.lastPaymentInfo}>
            <Text style={styles.lastPaymentText}>
              ✅ Last payment on {formatDate(summary.lastPaymentDate)}
            </Text>
          </View>
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Payment detail modal */}
      <PaymentDetailModal
        payment={selectedPayment}
        visible={!!selectedPayment}
        onClose={() => setSelectedPayment(null)}
      />
    </>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f1f5f9' },
  scrollContent: { flexGrow: 1 },
  loadingContainer: {
    flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f1f5f9',
  },
  loadingText: { marginTop: 12, fontSize: 15, color: '#64748b', fontWeight: '500' },

  // ── Hero
  heroBanner: {
    backgroundColor: '#1e3a8a',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 20,
  },
  heroStudentName: { fontSize: 18, fontWeight: '800', color: '#ffffff' },
  heroClass: { fontSize: 12, color: '#93c5fd', marginTop: 2 },
  overdueAlert: {
    backgroundColor: '#fef2f2',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  overdueAlertText: { fontSize: 12, color: '#dc2626', fontWeight: '700' },
  heroCenterAmount: { alignItems: 'center', marginBottom: 20 },
  heroPendingLabel: { fontSize: 12, color: '#93c5fd', fontWeight: '600', textTransform: 'uppercase' },
  heroPendingAmount: { fontSize: 38, fontWeight: '900', color: '#ffffff', marginTop: 4 },
  heroProgressBg: {
    height: 8, backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 4, overflow: 'hidden',
  },
  heroProgressFill: {
    height: '100%', backgroundColor: '#22c55e', borderRadius: 4,
  },
  heroProgressLabels: {
    flexDirection: 'row', justifyContent: 'space-between', marginTop: 6,
  },
  heroProgressPaid: { fontSize: 12, color: '#86efac', fontWeight: '600' },
  heroProgressTotal: { fontSize: 12, color: '#93c5fd' },

  // ── Summary cards
  summaryRow: { paddingHorizontal: 16, paddingVertical: 16, gap: 10 },
  summaryCard: {
    borderRadius: 14, padding: 14, alignItems: 'center',
    minWidth: 110,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06, shadowRadius: 6, elevation: 2,
  },
  summaryIcon: { fontSize: 22, marginBottom: 6 },
  summaryValue: { fontSize: 15, fontWeight: '800' },
  summaryLabel: { fontSize: 10, color: '#64748b', marginTop: 3, fontWeight: '600', textTransform: 'uppercase' },

  // ── Sections
  section: { marginTop: 4, paddingHorizontal: 16, marginBottom: 8 },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12, marginTop: 12,
  },
  sectionIcon: { fontSize: 18 },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: '#1e293b' },

  // ── Card
  card: {
    backgroundColor: '#ffffff', borderRadius: 16, padding: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07, shadowRadius: 8, elevation: 3,
  },

  // ── Fee structure
  structureHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4,
  },
  structureName: { fontSize: 15, fontWeight: '700', color: '#1e293b', flex: 1 },
  installmentBadge: {
    backgroundColor: '#eff6ff', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8,
  },
  installmentBadgeText: { fontSize: 11, color: '#1e3a8a', fontWeight: '700' },
  structureDesc: { fontSize: 12, color: '#94a3b8', marginBottom: 12 },
  componentList: { marginTop: 12 },
  componentRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f8fafc',
  },
  componentIcon: { fontSize: 18, marginRight: 10, width: 28 },
  componentInfo: { flex: 1 },
  componentName: { fontSize: 13, fontWeight: '600', color: '#1e293b' },
  componentTags: { flexDirection: 'row', gap: 6, marginTop: 3 },
  tag: { backgroundColor: '#fef3c7', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 },
  tagText: { fontSize: 9, color: '#92400e', fontWeight: '700', textTransform: 'uppercase' },
  componentAmount: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  componentTotalRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: 12, paddingTop: 12, borderTopWidth: 2, borderTopColor: '#f1f5f9',
  },
  componentTotalLabel: { fontSize: 14, fontWeight: '700', color: '#64748b' },
  componentTotalValue: { fontSize: 18, fontWeight: '900', color: '#1e3a8a' },

  // ── Concessions
  concessionCard: {
    backgroundColor: '#ffffff', borderRadius: 14, padding: 14, marginBottom: 10,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start',
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 4, elevation: 2,
    borderLeftWidth: 4, borderLeftColor: '#f59e0b',
  },
  concessionLeft: { flex: 1, marginRight: 10 },
  concessionType: { fontSize: 14, fontWeight: '700', color: '#1e293b', marginBottom: 3 },
  concessionReason: { fontSize: 12, color: '#64748b', marginBottom: 3 },
  concessionValidity: { fontSize: 11, color: '#94a3b8' },
  concessionRight: { alignItems: 'flex-end' },
  concessionPercent: { fontSize: 22, fontWeight: '900', color: '#f59e0b' },
  concessionAmount: { fontSize: 12, color: '#92400e', fontWeight: '600', marginTop: 2 },
  concessionStatus: { marginTop: 6, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  concessionStatusText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },

  // ── Tab filter
  tabRow: {
    flexDirection: 'row', gap: 8, marginBottom: 12,
  },
  tabBtn: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20,
    backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e2e8f0',
  },
  tabBtnActive: { backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' },
  tabBtnText: { fontSize: 12, color: '#64748b', fontWeight: '600' },
  tabBtnTextActive: { color: '#ffffff' },

  // ── Payment cards
  paymentCard: {
    backgroundColor: '#ffffff', borderRadius: 14, marginBottom: 10,
    flexDirection: 'row', overflow: 'hidden',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06, shadowRadius: 6, elevation: 2,
  },
  paymentAccent: { width: 5 },
  paymentBody: { flex: 1, padding: 14 },
  paymentTopRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10,
  },
  paymentTopLeft: {},
  paymentMethod: { fontSize: 13, fontWeight: '700', color: '#1e293b', textTransform: 'capitalize' },
  paymentNumber: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  paymentAmountRow: {
    flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10,
  },
  paymentPaidLabel: { fontSize: 10, color: '#94a3b8', fontWeight: '600', textTransform: 'uppercase' },
  paymentPaidAmount: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  paymentPendingLabel: { fontSize: 10, color: '#94a3b8', fontWeight: '600', textTransform: 'uppercase' },
  paymentPendingAmount: { fontSize: 20, fontWeight: '800', color: '#dc2626' },
  paymentBottomRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  paymentDate: { fontSize: 11, color: '#64748b' },
  paymentYear: {
    fontSize: 10, color: '#94a3b8',
    backgroundColor: '#f8fafc', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4,
  },
  paymentViewDetail: { fontSize: 11, color: '#1e3a8a', fontWeight: '700' },

  // ── Empty + last payment
  emptyCard: {
    backgroundColor: '#ffffff', borderRadius: 14, padding: 24, alignItems: 'center',
  },
  emptyText: { fontSize: 14, color: '#94a3b8', fontWeight: '500' },
  lastPaymentInfo: {
    alignItems: 'center', paddingVertical: 8, marginHorizontal: 16,
  },
  lastPaymentText: { fontSize: 12, color: '#94a3b8' },

  // ── Modal
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#ffffff', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    paddingHorizontal: 20, paddingTop: 12,
    maxHeight: '90%',
  },
  modalHandle: {
    width: 40, height: 4, borderRadius: 2, backgroundColor: '#e2e8f0',
    alignSelf: 'center', marginBottom: 16,
  },
  modalHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start',
    marginBottom: 16, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#1e293b' },
  modalSubtitle: { fontSize: 12, color: '#94a3b8', marginTop: 3 },
  modalClose: { padding: 4 },
  modalCloseText: { fontSize: 22, color: '#64748b', fontWeight: '700' },
  modalStatusRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap',
  },
  modalMethod: { fontSize: 12, color: '#64748b', fontWeight: '600', textTransform: 'uppercase' },
  modalTxn: { fontSize: 11, color: '#94a3b8' },
  modalAmountBox: {
    backgroundColor: '#f8fafc', borderRadius: 14, padding: 16, marginBottom: 14,
  },
  modalAmountRow: {
    flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6,
  },
  modalAmountDivider: {
    borderTopWidth: 1, borderTopColor: '#e2e8f0', marginTop: 6, paddingTop: 12,
  },
  modalAmountLabel: { fontSize: 13, color: '#64748b' },
  modalAmountValue: { fontSize: 13, fontWeight: '600', color: '#1e293b' },
  modalAmountLabelBold: { fontSize: 14, fontWeight: '700', color: '#1e293b' },
  modalAmountValueBold: { fontSize: 16, fontWeight: '800' },
  modalDatesRow: {
    flexDirection: 'row', justifyContent: 'space-around',
    backgroundColor: '#f8fafc', borderRadius: 14, padding: 14, marginBottom: 14,
  },
  modalDateItem: { alignItems: 'center' },
  modalDateLabel: { fontSize: 10, color: '#94a3b8', fontWeight: '600', textTransform: 'uppercase' },
  modalDateValue: { fontSize: 13, fontWeight: '700', color: '#1e293b', marginTop: 4 },
  modalSection: { marginBottom: 14 },
  modalSectionTitle: {
    fontSize: 13, fontWeight: '700', color: '#64748b',
    textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10,
  },
  breakdownRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#f8fafc',
  },
  breakdownIcon: { fontSize: 16, marginRight: 10, width: 26 },
  breakdownName: { flex: 1, fontSize: 13, color: '#1e293b', fontWeight: '500' },
  breakdownMeta: { fontSize: 11, color: '#94a3b8', marginTop: 2 },
  breakdownAmount: { fontSize: 13, fontWeight: '700', color: '#1e293b' },
  modalRemarks: {
    backgroundColor: '#fef3c7', borderRadius: 10, padding: 12, marginBottom: 14,
  },
  modalRemarksLabel: { fontSize: 11, fontWeight: '700', color: '#92400e', marginBottom: 4 },
  modalRemarksText: { fontSize: 13, color: '#78350f' },
});

export default FeeStatus;