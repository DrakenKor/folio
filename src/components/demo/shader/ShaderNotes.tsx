import { memo } from 'react'
import { Notes, NotesSection, NotesSource } from '@/components/demo/Notes'
import { FLUID, PRESETS, Preset } from './presets'

// Memoised: a long page of text that nothing on the stage changes
export const ShaderNotes = memo(function ShaderNotes({ presets, runnable }: { presets: Preset[]; runnable: boolean }) {
  const fluid = presets.some(item => item.id === FLUID)
  return (
    <Notes slug="shader">
      <NotesSection title="What you are looking at">
        <p>
          A fragment shader: a small program that runs once for every pixel, every frame, and returns that
          pixel&rsquo;s colour.{' '}
          {runnable ? (
            <>
              <span className="shader-wide">The source is on the left.</span>
              <span className="shader-narrow">The source is under the Source tab.</span> Change it and the picture
              changes with it.
            </>
          ) : (
            'The source above is one of them.'
          )}
        </p>
        <p>There are {presets.length} to start from:</p>
        <ul className="shader-list">
          {presets.map(item => (
            <li key={item.id}>
              <span className="demo-key">{item.name}</span> {item.description}
            </li>
          ))}
        </ul>
      </NotesSection>
      <NotesSection title="How it works">
        <p>
          Every shader here defines one function, <code>mainImage(out vec4 fragColor, in vec2 fragCoord)</code>. It is
          handed a pixel&rsquo;s position, counted from the bottom left corner, and writes that pixel&rsquo;s colour.
          The inputs are the ones Shadertoy uses, among them <code>iResolution</code>, <code>iTime</code> and{' '}
          <code>iMouse</code>, so a shader pasted from there runs here if it is a single pass and reads no textures.
          Two more belong to this page: <code>iFocus</code> is the middle of the space the panels leave clear, and how
          far it reaches; <code>iDrag</code> is how far you have dragged in all.
        </p>
        <p>
          A uniform followed by a comment becomes a control. <code>{'uniform float rise; // @slider 0 2 1'}</code> makes
          a slider from 0 to 2 that starts at 1. <code>{'// @color 0.8 0.8 0.8'}</code> after a <code>vec3</code> makes
          a colour picker, and <code>{'// @toggle false'}</code> after a <code>bool</code> makes a switch.
        </p>
        <p>
          The page compiles 150 ms after you stop typing, on the graphics driver&rsquo;s own threads where the browser
          allows it, so the picture never stops for it. If the compiler rejects the text, its message appears under the
          editor and the last version that compiled goes on running. Copy link compresses the source, with the controls
          as you left them, into the address after the #. Nothing is sent to a server: the link is the shader, and holds
          up to 8 KB of it.
        </p>
        {fluid && (
          <p>
            Fluid is the exception. Its picture is not worked out from nothing each frame: the fluid&rsquo;s velocity
            and the dye in it are kept in textures on the graphics card and carried forward by seven passes. They move
            the velocity along itself, add the stirring, measure where the flow piles up, solve for the pressure that
            would cancel it in 20 Jacobi iterations, subtract that pressure&rsquo;s slope, move the dye, and draw it.
            The editor shows the last pass, and the controls reach into the others.
          </p>
        )}
      </NotesSection>
      <NotesSource
        files={[
          'src/components/demo/shader/ShaderPlayground.tsx',
          'src/components/demo/shader/Editor.tsx',
          'src/components/demo/shader/FluidSim.ts',
          'src/lib/shader-source.ts',
          'src/lib/shader-management/ShaderManager.ts',
          ...PRESETS.map(item => item.file)
        ]}
      />
    </Notes>
  )
})
