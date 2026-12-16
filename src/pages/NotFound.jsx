/**
 * PaperVault — 404 (unknown route). Rendered by the App.jsx catch-all
 * and by AdminGate for unknown /admin/* sub-paths.
 */
import { Link, useLocation } from "react-router-dom";
import Navbar from "../components/Navbar.jsx";
import Icon from "../components/Icon.jsx";

export default function NotFound() {
  const { pathname } = useLocation();
  return (
    <div className="min-h-screen bg-canvas text-text">
      <Navbar />
      <main className="mx-auto max-w-2xl px-4 py-20 text-center">
        <p className="micro mb-3">404 — Not in the vault</p>
        <h1 className="font-display text-3xl font-bold tracking-tight lg:text-4xl">
          This page doesn't exist
        </h1>
        <p className="mt-3 break-all font-mono text-sm text-text-dim">{pathname}</p>
        <p className="mt-2 text-sm text-text-dim">
          The link may be old or mistyped. The papers are still here.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-2.5 sm:flex-row">
          <Link to="/papers" className="metallic-button inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-6 text-[13.5px] font-bold text-black">
            <Icon name="search" size={16} /> Browse Papers
          </Link>
          <Link to="/" className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline px-6 text-[13.5px] font-semibold text-text hover:border-text-dim">
            Go Home
          </Link>
        </div>
      </main>
    </div>
  );
}
