import city from '@/shaders/city.glsl'
import constellation from '@/shaders/constellation.glsl'
import fluidDisplay from '@/shaders/fluid-display.glsl'
import helloSphere from '@/shaders/hello-sphere.glsl'
import ink from '@/shaders/ink.glsl'
import mandelbulb from '@/shaders/mandelbulb.glsl'
import waves from '@/shaders/waves.glsl'

export interface Preset {
  id: string
  name: string
  // One or two lines for the notes, and for the canvas's label
  description: string
  source: string
  file: string
}

// The one preset that is a simulation, with passes of its own
export const FLUID = 'fluid'

export const PRESETS: Preset[] = [
  {
    id: 'constellation',
    name: 'Constellation',
    description: 'Drifting diamonds joined by fine lines, behind an eclipse that bends the stars. Drag the eclipse.',
    source: constellation,
    file: 'src/shaders/constellation.glsl'
  },
  {
    id: 'hello-sphere',
    name: 'Hello sphere',
    description: 'A grooved sphere and the light that circles it. The shortest to read, and the one to start changing. Drag the light.',
    source: helloSphere,
    file: 'src/shaders/hello-sphere.glsl'
  },
  {
    id: 'mandelbulb',
    name: 'Mandelbulb',
    description: 'A bone-coloured fractal solid with copper glowing in its creases, slowly changing shape. Drag to turn it.',
    source: mandelbulb,
    file: 'src/shaders/mandelbulb.glsl'
  },
  {
    id: 'city',
    name: 'City',
    description: 'A city at night, lit by its own windows and streets, tallest in the middle. Drag to look around.',
    source: city,
    file: 'src/shaders/city.glsl'
  },
  {
    id: 'waves',
    name: 'Waves',
    description: 'Rings from three sources crossing on dark water. Press to move one source; a second mirrors it.',
    source: waves,
    file: 'src/shaders/waves.glsl'
  },
  {
    id: 'ink',
    name: 'Ink',
    description: 'Drops of ink marbled on still water, each pushing the older rings outwards. Drag to twist them.',
    source: ink,
    file: 'src/shaders/ink.glsl'
  },
  {
    id: FLUID,
    name: 'Fluid',
    description: 'Pale dye in a simulated fluid, stirred by two slow jets until you take over. Move the pointer through it.',
    source: fluidDisplay,
    file: 'src/shaders/fluid-display.glsl'
  }
]
