// Frames between measurements, and how many the reading is the median of
const EVERY = 6
const KEEP = 9

/**
 * The graphics card's own time for a frame, where the browser offers it. A
 * result arrives a few frames late, so only one query is ever in flight.
 */
export class GpuTimer {
  private gl: WebGL2RenderingContext
  private extension: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null
  private pending: WebGLQuery | null = null
  private open = false
  private frame = 0
  private samples: number[] = []

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.extension = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  }

  get offered(): boolean {
    return this.extension !== null
  }

  begin(): void {
    if (!this.extension || this.pending || this.frame++ % EVERY) return
    this.pending = this.gl.createQuery()
    if (!this.pending) return
    this.gl.beginQuery(this.extension.TIME_ELAPSED_EXT, this.pending)
    this.open = true
  }

  end(): void {
    const { gl, extension, pending } = this
    if (!extension || !pending) return
    if (this.open) {
      gl.endQuery(extension.TIME_ELAPSED_EXT)
      this.open = false
      return
    }
    if (!gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) return
    // Disjoint: something such as a change of clock speed spoiled the reading
    if (!gl.getParameter(extension.GPU_DISJOINT_EXT)) {
      this.samples.push(gl.getQueryParameter(pending, gl.QUERY_RESULT) / 1e6)
      if (this.samples.length > KEEP) this.samples.shift()
    }
    gl.deleteQuery(pending)
    this.pending = null
  }

  // Milliseconds, or null before there is anything to report
  read(): number | null {
    if (this.samples.length < 3) return null
    return [...this.samples].sort((a, b) => a - b)[this.samples.length >> 1]
  }

  // Forget the last shader's readings, and the one still on its way
  clear(): void {
    if (this.pending && !this.open) {
      this.gl.deleteQuery(this.pending)
      this.pending = null
    }
    this.samples = []
  }
}
