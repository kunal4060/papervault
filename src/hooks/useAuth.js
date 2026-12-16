/**
 * PaperVault useAuth hook.
 * { user, role, loading, signIn, signOut, authError } — real Firebase
 * Google auth via firebase/auth.js.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  onAuthChanged,
  signInWithGoogle,
  signOutUser,
  getUserRole,
} from "../firebase/auth.js";

/**
 * @returns {{ user: Object|null, role: string, loading: boolean,
 *            signIn: () => Promise<void>, signOut: () => Promise<void> }}
 */
export function useAuth() {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState("user");
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);

  // Sequence guard: a slow getUserRole for a previous auth event must
  // never overwrite a newer sign-in/sign-out, and loading must always
  // clear — even when the role read throws (offline, rules, …).
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthChanged(async (u, err) => {
      const seq = ++seqRef.current;
      if (err) {
        if (mountedRef.current && seq === seqRef.current) {
          setAuthError(err);
          setLoading(false);
        }
        return;
      }
      setUser(u);
      if (!u) {
        setRole("user");
        setLoading(false);
        return;
      }
      try {
        const r = await getUserRole(u.uid);
        if (mountedRef.current && seq === seqRef.current) setRole(r);
      } catch (e) {
        if (mountedRef.current && seq === seqRef.current) {
          setRole("user");
          setAuthError(e);
        }
      } finally {
        if (mountedRef.current && seq === seqRef.current) setLoading(false);
      }
    });
    return () => {
      seqRef.current += 1;
      if (typeof unsub === "function") unsub();
      else if (unsub && typeof unsub.then === "function")
        unsub.then((fn) => fn && fn());
    };
  }, []);

  const signIn = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      if (mountedRef.current) setAuthError(e);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      await signOutUser();
    } catch (e) {
      // Surface instead of an unhandled rejection in click handlers.
      if (mountedRef.current) setAuthError(e);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  return { user, role, loading, signIn, signOut, authError };
}
