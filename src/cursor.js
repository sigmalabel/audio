// Ring that trails the mouse, same as sigmalabel.xyz. The arrow itself is a CSS cursor.
const ring = document.querySelector("#ring");
const HOT = "a, button, label, select, [role=button]";
// Precise controls keep a clean pointer.
const PRECISE = "canvas, .eq-knob, input:not([type=checkbox])";

if (ring && matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) {
  let x = 0, y = 0, tx = 0, ty = 0, frame = 0;
  const step = () => {
    x += (tx - x) * .28;
    y += (ty - y) * .28;
    ring.style.transform = `translate3d(${x}px,${y}px,0)`;
    frame = Math.abs(tx - x) + Math.abs(ty - y) > .2 ? requestAnimationFrame(step) : 0;
  };
  addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    tx = event.clientX; ty = event.clientY;
    if (!ring.classList.contains("show")) { x = tx; y = ty; }
    if (!frame) frame = requestAnimationFrame(step);
  }, { passive: true });
  addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse") return;
    ring.classList.toggle("show", !event.target.closest(PRECISE));
    ring.classList.toggle("hot", Boolean(event.target.closest(HOT)));
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => ring.classList.remove("show"));
}
