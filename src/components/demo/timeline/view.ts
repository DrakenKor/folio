/** What the page asks of the camera. The page sets it, the scene follows. */
export class View {
  // Position in time, 0 to 1
  t = 0
  // Turn and tilt added by hand, in radians
  yaw = 0
  pitch = 0
  private listeners = new Set<() => void>()

  set(goal: { t?: number; yaw?: number; pitch?: number }) {
    const { t = this.t, yaw = this.yaw, pitch = this.pitch } = goal
    if (t === this.t && yaw === this.yaw && pitch === this.pitch) return
    this.t = t
    this.yaw = yaw
    this.pitch = pitch
    this.listeners.forEach(listener => listener())
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
