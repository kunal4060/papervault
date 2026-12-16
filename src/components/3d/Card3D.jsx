import { useRef, useState, useEffect, useCallback } from "react";

/**
 * Card3D — Hardware-accelerated 3D tilt container.
 * - Delta-time interpolation (frame-rate independent: same feel at
 *   60/90/120/144Hz)
 * - rAF loop runs only while hovering or settling back to rest, then
 *   stops — no perpetual animation frames for idle cards
 * - Dynamic specular sheen overlay
 * - Touch-safe, respects prefers-reduced-motion (incl. live changes)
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
  const lastTime = useRef(0);
  const hoverRef = useRef(false);
  const target = useRef({ rx: 0, ry: 0, gx: 50, gy: 50 });
  const current = useRef({ rx: 0, ry: 0, gx: 50, gy: 50 });
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia(
        "(prefers-reduced-motion: reduce), (hover: none) and (pointer: coarse)"
      ).matches
  );
  const reducedRef = useRef(reducedMotion);
  const scaleRef = useRef(scale);
  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  const stopLoop = useCallback(() => {
    if (rafId.current) cancelAnimationFrame(rafId.current);
    rafId.current = null;
    if (cardRef.current) cardRef.current.style.willChange = "";
  }, []);

  const resetTransform = useCallback(() => {
    current.current = { rx: 0, ry: 0, gx: 50, gy: 50 };
    target.current = { rx: 0, ry: 0, gx: 50, gy: 50 };
    if (cardRef.current) cardRef.current.style.transform = "";
    if (sheenRef.current) sheenRef.current.style.opacity = "0";
  }, []);

  useEffect(() => {
    const mq = window.matchMedia(
      "(prefers-reduced-motion: reduce), (hover: none) and (pointer: coarse)"
    );
    const handler = (e) => {
      reducedRef.current = e.matches;
      setReducedMotion(e.matches);
      if (e.matches) {
        hoverRef.current = false;
        stopLoop();
        resetTransform();
      }
    };
    reducedRef.current = mq.matches;
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [resetTransform, stopLoop]);

  const animate = useCallback(
    function animate(now) {
      rafId.current = null;
      if (reducedRef.current || !cardRef.current) return;

      // Frame-rate independent smoothing: exponential decay with a time
      // constant matching the old 0.12/frame lerp at 60fps
      // (-ln(1-0.12) * 60 ≈ 7.7/s), clamped for tab-switch gaps.
      const dt = Math.min(Math.max((now - lastTime.current) / 1000, 0), 0.05);
      lastTime.current = now;
      const factor = 1 - Math.exp(-7.7 * dt);

      current.current.rx += (target.current.rx - current.current.rx) * factor;
      current.current.ry += (target.current.ry - current.current.ry) * factor;
      current.current.gx += (target.current.gx - current.current.gx) * factor;
      current.current.gy += (target.current.gy - current.current.gy) * factor;

      const dist =
        Math.abs(target.current.rx - current.current.rx) +
        Math.abs(target.current.ry - current.current.ry) +
        Math.abs(target.current.gx - current.current.gx) / 50 +
        Math.abs(target.current.gy - current.current.gy) / 50;

      // Settled → snap exactly to target and STOP the loop, hovering or
      // not; the next mousemove/enter/leave restarts it. (Previously a
      // stale isHovered closure kept rAF running forever after
      // mouseleave, and every hovered card burned frames at rest.)
      const settled = dist < 0.02;
      if (settled) current.current = { ...target.current };

      const s = hoverRef.current ? scaleRef.current : 1;
      cardRef.current.style.transform = `perspective(1000px) rotateX(${current.current.rx.toFixed(
        2
      )}deg) rotateY(${current.current.ry.toFixed(2)}deg) scale3d(${s}, ${s}, 1)`;

      if (sheenRef.current) {
        sheenRef.current.style.background = `radial-gradient(circle at ${current.current.gx.toFixed(
          1
        )}% ${current.current.gy.toFixed(
          1
        )}%, rgba(255, 255, 255, 0.12) 0%, transparent 65%)`;
        sheenRef.current.style.opacity = hoverRef.current ? "1" : "0";
      }

      if (settled) {
        if (!hoverRef.current) resetTransform();
        if (cardRef.current) cardRef.current.style.willChange = "";
        return;
      }
      rafId.current = requestAnimationFrame(animate);
    },
    [resetTransform]
  );

  const startLoop = useCallback(() => {
    if (reducedRef.current || rafId.current) return;
    lastTime.current = performance.now();
    if (cardRef.current) cardRef.current.style.willChange = "transform";
    rafId.current = requestAnimationFrame(animate);
  }, [animate]);

  const handleMouseMove = (e) => {
    if (reducedRef.current || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (e.clientX - rect.left) / rect.width; // 0 to 1
    const y = (e.clientY - rect.top) / rect.height; // 0 to 1

    target.current.rx = (0.5 - y) * (maxTilt * 2);
    target.current.ry = (x - 0.5) * (maxTilt * 2);
    target.current.gx = x * 100;
    target.current.gy = y * 100;
    startLoop();
  };

  const handleMouseEnter = () => {
    if (reducedRef.current) return;
    hoverRef.current = true;
    startLoop();
  };

  const handleMouseLeave = () => {
    // Loop keeps running only until the card settles back to rest,
    // then animate() cancels itself (see dist check above).
    hoverRef.current = false;
    target.current.rx = 0;
    target.current.ry = 0;
    target.current.gx = 50;
    target.current.gy = 50;
    startLoop();
  };

  useEffect(() => stopLoop, [stopLoop]);

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      className={`relative preserve-3d transition-shadow ${className}`}
      style={{
        transformStyle: "preserve-3d",
      }}
    >
      {children}
      {glare && !reducedMotion && (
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
