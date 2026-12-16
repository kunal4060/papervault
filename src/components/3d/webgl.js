/**
 * Shared WebGL helpers for the 3D scenes.
 *
 * Browsers cap the number of live WebGL contexts (~8–16); a probe canvas
 * that is never released counts against that cap, and StrictMode double
 * mounts / route changes can exhaust it, after which real scenes fail
 * to initialise. So: probe once (cached) and explicitly lose the probe
 * context, and force-lose every renderer's context on unmount.
 */

let probeResult = null;

export function probeWebGL() {
  if (probeResult !== null) return probeResult;
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    probeResult = Boolean(gl);
    // Release the probe context immediately — it must not linger.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    probeResult = false;
  }
  return probeResult;
}

/** Dispose a THREE renderer and force-release its GL context. */
export function releaseRenderer(renderer) {
  if (!renderer) return;
  try {
    renderer.dispose();
  } catch {
    /* already gone */
  }
  try {
    renderer.forceContextLoss?.();
  } catch {
    /* already gone */
  }
  const el = renderer.domElement;
  if (el?.parentNode) el.parentNode.removeChild(el);
}
