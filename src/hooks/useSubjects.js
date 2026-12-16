/**
 * PaperVault useSubjects hook.
 * // TODO: firebase — swap to real Firestore via firebase/db.js getSubjects().
 */
import { useCallback, useEffect, useState } from "react";
import { getSubjects } from "../firebase/db.js";

/** @returns {{ data: Array, loading: boolean, error: Error|null }} */
export function useSubjects() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [nonce, setNonce] = useState(0);
  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getSubjects()
      .then((rows) => {
        if (!cancelled) {
          setData(rows);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return { data, loading, error, refetch };
}
