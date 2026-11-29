import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  testFirestoreConnection,
} from '../firebase';
import {
  ensureInitialOwnershipDoc,
  getTimestampMillis,
  recordUserSession,
  subscribeIncomingOwnershipTransfers,
  subscribeIncomingStaffInvitations,
  subscribeOwnershipConfig,
  writeAuditLog,
} from '../services/canteenDataService';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  FULL_OWNER_PERMISSIONS,
  type AdminPermissions,
  type AdminRecord,
  type DeliveryBoyProfile,
  type EffectiveRole,
  type OwnershipConfig,
  type OwnershipTransferRequest,
  type StaffInvitation,
  type UserPrivateInfo,
  type UserProfile,
} from '../types/canteen';

const BOOTSTRAP_OWNER_EMAIL = 'surendra.sharma0312@gmail.com';
const SESSION_ID_KEY = 'sainik_canteen_session_id';
const SESSION_STARTED_AT_KEY = 'sainik_canteen_session_started_at';

function getOrCreateLocalSession(): { sessionId: string; startedAtMs: number } {
  try {
    let sid = window.localStorage.getItem(SESSION_ID_KEY);
    let started = Number(window.localStorage.getItem(SESSION_STARTED_AT_KEY) || '0');
    if (!sid || !started) {
      sid = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      started = Date.now();
      window.localStorage.setItem(SESSION_ID_KEY, sid);
      window.localStorage.setItem(SESSION_STARTED_AT_KEY, String(started));
    }
    return { sessionId: sid, startedAtMs: started };
  } catch {
    return { sessionId: `sess_${Date.now().toString(36)}`, startedAtMs: Date.now() };
  }
}

function resetLocalSession(): { sessionId: string; startedAtMs: number } {
  try {
    const sid = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const started = Date.now();
    window.localStorage.setItem(SESSION_ID_KEY, sid);
    window.localStorage.setItem(SESSION_STARTED_AT_KEY, String(started));
    return { sessionId: sid, startedAtMs: started };
  } catch {
    return { sessionId: `sess_${Date.now().toString(36)}`, startedAtMs: Date.now() };
  }
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  deliveryProfile: DeliveryBoyProfile | null;
  adminRecord: AdminRecord | null;
  ownershipConfig: OwnershipConfig | null;
  pendingStaffInvites: StaffInvitation[];
  pendingOwnershipTransfers: OwnershipTransferRequest[];
  isOwner: boolean;
  isAdmin: boolean;
  adminPermissions: AdminPermissions;
  isApprovedDeliveryBoy: boolean;
  isSuspended: boolean;
  effectiveRole: EffectiveRole;
  currentSessionId: string;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  connectionWarning: string | null;
  signInWithGoogle: () => Promise<void>;
  reauthenticateWithGoogle: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [deliveryProfile, setDeliveryProfile] = useState<DeliveryBoyProfile | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminRecord | null>(null);
  const [ownershipConfig, setOwnershipConfig] = useState<OwnershipConfig | null>(null);
  const [ownershipLoaded, setOwnershipLoaded] = useState(false);
  const [pendingStaffInvites, setPendingStaffInvites] = useState<StaffInvitation[]>([]);
  const [pendingOwnershipTransfers, setPendingOwnershipTransfers] = useState<OwnershipTransferRequest[]>([]);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [connectionWarning, setConnectionWarning] = useState<string | null>(null);

  const localSessionRef = useRef(getOrCreateLocalSession());

  // Startup Firestore connectivity validation
  useEffect(() => {
    let active = true;
    testFirestoreConnection().then((res) => {
      if (active && !res.ok && res.message) {
        setConnectionWarning(res.message);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let unsubUser: Unsubscribe | null = null;
    let unsubPrivate: Unsubscribe | null = null;
    let unsubDelivery: Unsubscribe | null = null;
    let unsubAdmin: Unsubscribe | null = null;
    let unsubOwnership: Unsubscribe | null = null;
    let unsubInvites: Unsubscribe | null = null;
    let unsubTransfers: Unsubscribe | null = null;

    const cleanupSubs = () => {
      unsubUser?.();
      unsubPrivate?.();
      unsubDelivery?.();
      unsubAdmin?.();
      unsubOwnership?.();
      unsubInvites?.();
      unsubTransfers?.();
      unsubUser = null;
      unsubPrivate = null;
      unsubDelivery = null;
      unsubAdmin = null;
      unsubOwnership = null;
      unsubInvites = null;
      unsubTransfers = null;
    };

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      cleanupSubs();
      setFirebaseUser(user);

      if (!user) {
        setProfile(null);
        setPrivateInfo(null);
        setDeliveryProfile(null);
        setAdminRecord(null);
        setOwnershipConfig(null);
        setOwnershipLoaded(false);
        setPendingStaffInvites([]);
        setPendingOwnershipTransfers([]);
        setAuthReady(true);
        return;
      }

      try {
        const userRef = doc(db, 'users', user.uid);
        const existingSnap = await getDoc(userRef);
        const isBootstrapEmail =
          user.emailVerified && user.email?.toLowerCase() === BOOTSTRAP_OWNER_EMAIL;

        if (!existingSnap.exists()) {
          await setDoc(userRef, {
            uid: user.uid,
            displayName: (user.displayName || user.email?.split('@')[0] || 'Customer').slice(0, 100),
            email: (user.email || 'user@sainikcanteen.in').toLowerCase().slice(0, 150),
            role: isBootstrapEmail ? 'owner' : 'customer',
            isOnline: false,
            isSuspended: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        // Bootstrap /settings/ownership doc if missing and current user is initial owner
        if (isBootstrapEmail && user.email) {
          try {
            await ensureInitialOwnershipDoc({
              uid: user.uid,
              email: user.email,
              displayName: user.displayName || 'Store Owner',
            });
          } catch (ownErr) {
            console.warn('Ownership bootstrap skipped:', ownErr);
          }
        }

        // Record active session device for security visibility
        void recordUserSession(user.uid, localSessionRef.current.sessionId);

        // Subscribe to single active owner authority config
        unsubOwnership = subscribeOwnershipConfig((cfg) => {
          setOwnershipConfig(cfg);
          setOwnershipLoaded(true);
        });

        // Subscribe to user profile (also monitors Force Logout All Devices timestamp)
        unsubUser = onSnapshot(
          userRef,
          (snap) => {
            if (snap.exists()) {
              const data = snap.data() as UserProfile;
              setProfile(data);
              if (data.sessionRevokedAt) {
                const revokedMs = getTimestampMillis(data.sessionRevokedAt);
                // Give a 3-second clock skew buffer
                if (revokedMs > localSessionRef.current.startedAtMs + 3000) {
                  setAuthError(
                    'All sessions were signed out from Security Settings. Please sign in again.',
                  );
                  void signOut(auth);
                }
              }
            }
          },
          (err) => console.warn('User profile snapshot warning:', err.message),
        );

        // Subscribe to isolated PII private contact info + wishlist
        unsubPrivate = onSnapshot(
          doc(db, 'users', user.uid, 'private', 'contact'),
          (snap) => {
            setPrivateInfo(snap.exists() ? (snap.data() as UserPrivateInfo) : null);
          },
          (err) => console.warn('Private info snapshot warning:', err.message),
        );

        // Subscribe to delivery partner registry doc
        unsubDelivery = onSnapshot(
          doc(db, 'delivery_boys', user.uid),
          (snap) => {
            setDeliveryProfile(snap.exists() ? (snap.data() as DeliveryBoyProfile) : null);
          },
          () => setDeliveryProfile(null),
        );

        // Subscribe to admin membership & granular permissions doc
        unsubAdmin = onSnapshot(
          doc(db, 'admins', user.uid),
          (snap) => {
            setAdminRecord(snap.exists() ? (snap.data() as AdminRecord) : null);
          },
          () => setAdminRecord(null),
        );

        // Subscribe to pending staff invitations addressed to this verified email
        if (user.email && user.emailVerified) {
          unsubInvites = subscribeIncomingStaffInvitations(user.email, setPendingStaffInvites);
          unsubTransfers = subscribeIncomingOwnershipTransfers(
            user.email,
            setPendingOwnershipTransfers,
          );
        }
      } catch (err) {
        console.error('Error initializing user session:', err);
        setAuthError(
          err instanceof Error ? err.message : 'Unable to load user profile.',
        );
      } finally {
        setAuthReady(true);
      }
    });

    return () => {
      cleanupSubs();
      unsubAuth();
    };
  }, []);

  // Backend-verified Single Active Owner check (mirrors firestore.rules isVerifiedOwner())
  const isOwner = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return false;
    if (ownershipConfig) {
      return ownershipConfig.currentOwnerUid === firebaseUser.uid;
    }
    if (ownershipLoaded && !ownershipConfig) {
      return firebaseUser.email?.toLowerCase() === BOOTSTRAP_OWNER_EMAIL;
    }
    // Before ownershipConfig finishes loading, only bootstrap email matches initial fallback
    return firebaseUser.email?.toLowerCase() === BOOTSTRAP_OWNER_EMAIL;
  }, [firebaseUser, ownershipConfig, ownershipLoaded]);

  const isAdmin = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return false;
    if (isOwner) return true;
    return Boolean(adminRecord && !adminRecord.isSuspended);
  }, [firebaseUser, isOwner, adminRecord]);

  const adminPermissions = useMemo<AdminPermissions>(() => {
    if (isOwner) return FULL_OWNER_PERMISSIONS;
    if (adminRecord && !adminRecord.isSuspended) {
      return adminRecord.permissions ?? DEFAULT_ADMIN_PERMISSIONS;
    }
    return {
      manageProducts: false,
      manageOrders: false,
      manageDeliveryPartners: false,
      manageStoreSettings: false,
      viewReports: false,
      verifyCod: false,
    };
  }, [isOwner, adminRecord]);

  const isApprovedDeliveryBoy = useMemo(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return false;
    return Boolean(deliveryProfile?.isApproved && !deliveryProfile?.isSuspended);
  }, [firebaseUser, deliveryProfile]);

  const isSuspended = useMemo(() => {
    if (isOwner) return false;
    return Boolean(
      profile?.isSuspended ||
        adminRecord?.isSuspended ||
        deliveryProfile?.isSuspended,
    );
  }, [isOwner, profile, adminRecord, deliveryProfile]);

  const effectiveRole: EffectiveRole = isOwner
    ? 'owner'
    : isAdmin
      ? 'admin'
      : isApprovedDeliveryBoy
        ? 'delivery_partner'
        : 'customer';

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      localSessionRef.current = resetLocalSession();
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user && cred.user.email) {
        void writeAuditLog({
          actorUid: cred.user.uid,
          actorEmail: cred.user.email,
          actorRole:
            cred.user.email.toLowerCase() === BOOTSTRAP_OWNER_EMAIL ? 'owner' : 'customer',
          action: 'USER_SIGN_IN',
          targetType: 'session',
          targetId: localSessionRef.current.sessionId,
          summary: `${cred.user.email} signed in via Google Auth.`,
        });
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in popup was closed before completing login.');
      } else {
        setAuthError(
          err instanceof Error ? err.message : 'Google Sign-In failed. Please try again.',
        );
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const reauthenticateWithGoogle = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    setAuthBusy(true);
    setAuthError(null);
    try {
      await reauthenticateWithPopup(auth.currentUser, googleProvider);
      return true;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Re-authentication popup was closed. Please verify your identity to proceed.');
      } else {
        setAuthError(
          err instanceof Error ? err.message : 'Identity re-authentication failed.',
        );
      }
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    try {
      if (auth.currentUser?.email) {
        await writeAuditLog({
          actorUid: auth.currentUser.uid,
          actorEmail: auth.currentUser.email,
          actorRole: effectiveRole,
          action: 'USER_SIGN_OUT',
          targetType: 'session',
          targetId: localSessionRef.current.sessionId,
          summary: `${auth.currentUser.email} signed out.`,
        });
      }
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  }, [effectiveRole]);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      profile,
      privateInfo,
      deliveryProfile,
      adminRecord,
      ownershipConfig,
      pendingStaffInvites,
      pendingOwnershipTransfers,
      isOwner,
      isAdmin,
      adminPermissions,
      isApprovedDeliveryBoy,
      isSuspended,
      effectiveRole,
      currentSessionId: localSessionRef.current.sessionId,
      authReady,
      authBusy,
      authError,
      connectionWarning,
      signInWithGoogle,
      reauthenticateWithGoogle,
      signOutUser,
      clearAuthError: () => setAuthError(null),
    }),
    [
      firebaseUser,
      profile,
      privateInfo,
      deliveryProfile,
      adminRecord,
      ownershipConfig,
      pendingStaffInvites,
      pendingOwnershipTransfers,
      isOwner,
      isAdmin,
      adminPermissions,
      isApprovedDeliveryBoy,
      isSuspended,
      effectiveRole,
      authReady,
      authBusy,
      authError,
      connectionWarning,
      signInWithGoogle,
      reauthenticateWithGoogle,
      signOutUser,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
