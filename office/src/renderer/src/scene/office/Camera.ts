import { Container } from 'pixi.js';

// Simplified port of shahar061/the-office (office/engine/camera.ts).
// Phase targeting is dropped (we have no project phases); kept: fit-to-screen,
// map-edge clamping, smooth lerp, a manual focus(), and nudgeToward() used to
// pan toward the selected agent.

const LERP_SPEED = 0.08;
/** Seconds to ease between filling the view and showing all of the map. */
const COVER_EASE = 0.35;
/** Fill the view (cropping) only while the map's shape is within this ratio
 *  of the view's; past it the whole map is shown. */
const MAX_COVER_CROP = 1.25;

export class Camera {
  private container: Container;
  private currentX = 0;
  private currentY = 0;
  private currentZoom = 1;
  private targetX = 0;
  private targetY = 0;
  private targetZoom = 1;
  private viewWidth = 960;
  private viewHeight = 800;
  private mapWidth = 640;
  private mapHeight = 480;
  private manualOverride = false;

  private nudgeOffsetX = 0;
  private nudgeOffsetY = 0;
  private nudgeElapsed = 0;
  private nudgeDuration = 0;
  private readonly nudgeStrength = 0.4;

  /** Fill the view, cropping the map's edges, instead of showing all of it
   *  with bars at the sides (the floor inside Anything). */
  private cover: boolean;
  /** In cover mode, how much of the map's edge (its empty outer ring) is
   *  kept off screen, in map pixels. */
  private edge: number;
  private readonly coverEdge: number;
  /** How far between showing it all (0) and filling the view (1) the view
   *  is: switching eases over COVER_EASE seconds instead of snapping. */
  private coverMix: number;

  constructor(container: Container, options: { cover?: boolean; edge?: number } = {}) {
    this.container = container;
    this.cover = options.cover ?? false;
    this.coverEdge = options.edge ?? 0;
    this.edge = this.cover ? this.coverEdge : 0;
    this.coverMix = this.cover ? 1 : 0;
  }

  /** Switch between filling the view (cropping the edges) and showing the
   *  whole map (the app's Office page, where nothing may be cut off). */
  setCover(on: boolean): void {
    // Eased in update(): the app's Office page opening slides the floor
    // from filling the window to all of it, not a jump.
    this.cover = on;
  }

  setMapSize(width: number, height: number): void {
    this.mapWidth = width;
    this.mapHeight = height;
  }

  setViewSize(width: number, height: number): void {
    this.viewWidth = width;
    this.viewHeight = height;
    if (!this.manualOverride) this.fitToScreen();
    else this.targetZoom = Math.max(this.getMinZoom(), this.targetZoom);
    // Land on the new fit at once: easing toward it while the window is being
    // resized left the map short of the view (its edges showing) every frame.
    this.currentX = this.targetX;
    this.currentY = this.targetY;
    this.currentZoom = this.targetZoom;
    this.update(0);
  }

  private getMinZoom(): number {
    if (this.viewWidth === 0 || this.viewHeight === 0) return 1;
    const all = this.fitZoom(false);
    const m = this.coverMix;
    return all + (this.fitZoom(true) - all) * m * m * (3 - 2 * m); // smoothstep
  }

  private fitZoom(coverOn: boolean): number {
    const e = coverOn ? this.coverEdge : 0;
    const width = Math.max(1, this.mapWidth - 2 * e);
    const height = Math.max(1, this.mapHeight - 2 * e);
    const contain = Math.min(this.viewWidth / width, this.viewHeight / height);
    const cover = Math.max(this.viewWidth / width, this.viewHeight / height);
    // Filling the view crops the map's overflow. The office is built to the
    // team's size, so a large team's floor can be far wider than the window:
    // filling it then hid most of the desks. Fill only while at most
    // MAX_COVER_CROP of the map is lost; otherwise show all of it.
    // Showing it all, a sliver of the outer wall may still go, rather than
    // bars beside the floor (it is built to about the view's shape).
    if (!coverOn) return cover / contain <= 1.05 ? cover : contain;
    return cover / contain <= MAX_COVER_CROP ? cover : contain;
  }

  /** Fit the map to the viewport (all of it, or filling it), centered. */
  fitToScreen(): void {
    this.manualOverride = false;
    this.targetX = this.mapWidth / 2;
    this.targetY = this.mapHeight / 2;
    this.targetZoom = this.getMinZoom();
  }

  /** Pan/zoom toward a world point (used when an agent is selected). */
  focusOn(worldX: number, worldY: number, zoom?: number): void {
    this.manualOverride = true;
    this.targetX = worldX;
    this.targetY = worldY;
    this.targetZoom = Math.max(this.getMinZoom(), Math.min(4, zoom ?? this.currentZoom));
  }

  /** A gentle, decaying pan toward a world point without taking manual control. */
  nudgeToward(worldX: number, worldY: number, duration = 1200): void {
    if (this.manualOverride) return;
    this.nudgeOffsetX = (worldX - this.targetX) * this.nudgeStrength;
    this.nudgeOffsetY = (worldY - this.targetY) * this.nudgeStrength;
    this.nudgeElapsed = 0;
    this.nudgeDuration = duration / 1000;
  }

  update(dt: number): void {
    const mixTarget = this.cover ? 1 : 0;
    if (this.coverMix !== mixTarget) {
      const step = dt > 0 ? dt / COVER_EASE : 1;
      const t = this.coverMix + Math.sign(mixTarget - this.coverMix) * step;
      this.coverMix = mixTarget > this.coverMix ? Math.min(mixTarget, t) : Math.max(mixTarget, t);
      this.edge = this.coverEdge * this.coverMix;
      if (!this.manualOverride) {
        // The fit itself is what moves: follow it exactly.
        this.targetX = this.mapWidth / 2;
        this.targetY = this.mapHeight / 2;
        this.targetZoom = this.getMinZoom();
        this.currentX = this.targetX;
        this.currentY = this.targetY;
        this.currentZoom = this.targetZoom;
      }
    }
    this.currentX += (this.targetX - this.currentX) * LERP_SPEED;
    this.currentY += (this.targetY - this.currentY) * LERP_SPEED;
    this.currentZoom += (this.targetZoom - this.currentZoom) * LERP_SPEED;

    if (this.nudgeDuration > 0) {
      this.nudgeElapsed += dt;
      const t = Math.min(this.nudgeElapsed / this.nudgeDuration, 1);
      const ease = 1 - t;
      this.currentX += this.nudgeOffsetX * ease;
      this.currentY += this.nudgeOffsetY * ease;
      if (t >= 1) {
        this.nudgeDuration = 0;
        this.nudgeOffsetX = 0;
        this.nudgeOffsetY = 0;
      }
    }

    this.container.scale.set(this.currentZoom);
    this.container.x = this.viewWidth / 2 - this.currentX * this.currentZoom;
    this.container.y = this.viewHeight / 2 - this.currentY * this.currentZoom;

    // Keep the map (less its hidden edge, in cover mode) over the view.
    const edge = this.edge * this.currentZoom;
    const scaledW = (this.mapWidth - 2 * this.edge) * this.currentZoom;
    const scaledH = (this.mapHeight - 2 * this.edge) * this.currentZoom;
    if (scaledW <= this.viewWidth) {
      this.container.x = (this.viewWidth - scaledW) / 2 - edge;
    } else {
      this.container.x = Math.min(-edge, Math.max(this.viewWidth - scaledW - edge, this.container.x));
    }
    if (scaledH <= this.viewHeight) {
      this.container.y = (this.viewHeight - scaledH) / 2 - edge;
    } else {
      this.container.y = Math.min(-edge, Math.max(this.viewHeight - scaledH - edge, this.container.y));
    }
  }
}
