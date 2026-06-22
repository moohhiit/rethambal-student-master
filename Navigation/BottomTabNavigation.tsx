import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
    Platform,
    StyleSheet,
    View,
    Text,
    ActivityIndicator,
    TouchableOpacity,
    Image,
    Modal,
    FlatList,
    Animated,
    StatusBar,
    Pressable,
} from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Icon from 'react-native-vector-icons/Ionicons';

import CacheService from '../services/CacheService';
import useStudentSwitcher from '../Context/useStudentSwitcher';
import { useNotifications } from '../Context/NotificationContext';
import { AppNotification, NotificationType } from '../services/NotificationServices';
import HomeScreen from '../Screens/Dashboard';
import FeeStatus from '../Screens/FeeStatus';
import HomeworkScreen from '../Screens/HomeWork';
import TimetableScreen from '../Screens/TimeTableScreen';
import { StoredStudent } from '../Screens/LoginScreen';
import StudentProfile from '../Screens/StudentProfile';


// ─── Tab param list ───────────────────────────────────────────────────────────

export type BottomTabParamList = {
    Dashboard: undefined;
    Attendance: undefined;
    Homework: undefined;
    Timetable: undefined;
    More: undefined;
};

// ─── Notification icon/color config ──────────────────────────────────────────

const NOTIF_CONFIG: Record<NotificationType, { icon: string; color: string; bg: string }> = {
    info: { icon: 'information-circle', color: '#3b82f6', bg: '#eff6ff' },
    warning: { icon: 'alert-circle', color: '#f59e0b', bg: '#fffbeb' },
    success: { icon: 'checkmark-circle', color: '#10b981', bg: '#ecfdf5' },
    alert: { icon: 'notifications', color: '#ef4444', bg: '#fef2f2' },
};

// ─── Tab icon config ──────────────────────────────────────────────────────────

const TAB_ICONS: Record<string, { active: string; inactive: string; label: string }> = {
    Dashboard: { active: 'grid', inactive: 'grid-outline', label: 'Home' },
    Attendance: { active: 'bar-chart', inactive: 'bar-chart-outline', label: 'Fee Status' },
    Homework: { active: 'document-text', inactive: 'document-text-outline', label: 'Homework' },
    Timetable: { active: 'time', inactive: 'time-outline', label: 'Timetable' },
    More: { active: 'apps', inactive: 'apps-outline', label: 'More' },
};

// ─── Role-based tab access ────────────────────────────────────────────────────

const TAB_ACCESS: Record<string, string[]> = {
    Dashboard: ['super_admin', 'admin', 'principal', 'teacher', 'accountant', 'librarian', 'driver', 'peon', 'security', 'lab_assistant', 'nurse', 'office_staff', 'receptionist', 'cleaner', 'student'],
    Attendance: ['super_admin', 'admin', 'principal', 'teacher', 'student'],
    Homework: ['super_admin', 'admin', 'principal', 'teacher', 'student'],
    Timetable: ['super_admin', 'admin', 'principal', 'teacher', 'student'],
    More: ['super_admin', 'admin', 'principal', 'teacher', 'accountant', 'librarian', 'driver', 'peon', 'security', 'lab_assistant', 'nurse', 'office_staff', 'receptionist', 'cleaner', 'student'],
};

// ─── Avatar component ─────────────────────────────────────────────────────────

const StudentAvatar: React.FC<{ student: StoredStudent | null }> = ({ student }) => {
    if (!student) return null;
    return (
        <View style={styles.avatarWrapper}>
            {student.photoUrl ? (
                <Image
                    source={{ uri: student.photoUrl }}
                    style={styles.avatarImage}
                    resizeMode="cover"
                />
            ) : (
                <View style={styles.avatarPlaceholder}>
                    <Text style={styles.avatarInitial}>
                        {student.firstName.charAt(0).toUpperCase()}
                    </Text>
                </View>
            )}
        </View>
    );
};

// ─── Notification Item ────────────────────────────────────────────────────────

const NotificationItem: React.FC<{
    item: AppNotification;
    onMarkRead: (id: string) => void;
    onDelete: (id: string) => void;
}> = ({ item, onMarkRead, onDelete }) => {
    const cfg = NOTIF_CONFIG[item.type];
    const [showDelete, setShowDelete] = useState(false);

    return (
        <TouchableOpacity
            style={[styles.notifItem, !item.read && styles.notifItemUnread]}
            activeOpacity={0.7}
            onPress={() => {
                if (showDelete) { setShowDelete(false); return; }
                onMarkRead(item.id);
            }}
            onLongPress={() => setShowDelete(s => !s)}
        >
            {/* Left icon */}
            <View style={[styles.notifIconContainer, { backgroundColor: cfg.bg }]}>
                <Icon name={cfg.icon} size={22} color={cfg.color} />
            </View>

            {/* Content */}
            <View style={styles.notifContent}>
                <View style={styles.notifHeaderRow}>
                    <Text style={styles.notifTitle} numberOfLines={1}>
                        {item.title}
                    </Text>
                    <Text style={styles.notifTime}>{item.time}</Text>
                </View>
                <Text style={styles.notifMessage} numberOfLines={2}>
                    {item.message}
                </Text>
            </View>

            {/* Right side: delete btn OR unread dot */}
            {showDelete ? (
                <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={() => onDelete(item.id)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                    <Icon name="trash-outline" size={16} color="#ef4444" />
                </TouchableOpacity>
            ) : (
                !item.read && <View style={[styles.unreadDot, { backgroundColor: cfg.color }]} />
            )}
        </TouchableOpacity>
    );
};

// ─── Notification Modal ───────────────────────────────────────────────────────

interface NotificationModalProps {
    visible: boolean;
    onClose: () => void;
    notifications: AppNotification[];
    onMarkRead: (id: string) => void;
    onMarkAllRead: () => void;
    onDelete: (id: string) => void;
}

const NotificationModal: React.FC<NotificationModalProps> = ({
    visible,
    onClose,
    notifications,
    onMarkRead,
    onMarkAllRead,
    onDelete,
}) => {
    const slideAnim = React.useRef(new Animated.Value(0)).current;
    const backdropAnim = React.useRef(new Animated.Value(0)).current;

    // ✅ FIX 2: Track internal visibility separately so exit animation
    // can complete before the Modal unmounts.
    const [modalVisible, setModalVisible] = useState(false);

    useEffect(() => {
        if (visible) {
            setModalVisible(true); // show modal first, then animate in
            Animated.parallel([
                Animated.spring(slideAnim, {
                    toValue: 1,
                    useNativeDriver: true,
                    tension: 65,
                    friction: 11,
                }),
                Animated.timing(backdropAnim, {
                    toValue: 1,
                    duration: 250,
                    useNativeDriver: true,
                }),
            ]).start();
        } else {
            // Animate out first, THEN hide the modal
            Animated.parallel([
                Animated.timing(slideAnim, {
                    toValue: 0,
                    duration: 220,
                    useNativeDriver: true,
                }),
                Animated.timing(backdropAnim, {
                    toValue: 0,
                    duration: 200,
                    useNativeDriver: true,
                }),
            ]).start(() => {
                setModalVisible(false); // ✅ hide only after animation finishes
            });
        }
    }, [visible]);

    const translateY = slideAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [600, 0],
    });

    const unreadCount = notifications.filter(n => !n.read).length;

    return (
        <Modal
            visible={modalVisible} // ✅ use internal state, not prop directly
            transparent
            animationType="none"
            statusBarTranslucent
            onRequestClose={onClose}
        >
            {/* ✅ FIX 3: Remove <StatusBar> from inside Modal — set it in the
                main app or toggle it in the parent when modal opens. */}

            {/* Backdrop */}
            <Animated.View style={[styles.modalBackdrop, { opacity: backdropAnim }]}>
                <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
            </Animated.View>

            {/* ✅ FIX 1: Wrap sheet in a Pressable with onPress={undefined}
                This intercepts touches on the sheet and stops them from
                bubbling up to the backdrop Pressable behind it. */}
            <Animated.View
                style={[styles.modalSheet, { transform: [{ translateY }] }]}
            >
                {/* ✅ This inner Pressable absorbs taps so they don't
                    reach the backdrop. Do NOT put onPress here. */}
                <Pressable onPress={() => { }} style={{ flex: 1 }}>
                    {/* Handle bar */}
                    <View style={styles.sheetHandle} />

                    {/* Header */}
                    <View style={styles.sheetHeader}>
                        <View>
                            <Text style={styles.sheetTitle}>Notifications</Text>
                            {unreadCount > 0 && (
                                <Text style={styles.sheetSubtitle}>
                                    {unreadCount} unread message{unreadCount > 1 ? 's' : ''}
                                </Text>
                            )}
                        </View>
                        <View style={styles.sheetHeaderActions}>
                            {unreadCount > 0 && (
                                <TouchableOpacity
                                    style={styles.markAllBtn}
                                    onPress={onMarkAllRead}
                                    activeOpacity={0.7}
                                >
                                    <Icon name="checkmark-done-outline" size={14} color="#1e3a8a" />
                                    <Text style={styles.markAllText}>Mark all read</Text>
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
                                <Icon name="close" size={20} color="#64748b" />
                            </TouchableOpacity>
                        </View>
                    </View>

                    {/* Divider */}
                    <View style={styles.sheetDivider} />

                    {/* List */}
                    {notifications.length === 0 ? (
                        <View style={styles.emptyContainer}>
                            <Icon name="notifications-off-outline" size={52} color="#cbd5e1" />
                            <Text style={styles.emptyTitle}>No notifications yet</Text>
                            <Text style={styles.emptySubtitle}>You're all caught up!</Text>
                        </View>
                    ) : (
                        <FlatList
                            data={notifications}
                            keyExtractor={item => item.id}
                            renderItem={({ item }) => (
                                <NotificationItem item={item} onMarkRead={onMarkRead} onDelete={onDelete} />
                            )}
                            contentContainerStyle={styles.notifList}
                            showsVerticalScrollIndicator={false}
                            ItemSeparatorComponent={() => <View style={styles.itemSeparator} />}
                        />
                    )}
                </Pressable>
            </Animated.View>
        </Modal>
    );
};

// ─── Navigator ────────────────────────────────────────────────────────────────

const Tab = createBottomTabNavigator<BottomTabParamList>();

const NativeBottomTabsNavigator: React.FC = () => {
    const [userRole, setUserRole] = useState<string>('');
    const [loading, setLoading] = useState(true);
    const [activeStudent, setActiveStudent] = useState<StoredStudent | null>(null);

    const [notifModalVisible, setNotifModalVisible] = useState(false);

    // ── Notification queue — from persistent context ───────────────────────────
    // All state lives in NotificationContext backed by AsyncStorage.
    // This component just reads + calls actions; no local queue state needed.
    const {
        notificationQueue,
        unreadCount,
        markRead,
        markAllRead,
        deleteNotification,
    } = useNotifications();

    const isStudent = userRole === 'student';

    // ✅ Hook is always called unconditionally — Rules of Hooks satisfied.
    // If StudentSwitcherProvider is absent, useStudentSwitcher() must return
    // null/undefined; we guard the *result* here, not the call itself.
    const switcherContext = useStudentSwitcher();
    const contextStudent = switcherContext?.activeStudent ?? null;

    useEffect(() => {
        loadInitialData();
    }, []);

    useEffect(() => {
        if (contextStudent) setActiveStudent(contextStudent as StoredStudent);
    }, [contextStudent]);

    const loadInitialData = async () => {
        try {
            const role = await AsyncStorage.getItem('userRole');
            if (role) setUserRole(role);

            if (role === 'student') {
                let student = await CacheService.getActiveStudent<StoredStudent>();
                if (!student) {
                    const raw = await AsyncStorage.getItem('activeStudent');
                    if (raw) {
                        student = JSON.parse(raw) as StoredStudent;
                        await CacheService.saveActiveStudent<StoredStudent>(student);
                    }
                }
                if (student) setActiveStudent(student);
            }
        } catch (err) {
            console.error('[BottomTab] loadInitialData error:', err);
        } finally {
            setLoading(false);
        }
    };

    const canShow = (tabName: string): boolean => {
        if (loading || !userRole) return true;
        return TAB_ACCESS[tabName]?.includes(userRole) ?? false;
    };

    // ── Notification handlers — delegated to context ──────────────────────────
    const handleMarkRead = useCallback((id: string) => { markRead(id); }, [markRead]);
    const handleMarkAllRead = useCallback(() => { markAllRead(); }, [markAllRead]);
    const handleDelete = useCallback((id: string) => { deleteNotification(id); }, [deleteNotification]);

    // ── Student Header ────────────────────────────────────────────────────────
    const studentHeaderTitle = () => (
        <View style={styles.headerTitleContainer}>
            <Text style={styles.headerNavTitle} numberOfLines={1}>
                {activeStudent
                    ? `${activeStudent.firstName} ${activeStudent.lastName}`
                    : 'Student'}
            </Text>
            {activeStudent?.className && (
                <Text style={styles.headerNavSubtitle}>{activeStudent.className}</Text>
            )}
        </View>
    );

    const studentHeaderLeft = () => (
        <View style={styles.headerLeftContainer}>
            <StudentAvatar student={activeStudent} />
        </View>
    );

    const studentHeaderRight = () => (
        <TouchableOpacity
            style={styles.headerRightContainer}
            activeOpacity={0.7}
            onPress={() => setNotifModalVisible(true)}
        >
            <Icon name="notifications-outline" size={22} color="#ffffff" />
            {unreadCount > 0 && (
                <View style={styles.notifBadge}>
                    <Text style={styles.notifBadgeText}>
                        {unreadCount > 9 ? '9+' : unreadCount}
                    </Text>
                </View>
            )}
        </TouchableOpacity>
    );

    const studentHeaderOptions = {
        headerStyle: styles.headerStyle,
        headerTintColor: '#ffffff',
        headerLeft: studentHeaderLeft,
        headerTitle: studentHeaderTitle,
        headerRight: studentHeaderRight,
    };

    if (loading) {
        return (
            <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color="#1e3a8a" />
                <Text style={styles.loadingText}>Loading...</Text>
            </View>
        );
    }

    return (
        <>
            <Tab.Navigator
                initialRouteName="Dashboard"
                screenOptions={({ route }) => {
                    const iconCfg = TAB_ICONS[route.name] ?? { active: 'help', inactive: 'help-outline', label: route.name };

                    return {
                        tabBarIcon: ({ focused }) => (
                            <View style={styles.tabIconWrapper}>
                                <Icon
                                    name={focused ? iconCfg.active : iconCfg.inactive}
                                    size={24}
                                    color={focused ? '#1e3a8a' : '#94a3b8'}
                                />
                                {focused && <View style={styles.activeDot} />}
                            </View>
                        ),
                        tabBarLabel: ({ focused }) => (
                            <Text style={[
                                styles.tabLabel,
                                focused ? styles.tabLabelActive : styles.tabLabelInactive,
                            ]}>
                                {iconCfg.label}
                            </Text>
                        ),
                        tabBarActiveTintColor: '#1e3a8a',
                        tabBarInactiveTintColor: '#94a3b8',
                        tabBarStyle: styles.tabBar,
                        tabBarItemStyle: styles.tabBarItem,
                        tabBarHideOnKeyboard: true,
                        headerShown: true,
                        headerStyle: styles.headerStyle,
                        headerTintColor: '#ffffff',
                        headerTitleStyle: {
                            fontWeight: 'bold' as const,
                            fontSize: 18,
                            color: '#ffffff',
                        },
                    };
                }}
            >
                {canShow('Dashboard') && (
                    <Tab.Screen
                        name="Dashboard"
                        component={HomeScreen}
                        options={isStudent ? { ...studentHeaderOptions } : { headerTitle: 'Dashboard' }}
                    />
                )}
                {canShow('Attendance') && (
                    <Tab.Screen
                        name="Attendance"
                        component={FeeStatus}
                        options={isStudent ? { ...studentHeaderOptions } : { headerTitle: 'Fee Status' }}
                    />
                )}
                {canShow('Homework') && (
                    <Tab.Screen
                        name="Homework"
                        component={HomeworkScreen}
                        options={isStudent
                            ? { ...studentHeaderOptions }
                            : {
                                headerShown: true,
                                header: () => (
                                    <View style={styles.customHeader}>
                                        <View style={styles.headerTop}>
                                            <View style={styles.headerTextContainer}>
                                                <Text style={styles.headerTitle}>Homework</Text>
                                                <Text style={styles.headerSubtitle}>
                                                    Upload and track student homework
                                                </Text>
                                            </View>
                                        </View>
                                    </View>
                                ),
                            }
                        }
                    />
                )}
                {canShow('Timetable') && (
                    <Tab.Screen
                        name="Timetable"
                        component={TimetableScreen}
                        options={isStudent ? { ...studentHeaderOptions } : { headerTitle: 'Timetable' }}
                    />
                )}
                {canShow('More') && (
                    <Tab.Screen
                        name="More"
                        component={StudentProfile}
                        options={isStudent ? { ...studentHeaderOptions } : { headerShown: false }}
                    />
                )}
            </Tab.Navigator>

            {/* ── Notification Modal ── */}
            <NotificationModal
                visible={notifModalVisible}
                onClose={() => setNotifModalVisible(false)}
                notifications={notificationQueue}
                onMarkRead={handleMarkRead}
                onMarkAllRead={handleMarkAllRead}
                onDelete={handleDelete}
            />
        </>
    );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
    // ── Screens ──────────────────────────────────────────────────────────────
    screenContainer: {
        flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f3f4f6',
    },
    loadingContainer: {
        flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f3f4f6',
    },
    loadingText: {
        marginTop: 12, fontSize: 16, color: '#64748b', fontWeight: '500',
    },

    // ── Header ───────────────────────────────────────────────────────────────
    headerStyle: {
        backgroundColor: '#1e3a8a',
        elevation: 0,
        shadowOpacity: 0,
    },
    headerTitleContainer: {
        flex: 1,
        justifyContent: 'center',
    },
    headerNavTitle: {
        color: '#ffffff',
        fontSize: 16,
        fontWeight: '700',
    },
    headerNavSubtitle: {
        color: '#bfdbfe',
        fontSize: 11,
        marginTop: 1,
    },
    headerLeftContainer: {
        marginLeft: 12,
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerRightContainer: {
        marginRight: 16,
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.12)',
        justifyContent: 'center',
        alignItems: 'center',
    },

    // ── Notification badge ────────────────────────────────────────────────────
    notifBadge: {
        position: 'absolute',
        top: 4,
        right: 4,
        minWidth: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: '#ef4444',
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 3,
        borderWidth: 1.5,
        borderColor: '#1e3a8a',
    },
    notifBadgeText: {
        color: '#ffffff',
        fontSize: 9,
        fontWeight: '700',
        lineHeight: 12,
    },

    // ── Avatar ────────────────────────────────────────────────────────────────
    avatarWrapper: {
        width: 34,
        height: 34,
        borderRadius: 17,
        borderWidth: 2,
        borderColor: 'rgba(255,255,255,0.5)',
        overflow: 'hidden',
    },
    avatarImage: {
        width: 30,
        height: 30,
        borderRadius: 15,
    },
    avatarPlaceholder: {
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: '#3b5fc0',
        justifyContent: 'center',
        alignItems: 'center',
    },
    avatarInitial: {
        color: '#ffffff',
        fontSize: 13,
        fontWeight: '700',
    },

    // ── Custom homework header ────────────────────────────────────────────────
    customHeader: {
        backgroundColor: '#1e3a8a',
        paddingTop: Platform.OS === 'ios' ? 60 : 40,
        paddingBottom: 16,
        paddingHorizontal: 20,
    },
    headerTop: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    headerTextContainer: { flex: 1 },
    headerTitle: {
        color: '#ffffff',
        fontSize: 24,
        fontWeight: 'bold',
    },
    headerSubtitle: {
        color: '#e0e7ff',
        fontSize: 13,
        marginTop: 4,
    },

    // ── Tab bar ───────────────────────────────────────────────────────────────
    tabBar: {
        backgroundColor: '#ffffff',
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: '#e2e8f0',
        height: Platform.OS === 'ios' ? 88 : 66,
        paddingBottom: Platform.OS === 'ios' ? 28 : 8,
        paddingTop: 6,
        elevation: 0,
        shadowOpacity: 0,
        shadowColor: 'transparent',
    },
    tabBarItem: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    tabIconWrapper: {
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
    },
    activeDot: {
        width: 4,
        height: 4,
        borderRadius: 2,
        backgroundColor: '#1e3a8a',
    },
    tabLabel: {
        fontSize: 10,
        fontWeight: '500',
        marginTop: 1,
    },
    tabLabelActive: {
        color: '#1e3a8a',
        fontWeight: '700',
    },
    tabLabelInactive: {
        color: '#94a3b8',
    },

    // ── Notification Modal ────────────────────────────────────────────────────
    modalBackdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.45)',
    },
    modalSheet: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: '#ffffff',
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        maxHeight: '82%',
        minHeight: 300,
        paddingBottom: Platform.OS === 'ios' ? 34 : 16,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.12,
        shadowRadius: 16,
        elevation: 20,
    },
    sheetHandle: {
        width: 36,
        height: 4,
        borderRadius: 2,
        backgroundColor: '#e2e8f0',
        alignSelf: 'center',
        marginTop: 10,
        marginBottom: 4,
    },
    sheetHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        paddingHorizontal: 20,
        paddingVertical: 14,
    },
    sheetTitle: {
        fontSize: 20,
        fontWeight: '700',
        color: '#0f172a',
        letterSpacing: -0.3,
    },
    sheetSubtitle: {
        fontSize: 13,
        color: '#64748b',
        marginTop: 2,
    },
    sheetHeaderActions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    markAllBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: '#eff6ff',
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
    },
    markAllText: {
        fontSize: 12,
        color: '#1e3a8a',
        fontWeight: '600',
    },
    closeBtn: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: '#f1f5f9',
        justifyContent: 'center',
        alignItems: 'center',
    },
    sheetDivider: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: '#e2e8f0',
        marginHorizontal: 0,
    },

    // ── Notification list ─────────────────────────────────────────────────────
    notifList: {
        paddingTop: 6,
        paddingBottom: 12,
    },
    notifItem: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingHorizontal: 20,
        paddingVertical: 14,
        backgroundColor: '#ffffff',
        position: 'relative',
    },
    notifItemUnread: {
        backgroundColor: '#f8faff',
    },
    notifIconContainer: {
        width: 42,
        height: 42,
        borderRadius: 12,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
        flexShrink: 0,
    },
    notifContent: {
        flex: 1,
    },
    notifHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 3,
    },
    notifTitle: {
        fontSize: 14,
        fontWeight: '700',
        color: '#0f172a',
        flex: 1,
        marginRight: 8,
    },
    notifTime: {
        fontSize: 11,
        color: '#94a3b8',
        flexShrink: 0,
    },
    notifMessage: {
        fontSize: 13,
        color: '#64748b',
        lineHeight: 18,
    },
    unreadDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        position: 'absolute',
        top: 18,
        right: 16,
    },
    deleteBtn: {
        width: 32,
        height: 32,
        borderRadius: 8,
        backgroundColor: '#fef2f2',
        justifyContent: 'center',
        alignItems: 'center',
        marginLeft: 8,
        flexShrink: 0,
    },
    itemSeparator: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: '#f1f5f9',
        marginHorizontal: 20,
    },

    // ── Empty state ───────────────────────────────────────────────────────────
    emptyContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingVertical: 60,
        gap: 8,
    },
    emptyTitle: {
        fontSize: 16,
        fontWeight: '700',
        color: '#64748b',
        marginTop: 8,
    },
    emptySubtitle: {
        fontSize: 13,
        color: '#94a3b8',
    },
});

export default NativeBottomTabsNavigator;