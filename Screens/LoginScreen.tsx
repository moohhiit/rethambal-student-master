import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  Alert,
  StatusBar,
  Dimensions,
  Modal,
  FlatList,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import messaging from '@react-native-firebase/messaging';
import { CommonActions } from '@react-navigation/native';
import { supabase } from '../services/Supabase';
import CacheService, { CacheKeys, CacheTTL } from '../services/CacheService';

const { width, height } = Dimensions.get('window');

interface StudentLoginScreenProps {
  navigation: any;
}

interface ClassInfo {
  id: string;
  grade?: { grade: string };
  section?: { section: string };
}

interface StudentRecord {
  id: string;
  admission_number: string;
  roll_number: string | null;
  class_id: string | null;
  admission_date: string;
  status: string;
  transport_required: boolean;
  hostel_required: boolean;
  medical_conditions: string | null;
  allergies: string | null;
  class?: ClassInfo | null;
}

interface StudentUser {
  id: string;
  role: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  photo_url: string | null;
  password_hash?: string;
  fcm_token?: string | null;
  status: string;
  students: StudentRecord[] | StudentRecord | null;
}

export interface StoredStudent {
  userId: string;
  studentId: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  admissionNumber: string;
  rollNumber: string | null;
  classId: string | null;
  className: string | null;
  status: string;
  transportRequired: boolean;
  hostelRequired: boolean;
}

const StudentLoginScreen: React.FC<StudentLoginScreenProps> = ({ navigation }) => {
  const [mobileNumber, setMobileNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);

  const [showPickerModal, setShowPickerModal] = useState(false);
  const [foundStudents, setFoundStudents] = useState<StudentUser[]>([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [modalLoading, setModalLoading] = useState(false);

  useEffect(() => {
    const init = async () => {
      await loadRememberedMobile();
      await checkExistingSession();
      await requestNotificationPermission();
    };
    init();
  }, []);

  // ─── Notifications ────────────────────────────────────────────────────────

  const requestNotificationPermission = async () => {
    try {
      const authStatus = await messaging().requestPermission();
      const enabled =
        authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
        authStatus === messaging.AuthorizationStatus.PROVISIONAL;
      if (enabled) console.log('Notification permission granted');
    } catch (error) {
      console.error('Error requesting notification permission:', error);
    }
  };

  const getFCMToken = async (): Promise<string | null> => {
    try {
      return await messaging().getToken();
    } catch (error) {
      console.error('Error getting FCM token:', error);
      return null;
    }
  };

  // ─── Session ──────────────────────────────────────────────────────────────

  /**
   * UPDATED: Pehle CacheService check karo, phir AsyncStorage fallback.
   * Agar purana data plain AsyncStorage mein hai, use cache mein migrate kar do.
   */
  const checkExistingSession = async () => {
    try {
      // 1. CacheService se check karo
      const cachedActive = await CacheService.getActiveStudent<StoredStudent>();
      if (cachedActive) {
        console.log('[Cache] Active student found in cache:', cachedActive.firstName);
        return;
      }

      // 2. Fallback: plain AsyncStorage (old data migrate karo)
      const stored = await AsyncStorage.getItem('activeStudent');
      if (stored) {
        const active: StoredStudent = JSON.parse(stored);
        console.log('[Cache] Migrating existing session to cache:', active.firstName);

        // Migrate active student
        await CacheService.saveActiveStudent<StoredStudent>(active);

        // Migrate linked students list bhi (agar hai)
        const linkedRaw = await AsyncStorage.getItem('linkedStudents');
        if (linkedRaw) {
          const linked: StoredStudent[] = JSON.parse(linkedRaw);
          await CacheService.saveLinkedStudents<StoredStudent>(linked);

          // Har student ka profile bhi individually cache karo
          for (const s of linked) {
            await CacheService.set(
              CacheKeys.studentProfile(s.studentId),
              s,
              CacheTTL.PROFILE,
            );
          }
          console.log(`[Cache] Migrated ${linked.length} students to cache`);
        }
      }
    } catch (error) {
      console.error('Error checking session:', error);
    }
  };

  const loadRememberedMobile = async () => {
    try {
      const [[, mobile], [, remember]] = await AsyncStorage.multiGet([
        'rememberedMobileNumber',
        'rememberMe',
      ]);
      if (mobile) setMobileNumber(mobile);
      if (remember === 'true') setRememberMe(true);
    } catch (error) {
      console.error('Error loading remembered mobile:', error);
    }
  };

  // ─── Helpers ──────────────────────────────────────────────────────────────

  const normalizeStudentRecord = (students: any): StudentRecord | null => {
    if (!students) return null;
    if (Array.isArray(students)) return students.length ? students[0] : null;
    return students;
  };

  const buildClassName = (classInfo?: ClassInfo | null): string | null => {
    if (!classInfo) return null;
    const grade = classInfo.grade?.grade ?? '';
    const section = classInfo.section?.section ?? '';
    if (!grade && !section) return null;
    return `${grade}${section ? ' - ' + section : ''}`;
  };

  const toStoredStudent = (user: StudentUser): StoredStudent | null => {
    const rec = normalizeStudentRecord(user.students);
    if (!rec) return null;
    return {
      userId: user.id,
      studentId: rec.id,
      firstName: user.first_name,
      lastName: user.last_name,
      photoUrl: user.photo_url,
      admissionNumber: rec.admission_number,
      rollNumber: rec.roll_number,
      classId: rec.class_id,
      className: buildClassName(rec.class),
      status: rec.status,
      transportRequired: rec.transport_required,
      hostelRequired: rec.hostel_required,
    };
  };

  // ─── Step 1 — Look up by mobile ───────────────────────────────────────────

  const handleSubmit = async () => {
    if (!mobileNumber.trim()) {
      Alert.alert('Error', 'Please enter your registered mobile number');
      return;
    }

    const cleanMobile = mobileNumber.trim().replace(/\s+/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      Alert.alert('Error', 'Please enter a valid 10-digit mobile number');
      return;
    }

    console.log(cleanMobile);
    setLoading(true);

    try {
      const { data, error } = await supabase
        .from('users')
        .select(`
          id, role, first_name, last_name, email, phone, photo_url,
          fcm_token, status,
          students:students!students_user_id_fkey(
            id, admission_number, roll_number, class_id,
            admission_date, status, transport_required,
            hostel_required, medical_conditions, allergies,
            class:classes!students_class_id_fkey(
              id,
              grade:grades!classes_grade_id_fkey(grade),
              section:sections!classes_section_id_fkey(section)
            )
          )
        `)
        .eq('phone', cleanMobile)
        .eq('role', 'student');

      if (error) throw error;

      const validStudents = ((data as StudentUser[]) ?? []).filter((u) => {
        const rec = normalizeStudentRecord(u.students);
        return u.status === 'active' && rec && rec.status === 'active';
      });

      if (validStudents.length === 0) {
        Alert.alert(
          'No Students Found',
          `No active student account found for ${cleanMobile}.\n\nPlease verify:\n• Mobile number matches school records\n• Account is active\n\nContact admin if this continues.`,
        );
        setLoading(false);
        return;
      }

      setFoundStudents(validStudents);
      setSelectedStudentIds(new Set(validStudents.map((u) => u.id)));
      setShowPickerModal(true);
      setLoading(false);
    } catch (error: any) {
      console.error('Error fetching students:', error);
      Alert.alert('Error', error.message || 'Unable to fetch student details. Please try again.');
      setLoading(false);
    }
  };

  // ─── Step 2 — Toggle selection ────────────────────────────────────────────

  const toggleStudentSelection = (userId: string) => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) {
        if (next.size === 1) return prev; // Last one deselect nahi hoga
        next.delete(userId);
      } else {
        next.add(userId);
      }
      return next;
    });
  };

  // ─── Step 3 — Confirm & Login (UPDATED with CacheService) ────────────────

  const handleConfirm = async () => {
    if (selectedStudentIds.size === 0) {
      Alert.alert('Error', 'Please select at least one student');
      return;
    }
    setModalLoading(true);

    try {
      const selectedUsers = foundStudents.filter((u) => selectedStudentIds.has(u.id));
      const fcmToken = await getFCMToken();

      const storedList: StoredStudent[] = [];
      for (const user of selectedUsers) {
        const s = toStoredStudent(user);
        if (s) storedList.push(s);
      }

      if (storedList.length === 0) {
        Alert.alert('Error', 'Could not build student profiles. Please try again.');
        setModalLoading(false);
        return;
      }

      // FCM + last_login updates (parallel)
      await Promise.all([
        fcmToken
          ? Promise.all(
            selectedUsers.map((u) =>
              supabase.from('users').update({ fcm_token: fcmToken }).eq('id', u.id),
            ),
          )
          : Promise.resolve(),
        Promise.all(
          selectedUsers.map((u) =>
            supabase
              .from('users')
              .update({ last_login: new Date().toISOString() })
              .eq('id', u.id),
          ),
        ),
      ]);

      const authToken = `${storedList[0].userId}_${Date.now()}_${Math.random()
        .toString(36)
        .substring(2)}`;
      const tokenExpiry = (Date.now() + 30 * 24 * 60 * 60 * 1000).toString();
      const loginTime = new Date().toISOString();

      const storageData: Array<[string, string]> = [
        ['authToken', authToken],
        ['tokenExpiry', tokenExpiry],
        ['userRole', 'student'],
        ['mobileNumber', mobileNumber.trim()],
        ['loginTime', loginTime],
        ['linkedStudents', JSON.stringify(storedList)],
        ['activeStudent', JSON.stringify(storedList[0])],
        ['activeStudentId', storedList[0].studentId],
        ['userId', storedList[0].userId],
      ];

      if (fcmToken) storageData.push(['fcmToken', fcmToken]);

      if (rememberMe) {
        storageData.push(['rememberedMobileNumber', mobileNumber.trim()]);
        storageData.push(['rememberMe', 'true']);
      } else {
        await AsyncStorage.multiRemove(['rememberedMobileNumber', 'rememberMe']);
      }

      // ✅ Step 1: Write ALL storage first (AsyncStorage + Cache) before any navigation
      await AsyncStorage.multiSet(storageData);

      await Promise.all([
        CacheService.saveLinkedStudents<StoredStudent>(storedList),
        CacheService.saveActiveStudent<StoredStudent>(storedList[0]),
        CacheService.set('cache:session:loginTime', loginTime, CacheTTL.NEVER), // ✅
        ...storedList.map((student) =>
          CacheService.set(
            CacheKeys.studentProfile(student.studentId),
            student,
            CacheTTL.PROFILE,
          ),
        ),
      ]);

      console.log('[Login] All data saved. Navigating to Main...');

      // ✅ Step 2: Close modal state BEFORE navigation
      setModalLoading(false);
      setShowPickerModal(false);
      setFoundStudents([]);
      setSelectedStudentIds(new Set());

      // ✅ Step 3: Navigate after one JS event loop tick 
      // so React can process the state updates above first
      await new Promise((resolve) => setTimeout(resolve, 100));

      const name = storedList[0].firstName;
      const count = storedList.length;

      navigation.dispatch(
        CommonActions.reset({ index: 0, routes: [{ name: 'Main' }] }),
      );

      // ✅ Step 4: Alert after navigation settles
      setTimeout(() => {
        Alert.alert(
          'Login Successful',
          count > 1
            ? `Welcome! Logged in as ${name}.\n\n${count} students saved — switch anytime from your profile.`
            : `Welcome, ${name}!`,
          [{ text: 'OK' }],
        );
      }, 600);

    } catch (error: any) {
      console.error('[Login] Confirm error:', error);
      setModalLoading(false);
      Alert.alert('Error', error.message || 'Login failed. Please try again.');
    }
  };

  const closeModal = () => {
    if (!modalLoading) {
      setShowPickerModal(false);
      setFoundStudents([]);
      setSelectedStudentIds(new Set());
    }
  };

  // ─── Render helpers ───────────────────────────────────────────────────────

  const renderStudentCard = ({ item: user }: { item: StudentUser }) => {
    const rec = normalizeStudentRecord(user.students);
    const isSelected = selectedStudentIds.has(user.id);
    const className = buildClassName(rec?.class);

    return (
      <TouchableOpacity
        style={[styles.studentCard, isSelected && styles.studentCardSelected]}
        onPress={() => toggleStudentSelection(user.id)}
        activeOpacity={0.7}
      >
        <View style={styles.studentCardLeft}>
          {user.photo_url ? (
            <Image
              source={{ uri: user.photo_url }}
              style={[styles.studentAvatar, isSelected && styles.studentAvatarSelected]}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.studentAvatarPlaceholder, isSelected && styles.studentAvatarSelected]}>
              <Text style={styles.avatarInitial}>
                {user.first_name.charAt(0).toUpperCase()}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.studentCardInfo}>
          <Text style={[styles.studentName, isSelected && styles.studentNameSelected]}>
            {user.first_name} {user.last_name}
          </Text>
          <Text style={styles.studentMeta}>🎫 {rec?.admission_number ?? 'N/A'}</Text>
          {rec?.roll_number && (
            <Text style={styles.studentMeta}>🔢 Roll: {rec.roll_number}</Text>
          )}
          {className && (
            <Text style={styles.studentMeta}>📚 Class: {className}</Text>
          )}
        </View>

        <View style={[styles.studentCheckbox, isSelected && styles.studentCheckboxSelected]}>
          {isSelected && <Text style={styles.studentCheckmark}>✓</Text>}
        </View>
      </TouchableOpacity>
    );
  };

  // ─── UI ───────────────────────────────────────────────────────────────────

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#1e3a8a" />

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={styles.headerSection}>
            <View style={styles.headerGradient}>
              <View style={styles.logoContainer}>
                <View style={styles.logoCircle}>
                  <Image
                    source={{
                      uri: 'https://res.cloudinary.com/doytvgisa/image/upload/v1761199685/Frame_2_2_eizq6p.png',
                    }}
                    style={styles.logoImage}
                    resizeMode="contain"
                  />
                </View>
                <Text style={styles.schoolName}>School Management System</Text>
                <Text style={styles.subtitle}>Student Portal</Text>
              </View>
            </View>
            <View style={styles.curvedBottom} />
          </View>

          {/* Form */}
          <View style={styles.formContainer}>
            <View style={styles.formCard}>
              <Text style={styles.welcomeText}>Welcome!</Text>
              <Text style={styles.loginText}>
                Enter the mobile number registered with the school
              </Text>

              <View style={styles.inputContainer}>
                <View style={styles.inputIconContainer}>
                  <Text style={styles.inputIcon}>📱</Text>
                </View>
                <TextInput
                  style={styles.input}
                  placeholder="Guardian / Student Mobile Number"
                  placeholderTextColor="#9ca3af"
                  value={mobileNumber}
                  onChangeText={setMobileNumber}
                  keyboardType="phone-pad"
                  maxLength={10}
                  editable={!loading}
                  returnKeyType="done"
                  onSubmitEditing={handleSubmit}
                />
              </View>

              <View style={styles.rememberMeRow}>
                <TouchableOpacity
                  style={styles.rememberMeContainer}
                  onPress={() => setRememberMe(!rememberMe)}
                  disabled={loading}
                  activeOpacity={0.7}
                >
                  <View style={[styles.checkbox, rememberMe && styles.checkboxChecked]}>
                    {rememberMe && <Text style={styles.checkmark}>✓</Text>}
                  </View>
                  <Text style={styles.rememberMeText}>Remember Me</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={[styles.loginButton, loading && styles.loginButtonDisabled]}
                onPress={handleSubmit}
                disabled={loading}
                activeOpacity={0.8}
              >
                {loading ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <Text style={styles.loginButtonText}>Continue</Text>
                )}
              </TouchableOpacity>

              <View style={styles.dividerContainer}>
                <View style={styles.divider} />
                <Text style={styles.dividerText}>OR</Text>
                <View style={styles.divider} />
              </View>

              <TouchableOpacity
                style={styles.biometricButton}
                onPress={() =>
                  Alert.alert('Coming Soon', 'Biometric login will be available in the next update.')
                }
                disabled={loading}
                activeOpacity={0.7}
              >
                <Text style={styles.biometricIcon}>🔐</Text>
                <Text style={styles.biometricText}>Login with Biometric</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.helpSection}>
              <Text style={styles.helpText}>Need help? Contact Admin</Text>
              <TouchableOpacity activeOpacity={0.7}>
                <Text style={styles.contactText}>📞 +91 XXXXXXXXXX</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.footer}>
            <Text style={styles.footerText}>© 2025 Rethambal. All rights reserved.</Text>
            <Text style={styles.versionText}>Version 1.0.0</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* ── Student Picker Modal ─────────────────────────────────────────── */}
      <Modal
        visible={showPickerModal}
        transparent
        animationType="slide"
        onRequestClose={closeModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Select Students</Text>
                <Text style={styles.modalSubtitle}>
                  {foundStudents.length === 1
                    ? '1 student found'
                    : `${foundStudents.length} students found`}
                </Text>
              </View>
              <TouchableOpacity onPress={closeModal} disabled={modalLoading} activeOpacity={0.7}>
                <Text style={styles.closeButton}>✕</Text>
              </TouchableOpacity>
            </View>

            {foundStudents.length > 1 && (
              <View style={styles.infoBanner}>
                <Text style={styles.infoBannerText}>
                  💡 Select the students you want to access. All selected students will be saved and you can switch between them anytime.
                </Text>
              </View>
            )}

            <FlatList
              data={foundStudents}
              keyExtractor={(item) => item.id}
              renderItem={renderStudentCard}
              style={styles.studentList}
              scrollEnabled={foundStudents.length > 3}
              showsVerticalScrollIndicator={false}
            />

            {foundStudents.length > 1 && (
              <View style={styles.selectionBadge}>
                <Text style={styles.selectionBadgeText}>
                  {selectedStudentIds.size} of {foundStudents.length} selected
                </Text>
              </View>
            )}

            <TouchableOpacity
              style={[
                styles.confirmButton,
                (selectedStudentIds.size === 0 || modalLoading) && styles.confirmButtonDisabled,
              ]}
              onPress={handleConfirm}
              disabled={selectedStudentIds.size === 0 || modalLoading}
              activeOpacity={0.8}
            >
              {modalLoading ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text style={styles.confirmButtonText}>
                  {selectedStudentIds.size > 1
                    ? `Login with ${selectedStudentIds.size} Students`
                    : 'Confirm & Login'}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelButton}
              onPress={closeModal}
              disabled={modalLoading}
              activeOpacity={0.7}
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f3f4f6' },
  keyboardView: { flex: 1 },
  scrollContent: { flexGrow: 1 },

  headerSection: { position: 'relative', height: height * 0.35 },
  headerGradient: {
    flex: 1,
    backgroundColor: '#1e3a8a',
    paddingTop: Platform.OS === 'ios' ? 60 : 40,
    paddingHorizontal: 20,
  },
  curvedBottom: {
    position: 'absolute',
    bottom: -1,
    left: 0,
    right: 0,
    height: 60,
    backgroundColor: '#f3f4f6',
    borderTopLeftRadius: 40,
    borderTopRightRadius: 40,
  },
  logoContainer: { alignItems: 'center', marginTop: 20 },
  logoCircle: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  logoImage: { width: 70, height: 70 },
  schoolName: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#ffffff',
    marginTop: 16,
    textAlign: 'center',
  },
  subtitle: { fontSize: 16, color: '#cbd5e1', marginTop: 4, fontWeight: '500' },

  formContainer: { flex: 1, paddingHorizontal: 24, marginTop: -40 },
  formCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
  },
  welcomeText: { fontSize: 28, fontWeight: 'bold', color: '#1e293b', marginBottom: 4 },
  loginText: { fontSize: 15, color: '#64748b', marginBottom: 24 },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    height: 56,
  },
  inputIconContainer: { width: 50, height: '100%', justifyContent: 'center', alignItems: 'center' },
  inputIcon: { fontSize: 20 },
  input: { flex: 1, fontSize: 16, color: '#1e293b', paddingRight: 16 },
  rememberMeRow: { marginBottom: 24 },
  rememberMeContainer: { flexDirection: 'row', alignItems: 'center' },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#cbd5e1',
    marginRight: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxChecked: { backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' },
  checkmark: { color: '#ffffff', fontSize: 12, fontWeight: 'bold' },
  rememberMeText: { fontSize: 14, color: '#64748b' },
  loginButton: {
    backgroundColor: '#1e3a8a',
    height: 56,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#1e3a8a',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  loginButtonDisabled: { opacity: 0.6 },
  loginButtonText: { color: '#ffffff', fontSize: 18, fontWeight: 'bold' },
  dividerContainer: { flexDirection: 'row', alignItems: 'center', marginVertical: 24 },
  divider: { flex: 1, height: 1, backgroundColor: '#e2e8f0' },
  dividerText: { marginHorizontal: 16, fontSize: 14, color: '#94a3b8', fontWeight: '500' },
  biometricButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
    height: 56,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  biometricIcon: { fontSize: 24, marginRight: 12 },
  biometricText: { fontSize: 16, color: '#475569', fontWeight: '600' },
  helpSection: { alignItems: 'center', marginTop: 24, marginBottom: 16 },
  helpText: { fontSize: 14, color: '#64748b', marginBottom: 8 },
  contactText: { fontSize: 14, color: '#1e3a8a', fontWeight: '600' },
  footer: { alignItems: 'center', paddingVertical: 20, paddingHorizontal: 24 },
  footerText: { fontSize: 12, color: '#94a3b8', textAlign: 'center', marginBottom: 4 },
  versionText: { fontSize: 11, color: '#cbd5e1' },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  modalContainer: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24,
    maxHeight: height * 0.88,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  modalTitle: { fontSize: 22, fontWeight: 'bold', color: '#1e293b' },
  modalSubtitle: { fontSize: 13, color: '#64748b', marginTop: 2 },
  closeButton: { fontSize: 24, color: '#64748b', fontWeight: 'bold', paddingLeft: 8 },

  infoBanner: {
    backgroundColor: '#eff6ff',
    borderRadius: 10,
    padding: 12,
    marginBottom: 14,
    borderLeftWidth: 3,
    borderLeftColor: '#1e3a8a',
  },
  infoBannerText: { fontSize: 13, color: '#1e40af', lineHeight: 18 },

  studentList: { maxHeight: height * 0.45 },
  studentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 2,
    borderColor: '#e2e8f0',
  },
  studentCardSelected: { backgroundColor: '#eff6ff', borderColor: '#1e3a8a' },
  studentCardLeft: { marginRight: 14 },
  studentAvatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2,
    borderColor: '#e2e8f0',
  },
  studentAvatarSelected: { borderColor: '#1e3a8a' },
  studentAvatarPlaceholder: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#dbeafe',
    borderWidth: 2,
    borderColor: '#e2e8f0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarInitial: { fontSize: 22, fontWeight: 'bold', color: '#1e3a8a' },
  studentCardInfo: { flex: 1 },
  studentName: { fontSize: 16, fontWeight: '700', color: '#1e293b', marginBottom: 3 },
  studentNameSelected: { color: '#1e3a8a' },
  studentMeta: { fontSize: 12, color: '#64748b', marginBottom: 1 },
  studentCheckbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#cbd5e1',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  studentCheckboxSelected: { backgroundColor: '#1e3a8a', borderColor: '#1e3a8a' },
  studentCheckmark: { color: '#ffffff', fontSize: 14, fontWeight: 'bold' },

  selectionBadge: {
    alignSelf: 'center',
    backgroundColor: '#eff6ff',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginVertical: 10,
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  selectionBadgeText: { fontSize: 13, color: '#1e40af', fontWeight: '600' },

  confirmButton: {
    backgroundColor: '#1e3a8a',
    height: 56,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 6,
    marginBottom: 10,
  },
  confirmButtonDisabled: { opacity: 0.5 },
  confirmButtonText: { color: '#ffffff', fontSize: 17, fontWeight: 'bold' },
  cancelButton: {
    height: 46,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  cancelButtonText: { fontSize: 15, color: '#64748b', fontWeight: '500' },
});

export default StudentLoginScreen;