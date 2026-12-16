import { useRef, useState, useEffect, useCallback } from "react";

/**
 * Card3D — Hardware-accelerated 3D tilt container.
 * - rAF lerp that STOPS once settled (hover-stationary and after leave)
 * - Dynamic specular sheen overlay
 * - Touch-safe, respects prefers-reduced-motion
 */
export default function Card3D({
  children,
  className = "",
  maxTilt = 7,
  scale = 1.015,
  glare = true,
  onClick,
}) {
  const cardRef = useRef(null);
  const sheenRef = useRef(null);
  const rafId = useRef(null);
  const hoveredRef = useRef(false);
  const reducedRef = useRef(false);
  const target = useRef({ rx: 0, ry: 0, gx: 50, gy: 50, s: 1 });
  const current = useRef({ rx: 0, ry: 0, gx: 50, gy: 50, s: 1 });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const stop = useCallback(() => {
    if (rafId.current) cancelAnimationFrame(rafId.current);
    rafId.current = null;
  }, []);

  const animate = useCallback(() => {
    rafId.current = null;
    if (reducedRef.current || !cardRef.current) return;

    const factor = 0.12;
    for (const k of ["rx", "ry", "gx", "gy", "s"]) {
      current.current[k] += (target.current[k] - current.current[k]) * factor;
    }

    const dist =
      Math.abs(target.current.rx - current.current.rx) +
      Math.abs(target.current.ry - current.current.ry) +
      (Math.abs(target.current.gx - current.current.gx) +
        Math.abs(target.current.gy - current.current.gy)) / 100 +
      Math.abs(target.current.s - current.current.s) * 10;

    if (dist <= 0.05) Object.assign(current.current, target.current); // snap

    cardRef.current.style.transform = `perspective(1000px) rotateX(${current.current.rx.toFixed(
      2
    )}deg) rotateY(${current.current.ry.toFixed(2)}deg) scale3d(${current.current.s}, ${current.current.s}, 1)`;

    if (sheenRef.current) {
      sheenRef.current.style.background = `radial-gradient(circle at ${current.current.gx.toFixed(
        1
      )}% ${current.current.gy.toFixed(
        1
      )}%, rgba(255, 255, 255, 0.12) 0%, transparent 65%)`;
      sheenRef.current.style.opacity = hoveredRef.current ? "1" : "0";
    }

    if (dist > 0.05) {
      rafId.current = requestAnimationFrame(animate);
    } else {
      cardRef.current.style.willChange = ""; // settled: loop ends here
    }
  }, []);

  const start = useCallback(() => {
    if (!rafId.current && !reducedRef.current && cardRef.current) {
      cardRef.current.style.willChange = "transform";
      rafId.current = requestAnimationFrame(animate);
    }
  }, [animate]);

  useEffect(() => {
    const mq = window.matchMedia(
      "(prefers-reduced-motion: reduce), (hover: none) and (pointer: coarse)"
    );
    const apply = (matches) => {
      reducedRef.current = matches;
      setPrefersReducedMotion(matches);
      if (matches) {
        stop();
        hoveredRef.current = false;
        target.current = { rx: 0, ry: 0, gx: 50, gy: 50, s: 1 };
        current.current = { ...target.current };
        if (cardRef.current) {
          cardRef.current.style.transform = "";
          cardRef.current.style.willChange = "";
        }
        if (sheenRef.current) sheenRef.current.style.opacity = "0";
      }
    };
    apply(mq.matches);
    const handler = (e) => apply(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [stop]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) stop();
      else start(); // one frame; animate() re-checks settle and stops
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop(); // unmount cleanup
    };
  }, [start, stop]);

  const handleMouseMove = (e) => {
    if (reducedRef.current || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    target.current.rx = (0.5 - y) * (maxTilt * 2);
    target.current.ry = (x - 0.5) * (maxTilt * 2);
    target.current.gx = x * 100;
    target.current.gy = y * 100;
    start();
  };

  const handleMouseEnter = () => {
    if (reducedRef.current) return;
    hoveredRef.current = true;
    target.current.s = scale;
    start();
  };

  const handleMouseLeave = () => {
    hoveredRef.current = false;
    target.current = { rx: 0, ry: 0, gx: 50, gy: 50, s: 1 };
    start(); // settles to flat/scale-1/sheen-0, then animate() stops itself
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      className={`relative preserve-3d transition-shadow ${className}`}
      style={{ transformStyle: "preserve-3d" }}
    >
      {children}
      {glare && !prefersReducedMotion && (
        <div
          ref={sheenRef}
          className="card-sheen pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-300"
          style={{ opacity: 0 }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
