// Procedural characters built from merged primitives — no model files needed.
// Squirrels honor a `look` (customization) and render their equipped gear.

import * as THREE from 'three';
import { makeCreature } from './creatures.js';
import { lookUniforms } from './look.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RARITIES, BASES } from '/shared/items.js';
import { setOf } from '/shared/sets.js'; // BGS-ART: a worn piece paints from the palette of the SET it belongs to
import { mulberry32 } from '/shared/dungeon.js';
import { proportions, faceLayout, tailRest, eyeStyle, tuftsOf, ACORN_HELD, heldAcornScale } from '/shared/facegeom.js';
import { TAIL_LINES, TAIL_CURVES, tailAngle, NECK, HEAD_POP, headSkin, headOut, cheekShift, headIn, HAT_FIT, EYE_AT, tailWrapAngle } from '/shared/sqwirlform.js';
import { coat, trunkGeo, headGeos, legGeo, hipAt, noseGeo, mouthGeo, whiskerGeo, earGeo, tailGeo, tailTip } from './sculpt.js';
import { ENEMY_VISUALS, expandRecipe } from './enemyvisuals.js';
import { bushLeaves, nodeCaps, sapStub } from './propkit.js';
import { BUSH_LEAVES } from './props.js'; // a berry node wears its berries on the decor bush on its tile (createNodeMesh)
import { buildFlailHead, buildString, heldSideOf, familyOf, handFrame, HAND_HOLD, holdFix, holdWeapon, gripWidth, poseStill } from './weaponpose.js'; // THE WEAPONS BUILD: the flail head's pivot, the stretching string and band, which paw holds it
import { makeGrip, stampMount, SHOULDER, PAW, elbowOffset } from './grip.js'; // ARM WEAPONS: the paw anchor + rest orientation a held weapon parents to; the limb's pivot and segment offsets
import { setPawPose, setCheeks, cheekWeight } from './face.js'; // SQWIRL BODY: the per-frame front-paw pose request, also hung on the entity; the cheeks lane: the pouch weight
import { cheeksOnlyChange, CHEEK_REST, isTreeForm, carriesAcorn, TREE_FORM } from '/shared/cheekcargo.js'; // the cheeks lane: a look event that only moves the pouch restyles in place; the tree-look lane: the tree form's lean face and acorn
import { leapPose, REST_CURL } from './armpose.js'; // LEAP-GLIDE: the leap's flight and reach, as numbers the tests can read; the cuteness pass: the forepaws' rest carriage
import { bodyFit, hasWeapon, hasHat, hasBody, weaponParts, hatParts, bodyParts, guardParts, sleeveParts, cuffParts, pinecone, earSwing } from './gearcut.js';
import { tailFit, hasTail, tailParts, legFit, hasLeg, legParts } from './gearplus.js'; // GEAR ART: every weapon, hat and body piece, cut to the sqwirl's own body
import { outfit } from './clothes.js'; // what the townsfolk wear
import { BOSS_SIZE } from '/shared/bosssize.js';
import { createPatagium } from './patagium.js'; // GLIDER BODY: the gliding membrane, built into the trunk's own mesh (drawn only while a glide opens it)
export { updatePatagium, setPatagium, hasGliderMembrane, PATAGIUM } from './patagium.js'; // main.js reaches them through this module's import line
import { CRAFT_ACCENT } from './craftpalette.js'; // CRAFT UI: the one source for the harvest ring's leaf green

// The toon ramp's three bands (fractions of the key light) and the rim's strength; see actorMaterial.
export const TOON = Object.freeze({ shadow: 0.03, mid: 0.34, lit: 0.72, rim: 0.24 });

// Deterministic per-item palette variation (GDD 3.11): the item seed nudges
// hue/saturation/lightness, so every Acorn Mace is subtly its own — yet
// renders identically on every client.
const tintColor = new THREE.Color();
const tintHSL = { h: 0, s: 0, l: 0 };
function makeTinter(seed) {
  const rand = mulberry32(((seed || 1) >>> 0) ^ 0x9e3779b9);
  const dh = (rand() - 0.5) * 0.07;
  const ds = (rand() - 0.5) * 0.18;
  const dl = (rand() - 0.5) * 0.14;
  return (hex) => {
    tintColor.setHex(hex);
    tintColor.getHSL(tintHSL);
    tintColor.setHSL(
      (tintHSL.h + dh + 1) % 1,
      Math.min(1, Math.max(0, tintHSL.s + ds)),
      Math.min(0.92, Math.max(0.06, tintHSL.l + dl)),
    );
    return tintColor.getHex();
  };
}

// Indices 0..11 are FROZEN: an existing character's look.fur points at a slot here
// and must render the exact same color forever — APPEND new swatches only, never
// reorder or recolor an existing one. The server-side clamp is a second source of
// truth that can't import this array (sanitizeLook in server/persistence.js and
// sanitizeCustomNpc in server/npcs.js both hardcode the max index) — grow the count
// in ALL THREE in lockstep or a new swatch silently snaps back on save. #49.
export const FUR_COLORS = [
  0xc1694f, 0x8a5a3c, 0xd99e6a, 0x6b4226, 0xb0b0b8, 0x394048,
  0xe0a838, 0x9c5fb5, 0x4f86c1, 0x4fa05a, 0xc14f7e, 0xe8e0d0,
  // 12..17 — #49 more fur colors (append-only). A natural-but-fun spread:
  0xc9ced6, // 12 silver
  0x24242a, // 13 sable (near-black)
  0xe8792b, // 14 ginger
  0x6b8296, // 15 slate blue-grey
  0x7f8a4e, // 16 moss
  0xf0c58a, // 17 apricot cream
];
export const BELLY_COLORS = [0xf0e2c8, 0xffffff, 0xd8c8a8, 0x9a8878];
// Twelve eye colours: the deep tone, and the glow low in the iris. The first four are the places the old black, brown,
// blue and violet had, so every saved sqwirl keeps its colour.
export const EYE_COLORS = [0x0d0a10, 0x3a1c0c, 0x14407c, 0x40186c, 0x4a3410, 0x8a4204, 0x1c4a18, 0x0c4a4a, 0x1e2468, 0x7a1840, 0x741408, 0x3c4650];
export const EYE_GLOWS = [0x54464a, 0xb8703a, 0x7cc8ff, 0xc48cff, 0xc9a04a, 0xffb83c, 0x8ed05a, 0x5fd8c4, 0x8c96ff, 0xff93b8, 0xff7a4c, 0xc8d6e0];
export const EYE_COLOR_NAMES = ['night', 'cocoa', 'sky', 'violet', 'hazel', 'amber', 'leaf', 'teal', 'dusk', 'rose', 'ember', 'silver'];

// Module-scope singletons shared across every actor/charm — tagged so the zone-teardown
// disposer (main.js disposeZoneTree, C1) never frees them out from under living entities.
// THE ACTOR MATERIAL (sqwirl body lane, step 6: shading, its own commit so it can be reverted alone).
// Every actor (sqwirls, NPCs, enemies, gear, the acorns) was a MeshStandardMaterial at roughness 0.85:
// a smooth PBR falloff that, at the game camera, rendered a sqwirl as a soft brown ball melting into
// a brown or green floor, worst on a dark fur in a dark zone. It is now a SOFT TOON RAMP plus a RIM:
//   · THE RAMP (MeshToonMaterial's gradientMap, TOON_RAMP below): three bands of the key light, lit,
//     a mid tone and shadow, with soft 0.12-wide shoulders between them instead of hard steps, so
//     the form reads as a few clean planes (the Nintendo read) without banding artefacts on the
//     low-poly facets. The hemisphere fill, the shadows and the vertex colours are untouched.
//   · THE RIM: a thin warm light on the silhouette, strongest where the surface turns away from the
//     camera and faces the sky, tinted by the surface's own colour. It is what separates a sqwirl
//     from a busy background of the same value (the hedges, the forest floor): an outline made of
//     light, not an outline mesh, so it costs no draw call.
// Brightness was matched against the old material on the rig sheet (TOON's bands were walked down
// from 0.10 / 0.52 / 0.95 until the mean sqwirl luminance in the close views sat 3-6% above the old
// material's, the rim's share), so the change is in the SHAPE of the light, not its amount.
const TOON_RAMP = (() => {
  const N = 64, data = new Uint8Array(N);
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < N; i++) {
    const dotNL = (i / (N - 1)) * 2 - 1;  // three samples the ramp at dotNL * 0.5 + 0.5
    const v = TOON.shadow + (TOON.mid - TOON.shadow) * ss(-0.06, 0.06, dotNL) + (TOON.lit - TOON.mid) * ss(0.4, 0.52, dotNL);
    data[i] = Math.round(Math.min(1, v) * 255);
  }
  const t = new THREE.DataTexture(data, N, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
})();
const RIM_GLSL = `
  {
    // rim: 1 at the silhouette, 0 facing the camera; lifted where the surface faces up (the sky side)
    float rimF = smoothstep( 0.58, 0.95, 1.0 - saturate( dot( normal, geometryViewDir ) ) );
    float skyF = 0.55 + 0.45 * saturate( dot( normal, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) );
    // under the ground a creature carries a little light of its own, so the zone's colour never drowns the fur's
    float dark = 1.0 - saturate( uLookYou.w );
    outgoingLight += diffuseColor.rgb * ( 0.16 * dark );
    outgoingLight += mix( vec3( 1.0, 0.93, 0.8 ), diffuseColor.rgb, 0.35 ) * ( ${TOON.rim.toFixed(3)} * ( 1.0 + 0.8 * dark ) * rimF * skyF * ( 1.0 - 0.85 * tailFar ) );
  }
`;
const FUR_FN = `
varying vec4 vFur;
float furRand( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
`;
const FUR_COLOR = `
  float furK = 0.0, furTooth = 0.0;
  {
    float round_ = length( vFur.xz ), on = min( vFur.w, 1.0 ) * smoothstep( 0.035, 0.08, round_ );
    if ( on > 0.02 ) {
      float turn = atan( vFur.x, vFur.z ) / 6.2831853 + 0.5, px = length( fwidth( vFur.xyz ) );
      float cols = 9.0, rows = vFur.y / 0.125, row = floor( rows ), down = 1.0 - ( rows - row );          // down: 0 at the top of a row, 1 at its foot
      float c = turn * cols + row * 0.5 + 0.35 * furRand( vec2( row, 7.0 ) ), id = mod( floor( c ), cols ), r = furRand( vec2( id + 3.0, row + 11.0 ) );
      float across = ( fract( c ) - 0.5 ) * 2.0 + ( r - 0.5 ) * 0.5;                                       // -1 to 1 over one tuft
      float lock_ = abs( fract( across * 1.5 + 0.5 ) - 0.5 ) * 2.0;                                       // three pointed locks
      float tip = 0.62 + 0.16 * ( r - 0.5 ) - 0.30 * across * across - 0.26 * lock_;                       // where the locks end
      float d = ( down - tip ) * 0.125, soft = max( px * 0.7, 0.0025 );                                    // in world units, over 0 is under the tuft
      float there = step( 0.34, r ) * ( 1.0 - smoothstep( 0.62, 0.85, abs( across ) ) ) * ( 1.0 - smoothstep( 0.02, 0.045, px ) );
      furK = on * there * ( 0.55 * smoothstep( -0.05, 0.0, d ) * ( 1.0 - smoothstep( 0.0, soft, d ) ) - smoothstep( 0.0, soft, d ) * ( 1.0 - smoothstep( 0.004, 0.030, d ) ) );
      float t = turn * cols * 3.0; furTooth = on * ( abs( fract( t ) - 0.5 ) * 2.0 - 0.5 ) * ( 0.6 + 0.8 * furRand( vec2( mod( floor( t ), cols * 3.0 ), 2.0 ) ) ) * ( 1.0 - smoothstep( 0.02, 0.05, px ) );
      diffuseColor.rgb *= 1.0 + 0.26 * furK;
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.27, 0.22 ), 0.42 * max( 0.0, vFur.w - 1.0 ) * smoothstep( 0.01, 0.16, dot( diffuseColor.rgb, vec3( 0.333 ) ) ) );   // on a dark coat a blush reads as a bruise
    }
  }
`;
const TAIL_NORMAL = `
  float tailHair = step( 0.4, vFur.w ) * step( vFur.w, 0.6 ), tailFar = 0.0;
  if ( tailHair > 0.5 ) {
    normal = normalize( vNormal );
    tailFar = smoothstep( 0.006, 0.018, length( fwidth( vViewPosition ) ) );
    normal = normalize( mix( normal, normalize( vec3( 0.0, 0.55, 0.8 ) ), 0.45 * tailFar ) );
  }
`;
const FUR_NORMAL = TAIL_NORMAL + `
  if ( furTooth != 0.0 && tailHair < 0.5 ) {
    // tip the skin a little up or down the lie of the hair, lock by lock: the light's edge comes out toothed
    vec3 dpx = dFdx( - vViewPosition ), dpy = dFdy( - vViewPosition ), ra = cross( dpy, normal ), rb = cross( normal, dpx );
    float det = dot( dpx, ra );
    vec3 along = ( ra * dFdx( vFur.y ) + rb * dFdy( vFur.y ) ) * sign( det ) / max( abs( det ), 1e-7 );
    normal = normalize( normal + along / max( length( along ), 0.5 ) * furTooth * 0.30 );
  }
`;
function furShader(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aFur;\nvarying vec4 vFur;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vFur = aFur;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>' + FUR_FN)
    .replace('#include <color_fragment>', '#include <color_fragment>' + FUR_COLOR)
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + FUR_NORMAL);
}
// Lay the coat on a finished mesh. `lie(x, y, z, i)` gives a vertex its place on the straightened limb,
// [x, y, z, strength], or null for bare skin (an eye, the nose, a claw).
function furCoat(mesh, lie) {
  const pos = mesh.geometry.attributes.position, out = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) out.set(lie(pos.getX(i), pos.getY(i), pos.getZ(i), i) || [0, 0, 0, 0], i * 4);
  mesh.geometry.setAttribute('aFur', new THREE.BufferAttribute(out, 4));
  return mesh;
}
// a limb from the origin toward `to`: its own axis becomes the lie
function furLimb(mesh, to, strength) {
  const q = new THREE.Quaternion().setFromUnitVectors(to.clone().normalize(), new THREE.Vector3(0, -1, 0)), v = new THREE.Vector3();
  return furCoat(mesh, (x, y, z) => { v.set(x, y, z).applyQuaternion(q); return [v.x, v.y, v.z, strength]; });
}
function toonActorMaterial(opts = {}) {
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TOON_RAMP, ...opts });
  m.onBeforeCompile = (shader) => {
    lookUniforms(shader); furShader(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', RIM_GLSL + '\n#include <opaque_fragment>');
  };
  m.userData.shared = true;
  return m;
}
const actorMaterial = toonActorMaterial();
export const creatureGhost = () => toonActorMaterial();   // the same coat, for ghost.js to fade
const creatureMaterial = toonActorMaterial(); // jointed creatures: their own copy, so one material is not switching programs between jointed and plain meshes all frame
const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
glowMaterial.userData.shared = true;
// The open shells (vests, the NPC hood) need both faces drawn. They get their own shared material
// instead of flipping `side` on actorMaterial, which every actor shares (see applyGear's vest).
const actorMaterialDS = toonActorMaterial({ side: THREE.DoubleSide });
// THE LEVEL-UP GLOW HOOK (levelup.js owns the celebration; this block is its only footprint here).
// A glow cannot be a uniform on actorMaterial: every actor in the zone shares that one material, so
// it would light the whole town. Instead levelup.js lends the sqwirl that levelled a GLOW TWIN: the
// same ramp and rim plus one warm term driven by the twin's own uniforms, swapped onto that sqwirl's
// meshes for the celebration and swapped back after. Every twin has the same onBeforeCompile source,
// which is three's program cache key, so a pool of them shares one compiled program per mesh shape.
const GLOW_UNIFORMS_GLSL = '#include <common>\nuniform float uGlow;\nuniform vec3 uGlowColor;';
const GLOW_GLSL = `
  {
    // warm light swelling through the fur: a lift over the whole body in the fur's own colour (a dark
    // sqwirl glows as a warm dark sqwirl, never as paint), brightest at the thin edge where it shines through
    float glowEdge = smoothstep( 0.15, 0.95, 1.0 - saturate( dot( normal, geometryViewDir ) ) );
    outgoingLight += uGlowColor * ( uGlow * ( 0.4 * diffuseColor.rgb + 0.1 + 0.85 * glowEdge ) );
  }
`;
export function createActorGlowMaterial(doubleSided = false) {
  const m = toonActorMaterial(doubleSided ? { side: THREE.DoubleSide } : {});
  const glow = { uGlow: { value: 0 }, uGlowColor: { value: new THREE.Color(0xffd98e) } };
  m.onBeforeCompile = (shader) => {
    lookUniforms(shader); furShader(shader);
    shader.uniforms.uGlow = glow.uGlow;
    shader.uniforms.uGlowColor = glow.uGlowColor;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', GLOW_UNIFORMS_GLSL)
      .replace('#include <opaque_fragment>', RIM_GLSL + GLOW_GLSL + '\n#include <opaque_fragment>');
  };
  m.userData.glow = glow; // levelup.js writes glow.uGlow.value each frame of the celebration
  return m;
}
// Which twin a mesh needs: 1 for the shared actor material, 2 for its double-sided sibling (vests,
// the NPC hood), 0 for everything else (eye shine, the contact shadow, badges), which keeps its own.
export function actorGlowKind(material) {
  return material === actorMaterial ? 1 : material === actorMaterialDS ? 2 : 0;
}
// THE CONTACT SHADOW (sqwirl body lane, step 6). The key light's shadow is PCF-soft on a 2048 map
// over 60 u (~34 texels per unit) and falls off to one side, so where a sqwirl meets the ground there
// was no dark at all: at the game camera it floated a little over busy floors. A small, dark,
// tight-edged disc straight under the body grounds it. Black with the alpha in the vertex colours
// (a radial falloff: dark to 60% of the radius, then gone by the rim), so it needs no texture; one
// shared material, one 17-vertex disc per sqwirl; it casts no shadow and writes no depth.
const contactMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
contactMaterial.userData.shared = true;
function contactShadow(bodyW) {
  const geo = new THREE.CircleGeometry(1, 16);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i));
    col[i * 4 + 3] = 0.42 * (r < 0.6 ? 1 : Math.max(0, 1 - (r - 0.6) / 0.4));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  const m = new THREE.Mesh(geo, contactMaterial);
  m.scale.set(0.34 * bodyW, 1, 0.4 * bodyW);   // a touch longer than wide: the feet reach forward
  m.position.set(0, 0.012, 0.03 * bodyW);
  m.renderOrder = 1;
  m.userData.isContactShadow = true;
  return m;
}

function paint(geo, hex) {
  const c = new THREE.Color(hex);
  const count = geo.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function part(geo, hex, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  geo.scale(sx, sy, sz);
  geo.rotateX(rx);
  geo.rotateY(ry);
  geo.rotateZ(rz);
  geo.translate(x, y, z);
  return paint(geo, hex);
}

// A tapered limb segment from `a` to `b` (radius ra at a, rb at b): an open cylinder turned to lie
// along the segment. The joints close it: the caller merges a sphere in at `a`, and `b` is covered
// by the next joint's sphere or by the paw. Used by the ARM RIG in createSquirrel.
function tube(a, b, ra, rb, hex) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const geo = new THREE.CylinderGeometry(rb, ra, dir.length(), 7, 1, true);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return paint(geo, hex);
}

// A hex colour a fraction t of the way from a to b (vertex colours are linear floats; this is only
// ever used to shade a limb from the torso's fur toward its dark extremity).
function lerpHex(a, b, t) {
  return new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
}

// A tapered limb segment like tube() below, but with a colour that runs from colA at `a` to colB
// at `b` and 9 sides instead of 7 (the facet count of the torso it grows out of, near enough that
// the limb does not read as a coarser object stuck on). Open-ended: the joints close it.
function limbSegment(a, b, ra, rb, colA, colB) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(rb, ra, len, 14, 1, true);
  const ca = new THREE.Color(colA), cb = new THREE.Color(colB), c = new THREE.Color();
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    c.copy(ca).lerp(cb, (pos.getY(i) + len / 2) / len);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return geo;
}

// THE EYES as parts. `eyes` = { E: one of EYE_STYLES, tones: [[deep, glow], [deep, glow]] (left, right), lid: the fur over
// a sleepy eye }. Each is a domed front with a pupil, an iris lit from below and a dark rim, then its lights, lashes or
// lid, then the brow. `shape` is 'open' (the rest face); face.js's expressions (blink, happy, focus) are the SAME parts
// in the same order with their vertices moved, so they ride the face mesh as morph targets.
export const EYE_RIM = 0.35;   // the dark rim round the iris, as a share of its deep tone
const EYE_SEG = 24, EYE_PITCH = 0.17, EYE_TURN = 0.5, EYE_LOOK = -0.22; // the seat on the curve of the head; the iris looks a little outward
const EYE_LASHES = [[0.35, 0.036], [0.68, 0.040], [1.02, 0.034]];       // angle round the eye, length: three at the outer corner
const starGeo = (r) => { const sh = new THREE.Shape(); for (let i = 0; i <= 8; i++) { const a = i * Math.PI / 4 + Math.PI / 2, q = i % 2 ? r * 0.36 : r; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); } return new THREE.ShapeGeometry(sh); };
export const eyesOf = (look, lid) => {
  const at = (n) => { const i = Math.min(EYE_COLORS.length - 1, Math.max(0, n | 0)); return [EYE_COLORS[i], EYE_GLOWS[i]]; };
  return { E: eyeStyle(look), tones: [at(look.eyes), at(look.eyes2 > 0 ? look.eyes2 - 1 : look.eyes)], lid };
};
export function eyeParts(L, eyes, shape = 'open', brow = 0x2a1a14) {
  const { E } = eyes, out = [], open = shape === 'open' || shape === 'focus', S = EYE_SEG, W = S + 1;
  // rings of the dome by how far out they are seen, doubled at the pupil's edge and the rim's so both are crisp
  const R = [0, E.pupil * 0.6, E.pupil - 0.025, E.pupil + 0.025, (E.pupil + 0.86) / 2, 0.86, 0.885, 0.96, 1];
  const rows = [...R.map((r) => [r, Math.sqrt(Math.max(0, 1 - r * r))]), [0.8, -0.6], [0, -1]];
  const CP = Math.cos(EYE_PITCH), SP = Math.sin(EYE_PITCH), CO = Math.cos(EYE_TURN), SO = Math.sin(EYE_TURN);
  for (const side of [-1, 1]) {
    const [deep, glow] = eyes.tones[side < 0 ? 0 : 1].map((h) => new THREE.Color(h));
    const ink = deep.clone().multiplyScalar(0.12), rim = deep.clone().multiplyScalar(EYE_RIM), mix = new THREE.Color();
    const ct = Math.cos((E.tilt || 0) * side), st = Math.sin((E.tilt || 0) * side);
    const seat = open ? null : shutSeat(L, side), key = `${E.id}|${shape}|${side}`, laid = !open && SHUT.get(key);
    const place = (u, v, w) => {   // a point of the unit eye -> body space
      if (E.tilt) v *= 1 - 0.30 * u * u;   // the pinched corners
      const x = u * E.x, y = v * E.y, q = eyeShape(E, shape, (x * ct - y * st) * side, x * st + y * ct, w * E.z);
      if (seat) return seat(q[0], q[1], w);
      const Y = q[1] * CP + q[2] * SP, z = q[2] * CP - q[1] * SP;
      return [side * (L.eyeX + q[0] * CO + z * SO), L.eyeY + Y, L.eyeZ + z * CO - q[0] * SO];
    };
    const cy = Math.cos(EYE_LOOK * side), sy = Math.sin(EYE_LOOK * side), turn = (u, v, w) => [u * cy + w * sy, v, w * cy - u * sy];
    const P = [], C = [], I = [];
    rows.forEach(([r, w], ri) => { for (let k = 0; k <= S; k++) {
      const a = k / S * Math.PI * 2, v = Math.sin(a) * r, T = turn(Math.cos(a) * r, v, w);
      if (!open && ri <= 6) T[1] *= 0.04;   // a shut eye shows its rim, not a sliver of iris
      if (!laid) P.push(...place(...T));
      if (ri <= 2) mix.copy(ink).lerp(deep, 0.1 + 0.5 * Math.max(0, -v));
      else if (ri <= 5) mix.copy(deep).lerp(glow, smoothstep(Math.min(1, Math.max(0, (0.55 - v) / 1.25))));
      else mix.copy(rim);
      C.push(mix.r, mix.g, mix.b);
    } });
    for (let r = 0; r < rows.length - 1; r++) for (let k = 0; k < S; k++) { const a = r * W + k, c = a + W; I.push(a, c, a + 1, a + 1, c, c + 1); }
    if (laid) P.push(...laid); else if (!open) SHUT.set(key, P.slice());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(P.length / 3 * 2), 2)); g.setIndex(I);
    g.computeVertexNormals(); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    out.push(g);
    // the lights in it: on the same side of both eyes, as one sun would put them; sunk away when the eye is shut
    E.catches.forEach(([u, v, r], ci) => {
      const star = E.star && ci === 0, c = star ? starGeo(r * E.x) : new THREE.CircleGeometry(r * E.x, 12), pos = c.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const un = u + pos.getX(i) / E.x, vn = v + pos.getY(i) * (star ? 1 : 1.12) / E.y;
        const q = open ? place(...turn(un, vn, Math.sqrt(Math.max(0, 1 - un * un - vn * vn)))) : place(0, 0, -0.9);
        pos.setXYZ(i, q[0], q[1], q[2] + (open ? 0.0035 : 0));
      }
      c.computeVertexNormals(); out.push(paint(c, ci ? 0xf4f0ff : 0xffffff));
    });
    if (E.lashes) for (const [a, len] of EYE_LASHES) {
      const c = new THREE.ConeGeometry(0.0062, len, 5);
      c.translate(0, len * 0.42, 0); c.rotateZ((a - Math.PI / 2) * 0.85 * side);
      c.translate(...place(Math.cos(a) * 0.96 * side, Math.sin(a) * 0.96, 0.28));
      out.push(paint(c, 0x1c1014));
    }
    if (E.lid) {   // a soft fur lid resting over the top of the eye
      const c = new THREE.SphereGeometry(1, 20, 7, 0, Math.PI * 2, 0, Math.acos(E.lid)), pos = c.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...place(pos.getX(i) * 1.07, pos.getY(i) * 1.07 - 0.14 * pos.getX(i) * side, pos.getZ(i) * 1.12));
      c.computeVertexNormals(); out.push(paint(c, eyes.lid));
    }
    // THE BROW: a short stroke over the eye that is only there on the determined face, tipped down toward the nose.
    // On every other face it is folded away to a point inside the skull.
    const b = new THREE.SphereGeometry(1, 8, 5);
    b.scale(0.044, 0.0135, 0.013);
    if (shape === 'focus') { b.rotateZ(side * 0.30); b.rotateY(side * 0.42); b.translate(side * (L.eyeX - 0.004), L.eyeY + E.y * 1.08, L.eyeZ + 0.014); }
    else { b.scale(0.001, 0.001, 0.001); b.translate(side * L.eyeX, L.eyeY + E.y, L.eyeZ - 0.08); }
    out.push(paint(b, brow));
  }
  return out;
}
// THE FACE PARTS for one variant of the face mesh: both eyes (+ catchlights) and both ears, in body
// space. v = { eyes: 'open'|'blink'|'happy'|'focus', earL, earR (sweep, 1 = full), glance (1 = full) }.
// Every variant is the same primitives in the same order, which is what makes them morph targets.
const EAR_SWEEP = 0.6;    // rad the tip swings BACK at a full earL / earR weight
const GLANCE = 0.022;     // how far the eyes slide sideways across the face at a full glance
function faceParts(P, v = {}) {
  const eyes = eyeParts(P.L, P.eyes, v.eyes || 'open', P.brow), rings = P.rings[v.eyes || 'open'].map((g) => g.clone());
  if (v.glance) for (const g of eyes) g.translate(GLANCE * v.glance, 0, 0);
  // THE ACORN IN THE TEETH (the tree-look lane): a tree squirrel's face carries it, last, collapsed to its
  // bite point in every variant but its own (see heldAcornParts)
  const ears = earGeo(P.earStyle, P.coat, v.earL || 0, v.earR || 0, P.tufts);
  return [...eyes, ...rings, ...[ears, mouthGeo(v.mouth || v.eyes), whiskerGeo(P.coat)].filter(Boolean).map((g) => g.applyMatrix4(IN)), ...(P.acorn ? heldAcornParts(!!v.acorn) : [])];
}
export const EYE_RING = Object.freeze({ band: 0.02, lift: 0.0035, liftIn: 0.0040, kDark: 0.62, kLight: 0.12, lumFrom: 0.02, lumTo: 0.4 });
export function eyeRingColor(furHex, bellyHex) {
  const f = new THREE.Color(furHex);
  const lum = 0.2126 * f.r + 0.7152 * f.g + 0.0722 * f.b; // THREE.Color is linear, so this is relative luminance
  const u = Math.min(1, Math.max(0, (lum - EYE_RING.lumFrom) / (EYE_RING.lumTo - EYE_RING.lumFrom)));
  const k = EYE_RING.kLight + (EYE_RING.kDark - EYE_RING.kLight) * (1 - smoothstep(u));
  // the pale: a warm white with a touch of the belly's hue, and never darker than the fur, so the ring
  // can only ever lift the surround
  const lumOf = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  let pale = new THREE.Color(0xfff6e6).lerp(new THREE.Color(bellyHex), 0.3);
  if (lumOf(pale) < lum) pale = new THREE.Color(0xfff6e6).lerp(f, 0.3); // a dark belly under a light fur: never darken the ring
  return f.lerp(pale, k).getHex();
}
const RING_R = [0, 0.5, 0.82, 1];
const RING_SHAPES = ['open', 'blink', 'happy', 'focus'];
// { open, blink, happy, focus }, each the two discs with the same vertices in the same order: morph targets. They are laid
// on the head's own skin (sqwirlform.js headSkin), once for each style of eye, and a look only colours them.
const RINGS = new Map();
function eyeRingParts(L, hex, style) {
  if (!RINGS.has(style)) RINGS.set(style, laidRings(L, style));
  return Object.fromEntries(Object.entries(RINGS.get(style)).map(([k, two]) => [k, two.map((g, i) => paint(g.clone(), hex[i]))]));
}
function laidRings(L, a) {
  const out = Object.fromEntries(RING_SHAPES.map((k) => [k, []])), T = new THREE.Vector3();
  for (const s of [-1, 1]) {
    const seat = headSkin([s * L.eyeX, L.eyeY, L.eyeZ]), P = new THREE.Vector3(...seat.p), n = new THREE.Vector3(...seat.n);
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize(), across = new THREE.Vector3().crossVectors(up, n).normalize(); // (across, up, n) is right-handed: the disc faces out
    for (const shape of RING_SHAPES) {
      const geo = new THREE.RingGeometry(0, 1, 16, 3), pos = geo.attributes.position, nor = geo.attributes.normal;
      for (let i = 0; i < pos.count; i++) {
        const r0 = Math.hypot(pos.getX(i), pos.getY(i)), r = RING_R[Math.round(r0 * 3)], k = r0 > 1e-6 ? r / r0 : 0, u = pos.getX(i) * k, v = pos.getY(i) * k;
        // the eye's own outline in this shape (its u runs outward from the nose), and the band round it
        const q = eyeShape(a, shape, s * u * a.x, v * a.y, 0), thin = shape === 'open' || shape === 'focus' ? 1 : 0.6;
        T.copy(P).addScaledVector(across, s * q[0] + u * EYE_RING.band * thin).addScaledVector(up, q[1] + v * EYE_RING.band * thin);
        // under the eye the disc hugs the skin (it only shows when the eye closes), so it never clips the rim of the open
        // eye; out in the band it stands its full lift, and clear of a stuffed cheek's skin, which swells by a hair here
        const Q = headSkin([T.x, T.y, T.z]), d = cheekShift(headOut(Q.p), s), lift = (r < 1 ? EYE_RING.liftIn : EYE_RING.lift) + Math.max(0, d[0] * Q.n[0] + d[1] * Q.n[1] + d[2] * Q.n[2]) / HEAD_POP;
        pos.setXYZ(i, Q.p[0] + Q.n[0] * lift, Q.p[1] + Q.n[1] * lift, Q.p[2] + Q.n[2] * lift); nor.setXYZ(i, ...Q.n);
      }
      out[shape].push(geo);
    }
  }
  return out;
}

export const LID = Object.freeze({ widen: 1.12, lift: 0.0075, dome: 0.006 });
const SHUT = new Map();   // laid once for each style of eye
function shutSeat(L, side) {
  const seat = headSkin([side * L.eyeX, L.eyeY, L.eyeZ]), P = new THREE.Vector3(...seat.p), n = new THREE.Vector3(...seat.n), T = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize(), across = new THREE.Vector3().crossVectors(up, n).normalize();
  return (x, y, w) => {   // x outward from the nose, y up, w -1..1: under the skin or standing on it
    T.copy(P).addScaledVector(across, side * x).addScaledVector(up, y);
    const Q = headSkin([T.x, T.y, T.z]), d = cheekShift(headOut(Q.p), side), lift = LID.lift + LID.dome * w + Math.max(0, d[0] * Q.n[0] + d[1] * Q.n[1] + d[2] * Q.n[2]) / HEAD_POP;
    return Q.p.map((c, i) => c + Q.n[i] * lift);
  };
}
export const FOCUS = Object.freeze({ squash: 0.74, centre: 0.1, tilt: 0.14, widen: 1.06 });
// An eye-local vertex (u outward, v up, w forward) moved for an expression. 'open' is identity.
//   blink  squeezed to a thin dark line a little below centre, its ends lifted: a content, closed eye
//   happy  the classic ^ ^ : a thin band bowed UP in the middle
//   focus  narrowed to a band, the upper lid tilted only slightly toward the nose (see FOCUS)
function eyeShape(a, shape, u, v, w) {
  const un = u / a.x;
  if (shape === 'blink' || shape === 'happy') u *= LID.widen;
  if (shape === 'blink') {
    const c = -0.3 * a.y;
    return [u, c + (v - c) * 0.1 + 0.18 * a.y * un * un, w];
  }
  if (shape === 'happy') {
    const c = -0.05 * a.y;
    return [u, c + (v - c) * 0.24 + 0.42 * a.y * (1 - un * un), w];
  }
  if (shape === 'focus') {
    // DETERMINED, NOT GRUMPY (the cuteness pass). It used to cut the top of the eye away on a steep
    // slant falling to the nose (0.62 to -0.22 of the eye's height across it): the angry V of a scowl.
    // Flat lids read no better (a heavy lid is bored or sleepy). A determined child SQUINTS: the eye
    // narrows top and bottom into a wider, shorter oval (FOCUS.squash about a line just below centre),
    // its curves intact so it stays a bright eye, and the top of it tips only a little toward the
    // nose (FOCUS.tilt, the brief's "small brow tilt at most"). The catchlight stays inside.
    const c = -FOCUS.centre * a.y;
    const up = Math.max(0, (v - c) / a.y);
    return [u * FOCUS.widen, c + (v - c) * FOCUS.squash + FOCUS.tilt * a.y * un * up, w];
  }
  return [u, v, w];
}

// ONE mesh with shape alternatives as MORPH TARGETS. `targets` maps a name to a part list built
// from the SAME primitives in the SAME order (only their transforms differ), so vertex i of every
// list is the same point of the same part; the alternatives are stored as relative deltas
// (positions AND normals), and `mesh.morphTargetInfluences[mesh.morphTargetDictionary[name]]`
// blends toward one. This is how the paws curl and spread and the face blinks without a single
// extra mesh or draw call: the shape change happens in the vertex shader of the mesh that is
// already drawn.
// { normals: false } stores position deltas only: half the memory, for shapes whose shading does not
// need to follow them (an eye squashing shut, an ear tipping a little).
// { indexed: true } keeps the parts' own indices (every part must be indexed): the head, whose morph
// targets would otherwise pay for every vertex once per triangle that uses it.
function morphMeshOf(baseParts, targets, mat = actorMaterial, { normals = true, indexed = false } = {}) {
  const merge = (parts) => mergeGeometries(indexed ? parts : parts.map((g) => (g.index ? g.toNonIndexed() : g)));
  const base = merge(baseParts);
  base.morphAttributes.position = [];
  if (normals) base.morphAttributes.normal = [];
  for (const [name, parts] of Object.entries(targets)) {
    const t = merge(parts);
    const bp = base.attributes.position.array, tp = t.attributes.position.array;
    const bn = base.attributes.normal.array, tn = t.attributes.normal.array;
    if (tp.length !== bp.length) throw new Error(`morph target ${name}: ${tp.length / 3} vertices against ${bp.length / 3}`);
    const dp = new Float32Array(bp.length), dn = new Float32Array(bn.length);
    for (let i = 0; i < bp.length; i++) { dp[i] = tp[i] - bp[i]; dn[i] = tn[i] - bn[i]; }
    const pa = new THREE.BufferAttribute(dp, 3); pa.name = name;
    base.morphAttributes.position.push(pa);
    if (normals) { const na = new THREE.BufferAttribute(dn, 3); na.name = name; base.morphAttributes.normal.push(na); }
    t.dispose();
  }
  base.morphTargetsRelative = true;
  const m = new THREE.Mesh(base, mat); // the constructor reads the morph names into morphTargetDictionary
  m.castShadow = true;
  return m;
}

const PAW_FINGERS = [ // x across the knuckles, length, splay sign weight, how much more or less it curls
  { x: -0.036, len: 0.046, fan: -1, curl: 1.12 }, { x: -0.012, len: 0.055, fan: -0.33, curl: 1.0 },
  { x: 0.012, len: 0.053, fan: 0.33, curl: 0.92 }, { x: 0.036, len: 0.044, fan: 1, curl: 1.06 },
];
const PAW_POSES = {
  //       wrist droop (+ = fingers down), the bend at the knuckle and at the fingertip, fan, palm flatten, thumb out
  rest:     { droop: 0.75, bend: [0.55, 1.75], fan: 0.12, flat: 1.0, thumb: 0.0 },
  spread:   { droop: -0.35, bend: [-0.3, 0.12], fan: 0.30, flat: 0.72, thumb: 0.7 },
  grip:     { hold: 0.024, flat: 0.62 },
  gripWide: { hold: 0.038, flat: 0.62 },
  curl:     { droop: 0.45, bend: [0.9, 3.9], fan: 0.0, flat: 0.95, thumb: 0.0 }, // a closed fist with nothing in it
};
// The frame the canonical paw is built in, mapped into the ELBOW group (the hand):
//   canonical +Y = wrist to fingertips, +Z = the back of the hand, X = across the knuckles.
// Y lies along the forearm, the back of the hand toward the sky.
function pawFrame(F) {
  const h = handFrame(F);
  return new THREE.Matrix4().makeBasis(h.x, h.y, h.z);
}
// A bent digit: a tapering tube through `pts` with a rounded end. Every digit of every shape has the same
// rings and sides, so the shapes stay morph targets of one another.
const DIGIT_SIDES = 6, DIGIT_RINGS = 7;
function digit(pts, r0, r1) {
  const pos = [], nor = [], n = pts.length - 1, t = new THREE.Vector3(), u = new THREE.Vector3(1, 0, 0), v = new THREE.Vector3(), rings = [];
  for (let i = 0; i <= n; i++) {
    t.copy(pts[Math.min(n, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
    u.set(1, 0, 0).addScaledVector(t, -t.x).normalize(); v.crossVectors(t, u);
    const r = (r0 + (r1 - r0) * (i / n)) * (i === n ? 0.68 : 1); // the last ring drawn in: a round fingertip
    rings.push(Array.from({ length: DIGIT_SIDES }, (_, k) => { const a = k / DIGIT_SIDES * Math.PI * 2, d = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a)); return { p: pts[i].clone().addScaledVector(d, r), n: i === n ? d.addScaledVector(t, 0.6).normalize() : d }; }));
  }
  const end = { p: pts[n].clone().addScaledVector(t, r1 * 0.5), n: t.clone() }, tri = (...q) => { for (const c of q) { pos.push(c.p.x, c.p.y, c.p.z); nor.push(c.n.x, c.n.y, c.n.z); } }; // (round, not faceted: the ring's own normals)
  for (let i = 0; i < n; i++) for (let k = 0; k < DIGIT_SIDES; k++) { const j = (k + 1) % DIGIT_SIDES, A = rings[i], B = rings[i + 1]; tri(A[k], A[j], B[k]); tri(A[j], B[j], B[k]); }
  for (let k = 0; k < DIGIT_SIDES; k++) tri(rings[n][k], rings[n][(k + 1) % DIGIT_SIDES], end);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return { geo: g, tip: pts[n].clone(), dir: t.clone() };
}
function pawParts(side, F, poseName, cols) {
  const P = PAW_POSES[poseName], hold = P.hold;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // the whole hand pivots at the wrist (canonical origin is the paw centre; the wrist is 0.035 behind it)
  const toHand = new THREE.Matrix4().makeTranslation(0, -0.035, 0).multiply(new THREE.Matrix4().makeRotationX(-(P.droop || 0)))
    .multiply(new THREE.Matrix4().makeTranslation(0, 0.035, 0));
  const place = new THREE.Matrix4().makeTranslation(F.x, F.y, F.z).multiply(pawFrame(F)).multiply(toHand);
  const out = [];
  // palm: a compact pad, flattened back-to-front; round a handle it lies against the handle's near side
  const palm = new THREE.SphereGeometry(1, 7, 5);
  palm.scale(0.054, hold ? 0.052 : 0.044, 0.031 * P.flat);
  palm.translate(0, hold ? 0.017 : -0.004, hold ? HAND_HOLD.z + hold + 0.031 * P.flat - 0.003 : 0.004);
  out.push(paint(palm.applyMatrix4(place), cols.paw));
  // `arc`: round the handle's middle, from the back of the hand (0) over the front (90) to the palm side (270)
  const arc = (x, x1, a0, a1, rho, n) => Array.from({ length: n + 1 }, (_, i) => { const k = i / n, a = (a0 + (a1 - a0) * k) * Math.PI / 180, R = rho + 0.006 * k * k; return V(x + (x1 - x) * k, HAND_HOLD.y + Math.sin(a) * R, HAND_HOLD.z + Math.cos(a) * R); });
  // THE THUMB: a stub on the inner side. At rest it lies along the palm; on a handle it closes over the
  // front from below, against the fingers coming down from above.
  const tx = side * 0.044;
  const thumb = digit(hold ? arc(side * 0.036, side * 0.047, 325, 238, hold + 0.015, DIGIT_RINGS)
    : Array.from({ length: DIGIT_RINGS + 1 }, (_, i) => { const k = i / DIGIT_RINGS; return V(tx + side * 0.024 * P.thumb * k, -0.018 + 0.03 * k, -0.013 - 0.008 * k * (1 - P.thumb)); }), 0.0135, 0.0115);
  out.push(paint(thumb.geo.applyMatrix4(place), cols.paw));
  for (const f of PAW_FINGERS) {
    let pts;
    if (hold) pts = arc(f.x * 0.98, f.x * 0.86 + 0.004, -14, -14 + (hold > 0.03 ? 215 : 245) * (f.len / 0.055) ** 0.8, hold + 0.014, DIGIT_RINGS);
    else {
      // root at the palm's front edge; each segment bends a little further toward the palm (-Z) than the last
      const q = V(f.x * (1 + 0.25 * (P.fan - 0.07)), 0.024, 0.006), az = -f.fan * P.fan; pts = [q.clone()];
      for (let i = 0; i < DIGIT_RINGS; i++) { const a = (P.bend[0] + (P.bend[1] - P.bend[0]) * ((i + 0.5) / DIGIT_RINGS)) * f.curl, d = f.len / DIGIT_RINGS; q.add(V(-Math.sin(az) * Math.cos(a) * d, Math.cos(az) * Math.cos(a) * d, -Math.sin(a) * d)); pts.push(q.clone()); }
    }
    const finger = digit(pts, hold ? 0.0152 : 0.0132, hold ? 0.0118 : 0.0108);
    out.push(paint(finger.geo.applyMatrix4(place), cols.finger));
    // the claw: a dark hook off the fingertip, curving a further 0.6 toward the palm (round a handle it lies along the finger, not in the wood)
    const claw = new THREE.ConeGeometry(0.0078, 0.022, 4, 1, true); // open base: it sits in the fingertip
    claw.translate(0, 0.012, 0);
    const d = finger.dir.clone().applyAxisAngle(V(1, 0, 0), hold ? 0.12 : -0.6);
    claw.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d)).translate(finger.tip.x, finger.tip.y, finger.tip.z);
    out.push(paint(claw.applyMatrix4(place), cols.claw));
  }
  return out;
}
function makePaw(side, F, cols) {
  const paw = morphMeshOf(pawParts(side, F, 'rest', cols), {
    spread: pawParts(side, F, 'spread', cols), grip: pawParts(side, F, 'grip', cols), gripWide: pawParts(side, F, 'gripWide', cols), curl: pawParts(side, F, 'curl', cols),
  });
  paw.userData.isPaw = true;
  // THE PAW'S POINT: where the hand is, in the elbow group's frame (the same point the grip anchor
  // puts a held weapon's origin on). The mesh's own bounding box is NOT that point any more, a
  // hand is not symmetric about its centre, so anything that asks "where is the paw" reads this.
  paw.userData.anchor = F.clone();
  return paw;
}

function meshOf(parts, mat = actorMaterial) {
  // mergeGeometries() returns null when some parts are indexed and others are
  // not — e.g. an Icosahedron pinecone (non-indexed) merged with a Cylinder
  // handle (indexed). That null then crashes the whole avatar render (the
  // pinecone weapons did exactly this). Normalise everything to non-indexed
  // first so every actor/weapon mesh merges cleanly.
  const norm = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const m = new THREE.Mesh(mergeGeometries(norm), mat);
  m.castShadow = true;
  return m;
}

// THE TAIL is a brush of long lying fur on a line the six styles each have of their own (shared/sqwirlform.js TAIL_LINES,
// sculpt.js tailGeo). A pose bends that line, and every bend is a morph target of the one mesh.
const TAU = Math.PI * 2;
const smoothstep = (u) => u * u * (3 - 2 * u);

export const TAIL_TUCK = Object.freeze({
  at: { 0: 0.62, 1: 0.6, 2: 0.62, 3: 0.55, 4: 0.6, 5: 0.7 },
  tip: { 0: 2.5, 1: 2.4, 2: 2.6, 3: 1.6, 4: 1.7, 5: 5.4 },
});
export function tailTuckAngle(style, t) {
  const at = TAIL_TUCK.at[style] ?? TAIL_TUCK.at[0];
  if (t <= at) return tailAngle(style, t);
  const h = tailAngle(style, at), k = smoothstep((t - at) / (1 - at));
  return h + (TAIL_TUCK.tip[style] - h) * k;
}
export const TAIL_STREAM = Object.freeze({ root: 0.95, arch: 1.15, archFluffy: 2.3, rootFluffy: 0.55, ease: 2.2, easeFluffy: 1.5, sleekFluffy: 0.25, settle: 0.25 });
export function tailStreamAngle(style, t) {
  const a0 = tailAngle(style, 0), T = TAIL_STREAM;
  return a0 + ((style === 3 ? T.rootFluffy : T.root) - a0) * smoothstep(Math.min(1, t / T.settle)) + (style === 3 ? T.archFluffy : T.arch) * Math.pow(t, style === 3 ? T.easeFluffy : T.ease);
}
// How far the tail's tip moves from its own line to another shape (tail-local y, z; the S by default): the charm rides it.
export function tailTipShift(style, bend = (t) => tailTuckAngle(style, t)) {
  const j = tailTip(style, (t) => tailAngle(style, t)), k = tailTip(style, bend);
  return { y: k[0] - j[0], z: k[1] - j[1] };
}

export { NECK, HEAD_POP };
const IN = new THREE.Matrix4().makeTranslation(NECK.x, NECK.y, NECK.z).multiply(new THREE.Matrix4().makeScale(1 / HEAD_POP, 1 / HEAD_POP, 1 / HEAD_POP)).multiply(new THREE.Matrix4().makeTranslation(-NECK.x, -NECK.y, -NECK.z)); // the drawn body -> the head's written frame
export function createSquirrel(look = {}) {
  const furColor = FUR_COLORS[(look.fur ?? 2) % FUR_COLORS.length];
  const belly = BELLY_COLORS[(look.belly ?? 0) % BELLY_COLORS.length];
  const fur = new THREE.Color(furColor);
  const darkFur = fur.clone().multiplyScalar(0.72).getHex();

  // Clamp defensively (a peer's look rides the wire) and default absent → chonk's midpoint, the resting
  // cheeks (shared/cheekcargo.js CHEEK_REST: every NPC's face, "leaner at rest").
  const slider = (v, dflt = 5) => { const n = +v; return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : dflt; };
  const chonk = slider(look.chonk);
  const cheeks = slider(look.cheeks, CHEEK_REST);
  // THE TREE FORM (the tree-look lane): a lean face at every cargo level (pouch weight 0) and, at the top
  // level, an acorn in the teeth (shared/cheekcargo.js carriesAcorn). The server sets look.form; nothing
  // else does.
  const tree = isTreeForm(look);
  // Proportion factors + fixed-feature layout live in shared/facegeom.js so the render
  // and the geometry test share one source of truth (see that file for the ride-the-
  // surface rationale: fixed offsets scaled by chonk/cheeks were swallowing the eyes).
  const { bodyW, bodyH, cheekX, cheekZ, headS } = proportions(chonk, cheeks);
  const L = faceLayout({ cheekX, cheekZ, bodyW, bodyH });
  const c = coat(furColor, belly), patch = look.patch === 1 || look.patch === 2 ? look.patch : 0, earStyle = look.ears ?? 1, tufts = !!tuftsOf({ ears: earStyle, tufts: look.tufts });

  const trunk = meshOf([trunkGeo(c, bodyW)]);
  trunk.userData.isTrunk = true;
  furCoat(trunk, (x, y, z) => [x, y, z + 0.06, 1]);
  // THE CHEEK POUCHES (the cheeks lane) are not a part but the head's own skin, swollen: a MORPH TARGET a side. Weight 0 is
  // the lean head, 1 a stuffed pouch; `cheeks` sets the weight (face.js cheekWeight), and a later cheeks-only look change
  // EASES it (face.js setCheeks / restyleCheeks below) instead of rebuilding the sqwirl.
  // THE EYES are the eleven colours and six shapes of eyeParts, in the FACE mesh with their rings, the ears, the mouth and whiskers.
  const toHead = headFrame(), H3 = headGeos(c, patch, bodyW), nose = noseGeo(), eyes = eyesOf(look, fur.clone().multiplyScalar(0.8).getHex());
  const headIn3 = (g) => [g, nose.clone()].map((q) => q.applyMatrix4(IN).applyMatrix4(toHead));
  const headParts = headIn3(H3.lean), cheekTargets = { cheekL: headIn3(H3.cheekL), cheekR: headIn3(H3.cheekR) };
  const rings = eyeRingParts(L, [1, 2].map((s) => (patch === s ? belly : eyeRingColor(furColor, belly))), eyes.E);
  // INDEXED (the cheeks lane): a morph target stores a delta for every vertex of its mesh, and the
  // merged-triangle soup this used to be repeated each skull vertex ~4.5 times. Indexed, the two pouch
  // targets cost about what the old face-mesh puff did, for the whole head (see the lane's numbers).
  const headMesh = morphMeshOf(headParts, cheekTargets, actorMaterial, { indexed: true });
  headMesh.userData.isHead = true;
  {
    // hair runs back from the nose to the nape; the nose, the muzzle and the skin round an eye are bare
    const n = H3.lean.attributes.position.count;
    furCoat(headMesh, (x, y, z, i) => (i >= n || z + NECK.z > L.eyeZ + 0.05 || Math.hypot(Math.abs(x) - L.eyeX, y + NECK.y - L.eyeY, z + NECK.z - L.eyeZ) < 0.107 ? null : [x, z + NECK.z - L.head.cz, y + NECK.y - L.head.cy, 1]));
  }
  const fill = tree ? 0 : cheekWeight(cheeks);
  headMesh.morphTargetInfluences[headMesh.morphTargetDictionary.cheekL] = fill;
  headMesh.morphTargetInfluences[headMesh.morphTargetDictionary.cheekR] = fill;
  // THE FACE MESH (sqwirl body lane, step 5): the eyes, their catchlights and the ears, on the head
  // pivot beside the skull, carrying the living face's shapes as MORPH TARGETS: blink, happy (^ ^),
  // focus (a determined brow), earL / earR (swept back; a negative weight tips it forward) and
  // glance (both eyes shifted toward +x; negative toward -x). face.js drives the weights. They are
  // their own small mesh rather than targets on the skull because a morph target stores a delta
  // for EVERY vertex of its mesh: on the whole head that was ~0.45 MB of zeros per sqwirl, on these
  // few parts it is a fraction of that, for one extra draw call. Position deltas only: a squashed
  // eye and a tipped ear shade well enough on their rest normals, and it halves the memory.
  // A TREE SQUIRREL'S FACE also carries the acorn in its teeth (heldAcornParts): one more morph target,
  // `acorn`, on this same mesh, so it turns and bobs with the head and adds no draw call. Weight 1 at the
  // top cargo level; face.js eases it in with a little pick-up nod and out again.
  const FP = { L, eyes, rings, cheekX, cheekZ, brow: 0.2126 * fur.r + 0.7152 * fur.g + 0.0722 * fur.b < 0.09 ? lerpHex(furColor, belly, 0.75) : 0x2a1a14,   // (a pale brow on a dark coat)
     earStyle, tufts, coat: c, acorn: tree };
  const faceList = (v) => faceParts(FP, v).map((g) => g.applyMatrix4(toHead));
  const faceMesh = morphMeshOf(faceList({}), {
    blink: faceList({ eyes: 'blink' }), happy: faceList({ eyes: 'happy' }), focus: faceList({ eyes: 'focus' }),
    earL: faceList({ earL: 1 }), earR: faceList({ earR: 1 }), glance: faceList({ glance: 1 }), talk: faceList({ mouth: 'happy' }),   // (talk: the mouth alone, open)
    ...(tree ? { acorn: faceList({ acorn: true }) } : {}),
  }, actorMaterialDS, { normals: false });
  faceMesh.userData.isFace = true;
  const count = (parts) => parts.reduce((n, g) => n + g.index.count, 0), eyeVerts = count(eyeParts(L, eyes)), ringVerts = count(rings.open);   // the eyes come first and stay bare
  // (the ring is fur: its hair runs the way the head's does)
  furCoat(faceMesh, (x, y, z, i) => (i < eyeVerts ? null : i < eyeVerts + ringVerts ? [x, z + NECK.z - 0.14, y + NECK.y - 0.86, 1] : [0, 0, 0, 0]));
  { const ear = earGeo(earStyle, c, 0, 0, tufts), from = eyeVerts + ringVerts; if (ear) { faceMesh.userData.ears = [from, from + (ear.index || ear.attributes.position).count]; const w = faceMesh.geometry.attributes.aFur; for (let i = from; i < faceMesh.userData.ears[1]; i++) w.setW(i, 0.5); } }   // (which of it is ears: a helmet with ears of its own puts them away)
  if (tree) faceMesh.morphTargetInfluences[faceMesh.morphTargetDictionary.acorn] = carriesAcorn(cheeks) ? 1 : 0;
  const head = new THREE.Group();
  head.position.set(NECK.x, NECK.y, NECK.z);
  // THE HEAD GROWS WITH CHONK past the midpoint (shared/facegeom.js proportions headS, the cuteness
  // pass): about the neck, so a chonky sqwirl's head stays in proportion with its body and whatever
  // it wears on its head grows with it. Nothing else writes head.scale (face.js owns the rotation,
  // followTrunk the position).
  head.scale.setScalar(headS * HEAD_POP);
  head.userData.isHeadPivot = true;
  head.add(headMesh, faceMesh);
  const body = new THREE.Group();
  body.add(trunk, head);

  // tail: 0 classic, 1 bushy, 2 skinny, 3 fluffy, 4 plume, 5 curved. Out-of-range values fall back
  // to classic (matches the server clamp in sanitizeLook/sanitizeCustomNpc) so an older client
  // degrades gracefully — no PROTO bump, appearance stays pure data. See buildTail below.
  const tailStyle = look.tail ?? 0;
  // THE TUCK (the gallop lane, TAIL_TUCK above): the S-curl a stopped sqwirl settles its tail into, a
  // morph target of the one tail mesh (main.js eases its weight; raycasts and getVertexPosition read
  // the morphed shape the way three.js draws it; motion.js's floor supports are the J's, which the S
  // matches everywhere below its hook). The tip's travel is stamped for the tail charm, which hangs
  // off the tip and has to ride the curl with it.
  const tuckStyle = TAIL_LINES[tailStyle] ? tailStyle : 0;
  // (THE STREAM, TAIL_STREAM above, is the other target: the tail's shape in the Shift gallop.)
  const streamBend = (t) => tailStreamAngle(tuckStyle, t);
  // ('broad' is the tail as it is; the mesh itself is drawn in from side to side, for a nap and behind a guard, where it
  // wraps round the head: armpose.js applyTailShape eases it by tail.userData.slim.)
  const tailOf = (bend, slim = 1, sleek = 0) => [tailGeo(tuckStyle, c, bend, slim, sleek)];
  const tail = morphMeshOf(tailOf(null), { tuck: tailOf((t) => tailTuckAngle(tuckStyle, t)), stream: tailOf(streamBend, 1, tuckStyle === 3 ? TAIL_STREAM.sleekFluffy : 0), wrap: tailOf((t) => tailWrapAngle(tuckStyle, t)), broad: tailOf(null, 0) }, actorMaterialDS, { indexed: true });
  tail.morphTargetInfluences.fill(0);
  tail.morphTargetInfluences[tail.morphTargetDictionary.broad] = 1;
  {
    const len = TAIL_CURVES[tuckStyle].len, uv = tail.geometry.attributes.uv;
    furCoat(tail, (x, y, z, i) => { const t = uv.getY(i), A = uv.getX(i) * TAU; return [Math.sin(A) * 0.2, -t * len, Math.cos(A) * 0.2, 0.5]; });
  }
  { const q = tail.geometry.attributes.position; let w = 0; for (let i = 0; i < q.count; i++) w = Math.max(w, Math.abs(q.getX(i))); tail.userData.lie = w * 0.9; }   // how high it lies on the floor (restpose.js)
  tail.userData.style = tuckStyle;
  tail.userData.tip = tailTip(tuckStyle, (t) => tailAngle(tuckStyle, t));
  tail.userData.tuckTip = tailTipShift(tuckStyle);
  tail.userData.streamTip = tailTipShift(tuckStyle, streamBend);
  tail.userData.lift = tuckStyle === 3 ? 0.032 : 0;   // (the fluffiest one lies that much higher in a nap)
  tail.userData.wrapTip = tailTipShift(tuckStyle, (t) => tailWrapAngle(tuckStyle, t));
  // X-15: the pivot RIDES bodyW past the midpoint, because the rump it is planted in does — a
  // fixed pivot let a chonky torso grow back over its own tail root and the fur erupted through
  // the back. Derivation, the fitted constant and what it was fitted to: shared/facegeom.js.
  // Same per-body idiom as the arm rig's `side * PAW_X * bodyW` a few lines below.
  const tailPivot = tailRest(chonk);
  tail.position.set(tailPivot.x, tailPivot.y, tailPivot.z);

  // ---- ARM RIG -----------------------------------------------------------
  // One arm is ONE LIMB: a shoulder-pivoted group holding the upper arm, and inside it an
  // elbow-pivoted group holding the forearm and the paw. animateSquirrel rotates the shoulder
  // (rotation.x forward/up, rotation.z out to the side) and flexes the elbow on rotation.x only
  // (positive extends, negative curls). armpose.js owns the locomotion and traversal poses, grip.js
  // the swing and the guard, restpose.js the naps. Every child is TAGGED (`userData.isUpperArm` /
  // `isElbow` / `isForearm` / `isPaw` / `isHeld`) because positional indexing does not survive a
  // second child. Tags, never indices. The pivot and segment offsets are grip.js's SHOULDER /
  // ELBOW / PAW, imported (one source; grip.js imports nothing, so it stays the side that owns them).
  //
  // WHY IT WAS REBUILT (sqwirl body lane; the owner: the arms "feel strapped on vs part of a
  // cohesive whole sqwirl"; audit 2.1-2.8). The old limb was a fur ball on the torso's surface with
  // a tube hanging off it: the pivot sat at 94-97% of the way to the surface, so 41-45% of the ball
  // stood proud of the fur at a 70-74 degree crease, and the ball carried its own highlight and
  // terminator (7x5 segments against the torso's 12x10). It was the only appendage in the rig whose
  // root you could see. The hips are buried inside a haunch and the tail roots inside the rump; the
  // arm now grows out of the body the same way:
  //   · THE PIVOT IS BURIED, at normalised radius ~0.8 in the torso at every chonk (0.79 / 0.80 /
  //     0.82), so the upper arm's root turns inside the body instead of on its skin.
  //   · A SHOULDER MASS, part of the TRUNK mesh (see shoulderMass below): a broad, low fur swell over
  //     the buried pivot, the deltoid of a real forelimb, which the upper arm emerges from in every
  //     pose. Its normals are carried over from the torso's own surface, so it shades AS the torso:
  //     no terminator, no highlight of its own, no shading line where it meets the fur.
  //   · THE LIMB TAPERS, thick at the shoulder (0.084) through the elbow (0.064) to a slim wrist
  //     (0.043), so it reads at the game camera as a limb growing out of the body, not a peg.
  //   · COLOUR RUNS DOWN THE LIMB: exactly the torso's fur at the shoulder, darkening a little toward
  //     the wrist and into the paw, the way the hind limb darkens into its foot. The join is fur on
  //     fur; the dark is at the extremity, where a paw is.
  //
  // REST (shoulder and elbow rotation 0): the upper arm down and a touch forward along the flank from
  // the high, buried shoulder, the elbow tucked against the side, the forearm reaching forward and in
  // so the curled paws are held up in front of the belly (body-local (0.175, 0.39, 0.388) at bodyW
  // 1), where the old rest let them hang low (0.24, 0.27, 0.35). grip.js says why not higher.
  //
  // PIVOTS. The shoulder x and z ride bodyW so a chonky torso carries its arms outward and forward
  // with it; y does not (the torso grows outward with chonk, not taller). Elbow and paw offsets are
  // limb lengths, not torso positions, so they do not.
  //
  // ARM WEAPONS: the held weapon is parented into the ELBOW group (the hand), beside the paw, so it
  // rides the shoulder AND the elbow; grip.js makeGrip's anchor is the paw's offset from the elbow.
  const { upper: UPPER_R, elbow: ELBOW_R, wrist: WRIST_R } = ARM_RADII;
  const limbHex = c.base.clone().lerp(c.limb, 0.9).getHex(), limbTone = (t) => lerpHex(limbHex, darkFur, t);
  // the paw darkens into the extremity like the hind foot; the claws are near-black so they read
  // against the fur AND the cream chest they are held in front of
  const pawCols = { paw: limbTone(0.62), finger: limbTone(0.85), claw: lerpHex(darkFur, 0x0c0806, 0.85) };
  const makeArm = (side) => {
    const g = new THREE.Group();
    g.position.set(side * SHOULDER.x * bodyW, SHOULDER.y, SHOULDER.z * bodyW);
    const eo = elbowOffset(side, bodyW);
    const U = new THREE.Vector3(eo.x, eo.y, eo.z);
    const F = new THREE.Vector3(side * PAW.x, PAW.y, PAW.z);
    // The upper arm's root is left open: it sits deep inside the trunk's shoulder mass, which
    // covers it in every pose (a 0.084 disc around a pivot the mass encloses by at least 0.1).
    const upper = meshOf([limbSegment(new THREE.Vector3(0, 0, 0), U, UPPER_R, ELBOW_R, limbTone(0), limbTone(0.2))]);
    furLimb(upper, U, 0.6);
    upper.userData.isUpperArm = true;
    const elbow = new THREE.Group();
    elbow.position.copy(U);
    elbow.userData.isElbow = true;
    const fore = meshOf([
      part(new THREE.SphereGeometry(ELBOW_R, 12, 9), limbTone(0.2), 0, 0, 0),
      limbSegment(new THREE.Vector3(0, 0, 0), F, ELBOW_R, WRIST_R, limbTone(0.2), limbTone(0.45)),
      // the wrist, closing the forearm: the paw pivots here and would otherwise open the tube's end
      part(new THREE.SphereGeometry(WRIST_R, 10, 7), limbTone(0.45), F.x, F.y, F.z),
    ]);
    furLimb(fore, F, 0.45);
    fore.userData.isForearm = true;
    const paw = makePaw(side, F, pawCols);
    elbow.add(fore, paw);
    g.add(upper, elbow);
    g.userData.armSide = side;
    return { arm: g, elbow, paw };
  };
  const { arm: armL, elbow: elbowL, paw: pawL } = makeArm(-1);
  const { arm: armR, elbow: elbowR, paw: pawR } = makeArm(1);
  // THE REST CARRIAGE (armpose.js REST_CURL, the cuteness pass): built with the elbows folded to the
  // chest, the way the idle holds them, so a sqwirl nobody animates (the creator's preview, a
  // portrait) rests with its paws curled up at the chest too. animateSquirrel resets the elbows to the
  // pose base (0) every frame and only the idle folds them back.
  elbowL.rotation.x = REST_CURL; elbowR.rotation.x = REST_CURL;

  // ---- HIND LEG RIG ------------------------------------------------------
  // The folded thigh, a third of the side view, with the shank and the long foot under it, as one piece turning at the hip.
  // The thigh is near enough round about that hip that it can swing without opening a gap at the flank.
  const makeLeg = (side) => {
    const g = new THREE.Group(), h = hipAt(bodyW);
    g.position.set(side * h[0], h[1], h[2]);
    const leg = meshOf([legGeo(c, bodyW, side)]);
    furCoat(leg, (x, y, z) => (y + h[1] < 0.1 ? null : [x, y, z, 0.8]));
    leg.userData.isHindLeg = true;
    g.add(leg);
    g.userData.legSide = side;
    return g;
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  const gear = new THREE.Group(); // filled by applyGear
  const group = new THREE.Group();
  group.add(body);
  // on the GROUP, not the body: it stays on the ground under the sqwirl whatever the pose does
  const contact = contactShadow(bodyW);
  group.add(contact);
  // tail AND the limbs ride the body (the root pose), so every body animation (idle bob, attack
  // lunge, lean, bank) carries them with it and the arms stay welded to the shoulders through any
  // pose. `gear` rides the TRUNK: the vest and the strapped weapon are worn on the torso, so they
  // squash with it (exactly what they did when the torso and the body were one node).
  body.add(tail, armL, armR, legL, legR);
  trunk.add(gear);
  // followTrunk (face.js) re-seats each attach point on the trunk's current scale every frame; these
  // are the rest points it scales. Stamped once here so the per-frame work is a multiply, not a
  // recompute, and so a rig built without them (an old entity) simply is not followed.
  for (const g of [head, armL, armR, legL, legR]) g.userData.rest = g.position.clone();
  // bodyW/headW travel with the entity so applyGear can flex worn armor to match
  // (a chonky torso needs a wider vest; a puffy face a wider hat) — see applyGear.
  // X-15: tailPivot travels with the entity too — main.js resets the tail pivot EVERY frame, so it
  // needs this squirrel's own value there without recomputing it per entity per frame.
  // elbowL/elbowR are the hands (forearm + paw + held weapon): main.js flexes them per pose and
  // applyGear parents the weapon into elbowR.
  // `form` (the tree-look lane): 'tree' or 'ground', what face.js reads to drive the acorn instead of the pouch
  const ent = { group, body, trunk, head, headMesh, faceMesh, contactShadow: contact, tail, gear, armL, armR, elbowL, elbowR, pawL, pawR, legL, legR, bodyW, headW: cheekX, headS, tailRest: tailPivot, form: tree ? TREE_FORM : 'ground' };
  // The paw-pose request, on the entity as well as exported from face.js, so a caller that cannot
  // import face.js (the motion lane codes against this contract from its own branch) can test for it
  // with `entity.setPawPose?.(...)`. Takes the module signature (entity first) or the method one.
  ent.setPawPose = (...a) => (a[0] === ent ? setPawPose(...a) : setPawPose(ent, ...a));
  // THE PATAGIUM (patagium.js): the gliding membrane, grown INTO the trunk's own mesh (the glider-body
  // lane: "part of the squirrel body"), rooted on its flank, fur above and the belly below; outside the
  // trunk's draw range, so free, until a glide opens it.
  createPatagium(ent, { fur: furColor, belly, dark: darkFur });
  return ent;
}

// A LOOK EVENT THAT ONLY MOVES THE POUCHES (the cheeks lane). Cargo cheeks (shared/cheekcargo.js) change
// a few times a session and arrive as a look event like any cosmetic change, which every client used to
// answer by rebuilding the whole sqwirl (every mesh, gear, name tag). The pouch is a morph weight on the
// head now, so when nothing but `cheeks` changed, net.js asks this first: it hands the new fill to the
// face layer (face.js setCheeks), which eases it with a chew on the mesh already drawn, and returns
// true: no rebuild. Anything else (another field changed, a rig without the pouch morph) returns false
// and the caller rebuilds exactly as before.
export function restyleCheeks(entity, prevLook, nextLook) {
  if (!cheeksOnlyChange(prevLook, nextLook)) return false;
  return setCheeks(entity, nextLook.cheeks);
}

// The forelimb's taper: thick where it leaves the shoulder mass, slim at the wrist (ARM RIG).
export const ARM_RADII = Object.freeze({ upper: 0.094, elbow: 0.066, wrist: 0.043 });

// The rest carriage of the head is sculpted in now; a pose turns it from there.
export const HEAD_TILT = 0;
// body space (as authored) -> the head group's frame, with the carriage
function headFrame() {
  return new THREE.Matrix4().makeRotationX(HEAD_TILT).multiply(new THREE.Matrix4().makeTranslation(-NECK.x, -NECK.y, -NECK.z));
}
// Something worn on the head (hat, cowl, monocle), authored at a BODY-space spot on the rest head,
// moved into the head group's frame with the head's own carriage. One helper so every wearable
// agrees with the head mesh.
function placeOnHead(mesh, x, y, z) {
  mesh.position.set(...HAT_FIT.at([x, y, z])).applyMatrix4(headFrame());   // (cut for the skull of before: shared/sqwirlform.js puts it on this one)
  mesh.scale.multiply(new THREE.Vector3(...HAT_FIT.scale));
  mesh.rotation.x += HEAD_TILT;
}

// ---------------------------------------------------------------------------
// Visible equipment. eq = { w: [base, rarity], h: [...], b: [...], c: [...] }
// ---------------------------------------------------------------------------
// CX-ART-4 — charm base → silhouette family. Keyed on the charm's ARCHETYPE (so a custom charm can
// opt into a family exactly the way custom weapons/armour opt into a built-in silhouette), and any
// base not listed falls to 'gem', the original octahedron. Adding a charm to the game therefore
// still renders something correct on day one; picking a family is an upgrade, not a prerequisite.
// `dawnstone` is left on 'gem' deliberately — it IS a stone, and its dawn-hue seed is its identity.
const CHARM_SHAPES = {
  tuftCharm: 'feather', stormfeather: 'feather',
  watchereye: 'eye', // ACT IV: Graveclaw's Shroud's charm IS the set's motif, the open watching eye
  sapCharm: 'drop',
  berryCharm: 'cluster', bauble: 'cluster',
  heartOfOak: 'heart', heartrootCharm: 'heart',
  lunarCharm: 'crescent',
  wandererCharm: 'ring',
  // BGS-ART: the three new set charms. Each is its SET's motif rather than its tier's family — a
  // Toadstone is a bog pebble, a Thistle Charm is a thistle, a Brood Charm is an egg sac — because
  // the charm is the only piece a player sees from behind, and it is the set's signature there.
  toadstone: 'pebble', thistlecharm: 'thistle', broodcharm: 'eggsac',
};

const SET_PALETTE = {
  wallow:      { main: 0x6b5433, dark: 0x3f3120, light: 0x7f9c46, trim: 0xd6cba6, accent: 0x9ed155 },
  brambleward: { main: 0x2f4f2a, dark: 0x1c331a, light: 0x4d7a38, trim: 0x9a8a5a, accent: 0xd8cea0 },
  broodsilk:   { main: 0xdcd8cc, dark: 0x9c9686, light: 0xf4f2ea, trim: 0xb8b2a2, accent: 0x14121a },
  oakheart:    { main: 0x7a5a30, dark: 0x5a3e1e, light: 0x9a7440, trim: 0x8a6a38, accent: 0x6a9a3a },
  moonscale:   { main: 0x9ab8d8, dark: 0x6a86a8, light: 0xd0e8ff, trim: 0xc0dcf4, accent: 0xe8f4ff },
  heartroot:   { main: 0x2c2318, dark: 0x15100a, light: 0x453724, trim: 0x362a1a, accent: 0xe0472c },
  stormcrown:  { main: 0xc8a03c, dark: 0x8a6a22, light: 0xf0d878, trim: 0x40608c, accent: 0x86b8e8 },
  // ACT IV — GRAVECLAW'S SHROUD, the T7 apex. Ash and bone under one cold spore-blue, which is the
  // SAME accent every Shade enemy carries in its eyes (public/js/enemyvisuals.js): wearing the
  // Shroud is wearing the thing that was watching. Deliberately NOT more gold: the Regalia one act
  // below owns gold, and the new apex has to read as a different outfit at 40 px rather than as
  // Stormcrown's in a deeper tint, which is exactly the mistake BGS-ART caught when the Regalia
  // itself shipped as a Moonpiercer recolour.
  graveclaw:   { main: 0x3a3630, dark: 0x1f1d1a, light: 0xcfc7b4, trim: 0x6a655c, accent: 0x7fd4e0 },
  shade:       { main: 0x3b3160, dark: 0x1c1730, light: 0xa9d8f5, trim: 0x5a4a8c, accent: 0xc79bff },
};

// The palette a piece paints from. `setOf` (shared/sets.js) is the authority; `fallback` is the set
// the SILHOUETTE below was authored for, which is what a CUSTOM item reusing that archetype should
// look like — a player-made "Bogtooth" is a Wallow weapon even though it is in no set table.
const palOf = (base, fallback) => SET_PALETTE[setOf(base)] || SET_PALETTE[fallback];

// Aim a +Y-built primitive (box / cone / cylinder) down a direction, for radial things — a mace's
// ring of thorns, a shoulder's fan of feathers. This is the SAME inversion enemyvisuals.js `limb()`
// solves and documents (see its header for the derivation of rx = asin(d.z), rz = atan2(-d.x, d.y)).
//
// WHY NOT ONE OF THE TWO NEIGHBOURS. `limb()` returns a recipe DESCRIPTOR for the data-driven enemy
// path, not a transform. `aimed()` (above, ~:244) bakes the rotation straight into the geometry via
// a quaternion — which is strictly more capable for direction, and strictly less for everything
// else: it takes no per-part non-uniform scale, and half the accent shapes here ARE a squash (the
// feather is a cone flattened to 0.30 in z, the wart an ellipsoid, the heart-vein a slit). What the
// accents need is part()'s own euler triple so the one call carries rotation AND scale. Three lines
// for that, rather than a second call path that re-enters part() to do the squash.
function aim(dx, dy, dz) {
  const L = Math.hypot(dx, dy, dz) || 1e-6;
  return [Math.asin(Math.max(-1, Math.min(1, dz / L))), 0, Math.atan2(-dx / L, dy / L)];
}

const NO_ROT = [0, 0, 0];
// ONE ACCENT SHAPE PER SET, repeated on the weapon, the head and the body. This is the thing that
// makes four separately-shaped pieces read as one outfit at showcase size, and — because `accent`
// is the palette's loudest colour — the thing that still says WHICH outfit at 40 px, where the
// silhouettes of two brown T1 pieces are three pixels apart.
//
// The CHARM deliberately does not get the accent shape: it hangs off the TAIL TIP inside the 0.09
// envelope CX-ART-4 pinned, and that tip whips through every animateSquirrel pose — a stud or a
// thorn welded on there is a clipping bug, not a motif. The charm carries the accent COLOUR instead
// (see setCharmColors below), which is the same signal in the one place a shape cannot go.
const SET_ACCENT = {
  wallow:      (T, P, x, y, z, s, r = NO_ROT) => [ // a WART
    part(new THREE.SphereGeometry(0.05 * s, 6, 5), T(P.accent), x, y, z, r[0], r[1], r[2], 1, 0.85, 1)],
  brambleward: (T, P, x, y, z, s, r = NO_ROT) => [ // a THORN
    part(new THREE.ConeGeometry(0.026 * s, 0.13 * s, 4), T(P.accent), x, y, z, r[0], r[1], r[2])],
  broodsilk:   (T, P, x, y, z, s, r = NO_ROT) => [ // an EYE PAIR (four pairs make the Broodmask)
    part(new THREE.SphereGeometry(0.026 * s, 5, 4), T(P.accent), x - 0.036 * s, y, z, r[0], r[1], r[2]),
    part(new THREE.SphereGeometry(0.026 * s, 5, 4), T(P.accent), x + 0.036 * s, y, z, r[0], r[1], r[2])],
  oakheart:    (T, P, x, y, z, s, r = NO_ROT) => [ // an ACORN STUD (green nut under a brown cap)
    part(new THREE.SphereGeometry(0.055 * s, 7, 6), T(P.accent), x, y, z, r[0], r[1], r[2]),
    part(new THREE.CylinderGeometry(0.066 * s, 0.040 * s, 0.038 * s, 6), T(P.trim), x, y + 0.050 * s, z, r[0], r[1], r[2])],
  moonscale:   (T, P, x, y, z, s, r = NO_ROT) => [ // a CRESCENT
    part(new THREE.TorusGeometry(0.062 * s, 0.015 * s, 5, 10, Math.PI), T(P.accent), x, y, z, r[0], r[1], r[2])],
  // a VEIN of the heart-glow. NO PULSE, DELIBERATELY — the brief allows one ("respect reduced motion
  // for any emissive pulse") and the cheapest correct answer to that clause is not to spend it: a
  // pulse is per-frame work in main.js's animate loop, on a mesh that exists once per WEARER in a
  // zone, plus a prefers-reduced-motion branch to get wrong. A colour is always on, costs nothing,
  // and leaves no motion for reduced motion to gate.
  //
  // Shape-wise: a thin vertical SLIT half-sunk into the bark. It is an ellipsoid and
  // not a rod on purpose — a rod centred on a curved shell has half its length sticking out into
  // the air at whatever angle the shell happens to have there, and the first cut duly rendered
  // three orange TWIGS poking off the helmet and the chest. A half-buried ellipsoid cannot do that:
  // wherever you put it, what shows is a slit lying in the surface.
  heartroot:   (T, P, x, y, z, s, r = NO_ROT) => [
    part(new THREE.SphereGeometry(0.062 * s, 7, 6), T(P.accent), x, y, z, r[0], r[1], r[2], 0.40, 1.9, 0.40)],
  stormcrown:  (T, P, x, y, z, s, r = NO_ROT) => [ // a FEATHER (one flat storm-blue vane)
    part(new THREE.ConeGeometry(0.05 * s, 0.17 * s, 4), T(P.accent), x, y, z, r[0], r[1], r[2], 1, 1, 0.30)],
  // ACT IV — an OPEN EYE: a spore-blue lens inside a bone ring. It is the Shroud's whole idea in
  // one shape, and it is built as a ring around a lens rather than as a bare dot because a bare dot
  // in the accent colour is what the Broodsilk's eye-pair already is; the ring is what tells the
  // two apart at 40 px, where both are three pixels of pale blue-white.
  shade:       (T, P, x, y, z, s, r = NO_ROT) => [ // a cut VIOLET SHARD
    part(new THREE.OctahedronGeometry(0.042 * s, 0), T(P.accent), x, y, z, r[0], r[1], r[2], 0.75, 1.5, 0.6)],
  graveclaw:   (T, P, x, y, z, s, r = NO_ROT) => [
    part(new THREE.TorusGeometry(0.052 * s, 0.014 * s, 4, 9), T(P.light), x, y, z, r[0], r[1], r[2]),
    part(new THREE.SphereGeometry(0.032 * s, 6, 5), T(P.accent), x, y, z, r[0], r[1], r[2], 1, 1, 0.55)],
};

// Emit the accent shape of the set this base belongs to (falling back to the set the silhouette was
// authored for). Returns an array to spread into a `parts` list.
function accentParts(base, fallback, T, x, y, z, s = 1, r = NO_ROT) {
  const setId = SET_ACCENT[setOf(base)] ? setOf(base) : fallback;
  return SET_ACCENT[setId](T, SET_PALETTE[setId], x, y, z, s, r);
}

// The set each archetype was drawn for: its palette and its motif when a custom item wears the shape.
const DRAWN_FOR = { bogtooth: 'wallow', wartcrown: 'wallow', wallowhide: 'wallow', thornward: 'brambleward', briarhelm: 'brambleward', bramblevest: 'brambleward', silkspinner: 'broodsilk', broodmask: 'broodsilk', silkweave: 'broodsilk',
  oakCrusher: 'oakheart', oakenHelm: 'oakheart', oakenPlate: 'oakheart', moonpiercer: 'moonscale', moonscaleHood: 'moonscale', moonscaleMantle: 'moonscale', rootpiercer: 'heartroot', rootscaleHood: 'heartroot', rootscaleMantle: 'heartroot',
  stormtalon: 'stormcrown', galehood: 'stormcrown', thunderplume: 'stormcrown', shadetooth: 'graveclaw', shroudhelm: 'graveclaw', shroudmantle: 'graveclaw', shadepiercer: 'shade', shadescaleHood: 'shade', shadescaleMantle: 'shade', duskBow: 'shade' };
const gearCtx = (base, arch, T) => { const set = DRAWN_FOR[arch]; return { T, P: set ? palOf(base, set) : null, accent: (x, y, z, s, rot) => (set ? accentParts(base, set, T, x, y, z, s, rot) : []) }; };

// The equip broadcast comes on every pickup, sale and craft, and cutting a full outfit takes a few milliseconds: dress()
// is applyGear for a sqwirl already wearing something, and does nothing when it is the same outfit.
export function dress(entity, eq = {}) {
  const key = JSON.stringify([eq.w, eq.h, eq.b, eq.c]);
  if (entity.worn === key) return;
  applyGear(entity, eq);
  entity.worn = key;
}
// one slot's parts on `parent`: the lit ones in one mesh, and those that shine (gearcut.js glow) in another
function wear(parent, parts, mat, tag, fit = null) {
  for (const lit of [true, false]) {
    const list = parts.filter((g) => !g.userData.glow === lit); if (!list.length) continue;
    const m = meshOf(list, lit ? mat : glowMaterial); if (!lit) m.castShadow = false;
    m.userData[tag] = true; fit?.(m); parent.add(m);
  }
}
function ownEars(entity, shown) {
  const f = entity.faceMesh, r = f?.userData.ears, g = f?.geometry; if (!r || !!g.index === !shown) return;
  if (shown) { g.setIndex(null); return; }
  const n = g.attributes.position.count, idx = []; for (let i = 0; i < n; i++) if (i < r[0] || i >= r[1]) idx.push(i);
  g.setIndex(idx);
}
function wearEars(entity, parts, seat) {
  const back = (side) => parts.map((g) => (g.userData.ear === side ? g.clone().applyMatrix4(earSwing(side)) : g.clone())), face = entity.faceMesh;
  const m = morphMeshOf(parts, { earL: back(-1), earR: back(1) }, actorMaterialDS, { normals: false });
  const D = face.morphTargetDictionary, follow = () => { m.morphTargetInfluences[0] = face.morphTargetInfluences[D.earL]; m.morphTargetInfluences[1] = face.morphTargetInfluences[D.earR]; };
  m.onBeforeRender = follow; m.onBeforeShadow = follow; m.userData.isHat = true; m.userData.isHatEars = true; seat(m); entity.head.add(m);
}
export function applyGear(entity, eq = {}) {
  entity.worn = null;
  const gear = entity.gear;
  // Flex worn gear to the wearer's chonk/cheeks so armor hugs the body instead of
  // floating (chonky torso → wider vest; puffy face → wider hat). Defaults to 1 for
  // any entity built without proportions, so this is a no-op at the midpoint.
  const bodyW = entity.bodyW ?? 1;
  const headW = entity.headW ?? 1;
  while (gear.children.length) {
    const child = gear.children.pop();
    child.geometry?.dispose();
  }
  // ARM WEAPONS — THE RE-BROADCAST LEAK, and why this loop is not optional. The dispose loop above
  // drains only `gear`, and a HELD weapon no longer lives there: it is parented into an arm. But
  // applyGear re-runs on EVERY equip broadcast, and the server fires that from sendInv on every
  // inventory settle — pickup, drop, buy, sell, stash, craft, salvage, quest reward, trade. Without
  // a matching pass the arm accumulates one more sword per settle and a play session ends with a
  // bouquet growing out of the paw. Same shape as the tail-charm's own `isCharm` removal loop
  // below; keyed on the tag, and BOTH arms are drained so the future off-hand slot cannot leak
  // either. geometry.dispose() because these are merged one-off meshes, not shared assets.
  //
  // P2 (the back-strap) needs NO third loop, and that is why `gear` is the strap's parent: a
  // STOWED weapon lives on `gear`, so the unconditional drain above already disposed it. Held → the
  // loop below; strapped → the loop above; armless-fallback → also `gear`, also the loop above.
  // Every mount a weapon can be on is drained exactly once, by one of two loops.
  // The held weapon lives in the ELBOW group (the hand) since the limb rig; the shoulder groups are
  // drained too so nothing can hide there whichever mount a future rig picks.
  for (const arm of [entity.armL, entity.armR, entity.elbowL, entity.elbowR, entity.legL, entity.legR, entity.tail]) {   // (…and the plates on the thighs and the tail)
    if (!arm) continue;
    for (const child of [...arm.children]) {
      if (!child.userData.isHeld && !child.userData.isGuard) continue;
      arm.remove(child);
      child.geometry?.dispose();
    }
  }
  // THE HAT rides the HEAD group since the rig split (the head turns and nods now; a hat left on
  // `gear` would stay put while the skull turned under it), so it needs the same tag-keyed drain
  // as the held weapon, or every settle would stack one more hat on the head.
  if (entity.head) {
    for (const child of [...entity.head.children]) {
      if (!child.userData.isHat) continue;
      entity.head.remove(child);
      child.geometry?.dispose();
    }
  }
  ownEars(entity, true);
  entity.weaponMesh = null; // refreshed below if a weapon is equipped (used to hide the boomerang mid-throw)
  const rcolor = (r) => new THREE.Color(RARITIES[r || 0].color).getHex();

  if (eq.w) {
    const [base, r, s] = eq.w;
    // WP-1 (v1 custom items): a custom base declares an existing `archetype` to reuse this
    // hand-built geometry — so it renders a real silhouette + the rarity gem + seed tint instead
    // of the else-fallthrough. A built-in (no `archetype`) resolves to its own id; an unknown/absent
    // archetype falls through to the else branch (safe). No new 3D is authored for v1.
    const arch = BASES[base]?.archetype || base;
    const T = makeTinter(s);
    const parts = [];
    if (hasWeapon(arch)) {
      parts.push(...weaponParts(arch, gearCtx(base, arch, T), (r || 0) >= 2 ? rcolor(r) : null)); // (gearcut.js; a rare one's stone is set in it)
    } else { // unknown / absent archetype — the plain club this file has always fallen back to
      parts.push(part(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 6), T(0x4a3018), 0, 0.26, 0));
      parts.push(part(new THREE.BoxGeometry(0.3, 0.2, 0.2), T(0x6a4a26), 0, 0.58, 0));
    }
    if ((r || 0) >= 2 && !hasWeapon(arch)) parts.push(part(new THREE.SphereGeometry(0.045, 6, 5), rcolor(r), 0, 0.06, 0));
    const weapon = meshOf(parts), fix = holdFix(arch);
    if (fix) weapon.geometry.applyMatrix4(fix); // a bow and a boomerang are held off their own middle line (weaponpose.js)
    weapon.userData.isHeld = true;
    weapon.userData.arch = arch; // THE WEAPONS BUILD: weaponpose.js poses it by its family
    // THE WEAPONS BUILD'S ART (weaponpose.js): the flail head on its pivot, the bow string and the slingshot
    // band as two stretching pieces meeting at a nock (the band's pouch holds the acorn). Their ends are
    // where the old merged pieces met the frame: the bow's arc tips, the fork's prong tips.
    if (arch === 'pineconeFlail') {
      const chain = meshOf([part(new THREE.CylinderGeometry(0.009, 0.009, 0.16, 4), T(0x3a2a1a), 0, 0.08, 0)]);
      const head = meshOf(pinecone(T, 0.15, 0, 0.1276));
      head.position.set(0, 0.2, 0); // a chain long enough that the whirl reads as a circle
      for (const m of [chain, head]) m.userData.isWeaponPart = true;
      buildFlailHead(weapon, head, chain, 0.38);
    } else if (heldSideOf(arch) < 0 || arch === 'acornSling') {
      const bow = arch !== 'acornSling'; // (every bow shares the twig bow's arc, so one string fits them)
      const strand = () => { const m = meshOf([part(new THREE.CylinderGeometry(bow ? 0.005 : 0.011, bow ? 0.005 : 0.011, 1, 3), T(bow ? 0xd8d0b0 : 0x5a3a24), 0, 0, 0)]); m.userData.isWeaponPart = true; return m; };
      const a = 0.2, rz = Math.PI / 2 - 0.55;
      const ends = bow
        ? [[a * Math.cos(rz), 0.28 + a * Math.sin(rz), 0], [a * Math.cos(rz + Math.PI * 1.15), 0.28 + a * Math.sin(rz + Math.PI * 1.15), 0]]
        : [[-0.07 - 0.085 * Math.sin(0.5), 0.31 + 0.085 * Math.cos(0.5), 0], [0.07 + 0.085 * Math.sin(0.5), 0.31 + 0.085 * Math.cos(0.5), 0]];
      if (fix) for (const q of ends) { const v = new THREE.Vector3(...q).applyMatrix4(fix); q[0] = v.x; q[1] = v.y; q[2] = v.z; }
      const ammo = bow ? null : meshOf([part(new THREE.SphereGeometry(0.05, 6, 5), T(0x8a6a3a), 0, 0, 0)]); // the loaded acorn, in the pouch
      if (ammo) ammo.userData.isWeaponPart = true;
      buildString(weapon, strand(), strand(), ends, bow ? [-1, 0, 0] : [0, 0, 1], bow ? { reach: 0.2, twang: 0.04 } : { reach: 0.24, twang: 0.06, ammo });
    }
    // ARM WEAPONS: the weapon goes into the PAW, not onto the torso. grip.js makeGrip(side) supplies
    // the arm-local anchor (the paw's own offset from the shoulder, x = 0 so the grip is chonk-free)
    // and the rest orientation. See grip.js's header for the measurements this replaces.
    //
    // DUAL-WIELD SEAM: `side` is a parameter, not a constant — a future off-hand slot passes -1 and
    // parents to entity.armL. P1 fills only the right hand.
    // (THE WEAPONS BUILD: the bow is held in the off paw, by its middle; weaponpose.js heldSideOf)
    const side = heldSideOf(arch);
    // ARM WEAPONS P2: the hand this weapon belongs to travels ON THE MESH, because the mount now
    // MOVES. grip.js's stow re-parents the weapon between the paw and the back strap on every
    // transition, and when it puts it back it has to know which paw it came out of — reading `side`
    // from a closure that ended at equip time is not available to it, and hardcoding armR there
    // would quietly un-mirror the dual-wield seam the moment an off-hand slot exists.
    weapon.userData.heldSide = side;
    // THE HAND is the elbow group (forearm + paw) of the limb rig, so the weapon rides the elbow
    // flex as well as the shoulder; a rig built without an elbow falls back to the shoulder group.
    const hand = side < 0 ? (entity.elbowL || entity.armL) : (entity.elbowR || entity.armR);
    if (hand) {
      weapon.userData.bow = familyOf(arch) === 'bow';
      const g = makeGrip(side, weapon.userData.bow);
      weapon.position.set(g.position.x, g.position.y, g.position.z);
      weapon.rotation.set(g.rotation.x, g.rotation.y, g.rotation.z);
      hand.add(weapon);
      // THE HOLD: the paw turned onto the handle and the handle laid in it, kept so the pose base can put both
      // back each frame (motion.js resetPose), and how wide the fingers open for it (face.js)
      entity.weaponMesh = weapon; weapon.userData.wide = gripWidth(weapon);
      if (holdWeapon(entity)) { const paw = side < 0 ? entity.pawL : entity.pawR; weapon.userData.inHand = { p: weapon.position.toArray(), side, ...(paw && { q: paw.quaternion.toArray() }) }; if (paw) weapon.userData.inHand.pp = paw.position.toArray(); }
      stampMount(weapon);
    } else {
      // ARMLESS ENTITIES (prop/sign NPCs, and anything built without the rig) still get their
      // weapon — at the LEGACY torso anchor rather than dropped. animateSquirrel guards every arm
      // pose the same way; a missing rig must degrade, never delete.
      weapon.position.set(0.32, 0.42, 0.22);
      weapon.rotation.z = -0.5;
      gear.add(weapon);
    }
    // The mount and visibility are driven by grip.js's two-reason setter (pose stow + boomerang
    // throw); seed both reasons clear so a freshly-equipped weapon starts visible and IN THE PAW
    // whatever the previous mesh's state. A settle that lands mid-climb therefore draws one frame
    // of paw-held weapon before animateSquirrel's next setWeaponStowed re-straps it — 16 ms, and
    // the alternative (carrying the old mesh's stow bit across an equip) means a weapon that is
    // strapped to the back of a squirrel who is no longer stowing anything if the pose ended in the
    // same tick. Seeding clear cannot strand; carrying over can.
    weapon.userData.stowed = false;
    weapon.userData.thrown = false;
    entity.weaponMesh = weapon; // so the boomerang can vanish from the hand mid-throw
  }

  if (eq.h) {
    const [base, r, s] = eq.h;
    const arch = BASES[base]?.archetype || base; // WP-1: custom head reuses a built-in helm silhouette
    const T = makeTinter(s);
    const parts = [];
    if (hasHat(arch)) {
      parts.push(...hatParts(arch, gearCtx(base, arch, T), (r || 0) >= 2 ? rcolor(r) : null)); // (gearcut.js: laid over the skull, the ears clear)
    } else { // unknown / absent archetype: the plain cap
      parts.push(part(new THREE.SphereGeometry(0.26, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), T(0x6a4226), 0, 0, 0));
      parts.push(part(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 4), T(0x4a2e1a), 0, 0.27, 0));
    }
    if ((r || 0) >= 2 && !hasHat(arch)) parts.push(part(new THREE.SphereGeometry(0.035, 6, 5), rcolor(r), 0, 0.18, 0.16));
    const seat = (hat) => {
    hat.scale.x = headW; // a puffier face wears a wider hat
    hat.scale.z = headW;
    // On the head pivot when there is one (it turns and nods), at the same body-space spot it
    // always sat; an entity built without a head group keeps the hat on `gear` as before.
    if (entity.head) {
      placeOnHead(hat, 0, 1.06, 0.12);
    } else {
      hat.position.set(0, 1.06, 0.12);
    }
    };
    const ears = entity.faceMesh && entity.head ? parts.filter((g) => g.userData.ear) : [];
    wear(entity.head || gear, ears.length ? parts.filter((g) => !g.userData.ear) : parts, actorMaterial, 'isHat', seat);
    if (ears.length) { ownEars(entity, false); wearEars(entity, ears, seat); }
  }

  if (eq.b) {
    const [base, r, s] = eq.b;
    const arch = BASES[base]?.archetype || base; // WP-1: custom body reuses a built-in vest silhouette
    const T = makeTinter(s);
    const parts = [];
    const own = hasBody(arch) && entity.trunk, ctx = own ? { ...gearCtx(base, arch, T), F: bodyFit(entity.trunk, bodyW) } : null;
    if (own) {
      parts.push(...bodyParts(arch, ctx, (r || 0) >= 2 ? rcolor(r) : null)); // (gearcut.js: a shell off THIS body's own skin, slim or round)
    } else { // nutshellPlate
      parts.push(part(new THREE.SphereGeometry(0.42, 10, 8, 0, Math.PI * 2, Math.PI * 0.22, Math.PI * 0.5), T(0x8a6a3a), 0, 0.42, 0, 0.22));
    }
    if ((r || 0) >= 2 && !own) parts.push(part(new THREE.SphereGeometry(0.04, 6, 5), rcolor(r), 0, 0.6, 0.34));
    // Its OWN double-sided material. This line used to be `vest.material.side = DoubleSide`, and
    // meshOf hands every mesh the ONE shared actorMaterial, so the first vest anyone equipped flipped
    // every actor in the game to double-sided (and its shadow pass with it) for the rest of the
    // session. The vest is an open shell and needs both sides; nothing else asked for it.
    wear(gear, parts, actorMaterialDS, 'isVest', (vest) => { if (!own) { vest.scale.x = bodyW; vest.scale.z = bodyW; } }); // (its own art is already cut to the body)
    // the shoulder guards ride the upper arm and the cuffs the forearm, so a swing carries them
    if (own) for (const [arm, elbow, side] of [[entity.armL, entity.elbowL, -1], [entity.armR, entity.elbowR, 1]]) {
      const g = arm && [...(guardParts(arch, side, ctx) || []), ...(sleeveParts(arch, elbowOffset(side, bodyW), ctx) || [])], c = elbow && cuffParts(arch, { x: side * PAW.x, y: PAW.y, z: PAW.z }, ctx);
      for (const [on, list] of [[arm, g], [elbow, c]]) if (list?.length) wear(on, list, actorMaterialDS, 'isGuard');
    }
    // the thigh plates turn with the leg; the tail's are cut once for each bend of it and share its weights (gearplus.js)
    if (own && hasLeg(arch)) for (const [leg, side] of [[entity.legL, -1], [entity.legR, 1]]) { const skin = leg?.children.find((q) => q.userData.isHindLeg); if (skin) wear(leg, legParts(arch, { ...ctx, F: legFit(skin, side, bodyW) }), actorMaterialDS, 'isGuard'); }
    const tail = entity.tail;
    if (own && hasTail(arch) && tail?.morphTargetDictionary) {
      const cut = (k) => tailParts(arch, { ...ctx, F: tailFit(tail, k) }), names = Object.entries(tail.morphTargetDictionary).sort((a, b) => a[1] - b[1]), all = [cut(-1), ...names.map(([, k]) => cut(k))];
      for (const lit of [true, false]) {
        const pick = (parts) => parts.filter((g) => !g.userData.glow === lit); if (!pick(all[0]).length) continue;
        const m = morphMeshOf(pick(all[0]), Object.fromEntries(names.map(([n], i) => [n, pick(all[i + 1])])), lit ? actorMaterialDS : glowMaterial);
        m.morphTargetInfluences = tail.morphTargetInfluences; m.castShadow = lit; m.userData.isGuard = true; tail.add(m);
      }
    }
  }

  if (eq.c) {
    const [base, r, s] = eq.c;
    // BGS-ART added the four SET charms' own colours. Where the set's accent colour IS the charm's
    // material the charm simply wears it (Toadstone = the Wallow's wart green, Heartroot Charm = the
    // heart-glow red, Heart of Oak = the oak-leaf green, Lunar Charm = the crescent's pale); where
    // the brief names the charm's own material instead, that wins (a Thistle Charm is purple and a
    // Brood Charm is silk, and neither is its set's accent colour).
    const charmColors = {
      tuftCharm: 0x80d0ff, sapCharm: 0xffb030, berryCharm: 0xe05070,
      heartOfOak: 0x8ada4a, lunarCharm: 0xd0e8ff,
      toadstone: 0x8fbf4e, thistlecharm: 0x9a5fc0, broodcharm: 0xe8e4d8, heartrootCharm: 0xd8402c,
      watchereye: 0x7fd4e0, // ACT IV: the Shade's spore-blue (SET_PALETTE.graveclaw.accent)
    };
    // BGS-ART — THE SET CHARMS' SECOND TONE. A charm renders on `glowMaterial`, which is unlit, so
    // shading cannot separate two shapes inside one merged mesh: the ONLY thing that can is a second
    // colour. `charmAlt` is that colour, and every set charm needs it for a different reason —
    // the Toadstone's wart has to stand off the pebble, the Thistle's calyx off its purple head, the
    // Brood Charm's eggs out of the sac, and the Heartroot's bark off the glow it is wrapped around.
    // Unlisted charms pass `charmColor` through, so nothing that shipped before this changes.
    const charmAlts = {
      toadstone: 0x53792c,        // a darker bog green — the wart, against the pebble
      thistlecharm: 0x4d7a38,     // the green calyx under the purple head (SET_PALETTE.brambleward.light)
      broodcharm: 0x9c9686,       // eggs showing through the sac (SET_PALETTE.broodsilk.dark)
      watchereye: 0xcfc7b4,       // the bone ring around the lens (SET_PALETTE.graveclaw.light)
      heartrootCharm: 0x2a1e10,   // root bark wrapped round the glow (SET_PALETTE.heartroot.dark)
    };
    const baubleColors = [0xff6b6b, 0xffa94d, 0xffd43b, 0x94d82d, 0x4ade80, 0x38bdf8, 0x818cf8, 0xc084fc, 0xf472b6, 0xfacc15];
    // W10-B/E8 — the Dawnstone's seed picks one DAWN hue (rose / gold / violet), so every
    // summiteer's trophy is subtly their own within the Sunthrone's permanent-dawn palette.
    const dawnColors = [0xffb0a0, 0xff9d6e, 0xffd27a, 0xf7c04a, 0xf0a6c8, 0xd98fd6, 0xb98cf0, 0xffc8a0];
    // W10-B/E9 — the Stormfeather's seed picks one STORM hue.
    // BGS-ART re-weighted that table to GOLD. The Stormfeather is the fourth piece of Stormcrown's
    // Regalia (shared/sets.js), and the other three are gold with storm-blue trim; a steel-blue
    // feather next to them read as a spare part off the Moonscale set. The seed still picks one of
    // seven, so the per-player variation E9 shipped survives — the RANGE moved, not the mechanic.
    const stormColors = [0xf0d878, 0xd8bc50, 0xe8cc68, 0xc8a03c, 0xf4e0a0, 0xd0b45c, 0xdcc470];
    const charmColor = base === 'bauble' ? baubleColors[(s || 0) % 10]
      : base === 'dawnstone' ? dawnColors[(s || 0) % dawnColors.length]
      : base === 'stormfeather' ? stormColors[(s || 0) % stormColors.length]
      : (charmColors[base] || rcolor(r));
    // The second tone, defaulting to the charm's own colour so every pre-BGS charm is unchanged.
    const charmAlt = charmAlts[base] ?? charmColor;
    // CX-ART-4 — ALL TEN CHARMS USED TO BE ONE OCTAHEDRON. Every charm in the game was
    // `OctahedronGeometry(0.09, 0)` and only the colour above changed, which meant the slot carried
    // no information: `heartrootCharm` and `wandererCharm` are both near-white, so the T6 lifesteal
    // charm and the T3 xp charm were pixel-for-pixel identical on a wearer.
    //
    // Nine silhouettes now (BGS-ART added pebble / thistle / eggsac for the three new set charms),
    // keyed by charm FAMILY rather than by tier, because the families are what
    // the names already promise (shared/items.js:58-75) and a player reads a name long before they
    // learn a tier: a tuft is a feather, a sap charm is a drop, a berry is a cluster, a heart is a
    // heart, a lunar/wanderer charm is a ring you sight through. `gem` keeps the original
    // octahedron as the fallback, so `dawnstone` and any CUSTOM charm arriving with an unknown
    // archetype still render exactly what they render today — this widens the table, it does not
    // move the floor out from under it.
    //
    // Everything stays inside the old 0.09 envelope: this hangs off the tail TIP, which whips
    // around during animateSquirrel, and a charm that outgrew the bauble would clip the plume.
    const carch = BASES[base]?.archetype || base;
    const shape = CHARM_SHAPES[carch] || 'gem';
    const cp = [];
    if (shape === 'eye') { // ACT IV watchereye — a spore-blue lens inside a bone ring, lidded
      // The set's accent shape at charm scale, and the whole 0.09 tail-tip envelope CX-ART-4 pinned
      // is respected: the ring is r 0.062 + tube 0.018 = 0.080 at its widest, inside 0.09, so the
      // charm cannot clip the plume however the tail whips. `charmAlt` is the bone ring and
      // `charmColor` the lens, which is the two-tone rule every set charm needs on glowMaterial.
      cp.push(part(new THREE.TorusGeometry(0.062, 0.018, 5, 10), charmAlt, 0, 0, 0));
      cp.push(part(new THREE.SphereGeometry(0.042, 8, 6), charmColor, 0, 0, 0, 0, 0, 0, 1, 1, 0.55));
      // one lid across the top, so it reads as an eye rather than as a ring with a bead in it
      cp.push(part(new THREE.TorusGeometry(0.064, 0.014, 4, 7, Math.PI), charmAlt, 0, 0.004, 0.006, 0, 0, 0.15));
    } else if (shape === 'feather') { // tuftCharm, stormfeather — a flat vane on a quill
      cp.push(part(new THREE.ConeGeometry(0.055, 0.19, 4), charmColor, 0, 0.01, 0, 0, 0, 0, 1, 1, 0.32));
      cp.push(part(new THREE.CylinderGeometry(0.008, 0.013, 0.21, 4), charmColor, 0, 0.0, 0));
    } else if (shape === 'drop') { // sapCharm — a bead of sap, point up as if hanging
      cp.push(part(new THREE.SphereGeometry(0.072, 8, 6), charmColor, 0, -0.02, 0));
      cp.push(part(new THREE.ConeGeometry(0.06, 0.12, 7), charmColor, 0, 0.08, 0));
    } else if (shape === 'cluster') { // berryCharm, bauble — three berries bunched
      cp.push(part(new THREE.SphereGeometry(0.058, 7, 6), charmColor, -0.045, -0.025, 0));
      cp.push(part(new THREE.SphereGeometry(0.053, 7, 6), charmColor, 0.045, 0.0, 0.012));
      cp.push(part(new THREE.SphereGeometry(0.044, 6, 5), charmColor, 0.004, 0.07, -0.02));
    } else if (shape === 'heart') { // heartOfOak, heartrootCharm — two lobes over a point
      // BGS-ART: the LOBES take the second tone. For heartOfOak that is the same green it always
      // was (charmAlt defaults to charmColor), and for the Heartroot Charm it is root bark wrapped
      // round a glowing core — which is the set's "black bark, dull red glow" in one 0.09 charm.
      cp.push(part(new THREE.SphereGeometry(0.05, 7, 6), charmAlt, -0.035, 0.05, 0, 0, 0, 0, 1, 1, 0.8));
      cp.push(part(new THREE.SphereGeometry(0.05, 7, 6), charmAlt, 0.035, 0.05, 0, 0, 0, 0, 1, 1, 0.8));
      cp.push(part(new THREE.ConeGeometry(0.078, 0.15, 6), charmColor, 0, -0.015, 0, Math.PI, 0, 0, 1, 1, 0.8));
    } else if (shape === 'pebble') { // BGS-ART toadstone — a flat bog pebble with one wart
      cp.push(part(new THREE.SphereGeometry(0.086, 8, 6), charmColor, 0, 0, 0, 0, 0, 0.28, 1, 0.86, 0.44));
      cp.push(part(new THREE.SphereGeometry(0.030, 6, 5), charmAlt, 0.028, 0.036, 0.026));
    } else if (shape === 'thistle') { // BGS-ART thistlecharm — a bristling head over a green calyx
      cp.push(part(new THREE.ConeGeometry(0.054, 0.075, 7), charmAlt, 0, -0.048, 0, Math.PI));
      cp.push(part(new THREE.SphereGeometry(0.050, 7, 6), charmColor, 0, 0.012, 0));
      for (let i = 0; i < 7; i++) { // the bristles — a thistle is a spiky ball, not a berry
        const a = (i / 7) * Math.PI * 2;
        cp.push(part(new THREE.ConeGeometry(0.011, 0.070, 3), charmColor, Math.cos(a) * 0.026, 0.058, Math.sin(a) * 0.026));
      }
    } else if (shape === 'eggsac') { // BGS-ART broodcharm — a silk sac with eggs showing through
      cp.push(part(new THREE.SphereGeometry(0.074, 8, 6), charmColor, 0, -0.006, 0, 0, 0, 0, 1, 1.1, 1));
      for (const e of [[-0.040, 0.052, 0.020, 0.030], [0.042, 0.048, -0.016, 0.026], [0.005, 0.074, 0.032, 0.022]]) {
        cp.push(part(new THREE.SphereGeometry(e[3], 6, 5), charmAlt, e[0], e[1], e[2]));
      }
    } else if (shape === 'crescent') { // lunarCharm — a half-ring, the moon set's own mark
      cp.push(part(new THREE.TorusGeometry(0.072, 0.022, 5, 10, Math.PI * 1.35), charmColor, 0, 0, 0, 0, 0, -0.6));
    } else if (shape === 'ring') { // wandererCharm — a compass hoop with its needle
      cp.push(part(new THREE.TorusGeometry(0.072, 0.018, 5, 12), charmColor, 0, 0, 0));
      cp.push(part(new THREE.BoxGeometry(0.018, 0.13, 0.018), charmColor, 0, 0, 0, 0, 0, 0.7));
    } else { // gem — dawnstone and every unknown/custom charm: the original bauble octahedron
      // x/y/z are passed explicitly: part()'s position args have NO defaults (unlike its rot/scale
      // args), so omitting them calls geometry.translate(undefined, …) and throws inside THREE.
      cp.push(part(new THREE.OctahedronGeometry(0.09, 0), charmColor, 0, 0, 0));
    }
    const charm = meshOf(cp, glowMaterial);
    // meshOf turns castShadow ON; a charm on the unlit glowMaterial never cast one and must not
    // start now — a hard little shadow under a floating bauble is a visible regression.
    charm.castShadow = false;
    const tip = entity.tail.userData.tip || [1.28, -0.42]; charm.position.set(0, tip[0] + 0.16, tip[1]); // floats at the tail tip
    entity.tail.add(charm);
    charm.userData.isCharm = true;
  } else {
    for (const child of [...entity.tail.children]) {
      if (child.userData.isCharm) entity.tail.remove(child);
    }
  }
  // THE REST CARRIAGE, ARMED (the cuteness pass): a sqwirl nobody animates keeps its elbows in the rest
  // carriage createSquirrel built (armpose.js REST_CURL), except a paw holding a weapon, which carries it the
  // way its family does in play (weaponpose.js), fingers closed. An animated sqwirl's limbs are rewritten every
  // frame, so this only touches one that is not (entity.motion is motion.js's per-entity memory, stamped on
  // the first animated frame).
  if (!entity.motion && entity.elbowR && entity.elbowL) {
    for (const [arm, el] of [[entity.armR, entity.elbowR], [entity.armL, entity.elbowL]]) { arm.rotation.set(0, 0, 0); el.rotation.set(REST_CURL, 0, 0); }
    poseStill(entity);
  }
}

// ---------------------------------------------------------------------------
// NPC props (hat overrides from npc look: 'apron' | 'hood' | 'monocle')
// ---------------------------------------------------------------------------
export function applyNpcProps(entity, look) {
  // Since the rig split these ride the part of the body they are worn on: the apron the TRUNK, the
  // hood's cowl and the monocle the HEAD (which turns and nods now). They used to sit on `group`,
  // which is fine for a body that never moved its head and wrong for one that does. An entity
  // built without the split falls back to `group`, at the same spot.
  const onTrunk = entity.trunk || entity.group;
  const onHead = (mesh, x, y, z) => {
    if (entity.head) { placeOnHead(mesh, x, y, z); entity.head.add(mesh); } else { mesh.position.set(x, y, z); entity.group.add(mesh); }
  };
  const wear = entity.trunk ? outfit(look, entity.trunk, entity.bodyW) : null;   // cut to this body (clothes.js)
  if (wear?.body.length) onTrunk.add(meshOf(wear.body, actorMaterialDS));
  if (wear?.head.length) onHead(meshOf(wear.head, actorMaterialDS), 0, 1.04, 0.1);
  if (look.hat === 'monocle') {
    const ring = meshOf([part(new THREE.TorusGeometry(0.082, 0.011, 6, 22), 0xf0d060, 0, 0, 0)], glowMaterial), e = headIn(EYE_AT);
    ring.position.set(e[0] + 0.036, e[1] - 0.004, e[2] + 0.022).applyMatrix4(headFrame()); ring.rotation.set(-EYE_PITCH, 0.95, 0, 'YXZ');   // round the eye it is for
    if (entity.head) entity.head.add(ring); else { ring.position.set(0.16, 1.1, 0.42); entity.group.add(ring); }
  }
}

// ---------------------------------------------------------------------------
// Enemies (face +Z)
// ---------------------------------------------------------------------------
function ratParts(grey = 0x6e6a72, scale = 1) {
  return [
    part(new THREE.SphereGeometry(0.32 * scale, 10, 8), grey, 0, 0.28 * scale, 0, 0, 0, 0, 1, 0.8, 1.45),
    part(new THREE.SphereGeometry(0.18 * scale, 8, 6), grey, 0, 0.32 * scale, 0.42 * scale, 0, 0, 0, 1, 0.85, 1.2),
    part(new THREE.ConeGeometry(0.09 * scale, 0.22 * scale, 6), 0xc9a0a8, 0, 0.3 * scale, 0.62 * scale, Math.PI / 2),
    part(new THREE.SphereGeometry(0.06 * scale, 6, 5), 0xc9a0a8, -0.1 * scale, 0.46 * scale, 0.42 * scale),
    part(new THREE.SphereGeometry(0.06 * scale, 6, 5), 0xc9a0a8, 0.1 * scale, 0.46 * scale, 0.42 * scale),
    part(new THREE.SphereGeometry(0.045 * scale, 6, 5), 0xe03030, -0.085 * scale, 0.4 * scale, 0.585 * scale),
    part(new THREE.SphereGeometry(0.045 * scale, 6, 5), 0xe03030, 0.085 * scale, 0.4 * scale, 0.585 * scale),
    part(new THREE.CylinderGeometry(0.025 * scale, 0.045 * scale, 0.7 * scale, 5), 0xc9a0a8, 0, 0.26 * scale, -0.72 * scale, Math.PI / 2.3),
  ];
}

function spiderParts(scale = 1, bodyColor = 0x261c2e) {
  const parts = [
    part(new THREE.SphereGeometry(0.34 * scale, 10, 8), bodyColor, 0, 0.36 * scale, -0.12 * scale, 0, 0, 0, 1, 0.85, 1.1),
    part(new THREE.SphereGeometry(0.2 * scale, 8, 6), 0x352840, 0, 0.34 * scale, 0.28 * scale),
    part(new THREE.SphereGeometry(0.05 * scale, 6, 5), 0xe04040, -0.08 * scale, 0.42 * scale, 0.44 * scale),
    part(new THREE.SphereGeometry(0.05 * scale, 6, 5), 0xe04040, 0.08 * scale, 0.42 * scale, 0.44 * scale),
  ];
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 4; i++) {
      const z = (0.22 - i * 0.16) * scale;
      parts.push(part(new THREE.CylinderGeometry(0.022 * scale, 0.035 * scale, 0.62 * scale, 5), bodyColor, side * 0.4 * scale, 0.3 * scale, z, 0, 0, side * 1.1));
    }
  }
  return parts;
}

// WP-2: the THREE half of the data-driven enemy visuals. enemyvisuals.js holds the recipes + the
// (THREE-free) expansion; here we map each expanded part descriptor's `dims` through the geometry
// constructors and feed the same `part()` the bespoke branches use — so a recipe-built mesh is
// byte-identical to the hand-authored one it replaces. Extends the prop primitive set with Torus +
// full per-part non-uniform scale (already native to part()).
const ENEMY_GEO = {
  box: (d) => new THREE.BoxGeometry(d[0], d[1], d[2]),
  sphere: (d) => new THREE.SphereGeometry(d[0], d[1], d[2]),
  cone: (d) => new THREE.ConeGeometry(d[0], d[1], d[2]),
  cylinder: (d) => new THREE.CylinderGeometry(d[0], d[1], d[2], d[3]),
  torus: (d) => new THREE.TorusGeometry(d[0], d[1], d[2], d[3], d[4]),
};
function enemyMeshFromRecipe(recipe) {
  const ex = expandRecipe(recipe);
  const parts = ex.parts.map((p) => part(
    (ENEMY_GEO[p.prim] || ENEMY_GEO.box)(p.dims),
    p.color,
    p.pos[0], p.pos[1], p.pos[2],
    p.rot[0], p.rot[1], p.rot[2],
    p.scale[0], p.scale[1], p.scale[2],
  ));
  return { mesh: meshOf(parts), flying: ex.flying, stationary: ex.stationary };
}

export function createEnemy(type) {
  const made = bodyOf(type), k = BOSS_SIZE[type]?.k;
  return k ? resize(made, k) : made;
}
// Everything the body is made of goes one group down, and that group is what is bigger: the outer one keeps the world
// position, the facing and the squash of a hit, and the body keeps its own hover and lean.
export function resize(made, k) {
  const size = new THREE.Group();
  size.scale.setScalar(k);
  size.add(...made.group.children);
  made.group.add(size);
  made.size = (made.size || 1) * k;
  return made;
}
function bodyOf(type) {
  const made = makeCreature(type, creatureMaterial); // THE CREATURES, REBUILT (creatures.js): jointed, one draw each
  if (made) return made;
  let mesh;
  let flying = false;
  // WP-2 dispatch order: a data recipe first (simple mobs, zero client JS), then the bespoke
  // if/else (bosses + hero meshes), then the rat fallback below (HZ-Fallback-must-hold).
  const recipe = ENEMY_VISUALS[type];
  if (recipe) {
    const built = enemyMeshFromRecipe(recipe);
    const group = new THREE.Group();
    group.add(built.mesh);
    const out = { group, body: built.mesh, flying: built.flying };
    if (built.stationary) out.stationary = true;
    return out;
  }
  if (type === 'dummy') {
    // burlap scarecrow-squirrel on a post
    mesh = meshOf([
      part(new THREE.CylinderGeometry(0.06, 0.08, 0.9, 6), 0x5a4024, 0, 0.45, 0),
      part(new THREE.SphereGeometry(0.32, 9, 7), 0xb89a68, 0, 1.05, 0, 0, 0, 0, 1, 1.2, 0.95),
      part(new THREE.SphereGeometry(0.2, 8, 6), 0xc4a878, 0, 1.55, 0.05),
      part(new THREE.ConeGeometry(0.07, 0.16, 5), 0xa08858, -0.11, 1.74, 0),
      part(new THREE.ConeGeometry(0.07, 0.16, 5), 0xa08858, 0.11, 1.74, 0),
      // stitched X eyes
      part(new THREE.BoxGeometry(0.09, 0.02, 0.02), 0x4a3018, -0.08, 1.58, 0.22, 0, 0, 0.8),
      part(new THREE.BoxGeometry(0.09, 0.02, 0.02), 0x4a3018, -0.08, 1.58, 0.22, 0, 0, -0.8),
      part(new THREE.BoxGeometry(0.09, 0.02, 0.02), 0x4a3018, 0.08, 1.58, 0.22, 0, 0, 0.8),
      part(new THREE.BoxGeometry(0.09, 0.02, 0.02), 0x4a3018, 0.08, 1.58, 0.22, 0, 0, -0.8),
      // straw tail
      part(new THREE.ConeGeometry(0.14, 0.6, 6), 0xd0b070, 0, 1.2, -0.35, -0.5),
      // patch
      part(new THREE.BoxGeometry(0.16, 0.16, 0.02), 0x8a6a40, 0.1, 1.0, 0.31),
    ]);
    const group = new THREE.Group();
    group.add(mesh);
    return { group, body: mesh, flying: false, stationary: true };
  }
  // fieldmouse + dungbeetle now live in ENEMY_VISUALS (WP-2, handled above).
  if (type === 'toadking') {
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.85, 12, 10), 0x4a7a32, 0, 0.7, 0, 0, 0, 0, 1, 0.85, 1.05),
      part(new THREE.SphereGeometry(0.55, 10, 8), 0xc8d8a0, 0, 0.45, 0.4, 0, 0, 0, 1, 0.7, 0.8),
      part(new THREE.SphereGeometry(0.17, 8, 6), 0x4a7a32, -0.35, 1.35, 0.3),
      part(new THREE.SphereGeometry(0.17, 8, 6), 0x4a7a32, 0.35, 1.35, 0.3),
      part(new THREE.SphereGeometry(0.1, 6, 5), 0xf0c030, -0.35, 1.38, 0.38),
      part(new THREE.SphereGeometry(0.1, 6, 5), 0xf0c030, 0.35, 1.38, 0.38),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0x1a1408, -0.35, 1.38, 0.46),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0x1a1408, 0.35, 1.38, 0.46),
      part(new THREE.BoxGeometry(0.9, 0.04, 0.08), 0x2a4a1c, 0, 0.85, 0.78),
      // warts
      part(new THREE.SphereGeometry(0.08, 5, 4), 0x5a8a3e, -0.4, 1.1, -0.3),
      part(new THREE.SphereGeometry(0.07, 5, 4), 0x5a8a3e, 0.45, 0.95, -0.2),
      part(new THREE.SphereGeometry(0.06, 5, 4), 0x5a8a3e, 0.1, 1.3, -0.45),
      // squat legs
      part(new THREE.SphereGeometry(0.26, 8, 6), 0x3e6a2a, -0.65, 0.25, 0.1, 0, 0, 0, 1, 0.7, 1.3),
      part(new THREE.SphereGeometry(0.26, 8, 6), 0x3e6a2a, 0.65, 0.25, 0.1, 0, 0, 0, 1, 0.7, 1.3),
    ]);
  } else if (type === 'hornet') {
    flying = true;
    const parts = [
      part(new THREE.SphereGeometry(0.2, 8, 6), 0x2a2418, 0, 0.1, 0.25),
      part(new THREE.SphereGeometry(0.26, 10, 8), 0xe0a820, 0, 0, -0.1, 0, 0, 0, 1, 0.85, 1.3),
      part(new THREE.ConeGeometry(0.08, 0.3, 5), 0x1a1408, 0, 0, -0.55, Math.PI / 2),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0xc03030, -0.08, 0.18, 0.38),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0xc03030, 0.08, 0.18, 0.38),
      part(new THREE.BoxGeometry(0.55, 0.02, 0.22), 0xc8d8e8, -0.35, 0.22, -0.05, 0, 0, 0.2),
      part(new THREE.BoxGeometry(0.55, 0.02, 0.22), 0xc8d8e8, 0.35, 0.22, -0.05, 0, 0, -0.2),
    ];
    // stripes
    for (let i = 0; i < 2; i++) {
      parts.push(part(new THREE.TorusGeometry(0.24 - i * 0.04, 0.045, 5, 10), 0x1a1408, 0, 0, -0.12 - i * 0.16, Math.PI / 2));
    }
    mesh = meshOf(parts);
  } else if (type === 'shrike') {
    flying = true;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.34, 10, 8), 0x9aa2ac, 0, 0.15, -0.05, 0, 0, 0, 1, 0.9, 1.35),
      part(new THREE.SphereGeometry(0.26, 10, 8), 0xe8ecf0, 0, 0, 0.2, 0, 0, 0, 1, 0.7, 0.8),
      part(new THREE.SphereGeometry(0.22, 8, 7), 0x3a4048, 0, 0.45, 0.35),
      part(new THREE.ConeGeometry(0.07, 0.3, 5), 0x1a1c20, 0, 0.42, 0.65, Math.PI / 2),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0xe05050, -0.1, 0.52, 0.45),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0xe05050, 0.1, 0.52, 0.45),
      part(new THREE.BoxGeometry(0.14, 0.03, 0.7), 0x3a4048, 0, 0.2, -0.65, -0.12),
      part(new THREE.BoxGeometry(0.7, 0.04, 0.35), 0x6a737e, -0.5, 0.3, -0.05, 0, 0, 0.3),
      part(new THREE.BoxGeometry(0.7, 0.04, 0.35), 0x6a737e, 0.5, 0.3, -0.05, 0, 0, -0.3),
    ]);
  } else if (type === 'moonowl') {
    flying = true;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.85, 12, 10), 0x584838, 0, 0.3, -0.1, 0, 0, 0, 1, 1.15, 0.95),
      part(new THREE.SphereGeometry(0.55, 10, 8), 0xc8b898, 0, 0.1, 0.35, 0, 0, 0, 1, 0.95, 0.6),
      part(new THREE.SphereGeometry(0.5, 10, 8), 0x685844, 0, 1.25, 0.15),
      // huge moonlit eyes
      part(new THREE.SphereGeometry(0.17, 8, 6), 0xf0e8b0, -0.2, 1.32, 0.5),
      part(new THREE.SphereGeometry(0.17, 8, 6), 0xf0e8b0, 0.2, 1.32, 0.5),
      part(new THREE.SphereGeometry(0.08, 6, 5), 0x100c08, -0.2, 1.32, 0.62),
      part(new THREE.SphereGeometry(0.08, 6, 5), 0x100c08, 0.2, 1.32, 0.62),
      part(new THREE.ConeGeometry(0.09, 0.22, 5), 0xb09048, 0, 1.18, 0.55, Math.PI / 2.4),
      // ear tufts
      part(new THREE.ConeGeometry(0.12, 0.35, 5), 0x584838, -0.3, 1.7, 0.1, -0.1, 0, 0.25),
      part(new THREE.ConeGeometry(0.12, 0.35, 5), 0x584838, 0.3, 1.7, 0.1, -0.1, 0, -0.25),
      // wings
      part(new THREE.BoxGeometry(1.3, 0.06, 0.7), 0x4a3c2e, -0.95, 0.55, -0.1, 0, 0, 0.4),
      part(new THREE.BoxGeometry(1.3, 0.06, 0.7), 0x4a3c2e, 0.95, 0.55, -0.1, 0, 0, -0.4),
      // tail feathers
      part(new THREE.BoxGeometry(0.4, 0.05, 0.6), 0x4a3c2e, 0, 0.15, -0.85, -0.25),
    ]);
  } else if (type === 'rat') {
    mesh = meshOf(ratParts());
  } else if (type === 'spider') {
    mesh = meshOf(spiderParts());
  } else if (type === 'spiderling') {
    mesh = meshOf(spiderParts(0.55, 0x3a2c44));
  } else if (type === 'broodspider') {
    const parts = spiderParts(1.35, 0x2c1c34);
    parts.push(part(new THREE.SphereGeometry(0.22, 8, 6), 0xd8d0c0, 0, 0.62, -0.42));
    mesh = meshOf(parts);
  } else if (type === 'bat') {
    flying = true;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.22, 8, 6), 0x3a3042, 0, 0, 0, 0, 0, 0, 1, 1.1, 0.9),
      part(new THREE.ConeGeometry(0.05, 0.12, 4), 0x3a3042, -0.08, 0.22, 0),
      part(new THREE.ConeGeometry(0.05, 0.12, 4), 0x3a3042, 0.08, 0.22, 0),
      part(new THREE.SphereGeometry(0.04, 6, 5), 0xe0c040, -0.07, 0.04, 0.18),
      part(new THREE.SphereGeometry(0.04, 6, 5), 0xe0c040, 0.07, 0.04, 0.18),
      part(new THREE.BoxGeometry(0.5, 0.02, 0.3), 0x2a2232, -0.42, 0.05, -0.02, 0, 0, 0.25),
      part(new THREE.BoxGeometry(0.5, 0.02, 0.3), 0x2a2232, 0.42, 0.05, -0.02, 0, 0, -0.25),
    ]);
  } else if (type === 'rootling') {
    mesh = meshOf([
      part(new THREE.CylinderGeometry(0.2, 0.32, 0.8, 7), 0x3a2a18, 0, 0.4, 0),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0x60ff90, -0.09, 0.62, 0.2),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0x60ff90, 0.09, 0.62, 0.2),
      part(new THREE.ConeGeometry(0.07, 0.3, 5), 0x3a2a18, -0.24, 0.1, 0.12, 0, 0, 0.7),
      part(new THREE.ConeGeometry(0.07, 0.3, 5), 0x3a2a18, 0.24, 0.1, 0.12, 0, 0, -0.7),
      part(new THREE.ConeGeometry(0.06, 0.4, 5), 0x4a3a22, -0.1, 0.95, -0.05, 0.3),
      part(new THREE.ConeGeometry(0.06, 0.4, 5), 0x4a3a22, 0.12, 0.9, 0, -0.2),
    ]);
  } else if (type === 'thornbeast') {
    const parts = ratParts(0x4a3828, 1.6);
    for (let i = 0; i < 5; i++) {
      parts.push(part(new THREE.ConeGeometry(0.07, 0.3, 5), 0x6a5a3a, (i % 2 ? 0.14 : -0.1), 0.62, 0.2 - i * 0.18, -0.4));
    }
    mesh = meshOf(parts);
  } else if (type === 'ratking') {
    const parts = ratParts(0x5a5662, 2.1);
    parts.push(part(new THREE.CylinderGeometry(0.18, 0.2, 0.12, 8), 0xe0b030, 0, 1.13, 0.88));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      parts.push(part(new THREE.ConeGeometry(0.045, 0.14, 4), 0xe0b030, Math.cos(a) * 0.16, 1.24, 0.88 + Math.sin(a) * 0.16));
    }
    mesh = meshOf(parts);
  } else if (type === 'broodmother') {
    const parts = spiderParts(2.4, 0x241626);
    parts.push(part(new THREE.SphereGeometry(0.4, 8, 6), 0xd8d0c0, -0.5, 1.1, -0.9));
    parts.push(part(new THREE.SphereGeometry(0.34, 8, 6), 0xc8c0b0, 0.55, 1.0, -1.0));
    mesh = meshOf(parts);
  } else if (type === 'magpie') {
    flying = true;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.55, 12, 9), 0x16161e, 0, 0.2, -0.1, 0, 0, 0, 1, 0.9, 1.5),
      part(new THREE.SphereGeometry(0.4, 10, 8), 0xe8e8f0, 0, 0, 0.3, 0, 0, 0, 1, 0.7, 0.9),
      part(new THREE.SphereGeometry(0.32, 10, 8), 0x16161e, 0, 0.65, 0.55),
      part(new THREE.ConeGeometry(0.1, 0.45, 6), 0x3a3a44, 0, 0.62, 0.98, Math.PI / 2),
      part(new THREE.SphereGeometry(0.06, 6, 5), 0xf0e040, -0.14, 0.74, 0.72),
      part(new THREE.SphereGeometry(0.06, 6, 5), 0xf0e040, 0.14, 0.74, 0.72),
      part(new THREE.BoxGeometry(0.2, 0.04, 1.1), 0x2a3a6a, 0, 0.3, -1.1, -0.15),
      part(new THREE.BoxGeometry(1.1, 0.05, 0.55), 0x1c2438, -0.8, 0.45, -0.1, 0, 0, 0.35),
      part(new THREE.BoxGeometry(1.1, 0.05, 0.55), 0x1c2438, 0.8, 0.45, -0.1, 0, 0, -0.35),
    ]);
  // thornling now lives in ENEMY_VISUALS (WP-2, handled above).
  } else if (type === 'bramblewarden') {
    // boss — a hulking thicket-beast bristling with thorns, with glowing eyes,
    // thorny arms + legs. Built large (s) so it reads as a proper boss, not a rat.
    const s = 1.85;
    const parts = [
      part(new THREE.SphereGeometry(0.62 * s, 11, 9), 0x2e3a1e, 0, 0.72 * s, 0, 0, 0, 0, 1, 1.12, 1),
      part(new THREE.SphereGeometry(0.42 * s, 10, 8), 0x3a4a26, 0, 1.42 * s, 0.08 * s),
      part(new THREE.SphereGeometry(0.11 * s, 7, 6), 0xff5424, -0.19 * s, 1.52 * s, 0.34 * s),
      part(new THREE.SphereGeometry(0.11 * s, 7, 6), 0xff5424, 0.19 * s, 1.52 * s, 0.34 * s),
      part(new THREE.BoxGeometry(0.55 * s, 0.12 * s, 0.22 * s), 0x14200c, 0, 1.24 * s, 0.34 * s),
    ];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const yy = (0.5 + 0.85 * ((i % 3) / 2)) * s;
      parts.push(part(new THREE.ConeGeometry(0.1 * s, 0.5 * s, 4), 0x7a6a44, Math.cos(a) * 0.6 * s, yy, Math.sin(a) * 0.5 * s + 0.08 * s, -Math.sin(a) * 0.8, 0, -Math.cos(a) * 0.8));
    }
    for (let side = -1; side <= 1; side += 2) {
      parts.push(part(new THREE.CylinderGeometry(0.13 * s, 0.17 * s, 0.95 * s, 6), 0x2e3a1e, side * 0.72 * s, 0.82 * s, 0.08 * s, 0, 0, side * 0.5));
      parts.push(part(new THREE.ConeGeometry(0.16 * s, 0.42 * s, 5), 0x7a6a44, side * 1.08 * s, 0.5 * s, 0.08 * s, 0, 0, side * 1.5));
    }
    for (let side = -1; side <= 1; side += 2) parts.push(part(new THREE.CylinderGeometry(0.13 * s, 0.18 * s, 0.6 * s, 6), 0x14200c, side * 0.32 * s, 0.3 * s, 0));
    mesh = meshOf(parts);
  } else if (type === 'rotgrub') {
    // a segmented, sickly grub — three pale swollen segments, dark mandibles
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.3, 9, 7), 0xb8c28a, 0, 0.28, -0.3, 0, 0, 0, 1, 0.85, 1),
      part(new THREE.SphereGeometry(0.34, 9, 7), 0xc8d29a, 0, 0.3, 0.05, 0, 0, 0, 1, 0.9, 1),
      part(new THREE.SphereGeometry(0.26, 9, 7), 0x9aa876, 0, 0.28, 0.38),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0x2a1c10, -0.1, 0.36, 0.58),
      part(new THREE.SphereGeometry(0.05, 6, 5), 0x2a1c10, 0.1, 0.36, 0.58),
      part(new THREE.ConeGeometry(0.04, 0.16, 4), 0x3a2c1a, -0.09, 0.22, 0.6, 1.2),
      part(new THREE.ConeGeometry(0.04, 0.16, 4), 0x3a2c1a, 0.09, 0.22, 0.6, 1.2),
    ]);
  } else if (type === 'gloomcrawler') {
    // a low, flat shadow-crawler — near-black splayed body, pale violet eyes
    const parts = spiderParts(1.35, 0x16121e);
    parts.push(part(new THREE.SphereGeometry(0.07, 6, 5), 0xc8a8ff, -0.16, 0.5, 0.42));
    parts.push(part(new THREE.SphereGeometry(0.07, 6, 5), 0xc8a8ff, 0.16, 0.5, 0.42));
    mesh = meshOf(parts);
  } else if (type === 'gnarl') {
    // boss — the corrupted taproot: a hulking twisted trunk, rot-green sap eyes,
    // root-limbs splayed like a crown around its base
    const s = 1.9;
    const parts = [
      part(new THREE.CylinderGeometry(0.34 * s, 0.55 * s, 1.5 * s, 8), 0x2a2012, 0, 0.75 * s, 0),
      part(new THREE.SphereGeometry(0.42 * s, 9, 7), 0x33281a, 0, 1.55 * s, 0.04 * s, 0, 0, 0, 1, 0.8, 1),
      part(new THREE.SphereGeometry(0.1 * s, 7, 6), 0x8aff70, -0.17 * s, 1.6 * s, 0.3 * s),
      part(new THREE.SphereGeometry(0.1 * s, 7, 6), 0x8aff70, 0.17 * s, 1.6 * s, 0.3 * s),
      part(new THREE.ConeGeometry(0.09 * s, 0.55 * s, 5), 0x3a2c1a, -0.15 * s, 2.0 * s, -0.05 * s, 0.35),
      part(new THREE.ConeGeometry(0.08 * s, 0.45 * s, 5), 0x3a2c1a, 0.18 * s, 1.95 * s, 0, -0.3),
    ];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      parts.push(part(new THREE.ConeGeometry(0.11 * s, 0.7 * s, 5), 0x241a0e, Math.cos(a) * 0.5 * s, 0.16 * s, Math.sin(a) * 0.5 * s, -Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15));
    }
    for (let i = 0; i < 4; i++) {
      parts.push(part(new THREE.SphereGeometry(0.06 * s, 5, 4), 0x8aff70, Math.cos(i * 1.7) * 0.4 * s, (0.5 + i * 0.28) * s, Math.sin(i * 1.7) * 0.42 * s));
    }
    mesh = meshOf(parts);
  // coilrun now lives in ENEMY_VISUALS (WP-2, handled above).
  } else if (type === 'peckwarden') {
    // W10-B: a woodpecker trunk-turret — an upright bird clinging to bark, scarlet crest, long
    // chisel beak, stiff prop tail. Built a touch large so it reads as a real threat on the trunk.
    const s = 1.15;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.4 * s, 11, 9), 0x22242c, 0, 0.5 * s, 0, 0, 0, 0, 0.9, 1.35, 0.9), // dark upright body
      part(new THREE.SphereGeometry(0.28 * s, 10, 8), 0xe8ecf0, 0, 0.34 * s, 0.24 * s, 0, 0, 0, 0.85, 1.1, 0.7), // pale breast
      part(new THREE.SphereGeometry(0.26 * s, 10, 8), 0x2a2c34, 0, 1.02 * s, 0.06 * s), // head
      part(new THREE.ConeGeometry(0.12 * s, 0.5 * s, 5), 0xd8c8a0, 0, 1.06 * s, 0.42 * s, Math.PI / 2), // chisel beak
      part(new THREE.ConeGeometry(0.13 * s, 0.34 * s, 6), 0xd82820, 0, 1.3 * s, 0.0, -0.15), // scarlet crest
      part(new THREE.SphereGeometry(0.05 * s, 6, 5), 0xf0e040, -0.13 * s, 1.1 * s, 0.24 * s),
      part(new THREE.SphereGeometry(0.05 * s, 6, 5), 0xf0e040, 0.13 * s, 1.1 * s, 0.24 * s),
      part(new THREE.SphereGeometry(0.028 * s, 5, 4), 0x100c08, -0.13 * s, 1.1 * s, 0.29 * s),
      part(new THREE.SphereGeometry(0.028 * s, 5, 4), 0x100c08, 0.13 * s, 1.1 * s, 0.29 * s),
      part(new THREE.BoxGeometry(0.16 * s, 0.06 * s, 0.7 * s), 0x18181e, 0, 0.16 * s, -0.4 * s, 0.35), // stiff prop tail
      part(new THREE.BoxGeometry(0.55 * s, 0.05 * s, 0.28 * s), 0x2a2c34, -0.34 * s, 0.5 * s, -0.05 * s, 0, 0, 0.3), // folded wings
      part(new THREE.BoxGeometry(0.55 * s, 0.05 * s, 0.28 * s), 0x2a2c34, 0.34 * s, 0.5 * s, -0.05 * s, 0, 0, -0.3),
    ]);
  } else if (type === 'coilmother') {
    // boss — the great rat-snake of the Roothold: a towering pile of thick coils with a
    // rearing head, built LARGE so she reads as a proper boss on the apron.
    const s = 2.0;
    const parts = [];
    const bodyC = 0x4a3a22, bellyC = 0x6a5a34;
    for (let i = 0; i < 9; i++) {
      const a = i * 0.85;
      const rr = (0.42 - i * 0.024) * s;
      const lift = Math.min(0.9, i * 0.11) * s; // the coil pile rises as it winds inward
      parts.push(part(new THREE.SphereGeometry(rr, 9, 7), i % 2 ? bellyC : bodyC, Math.cos(a) * (0.5 - i * 0.03) * s, 0.3 * s + lift * 0.4, Math.sin(a) * (0.5 - i * 0.03) * s, 0, 0, 0, 1, 0.75, 1));
    }
    // rearing head high over the pile
    parts.push(part(new THREE.CylinderGeometry(0.13 * s, 0.2 * s, 0.9 * s, 7), bodyC, 0.2 * s, 1.15 * s, 0.2 * s, 0.35));
    parts.push(part(new THREE.SphereGeometry(0.3 * s, 10, 8), bodyC, 0.32 * s, 1.62 * s, 0.36 * s, 0, 0, 0, 1.25, 0.75, 1.1));
    parts.push(part(new THREE.SphereGeometry(0.07 * s, 6, 5), 0xffb020, 0.2 * s, 1.7 * s, 0.56 * s));
    parts.push(part(new THREE.SphereGeometry(0.07 * s, 6, 5), 0xffb020, 0.44 * s, 1.7 * s, 0.5 * s));
    parts.push(part(new THREE.SphereGeometry(0.035 * s, 5, 4), 0x140c04, 0.2 * s, 1.7 * s, 0.62 * s));
    parts.push(part(new THREE.SphereGeometry(0.035 * s, 5, 4), 0x140c04, 0.44 * s, 1.7 * s, 0.56 * s));
    parts.push(part(new THREE.ConeGeometry(0.025 * s, 0.3 * s, 4), 0xc03040, 0.34 * s, 1.56 * s, 0.72 * s, Math.PI / 2)); // tongue
    mesh = meshOf(parts);
  } else if (type === 'sable') {
    // boss — Sable the Trunkstalker: a long, low pine marten — sleek near-black body, a cream
    // throat-bib, sharp ears, a rich bushy tail. Built long rather than tall (a stalker's shape).
    const s = 1.7;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.42 * s, 11, 9), 0x241a14, 0, 0.42 * s, -0.15 * s, 0, 0, 0, 1, 0.8, 1.7), // long low body
      part(new THREE.SphereGeometry(0.3 * s, 10, 8), 0x2c2018, 0, 0.5 * s, 0.55 * s), // shoulders/neck
      part(new THREE.SphereGeometry(0.24 * s, 10, 8), 0x2c2018, 0, 0.62 * s, 0.85 * s, 0, 0, 0, 1, 0.9, 1.1), // head
      part(new THREE.SphereGeometry(0.16 * s, 8, 6), 0xe8d8b0, 0, 0.4 * s, 0.72 * s, 0, 0, 0, 1, 0.8, 0.6), // cream bib
      part(new THREE.ConeGeometry(0.07 * s, 0.16 * s, 5), 0x241a14, -0.12 * s, 0.82 * s, 0.8 * s), // ears
      part(new THREE.ConeGeometry(0.07 * s, 0.16 * s, 5), 0x241a14, 0.12 * s, 0.82 * s, 0.8 * s),
      part(new THREE.SphereGeometry(0.05 * s, 6, 5), 0xffc040, -0.09 * s, 0.66 * s, 1.02 * s), // amber eyes
      part(new THREE.SphereGeometry(0.05 * s, 6, 5), 0xffc040, 0.09 * s, 0.66 * s, 1.02 * s),
      part(new THREE.SphereGeometry(0.045 * s, 5, 4), 0x0c0806, 0, 0.58 * s, 1.08 * s), // nose
      part(new THREE.CylinderGeometry(0.09 * s, 0.13 * s, 1.0 * s, 6), 0x241a14, 0, 0.5 * s, -0.95 * s, Math.PI / 2.6), // bushy tail
      // four short strong legs
      part(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.4 * s, 5), 0x1c1410, -0.24 * s, 0.2 * s, 0.4 * s),
      part(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.4 * s, 5), 0x1c1410, 0.24 * s, 0.2 * s, 0.4 * s),
      part(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.4 * s, 5), 0x1c1410, -0.24 * s, 0.2 * s, -0.5 * s),
      part(new THREE.CylinderGeometry(0.06 * s, 0.08 * s, 0.4 * s, 5), 0x1c1410, 0.24 * s, 0.2 * s, -0.5 * s),
    ]);
  } else if (type === 'waxenqueen') {
    // boss — the Waxen Queen: a bloated amber hive matriarch fused to her wax throne —
    // banded abdomen, vestigial wings, a crown of wax spires. Stationary by design.
    const s = 2.1;
    const parts = [
      part(new THREE.SphereGeometry(0.62 * s, 12, 10), 0xd89a20, 0, 0.6 * s, -0.15 * s, 0, 0, 0, 1, 1.0, 1.3), // great abdomen
      part(new THREE.SphereGeometry(0.36 * s, 10, 8), 0x2a2418, 0, 0.85 * s, 0.55 * s), // dark thorax/head
      part(new THREE.SphereGeometry(0.09 * s, 6, 5), 0xff4030, -0.14 * s, 0.95 * s, 0.82 * s), // red eyes
      part(new THREE.SphereGeometry(0.09 * s, 6, 5), 0xff4030, 0.14 * s, 0.95 * s, 0.82 * s),
      part(new THREE.BoxGeometry(0.7 * s, 0.03 * s, 0.3 * s), 0xe8e0c8, -0.5 * s, 1.0 * s, 0.15 * s, 0, 0, 0.35), // vestigial wings
      part(new THREE.BoxGeometry(0.7 * s, 0.03 * s, 0.3 * s), 0xe8e0c8, 0.5 * s, 1.0 * s, 0.15 * s, 0, 0, -0.35),
      // the wax throne she is fused into
      part(new THREE.CylinderGeometry(0.75 * s, 0.95 * s, 0.35 * s, 9), 0xc8a040, 0, 0.16 * s, 0),
    ];
    for (let i = 0; i < 3; i++) { // dark abdomen bands
      parts.push(part(new THREE.TorusGeometry((0.56 - i * 0.08) * s, 0.06 * s, 6, 14), 0x3a2c10, 0, 0.6 * s, (-0.32 - i * 0.22) * s, Math.PI / 2));
    }
    for (let i = 0; i < 5; i++) { // crown of wax spires
      const a = (i / 5) * Math.PI * 2;
      parts.push(part(new THREE.ConeGeometry(0.07 * s, 0.3 * s, 5), 0xf0c860, Math.cos(a) * 0.22 * s, 1.24 * s, 0.5 * s + Math.sin(a) * 0.14 * s));
    }
    mesh = meshOf(parts);
  } else if (type === 'waxborn') {
    // the Queen's add: a dripping wax-drone — a soft amber blob with dark eyes and stub wings
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.26, 9, 7), 0xe0b040, 0, 0.28, 0, 0, 0, 0, 1, 1.1, 1),
      part(new THREE.SphereGeometry(0.16, 8, 6), 0xc89830, 0, 0.14, 0.02, 0, 0, 0, 1.3, 0.5, 1.3), // melted skirt
      part(new THREE.SphereGeometry(0.045, 6, 5), 0x2a1c08, -0.09, 0.38, 0.2),
      part(new THREE.SphereGeometry(0.045, 6, 5), 0x2a1c08, 0.09, 0.38, 0.2),
      part(new THREE.BoxGeometry(0.3, 0.02, 0.14), 0xf0e8d0, -0.22, 0.42, -0.04, 0, 0, 0.3),
      part(new THREE.BoxGeometry(0.3, 0.02, 0.14), 0xf0e8d0, 0.22, 0.42, -0.04, 0, 0, -0.3),
    ]);
  } else if (type === 'thornbeak') {
    // boss — Thornbeak the Impaler: a monstrous shrike king. Slate-grey body, a black bandit
    // mask, an oversized hooked beak, broad barred wings — built large to loom over the branches.
    flying = true;
    const s = 1.9;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.36 * s, 11, 9), 0x8a929c, 0, 0.18 * s, -0.05 * s, 0, 0, 0, 1, 0.9, 1.4), // body
      part(new THREE.SphereGeometry(0.28 * s, 10, 8), 0xe8ecf0, 0, 0.02 * s, 0.22 * s, 0, 0, 0, 1, 0.7, 0.8), // pale breast
      part(new THREE.SphereGeometry(0.24 * s, 9, 8), 0x9aa2ac, 0, 0.48 * s, 0.38 * s), // head
      part(new THREE.BoxGeometry(0.4 * s, 0.14 * s, 0.18 * s), 0x1a1c20, 0, 0.5 * s, 0.4 * s), // black bandit mask
      part(new THREE.ConeGeometry(0.1 * s, 0.42 * s, 5), 0x14161a, 0, 0.44 * s, 0.72 * s, Math.PI / 2), // big hooked beak
      part(new THREE.SphereGeometry(0.06 * s, 6, 5), 0xffc030, -0.12 * s, 0.54 * s, 0.48 * s), // amber eyes
      part(new THREE.SphereGeometry(0.06 * s, 6, 5), 0xffc030, 0.12 * s, 0.54 * s, 0.48 * s),
      part(new THREE.BoxGeometry(0.16 * s, 0.03 * s, 0.85 * s), 0x3a4048, 0, 0.22 * s, -0.75 * s, -0.1), // long tail
      part(new THREE.BoxGeometry(0.95 * s, 0.05 * s, 0.44 * s), 0x6a737e, -0.65 * s, 0.34 * s, -0.05 * s, 0, 0, 0.34), // wings
      part(new THREE.BoxGeometry(0.95 * s, 0.05 * s, 0.44 * s), 0x6a737e, 0.65 * s, 0.34 * s, -0.05 * s, 0, 0, -0.34),
      // thorn talons
      part(new THREE.ConeGeometry(0.05 * s, 0.22 * s, 4), 0x2a2018, -0.16 * s, -0.02 * s, 0.2 * s, Math.PI),
      part(new THREE.ConeGeometry(0.05 * s, 0.22 * s, 4), 0x2a2018, 0.16 * s, -0.02 * s, 0.2 * s, Math.PI),
    ]);
  } else if (type === 'skyreaver') {
    // boss — Skyreaver, the Redtail: the apex. A great red-tailed hawk — rich russet body, a
    // banded rufous tail, fierce gold eyes, an immense wingspan. The postcard's living centre.
    flying = true;
    const s = 2.2;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.4 * s, 12, 10), 0x8a4a28, 0, 0.2 * s, -0.05 * s, 0, 0, 0, 1, 0.92, 1.45), // russet body
      part(new THREE.SphereGeometry(0.3 * s, 10, 8), 0xe8d0b0, 0, 0.04 * s, 0.26 * s, 0, 0, 0, 1, 0.75, 0.8), // cream breast
      part(new THREE.SphereGeometry(0.26 * s, 10, 8), 0x6a3a20, 0, 0.52 * s, 0.4 * s), // head
      part(new THREE.ConeGeometry(0.1 * s, 0.34 * s, 5), 0xf0c030, 0, 0.48 * s, 0.72 * s, Math.PI / 2), // gold hooked beak
      part(new THREE.SphereGeometry(0.07 * s, 7, 6), 0xffd020, -0.13 * s, 0.58 * s, 0.5 * s), // fierce gold eyes
      part(new THREE.SphereGeometry(0.07 * s, 7, 6), 0xffd020, 0.13 * s, 0.58 * s, 0.5 * s),
      part(new THREE.SphereGeometry(0.035 * s, 5, 4), 0x140c06, -0.13 * s, 0.58 * s, 0.56 * s),
      part(new THREE.SphereGeometry(0.035 * s, 5, 4), 0x140c06, 0.13 * s, 0.58 * s, 0.56 * s),
      // the banded RED tail — the signature
      part(new THREE.BoxGeometry(0.5 * s, 0.05 * s, 0.7 * s), 0xc84824, 0, 0.24 * s, -0.8 * s, -0.12),
      part(new THREE.BoxGeometry(0.5 * s, 0.055 * s, 0.16 * s), 0x2a1810, 0, 0.235 * s, -1.02 * s, -0.12), // dark terminal band
      // immense wings, swept
      part(new THREE.BoxGeometry(1.5 * s, 0.06 * s, 0.6 * s), 0x7a3e22, -1.0 * s, 0.4 * s, -0.05 * s, 0, 0.1, 0.36),
      part(new THREE.BoxGeometry(1.5 * s, 0.06 * s, 0.6 * s), 0x7a3e22, 1.0 * s, 0.4 * s, -0.05 * s, 0, -0.1, -0.36),
      part(new THREE.BoxGeometry(0.5 * s, 0.05 * s, 0.34 * s), 0x5a2e18, -1.7 * s, 0.44 * s, -0.1 * s, 0, 0.2, 0.5), // wingtips
      part(new THREE.BoxGeometry(0.5 * s, 0.05 * s, 0.34 * s), 0x5a2e18, 1.7 * s, 0.44 * s, -0.1 * s, 0, -0.2, -0.5),
      // great talons
      part(new THREE.ConeGeometry(0.06 * s, 0.26 * s, 4), 0xd8b830, -0.18 * s, -0.04 * s, 0.22 * s, Math.PI),
      part(new THREE.ConeGeometry(0.06 * s, 0.26 * s, 4), 0xd8b830, 0.18 * s, -0.04 * s, 0.22 * s, Math.PI),
    ]);
  } else if (type === 'condor') {
    // carrion elite — a huge, drab vulture-condor: dark ragged body, a bald pinkish head, a broad
    // slow wingspan. Reads as a drifting shadow that waits (E9).
    flying = true;
    const s = 1.8;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.4 * s, 11, 9), 0x2c2822, 0, 0.16 * s, -0.05 * s, 0, 0, 0, 1, 0.85, 1.4), // dark body
      part(new THREE.SphereGeometry(0.22 * s, 9, 8), 0x24201a, 0, 0.4 * s, 0.15 * s), // ruff/neck base
      part(new THREE.SphereGeometry(0.16 * s, 9, 8), 0xc89890, 0, 0.56 * s, 0.32 * s), // bald pink head
      part(new THREE.ConeGeometry(0.08 * s, 0.26 * s, 5), 0x3a3026, 0, 0.5 * s, 0.56 * s, Math.PI / 2), // hooked beak
      part(new THREE.SphereGeometry(0.04 * s, 6, 5), 0x1a1410, -0.08 * s, 0.6 * s, 0.42 * s),
      part(new THREE.SphereGeometry(0.04 * s, 6, 5), 0x1a1410, 0.08 * s, 0.6 * s, 0.42 * s),
      part(new THREE.BoxGeometry(1.4 * s, 0.05 * s, 0.6 * s), 0x241f19, -0.95 * s, 0.3 * s, -0.05 * s, 0, 0, 0.22), // broad slow wings
      part(new THREE.BoxGeometry(1.4 * s, 0.05 * s, 0.6 * s), 0x241f19, 0.95 * s, 0.3 * s, -0.05 * s, 0, 0, -0.22),
      part(new THREE.BoxGeometry(0.4 * s, 0.05 * s, 0.5 * s), 0x1c1814, 0, 0.12 * s, -0.8 * s, -0.15), // stubby tail
    ]);
  } else if (type === 'longshadow') {
    // ★1 boss — Longshadow, the Ghost of the Scarp: a lean tawny mountain lion. Long low body, a
    // heavy tail, pale muzzle — built long and low, a stalker's silhouette (mirrors Sable's shape).
    const s = 1.9;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.44 * s, 11, 9), 0xb08a58, 0, 0.5 * s, -0.15 * s, 0, 0, 0, 1, 0.85, 1.8), // long low body
      part(new THREE.SphereGeometry(0.32 * s, 10, 8), 0xba9460, 0, 0.56 * s, 0.6 * s), // shoulders
      part(new THREE.SphereGeometry(0.28 * s, 10, 8), 0xc09a66, 0, 0.66 * s, 0.95 * s, 0, 0, 0, 1.05, 0.95, 1), // head
      part(new THREE.SphereGeometry(0.18 * s, 8, 6), 0xe8dcc0, 0, 0.5 * s, 1.06 * s, 0, 0, 0, 1, 0.7, 0.6), // pale muzzle
      part(new THREE.ConeGeometry(0.08 * s, 0.14 * s, 5), 0x8a6a40, -0.14 * s, 0.86 * s, 0.92 * s), // ears
      part(new THREE.ConeGeometry(0.08 * s, 0.14 * s, 5), 0x8a6a40, 0.14 * s, 0.86 * s, 0.92 * s),
      part(new THREE.SphereGeometry(0.05 * s, 6, 5), 0xd8e020, -0.1 * s, 0.7 * s, 1.14 * s), // pale-gold eyes
      part(new THREE.SphereGeometry(0.05 * s, 6, 5), 0xd8e020, 0.1 * s, 0.7 * s, 1.14 * s),
      part(new THREE.SphereGeometry(0.04 * s, 5, 4), 0x1a120c, 0, 0.62 * s, 1.2 * s), // nose
      part(new THREE.CylinderGeometry(0.1 * s, 0.06 * s, 1.3 * s, 6), 0xb08a58, 0.05 * s, 0.5 * s, -1.05 * s, Math.PI / 2.3), // heavy tail
      part(new THREE.CylinderGeometry(0.07 * s, 0.09 * s, 0.5 * s, 5), 0x9a7848, -0.26 * s, 0.24 * s, 0.5 * s), // legs
      part(new THREE.CylinderGeometry(0.07 * s, 0.09 * s, 0.5 * s, 5), 0x9a7848, 0.26 * s, 0.24 * s, 0.5 * s),
      part(new THREE.CylinderGeometry(0.07 * s, 0.09 * s, 0.5 * s, 5), 0x9a7848, -0.26 * s, 0.24 * s, -0.55 * s),
      part(new THREE.CylinderGeometry(0.07 * s, 0.09 * s, 0.5 * s, 5), 0x9a7848, 0.26 * s, 0.24 * s, -0.55 * s),
    ]);
  } else if (type === 'stormcrown') {
    // ★2 superboss — Stormcrown, the Golden Eagle: the mountain king. Immense — dark-gold body, a
    // golden nape, a vast wingspan, fierce amber eyes. Built biggest of all the birds (the apex).
    flying = true;
    const s = 2.5;
    mesh = meshOf([
      part(new THREE.SphereGeometry(0.42 * s, 12, 10), 0x5a4020, 0, 0.22 * s, -0.05 * s, 0, 0, 0, 1, 0.95, 1.5), // dark-gold body
      part(new THREE.SphereGeometry(0.3 * s, 10, 8), 0x6a4c26, 0, 0.06 * s, 0.28 * s, 0, 0, 0, 1, 0.75, 0.85), // breast
      part(new THREE.SphereGeometry(0.28 * s, 10, 8), 0x4a3418, 0, 0.56 * s, 0.42 * s), // head
      part(new THREE.SphereGeometry(0.24 * s, 10, 8), 0xd8b048, 0, 0.62 * s, 0.28 * s, 0, 0, 0, 1, 0.7, 0.7), // golden nape
      part(new THREE.ConeGeometry(0.11 * s, 0.36 * s, 5), 0xe8c040, 0, 0.52 * s, 0.76 * s, Math.PI / 2), // great gold beak
      part(new THREE.SphereGeometry(0.07 * s, 7, 6), 0xffb020, -0.13 * s, 0.62 * s, 0.54 * s), // fierce amber eyes
      part(new THREE.SphereGeometry(0.07 * s, 7, 6), 0xffb020, 0.13 * s, 0.62 * s, 0.54 * s),
      part(new THREE.SphereGeometry(0.035 * s, 5, 4), 0x140c06, -0.13 * s, 0.62 * s, 0.6 * s),
      part(new THREE.SphereGeometry(0.035 * s, 5, 4), 0x140c06, 0.13 * s, 0.62 * s, 0.6 * s),
      part(new THREE.BoxGeometry(0.5 * s, 0.06 * s, 0.8 * s), 0x4a3418, 0, 0.26 * s, -0.85 * s, -0.12), // broad tail
      // vast wings, swept
      part(new THREE.BoxGeometry(1.8 * s, 0.07 * s, 0.66 * s), 0x5a4020, -1.2 * s, 0.42 * s, -0.05 * s, 0, 0.1, 0.32),
      part(new THREE.BoxGeometry(1.8 * s, 0.07 * s, 0.66 * s), 0x5a4020, 1.2 * s, 0.42 * s, -0.05 * s, 0, -0.1, -0.32),
      part(new THREE.BoxGeometry(0.6 * s, 0.06 * s, 0.4 * s), 0x3e2c14, -2.05 * s, 0.46 * s, -0.1 * s, 0, 0.22, 0.46), // fingered tips
      part(new THREE.BoxGeometry(0.6 * s, 0.06 * s, 0.4 * s), 0x3e2c14, 2.05 * s, 0.46 * s, -0.1 * s, 0, -0.22, -0.46),
      part(new THREE.ConeGeometry(0.07 * s, 0.3 * s, 4), 0xe8c040, -0.2 * s, -0.05 * s, 0.24 * s, Math.PI), // great talons
      part(new THREE.ConeGeometry(0.07 * s, 0.3 * s, 4), 0xe8c040, 0.2 * s, -0.05 * s, 0.24 * s, Math.PI),
    ]);
  } else {
    mesh = meshOf(ratParts());
  }
  const group = new THREE.Group();
  group.add(mesh);
  return { group, body: mesh, flying };
}

const BUSH_BALLS = [
  { c: [0, 0.42, 0], r: 0.5, hex: 0x2f6a2a },
  { c: [0.37, 0.34, 0.15], r: 0.36, hex: 0x3a7b31 },
  { c: [-0.34, 0.32, -0.12], r: 0.35, hex: 0x2c5f27 },
  { c: [0.02, 0.36, -0.33], r: 0.33, hex: 0x356f2e },
  { c: [0.06, 0.75, 0.03], r: 0.27, hex: 0x448c3a },
];
// Points on the visible surface of a set of balls: a golden-angle spiral per ball (evenly spread,
// never in rows), more on a bigger ball, none in the dirt and none inside a neighbouring ball.
// `br` is the berry's radius: the count per ball keeps the same COVER (berries per unit of surface,
// in berry-sized units) on a small bush of its own and on a big decor host.
export function bushBerrySpots(balls = BUSH_BALLS, br = 0.08) {
  const out = [];
  balls.forEach((s, si) => {
    const n = Math.max(5, Math.round(0.55 * (s.r * s.r) / (br * br)));
    for (let i = 0; i < n; i++) {
      const y = 0.9 - (i + 0.5) * (1.3 / n);           // from the crown down to the skirt
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      const th = i * 2.39996 + si * 1.3;
      const d = [Math.cos(th) * rr, y, Math.sin(th) * rr];
      const p = [s.c[0] + d[0] * s.r, s.c[1] + d[1] * s.r, s.c[2] + d[2] * s.r];
      if (p[1] < 0.14) continue;
      if (balls.some((o, oi) => oi !== si && Math.hypot(p[0] - o.c[0], p[1] - o.c[1], p[2] - o.c[2]) < o.r - 0.02)) continue;
      out.push({ p, d });
    }
  });
  return out;
}
export const BUSH_BERRY_COUNT = bushBerrySpots().length; // test/forage.mjs holds the bush to "heavy"

// THE BUSH'S TWO STATES AND THE MOMENTS BETWEEN THEM, as a pure function of the clock so
// test/forage.mjs can walk it without a renderer. `st` is entities.js's record for the node:
//   { ripe, since, phase, grew }  ripe: berries on it; since: when it last changed (ms);
//   grew: true when the change was a REGROW (the berries swell in rather than just being there).
//   ripe  the berries show and breathe (3% at about 0.4 Hz), the rings at full strength; just
//         regrown, they swell in from nothing over BUSH_GROW_MS with a small overshoot.
//   bare  just picked, the berries shrink away over BUSH_PLUCK_MS and the bush's own leaves (if it
//         has any) rustle, a squash and back; then no berries, the leaf ring dimmed, the berry ring
//         out: the patch is still there to come back to, and plainly empty.
// Writes only the node's own child transforms and ring opacities.
export const BUSH_GROW_MS = 420;
export const BUSH_PLUCK_MS = 240;
export const BUSH_RUSTLE_MS = 360;
export function poseBush(group, st, nowMs) {
  const f = group && group.userData && group.userData.forage;
  if (!f || !st) return;
  const age = Math.max(0, nowMs - (st.since || 0));
  let k;
  if (st.ripe) {
    k = 1;
    if (st.grew && age < BUSH_GROW_MS) {
      const u = age / BUSH_GROW_MS;                  // easeOutBack: a swell that overshoots a little
      const c1 = 1.70158, c3 = c1 + 1;
      k = 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
    }
    if (f.body) f.body.scale.set(1, 1, 1);
    f.rings[0].material.opacity = f.ringOpacity[0];
    f.rings[1].material.opacity = f.ringOpacity[1];
  } else {
    k = age < BUSH_PLUCK_MS ? 1 - age / BUSH_PLUCK_MS : 0;
    let sq = 0;
    if (age < BUSH_RUSTLE_MS) { const u = age / BUSH_RUSTLE_MS; sq = Math.sin(u * Math.PI * 2) * (1 - u); }
    if (f.body) f.body.scale.set(1 + 0.07 * sq, 1 - 0.11 * sq, 1 + 0.07 * sq);
    f.rings[0].material.opacity = f.ringOpacity[0] * 0.35;
    f.rings[1].material.opacity = 0;
  }
  f.berries.visible = k > 0.001;
  f.berries.scale.setScalar(Math.max(0.001, k));
  f.berries.position.set(0, f.mid * (1 - k), 0);           // swell and shrink about the bush's middle
}

// The decor bush `prop` (props.js, standing at `centre`, its tile's world centre) as leaf balls in the
// frame of a node at (nx, nz). buildProp turns a prop by `rot` about Y and scales it by `scale`, and
// this is that transform, applied to the same BUSH_LEAVES table props.js builds the bush from.
export function bushHostFrom(prop, nx, nz, centre) {
  const s = prop.scale || 1, cr = Math.cos(prop.rot || 0), sr = Math.sin(prop.rot || 0);
  const ox = centre.x - nx, oz = centre.z - nz;
  return {
    balls: BUSH_LEAVES.map(([r, , x, y, z]) => ({ c: [ox + s * (x * cr + z * sr), s * y, oz + s * (-x * sr + z * cr)], r: s * r })),
  };
}

export const BUSH_BERRIES_MIN = 5;
export const BUSH_BERRIES_MAX = 11;
export function bushHandful(spots, seed = 1) {
  const rnd = mulberry32(((Number(seed) || 1) * 2654435761) >>> 0);
  const n = Math.min(spots.length, BUSH_BERRIES_MIN + Math.floor(rnd() * (BUSH_BERRIES_MAX - BUSH_BERRIES_MIN + 1)));
  const order = spots.map((s, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return order.slice(0, n).sort((a, b) => a - b).map((i) => spots[i]);
}
export function createNodeMesh(type, host = null, seed = 1) {
  let own = null;     // a body the prop kit modelled
  let berries = null;
  let ext = 0.76;   // how far the bush reaches from its centre, for the rings
  let mid = 0.45;   // the height its berries swell about
  if (type === 'berrybush') {
    const balls = host && host.balls && host.balls.length ? host.balls : BUSH_BALLS;
    if (balls === BUSH_BALLS) own = bushLeaves(BUSH_BALLS, seed);
    ext = Math.max(...balls.map((b) => Math.hypot(b.c[0], b.c[2]) + b.r));
    mid = balls.reduce((a, b) => a + b.c[1], 0) / balls.length;
    const br = balls === BUSH_BALLS ? 0.08 : 0.1;
    const bp = [], sit = own ? 0.4 : 1.1;   // (a decor bush's leaves stand off its balls, so its berries sit further out)
    for (const { p, d } of bushHandful(bushBerrySpots(balls, br), seed)) {
      bp.push(part(new THREE.SphereGeometry(br, 8, 6), 0xd42a33, p[0] + d[0] * br * sit, p[1] + d[1] * br * sit, p[2] + d[2] * br * sit));
      // the shine: one cream fleck up and out of each berry, which is most of what makes it cute
      bp.push(part(new THREE.SphereGeometry(br * 0.3, 5, 4), 0xffe6dc, p[0] + d[0] * br * (sit + 0.7), p[1] + d[1] * br * (sit + 0.35) + br * 0.45, p[2] + d[2] * br * (sit + 0.7)));
    }
    berries = meshOf(bp);
  } else if (type === 'mushroom') own = nodeCaps();
  else own = sapStub();
  // CRAFT UI — THE HARVEST RING. A gatherable node used to be the only interactable in the
  // game with no ground mark at all: a chest has its silhouette, a loot drop has its light
  // pillar, and a berry bush was a bush. The ring both says "this one is worked" and says
  // WHICH TRADE works it, because the leaf is CRAFT_ACCENT.forage from craftpalette.js: the
  // single source the Foraging window's basket and the Gather prompt read too (they reach it
  // as --craft-forage, which ui.js declares on :root from that same table). So the ring on the
  // ground, the prompt over it and the window it stocks are recognisably one craft, and stay
  // that way. The berry red beside it is this ring's own colour and lives nowhere else.
  //
  // Flat, unlit, and depthWrite:false so it lies on the floor without z-fighting the terrain
  // or punching a hole in anything drawn after it. It is a child of the group, so the node's
  // existing visible/position handling (entities.spawnNode, net.js's 'node' event) reaches it
  // untouched.
  const group = new THREE.Group();
  const body = own;   // a bush wearing a decor host has no leaves of its own
  if (body) group.add(body);
  const ringMat = (hex, opacity) => new THREE.MeshBasicMaterial({
    color: hex, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false,
  });
  // A berry bush's rings sit just outside its own skirt (or its host's); the other nodes keep theirs.
  const [li, lo, bi, bo] = type === 'berrybush' ? [ext + 0.1, ext + 0.28, ext - 0.04, ext + 0.04] : [0.74, 0.92, 0.6, 0.68];
  const leaf = new THREE.Mesh(new THREE.RingGeometry(li, lo, 26), ringMat(CRAFT_ACCENT.forage, 0.34));
  const berry = new THREE.Mesh(new THREE.RingGeometry(bi, bo, 26), ringMat(0xc2453c, 0.26));
  for (const r of [leaf, berry]) {
    r.rotation.x = -Math.PI / 2;
    r.position.y = 0.02;
    r.renderOrder = 1;
    group.add(r);
  }
  if (berries) {
    group.add(berries);
    // What setNodeActive / tickNodes reach for. Only a berry bush has them: every other node keeps
    // the old rule (the whole node hides when it is spent).
    group.userData.forage = { body, berries, mid, rings: [leaf, berry], ringOpacity: [0.34, 0.26] };
  }
  return group;
}

// ---------------------------------------------------------------------------
// Ground loot marker: rarity-tinted gem + light pillar
// ---------------------------------------------------------------------------
export function createLootMarker(rarity = 0) {
  const color = new THREE.Color(RARITIES[rarity || 0].color);
  const group = new THREE.Group();
  const gem = new THREE.Mesh(
    paint(new THREE.OctahedronGeometry(0.18, 0), color.getHex()),
    glowMaterial,
  );
  gem.position.y = 0.45;
  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.22, 2.2, 8, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
  );
  pillar.position.y = 1.1;
  group.add(gem, pillar);
  group.userData.gem = gem;
  return group;
}

// ---------------------------------------------------------------------------
// Acorn geometry (instanced in world rendering) — the game's currency, so it
// should read as an unmistakable silhouette from across a zone: a two-tone
// nut (warm body + darker beret cap) with a little stem. #33 (WP-E): sized
// ~18% bigger than the old plain-sphere version, same merged-geometry +
// vertex-color contract so InstancedMesh / acornMaterial / acornGoldMaterial
// callers are untouched.
// ---------------------------------------------------------------------------
export const ACORN_COLORS = Object.freeze({ body: 0xb07840, cap: 0x5a3820, stem: 0x3a2414 }); // warm nut-brown, darker beret-brown
export const ACORN_GOLD = Object.freeze({ body: 0xf5c623, cap: 0xb8860a, stem: 0x7a5008 });    // rich gold, warm amber
// The acorn's primitives in its own frame (nut tip down at y -0.018, stem top at 0.637: shared/facegeom.js
// ACORN_NATIVE). `seg` is [nut, cap, stem] tessellation: the world's acorn is 12/12/6 as it always was; the
// one a tree squirrel holds in its teeth (heldAcornParts) is a few pixels tall and pays morph memory per
// vertex, so it uses fewer.
function acornPrimitives(C, seg = [12, 12, 6]) {
  return [
    // body — an egg-shaped sphere, fuller at the base
    part(new THREE.SphereGeometry(0.212, seg[0], Math.round(seg[0] * 10 / 12)), C.body, 0, 0.236, 0, 0, 0, 0, 1, 1.2, 1),
    // cap — flattened + slightly overhanging so it drapes over the body's crown like a beret
    part(new THREE.SphereGeometry(0.224, seg[1], Math.round(seg[1] * 8 / 12)), C.cap, 0, 0.40, 0, 0, 0, 0, 1.08, 0.58, 1.08),
    // stem — short, thin, poking up through the cap
    part(new THREE.CylinderGeometry(0.035, 0.035, 0.142, seg[2]), C.stem, 0, 0.566, 0),
  ];
}
export function createAcornGeometry(golden = false) {
  return mergeGeometries(acornPrimitives(golden ? ACORN_GOLD : ACORN_COLORS));
}
const HELD_SEG = [9, 10, 4];
function heldAcornParts(show) {
  const A = ACORN_HELD, k = heldAcornScale(A);
  const m = new THREE.Matrix4().makeTranslation(A.c[0], A.c[1], A.c[2])
    .multiply(new THREE.Matrix4().makeRotationY(-A.yaw))
    .multiply(new THREE.Matrix4().makeRotationZ(-Math.PI / 2 + A.roll))
    .multiply(new THREE.Matrix4().makeScale(k, k, k))
    .multiply(new THREE.Matrix4().makeTranslation(0, -A.bite, 0));
  const parts = acornPrimitives(ACORN_COLORS, HELD_SEG).map((g) => g.applyMatrix4(m));
  if (!show) for (const g of parts) { const pos = g.attributes.position; for (let i = 0; i < pos.count; i++) pos.setXYZ(i, A.c[0], A.c[1], A.c[2]); }
  return parts;
}
export const acornMaterial = actorMaterial;
export const acornGoldMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.4, emissive: 0x664400 });

// ---------------------------------------------------------------------------
// THE TOP SQWIRL BADGE — a gold acorn with a crown hanging off its shoulder
// ---------------------------------------------------------------------------
// The owner's brief, verbatim: "a gold acorn above their head with a gold crown hanging off the
// side diagonally (so instead of a crown made of acorns, a gold acorn with a crown on it)".
//
// WHY THE GAME'S OWN ACORN. createAcornGeometry(golden) already IS the currency silhouette every
// player has looked at ten thousand times, and it already has a gold colourway (#33/WP-E). Making
// a second nut here would put two slightly different acorns in one frame, which is worse than no
// badge at all. So the acorn is the shipping mesh, unmodified, and only its MATERIAL is new.
//
// READABILITY AT PLAY DISTANCE. enemyvisuals.js's header sets the house calibration: a thing in
// this game gets about 40 px on screen and has to read from its OUTLINE, not its detail. Two
// consequences are baked into the numbers below. First, size: the acorn is left at its native
// ~0.64 world units (a squirrel's nameplate sits at 1.7, so the badge is roughly a third of the
// body's height) rather than shrunk to "jewellery" scale, because a 0.3-unit acorn is ~15 px and
// reads as a smudge. Second, the crown is deliberately SEPARATED from the nut and tipped, so the
// two shapes break each other's outline: a crown sitting concentrically on top would merge into
// the acorn's cap at distance and the whole badge would read as one lumpy blob. The diagonal is
// what makes it legible, not just what the brief asked for.
//
// EMISSIVE, not just gold. The badge has to hold up in the Depths and under the Elderwood's fog,
// where a purely lit gold goes brown. Its material carries a strong emissive so the nut glows
// from inside, and is `transparent` so a handoff can fade it in (a shared material could not:
// fading one holder's badge would fade every acorn in the world).
export function createTopSqwirlBadge() {
  const group = new THREE.Group();

  const nutMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.32, metalness: 0.55,
    emissive: 0x8a6410, transparent: true, opacity: 1, depthWrite: true,
  });
  const nut = new THREE.Mesh(createAcornGeometry(true), nutMat);
  nut.castShadow = false; // an ornament floating in mid-air casting a shadow on its owner reads as a bug
  group.add(nut);

  // The crown: a rim, five points, five beads. Built from the same primitive vocabulary the props
  // in this file use (part() bakes the transform into the geometry, meshOf merges the lot into one
  // draw call) so it costs one mesh, not eleven.
  const RIM_R = 0.115, POINTS = 5;
  const crownParts = [
    part(new THREE.TorusGeometry(RIM_R, 0.030, 6, 16), 0xffcf3a, 0, 0, 0, -Math.PI / 2),
  ];
  for (let i = 0; i < POINTS; i++) {
    const a = (i / POINTS) * Math.PI * 2;
    const x = Math.sin(a) * RIM_R, z = Math.cos(a) * RIM_R;
    crownParts.push(part(new THREE.ConeGeometry(0.036, 0.115, 6), 0xffcf3a, x, 0.075, z));
    crownParts.push(part(new THREE.SphereGeometry(0.024, 6, 5), 0xfff0b4, x, 0.148, z));
  }
  const crownMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.28, metalness: 0.6,
    emissive: 0x9a7414, transparent: true, opacity: 1,
  });
  const crown = meshOf(crownParts, crownMat);
  crown.castShadow = false;
  // Hung off the acorn's upper-right shoulder and tipped over, so it looks placed on a nut rather
  // than balanced on one. rz = -1.02 swings the crown's own +Y out to (sin1.02, cos1.02) ≈
  // (0.85, 0.52) — up and to the side — and the small rx keeps it from reading as a flat decal
  // from the fixed isometric camera.
  crown.position.set(0.215, 0.345, 0.045);
  crown.rotation.set(0.22, 0, -1.02);
  group.add(crown);

  // A 15% bump over the native acorn. Measured against the 40 px rule on a 390-wide phone at the
  // resting zoom, where the badge is the smallest it ever legitimately gets: at 1.0 the crown's
  // points merge into the nut, and this is the least scale at which the two shapes still separate.
  group.scale.setScalar(1.15);

  // The two materials are the badge's own, so the caller can fade the whole thing with one call
  // and dispose it cleanly when the crown moves on.
  group.userData.mats = [nutMat, crownMat];
  return group;
}

// ---------------------------------------------------------------------------
// Nametags + damage numbers
// ---------------------------------------------------------------------------
// TOP SQWIRL — the gold the title is drawn in. One constant, shared with the leaderboard row and
// the chat prefix through topsqwirl.js, so the three surfaces cannot drift to three golds.
export const TITLE_GOLD = '#ffd24a';
const TAG_W = 256;              // canvas width; the plate's world width (2.6) is a hard max
const TAG_TEXT_MAX = 244;       // usable width inside the stroke, in canvas pixels
const TITLE_LINE_H = 27;        // how much taller the plate gets when the title needs its own line

// A sqwirl that has left for good (gone home, changed its look, its zone closed) gives its shapes back to the graphics card:
// taking it out of the scene does not. What many bodies share says so (userData.shared) and is left alone.
export function disposeActor(group) {
  group.traverse((o) => {
    if (o.geometry && !o.isSprite && !o.geometry.userData?.shared) o.geometry.dispose();
    if (o.isSprite && !o.material.userData?.shared) { o.material.map?.dispose(); o.material.dispose(); }
  });
}
export function createNameTag(name, color = '#f0d8a0', sub = '', title = '') {
  const canvas = document.createElement('canvas');
  canvas.width = TAG_W;
  const ctx = canvas.getContext('2d');
  const baseH = sub ? 84 : 64;
  const baseY = sub ? 0.85 : 0.65;
  canvas.height = baseH;

  // TOP SQWIRL — LAYOUT. The title goes BEFORE the name on the same line, which is what reads as a
  // title ("Top Sqwirl Hazel") rather than as a second label. But the plate has a fixed world
  // width (2.6 units, and camassist.TAG_REF_WIDTH is calibrated against exactly that) so it cannot
  // be allowed to grow sideways — a wider plate would overlap its neighbours and blow the
  // nameplate-overlap budget. So when "Top Sqwirl " + the name will not fit, the title WRAPS onto
  // its own line above and the plate grows UPWARD instead. Upward is free: sprite.center is
  // (0.5, 0), so the plate is anchored at its bottom edge and extra height lifts away from the
  // squirrel's head rather than sinking into it.
  let extra = 0;
  let hFactor = 1; // canvas.height / baseH — the plate's own height multiplier, tracked so the
                   // resize below can be applied RELATIVELY. That matters: several spawn sites
                   // (bosses, stations, portals) overwrite sprite.scale straight after this
                   // function returns, and applyZoomScale captures its base lazily for exactly
                   // that reason. Writing an absolute height here would undo both.
  const relayout = () => {
    let ownLine = false;
    if (title) {
      ctx.font = 'bold 26px Trebuchet MS, sans-serif';
      ownLine = ctx.measureText(`${title} ${name}`).width > TAG_TEXT_MAX;
    }
    extra = ownLine ? TITLE_LINE_H : 0;
    // TOP SQWIRL: how many text lines the plate is carrying. Published on the tag because
    // topsqwirl.js has to lift the floating badge clear of a plate that just grew a line, and
    // reading it off sprite.scale would be reading a number camassist's zoom pass also writes.
    tag.lines = ownLine ? 2 : 1;
    const h = baseH + extra;
    const f = h / baseH;
    if (f === hFactor) return;
    if (canvas.height !== h) canvas.height = h; // resetting height also clears the canvas — redraw follows
    const grow = f / hFactor;
    hFactor = f;
    if (tag.baseScale) {
      tag.baseScale.y *= grow;
      sprite.scale.set(tag.baseScale.x * tag.zoomScale, tag.baseScale.y * tag.zoomScale, 1);
    } else {
      sprite.scale.y *= grow;
    }
  };

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true }));
  sprite.scale.set(2.6, baseY, 1);
  sprite.center.set(0.5, 0);
  // Draw on top of the WHOLE world — opaque (via depthTest:false) AND any nearer
  // transparent geometry (faded decks, portal beams, fog) that would otherwise
  // paint over it in the back-to-front sort as the camera angle/zoom changes.
  sprite.renderOrder = 9990;

  const tag = { sprite, hpFrac: 1, lines: 1 };
  // ZOOM-INVARIANT SIZING. The sprite is world-scaled, so the frame shrinking around it draws it
  // bigger; main.js multiplies every live plate by camassist.tagScale() each frame to cancel that
  // above the resting zoom. The BASE is captured on the first call rather than read here, because
  // several spawn sites (bosses, stations, portals) overwrite sprite.scale immediately after this
  // function returns — capturing at creation would freeze the pre-override size and every boss
  // plate would snap to 2.6×0.65 the first time the player zoomed in.
  tag.zoomScale = 1;
  tag.baseScale = null;
  tag.applyZoomScale = (f) => {
    if (tag.zoomScale === f) return;
    if (!tag.baseScale) tag.baseScale = { x: sprite.scale.x, y: sprite.scale.y };
    tag.zoomScale = f;
    sprite.scale.set(tag.baseScale.x * f, tag.baseScale.y * f, 1);
  };
  // CREATURES IN A CROWD: 'full' is name and bar, 'bar' only the bar, 'none' nothing (main.js crowdTags picks)
  tag.mode = 'full';
  tag.setMode = (m) => { if (m === tag.mode) return; const was = tag.mode; tag.mode = m; sprite.visible = m !== 'none'; if (m !== 'none' && (tag.stale || was !== 'none' || tag.drawn !== m)) tag.redraw(); };
  tag.redraw = (hpFrac = tag.hpFrac) => {
    tag.hpFrac = hpFrac;
    if (tag.mode === 'none') { tag.stale = true; return; }
    tag.stale = false; tag.drawn = tag.mode;
    ctx.clearRect(0, 0, TAG_W, canvas.height);
    const bare = tag.mode === 'bar';
    ctx.font = 'bold 26px Trebuchet MS, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    const nameY = 34 + extra;
    // A name too long for the plate is set smaller, never cut off (THE HEART OF THE HOLLOWING lost both its ends).
    const wide = Math.max(ctx.measureText(name).width, title && extra ? ctx.measureText(title).width : 0);
    if (wide > TAG_W - 12) ctx.font = `bold ${Math.max(14, Math.floor(26 * (TAG_W - 12) / wide))}px Trebuchet MS, sans-serif`;
    if (bare) { /* the bar speaks for it */ } else if (title && extra) {
      // Two lines: the title rides above, centered, in gold.
      ctx.strokeText(title, 128, 34);
      ctx.fillStyle = TITLE_GOLD;
      ctx.fillText(title, 128, 34);
      ctx.strokeText(name, 128, nameY);
      ctx.fillStyle = color;
      ctx.fillText(name, 128, nameY);
    } else if (title) {
      // One line, two inks: measured and laid out from the left so the PAIR is centered. Drawn
      // stroke-then-fill per run (rather than stroking the whole string once) so the black
      // outline never paints over the neighbouring run's gold.
      const tw = ctx.measureText(`${title} `).width;
      const nw = ctx.measureText(name).width;
      let x = 128 - (tw + nw) / 2;
      ctx.textAlign = 'left';
      ctx.strokeText(`${title} `, x, nameY);
      ctx.fillStyle = TITLE_GOLD;
      ctx.fillText(`${title} `, x, nameY);
      x += tw;
      ctx.strokeText(name, x, nameY);
      ctx.fillStyle = color;
      ctx.fillText(name, x, nameY);
      ctx.textAlign = 'center';
    } else {
      ctx.strokeText(name, 128, nameY);
      ctx.fillStyle = color;
      ctx.fillText(name, 128, nameY);
    }
    if (sub && !bare) {
      ctx.font = '17px Trebuchet MS, sans-serif';
      ctx.strokeText(sub, 128, 56 + extra);
      ctx.fillStyle = '#b8a8d8';
      ctx.fillText(sub, 128, 56 + extra);
    }
    if (hpFrac !== null) {
      const y = canvas.height - 22;
      // dark outline + inner track so the bar reads against any background/angle
      ctx.fillStyle = 'rgba(0,0,0,0.82)';
      ctx.fillRect(63, y, 130, 14);
      ctx.fillStyle = '#2a1818';
      ctx.fillRect(66, y + 2, 124, 9);
      ctx.fillStyle = hpFrac > 0.4 ? '#6ce06c' : '#ff5a5a';
      ctx.fillRect(66, y + 2, Math.max(0, 124 * hpFrac), 9);
    }
    texture.needsUpdate = true;
  };
  // Update the label text (e.g. a level-up) without recreating the sprite.
  tag.setText = (newName) => { name = newName; relayout(); tag.redraw(); };
  // TOP SQWIRL: gain or lose the title in place. Idempotent (the caller may poll), and it goes
  // through relayout so the plate re-measures and grows/shrinks a line with the change — which is
  // why nothing else has to know a nameplate can be two lines tall.
  tag.setTitle = (newTitle) => {
    const t = newTitle || '';
    if (t === title) return;
    title = t;
    relayout();
    tag.redraw();
  };
  relayout();
  tag.redraw(sub ? null : 1);
  return tag;
}

export function createDamageNumber(text, color) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d'), FONT = 'bold 40px Trebuchet MS, sans-serif';
  ctx.font = FONT;
  const w = canvas.width = Math.max(128, Math.ceil(ctx.measureText(text).width) + 16); // (a word needs more room than a number)
  canvas.height = 64;
  ctx.font = FONT;
  ctx.textAlign = 'center';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.strokeText(text, w / 2, 44);
  ctx.fillStyle = color;
  ctx.fillText(text, w / 2, 44);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true }));
  sprite.scale.set(1.5 * w / 128, 0.75, 1);
  // top of the UI stack — damage/XP/pickup popups must never be eaten by a nearer
  // transparent deck/beam (they shared renderOrder 0 with the world before)
  sprite.renderOrder = 10000;
  return sprite;
}

// Quest "!" marker. Drawn as a thick exclamation (a rounded bar + a dot) rather
// than a text glyph — the glyph rendered as a hairline that was hard to recognize
// at distance, so this draws a bold shape that stays readable. Black-rimmed for
// contrast against both the dark cliffs and the green ground.
// Quest marker over an NPC: a bold "!" (a job to take) or "?" (a job to discuss /
// turn in), in gold or grey. Drawn as a heavy black-rimmed glyph so it reads at
// distance against any background.
export function createQuestMarker(symbol = '!', color = '#ffd23d') {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const c = canvas.getContext('2d');
  c.font = 'bold 108px Trebuchet MS, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = 14;
  c.strokeStyle = 'rgba(0,0,0,0.92)';
  c.strokeText(symbol, 64, 70);
  c.fillStyle = color;
  c.fillText(symbol, 64, 70);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true }));
  sprite.scale.set(1.2, 1.2, 1);
  sprite.renderOrder = 9980; // sits above the world like the other UI markers
  return sprite;
}

export function applyLeapPose(entity, phase, weight = 1) {
  const p = leapPose(phase);
  const w = Math.max(0, Math.min(1, weight));
  const lerp = (a, b) => a + (b - a) * w;
  entity.body.rotation.set(lerp(0, p.rx), 0, 0);
  // squash goes on the trunk when the rig has one (the body lane's split), the whole body otherwise
  (entity.trunk || entity.body).scale.set(lerp(1, p.sq[0]), lerp(1, p.sq[1]), lerp(1, p.sq[2]));
  entity.body.position.set(0, lerp(0, p.y), lerp(0, p.z));   // re-centre: the pitch swings the body forward of the foot pivot
  entity.tail.rotation.set(lerp(0, p.tail.x), 0, 0);
  const stream = 1 - p.reach;
  entity.tail.scale.set(1, lerp(1, 1 + 0.15 * stream), lerp(1, 0.9));  // drawn long in the stream, back to length as it rises
  if (entity.armL && entity.armR) {
    entity.armR.rotation.set(lerp(0, p.arms.r.x), 0, lerp(0, p.arms.r.z));
    entity.armL.rotation.set(lerp(0, p.arms.l.x), 0, lerp(0, p.arms.l.z));
    if (entity.elbowL && entity.elbowR) {
      entity.elbowR.rotation.set(lerp(0, p.arms.r.e), 0, 0);
      entity.elbowL.rotation.set(lerp(0, p.arms.l.e), 0, 0);
    }
  }
  if (entity.legL && entity.legR) {
    entity.legR.rotation.set(lerp(0, p.legs.r.x), 0, lerp(0, p.legs.r.z));
    entity.legL.rotation.set(lerp(0, p.legs.l.x), 0, lerp(0, p.legs.l.z));
  }
  return p;
}
