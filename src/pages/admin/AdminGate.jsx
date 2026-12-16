/**
 * PaperVault — Admin route gate (Firebase-backed).
 * Decides: loading → login → not-admin → admin pages.
 * 100% original, Direction A "Archive Noir".
 */
import { useNavigate, useParams } from "react-router-dom";
import { lazy, Suspense } from "react";
const Dashboard = lazy(() => import("./Dashboard.jsx"));
const Moderation = lazy(() => import("./Moderation.jsx"));
const Subjects = lazy(() => import("./Subjects.jsx"));
const SyllabusManager = lazy(() => import("./SyllabusManager.jsx"));
const NotesManager = lazy(() => import("./NotesManager.jsx"));
const PapersManager = lazy(() => import("./PapersManager.jsx"));
const Users = lazy(() => import("./Users.jsx"));
const ExamSettings = lazy(() => import("./ExamSettings.jsx"));
const BulkImport = lazy(() => import("./BulkImport.jsx"));
import AdminLogin from "./Login.jsx";
import { useAdminAuth } from "./adminAuth.js";
import { MicroLabel, Button } from "../../components/atoms.jsx";
import BrandLogo from "../../components/BrandLogo.jsx";
import Icon from "../../components/Icon.jsx";
import NotFound from "../NotFound.jsx";

function Center({ children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-sm text-center">{children}</div>
    </div>
  );
}

export default function AdminGate({ sub: subProp }) {
  const { user, isAdmin, loading, error, signIn, signOut } = useAdminAuth();
  const navigate = useNavigate();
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
    return <AdminLogin onSignIn={signIn} error={error} busy={false} />;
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
          <strong className="text-text">{user.email || user.displayName}</strong> is not an authorized administrator.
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
    signOut();
    navigate("/");
    return null;
  }

  const KNOWN = ["moderation", "subjects", "syllabus", "notes", "papers", "users", "exam", "bulk-import"];
  const parts = splat?.split("/").filter(Boolean) ?? [];
  const rawParts = subProp != null ? (subProp ? [subProp] : []) : parts;
  if (!(sub === "" && rawParts.length === 0) && (rawParts.length !== 1 || !KNOWN.includes(sub)))
    return <NotFound />;
  const Page =
    sub === "moderation" ? Moderation :
    sub === "subjects" ? Subjects :
    sub === "syllabus" ? SyllabusManager :
    sub === "notes" ? NotesManager :
    sub === "papers" ? PapersManager :
    sub === "users" ? Users :
    sub === "exam" ? ExamSettings :
    sub === "bulk-import" ? BulkImport :
    Dashboard;
  return (
    <Suspense fallback={<Center><p className="text-sm text-text-dim">Loading…</p></Center>}>
      <Page />
    </Suspense>
  );
}
