import * as THREE from 'three';

/**
 * Colour grade folded into tone mapping, so the whole frame renders in one pass straight to the
 * canvas. Offscreen targets with MSAA cost ~4x more on Apple's tile-based GPUs than on-tile MSAA.
 */
export function installGrade(): void {
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `vec3 CustomToneMapping( vec3 color ) {
      vec3 c = ACESFilmicToneMapping( color );
      float l = dot( c, vec3( 0.299, 0.587, 0.114 ) );
      c = mix( vec3( l ), c, 1.12 );
      c *= vec3( 1.05, 1.0, 0.92 );
      c = mix( c, c * vec3( 0.88, 0.93, 1.05 ), smoothstep( 0.25, 0.0, l ) * 0.4 );
      return clamp( c, 0.0, 1.0 );
    }`,
  );
}
