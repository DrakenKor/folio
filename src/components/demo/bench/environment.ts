export interface Environment {
  browser: string
  cores: string
  simd: boolean
  noWorker: boolean
}

// A v128 constant dropped: valid only where WebAssembly SIMD is supported.
const SIMD_MODULE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])

export function shortBrowser(ua: string): string {
  const match = ua.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/)
  const names: Record<string, string> = { Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
  const name = match ? `${names[match[1]] ?? match[1]} ${match[2]}` : 'Unknown browser'
  return os ? `${name} on ${os}` : name
}

export function readEnvironment(): Environment {
  return {
    browser: shortBrowser(navigator.userAgent),
    cores: navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : 'not reported',
    simd: typeof WebAssembly !== 'undefined' && WebAssembly.validate(SIMD_MODULE),
    noWorker: typeof Worker === 'undefined',
  }
}
