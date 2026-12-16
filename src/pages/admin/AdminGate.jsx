/**
 * PaperVault — Admin route gate (Firebase-backed).
 * Decides: loading → login → not-admin → admin pages.
 * 100% original, Direction A "Archive Noir".
 */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Dashboard from "./Dashboard.jsx";
import Moderation from "./Moderation.jsx";
import Subjects from "./Subjects.jsx";
import SyllabusManager from "./SyllabusManager.jsx";
import NotesManager from "./NotesManager.jsx";
import PapersManager from "./PapersManager.jsx";
import Users from "./Users.jsx";
import ExamSettings from "./ExamSettings.jsx";
import BulkImport from "./BulkImport.jsx";
import AdminLogin from "./Login.jsx";
import { useAdminAuth } from "./adminAuth.js";
import { MicroLabel, Button } from "../../components/atoms.jsx";
import BrandLogo from "../../components/BrandLogo.jsx";
import Icon from "../../components/Icon.jsx";

function Center({ children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-sm text-center">{children}</div>
    </div>
  );
}

function AdminLogout({ signOut }) {
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ok = await signOut();
      if (cancelled) return;
      if (ok) navigate("/", { replace: true });
      else setFailed(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [signOut, navigate]);
  return (
    <Center>
      <MicroLabel>PaperVault · Admin</MicroLabel>
      {failed ? (
        <>
          <p className="mt-3 text-sm text-brick">
            Sign-out failed — you are still signed in.
          </p>
          <Button onClick={() => navigate("/admin")} className="mt-6 w-full">
            Back to admin
          </Button>
        </>
      ) : (
        <p className="mt-3 text-sm text-text-dim">Signing out…</p>
      )}
    </Center>
  );
}

export default function AdminGate({ sub: subProp }) {
  const { user, isAdmin, loading, signingIn, error, signIn, signOut } = useAdminAuth();
  // react-router: /admin/* ka splat param; purana prop bhi chalega.
  const splat = useParams()["*"];
  const sub = subProp ?? splat?.split("/").filter(Boolean)[0] ?? "";

  if (loading) {
    return (
      <Center>
        <div className="mb-4 flex justify-center">
          <BrandLogo size="lg" />
        </div>
        <MicroLabel>PaperVault · Admin</MicroLabel>
        <p className="mt-3 text-sm text-text-dim">Checking administrator privileges…</p>
      </Center>
    );
  }

  if (!user) {
    return <AdminLogin onSignIn={signIn} error={error} busy={signingIn} />;
  }

  if (!isAdmin) {
    return (
      <Center>
        <div className="mb-4 flex justify-center">
          <BrandLogo size="md" />
        </div>
        <MicroLabel>PaperVault · Admin</MicroLabel>
        <div className="mx-auto mt-4 flex h-12 w-12 items-center justify-center rounded-full border border-brick/40 bg-brick/10 text-brick">
          <Icon name="close" size={22} />
        </div>
        <h1 className="mt-4 font-display text-xl font-bold text-text">Access Restricted</h1>
        <p className="mt-2 text-sm text-text-dim">
          <strong className="text-text">{user.email || user.name || user.displayName}</strong> is not an authorized administrator.
          Configure <code className="text-accent">role = "admin"</code> in Firestore at{" "}
          <code className="text-accent">users/{user.uid}</code>, then reopen.
        </p>
        <Button onClick={signOut} className="mt-6 w-full">
          Sign out
        </Button>
      </Center>
    );
  }

  if (sub === "logout") {
    return <AdminLogout signOut={signOut} />;
  }

  if (sub === "moderation") return <Moderation />;
  if (sub === "subjects") return <Subjects />;
  if (sub === "syllabus") return <SyllabusManager />;
  if (sub === "notes") return <NotesManager />;
  if (sub === "papers") return <PapersManager />;
  if (sub === "users") return <Users />;
  if (sub === "exam") return <ExamSettings />;
  if (sub === "bulk-import") return <BulkImport />;
  return <Dashboard />;
}
