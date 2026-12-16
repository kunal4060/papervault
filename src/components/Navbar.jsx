import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Icon from "./Icon.jsx";
import BrandLogo from "./BrandLogo.jsx";
import { useAuth } from "../hooks/useAuth.js";

const links = [
  { label: "Papers", to: "/papers", match: ["papers", "paper"] },
  { label: "Notes", to: "/syllabus", match: ["syllabus"] },
  { label: "Requests", to: "/requests", match: ["requests"] },
  { label: "Chat", to: "/chat", match: ["chat"] },
];

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, loading: authLoading, signIn, signOut } = useAuth();
  const { pathname } = useLocation();
  const section = pathname.split("/").filter(Boolean)[0] ?? "";

  // Close both menus on navigation.
  useEffect(() => {
    setOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  // Escape closes whichever menu is open.
  useEffect(() => {
    if (!open && !menuOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, menuOpen]);

  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-canvas-subtle/80 backdrop-blur-xl transition-colors duration-300">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 lg:h-[4.5rem] lg:max-w-7xl lg:px-6 xl:max-w-[1400px]">
        {/* Official Brand Logo */}
        <Link to="/" className="group flex shrink-0 items-center">
          <BrandLogo size="md" withText />
        </Link>

        {/* Desktop Navigation */}
        <nav className="hidden shrink-0 items-center gap-1 md:flex lg:gap-1.5" aria-label="Primary">
          {links.map((l) => {
            const active = l.match.includes(section);
            return (
              <Link
                key={l.label}
                to={l.to}
                aria-current={active ? "page" : undefined}
                className={`rounded-full px-3 py-2 text-[14px] font-medium transition-[transform,opacity,border-color,background-color,box-shadow,color] duration-200 lg:px-4 ${
                  active
                    ? "border border-hairline-bright bg-surface-plus text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                    : "text-text-dim hover:bg-surface hover:text-white"
                }`}
              >
                {l.label}
              </Link>
            );
          })}

          <Link
            to="/upload"
            className="metallic-button ml-2 inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl px-4 text-[13.5px] font-bold text-canvas lg:ml-3 lg:px-5 shadow-[0_2px_14px_rgba(255,255,255,0.15)] transition-[transform,opacity,border-color,background-color,box-shadow,color] duration-200"
          >
            <Icon name="upload" size={16} />
            Upload
          </Link>

          {/* User Auth Controls */}
          {!authLoading &&
            (user ? (
              <div className="relative ml-1">
                <button
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-hairline-bright bg-surface-plus font-display text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] transition-transform hover:scale-105"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="Account menu"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls="account-menu"
                >
                  {(user.name || user.email || "S").trim().charAt(0).toUpperCase()}
                </button>
                {menuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div
                      id="account-menu"
                      role="menu"
                      className="metallic-card absolute right-0 z-50 mt-2 w-52 overflow-hidden rounded-xl border border-hairline bg-surface p-1 shadow-2xl"
                    >
                      <p className="truncate border-b border-hairline px-3.5 py-2.5 font-mono text-[11px] text-text-dim">
                        {user.name || user.email}
                      </p>
                      <Link
                        to="/my-uploads"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="block rounded-lg px-3.5 py-2.5 text-sm font-medium text-text transition-colors hover:bg-surface-plus hover:text-white"
                      >
                        My Uploads
                      </Link>
                      <button
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          signOut();
                        }}
                        className="block w-full rounded-lg px-3.5 py-2.5 text-left text-sm font-medium text-text-dim transition-colors hover:bg-surface-plus hover:text-brick"
                      >
                        Logout
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <button
                onClick={signIn}
                className="ml-1 inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-xl px-3 text-[13.5px] font-semibold text-text-dim lg:px-4 transition-colors hover:bg-surface hover:text-white"
              >
                Sign In
              </button>
            ))}
        </nav>

        {/* Mobile menu trigger */}
        <button
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-hairline bg-surface text-text-dim transition-colors hover:border-hairline-bright hover:text-white md:hidden"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="mobile-nav"
        >
          <Icon name={open ? "close" : "menu"} size={20} />
        </button>
      </div>

      {/* Mobile Drawer */}
      {open && (
        <nav
          id="mobile-nav"
          className="border-t border-hairline bg-canvas-subtle/95 px-4 pb-5 pt-3 backdrop-blur-2xl md:hidden"
          aria-label="Mobile Navigation"
        >
          <div className="space-y-1">
            {links.map((l) => {
              const active = l.match.includes(section);
              return (
                <Link
                  key={l.label}
                  to={l.to}
                  aria-current={active ? "page" : undefined}
                  className={`block rounded-lg px-3.5 py-3 text-[15px] font-medium transition-colors ${
                    active
                      ? "border border-hairline-bright bg-surface-plus text-white font-semibold"
                      : "text-text-dim hover:bg-surface hover:text-text"
                  }`}
                >
                  {l.label}
                </Link>
              );
            })}
          </div>

          <div className="mt-3 border-t border-hairline pt-3">
            <Link
              to="/upload"
              className="metallic-button flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-bold text-canvas"
            >
              <Icon name="upload" size={17} />
              Upload a Paper
            </Link>

            {!authLoading &&
              (user ? (
                <div className="mt-2 space-y-1">
                  <Link
                    to="/my-uploads"
                    className="block rounded-lg px-3.5 py-3 text-[15px] font-medium text-text-dim hover:text-white"
                  >
                    My Uploads
                  </Link>
                  <button
                    onClick={() => {
                      signOut();
                      setOpen(false);
                    }}
                    className="block w-full rounded-lg px-3.5 py-3 text-left text-[15px] font-medium text-text-dim hover:text-brick"
                  >
                    Sign Out ({(user.name || user.email || "").split(" ")[0]})
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    signIn();
                    setOpen(false);
                  }}
                  className="metallic-button-secondary mt-2 block w-full rounded-xl px-4 py-3 text-center text-[15px] font-semibold"
                >
                  Sign In
                </button>
              ))}
          </div>
        </nav>
      )}
    </header>
  );
}
